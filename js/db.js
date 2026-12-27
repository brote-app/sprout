import { validar, ErrorValidacion } from './validar.js';
import { eventoDe } from './historial.js';
import { resumenesCorregidos } from './calc.js';
import { revisarCambios, textoDeProblema, conCambios } from './libro.js';

// La página de pruebas usa su propia base, así nunca toca los datos reales
const NOMBRE_DB = location.pathname.endsWith('/tests.html') ? 'sprout-pruebas' : 'sprout';

// Si en el futuro agregamos un store o un índice, hay que subir este número.
const VERSION_DB = 4;

// Un store por entidad del §2, con su campo identificador (keyPath)
const STORES = {
  config: 'clave',
  cuentas: 'id',
  categorias: 'id',
  personas: 'id',
  movimientos: 'id',
  planificados: 'id',
  fijos: 'id',
  parametros: 'id',
  ahorro: 'id',
  cierres: 'mes',
  escenarios: 'id',
  items_escenario: 'id',
  clases: 'id',
  tarifas_clase: 'id',
  cobros_clase: 'id',
  periodos: 'id',
  historial: 'id', // solo lo escribe aplicarCambios (no tiene validación: desde fuera se rechaza)
};

const INDICES = {
  movimientos: ['fecha'],
  planificados: ['mes'],
  items_escenario: ['escenario_id'],
};

// Para cada store: qué campo apunta a qué otro store
const REFERENCIAS = {
  categorias: { persona_reembolso_default: 'personas', cuenta_id: 'cuentas' },
  movimientos: {
    cuenta_id: 'cuentas',
    cuenta_destino_id: 'cuentas',
    categoria_id: 'categorias',
    planificado_id: 'planificados',
    persona_reembolso_id: 'personas',
    pagado_por_persona_id: 'personas',
    persona_id: 'personas',
  },
  fijos: { categoria_id: 'categorias', cuenta_id: 'cuentas' },
  planificados: {
    categoria_id: 'categorias',
    cuenta_id: 'cuentas',
    cuenta_destino_id: 'cuentas',
    fijo_id: 'fijos',
    persona_id: 'personas',
    traspaso_periodo_id: 'periodos',
  },
  items_escenario: { escenario_id: 'escenarios' },
  clases: { persona_id: 'personas', cuenta_id: 'cuentas' },
  tarifas_clase: { persona_id: 'personas' },
  cobros_clase: { persona_id: 'personas' },
};

let dbPromesa = null;

function abrirDB() {
  if (dbPromesa) return dbPromesa;
  dbPromesa = new Promise((resolve, reject) => {
    const req = indexedDB.open(NOMBRE_DB, VERSION_DB);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [nombre, clave] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(nombre)) {
          const store = db.createObjectStore(nombre, { keyPath: clave });
          for (const campo of INDICES[nombre] ?? []) store.createIndex(campo, campo);
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Otra pestaña con una versión más nueva necesita actualizar la base: esta suelta la conexión para no bloquearla
      db.onversionchange = () => {
        db.close();
        dbPromesa = null;
      };
      // iOS puede cerrar la conexión sin avisar (al volver de segundo plano): se abre una nueva en el próximo uso
      db.onclose = () => {
        dbPromesa = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  // Si abrir falla, no se guarda la falla: el próximo intento vuelve a probar
  const intento = dbPromesa;
  intento.catch(() => {
    if (dbPromesa === intento) dbPromesa = null;
  });
  return intento;
}

// Abre una transacción. Si la conexión ya estaba cerrada (InvalidStateError), abre otra y lo intenta una vez más.
// Solo repite el abrir: no hay nada escrito todavía
async function abrirTransaccion(nombres, modo) {
  try {
    return (await abrirDB()).transaction(nombres, modo);
  } catch (e) {
    if (e?.name !== 'InvalidStateError') throw e;
    dbPromesa = null;
    return (await abrirDB()).transaction(nombres, modo);
  }
}

function pedir(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function finTransaccion(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // Si algo falla, la transacción siempre termina en "abort"; recién ahí tx.error está completo
    // (antes puede ser null)
    tx.onabort = () => reject(tx.error ?? new Error('La base no aceptó la escritura'));
  });
}

function revisarStore(store) {
  if (!(store in STORES)) throw new Error(`Store desconocido: ${store}`);
}

// ---------- Lectura ----------

export async function obtenerTodos(store) {
  revisarStore(store);
  const tx = await abrirTransaccion(store);
  return pedir(tx.objectStore(store).getAll());
}

export async function obtener(store, id) {
  revisarStore(store);
  const tx = await abrirTransaccion(store);
  return pedir(tx.objectStore(store).get(id));
}

// ---------- Coherencia ----------

// Lista de referencias de un registro: [{campo, destino, valor}]
function referenciasDe(store, r) {
  const refs = [];
  for (const [campo, destino] of Object.entries(REFERENCIAS[store] ?? {})) {
    if (r[campo] !== undefined) refs.push({ campo, destino, valor: r[campo] });
  }
  if (store === 'movimientos' && r.division) {
    for (const p of r.division) refs.push({ campo: 'division', destino: 'personas', valor: p.persona_id });
  }
  if (store === 'config' && (r.clave === 'billetera_id' || r.clave === 'cuenta_ingresos_id')) {
    refs.push({ campo: 'valor', destino: 'cuentas', valor: r.valor });
  }
  return refs;
}

// Carga toda la base en memoria: { store: Map(clave → registro) }
async function cargarTodo() {
  const estado = {};
  for (const [store, clave] of Object.entries(STORES)) {
    const registros = await obtenerTodos(store);
    estado[store] = new Map(registros.map((r) => [r[clave], r]));
  }
  return estado;
}

// Revisa un registro contra el resto de la base (ya con los cambios aplicados)
function revisarCoherencia(store, r, estado) {
  const e = [];

  for (const { campo, destino } of referenciasDe(store, r).filter((ref) => !estado[ref.destino].has(ref.valor))) {
    e.push(`${campo}: apunta a un registro de ${destino} que no existe (o que se está eliminando)`);
  }
  if (e.length > 0) return e;

  const de = (s, id) => estado[s].get(id);
  const otros = (s) => [...estado[s].values()].filter((x) => x.id !== r.id);

  if (store === 'movimientos') {
    if (r.categoria_id && de('categorias', r.categoria_id).aplica_a !== r.tipo)
      e.push(`categoria_id: la categoría no es de ${r.tipo}`);
    // Un traspaso hecho resuelve un traspaso de «Por hacer»; un trámite no tiene movimientos
    const tipoEsperado = r.tipo === 'transferencia' ? 'traspaso' : r.tipo;
    if (r.planificado_id && de('planificados', r.planificado_id).tipo !== tipoEsperado)
      e.push(`planificado_id: el planificado no es de ${r.tipo}`);
  }

  if (store === 'fijos' || store === 'planificados') {
    if (r.categoria_id && de('categorias', r.categoria_id).aplica_a !== r.tipo)
      e.push(`categoria_id: la categoría no es de ${r.tipo}`);
  }

  // El estado tiene que calzar con los pagos (movimientos que apuntan a este planificado):
  // completo = hay pagos y suman al menos el estimado.
  // hecho ⇔ completo o hecho_a_mano · pendiente ⇔ no completo · cancelado ⇒ sin pagos
  if (store === 'planificados') {
    const pagos = [...estado.movimientos.values()].filter((m) => m.planificado_id === r.id);
    const suma = pagos.reduce((s, m) => s + m.monto, 0);
    const completo = pagos.length > 0 && suma >= r.monto_estimado;
    if (r.estado === 'cancelado' && pagos.length > 0)
      e.push('estado: tiene pagos, no se puede cancelar (se puede dar por hecho)');
    if (r.estado === 'hecho' && !completo && !r.hecho_a_mano)
      e.push('estado: los pagos no completan el estimado (márcalo a mano si ya está listo)');
    if (r.estado === 'pendiente' && completo)
      e.push('estado: los pagos ya completan el estimado, tiene que quedar hecho');
  }

  if (store === 'parametros' && otros('parametros').some((x) => x.clave === r.clave && x.desde === r.desde))
    e.push(`ya hay un valor de ${r.clave} desde ${r.desde}`);

  if (store === 'tarifas_clase' && otros('tarifas_clase').some((x) => x.persona_id === r.persona_id && x.desde === r.desde))
    e.push(`desde: ya hay un precio de clase desde ${r.desde}`);

  return e;
}

// ---------- Orden de registro ----------

// Las fechas solo tienen el día: "orden" dice qué se registró antes, también entre registros distintos
const CON_ORDEN = ['movimientos', 'ahorro', 'periodos', 'planificados', 'cobros_clase', 'clases'];

// Se llama con la base como estaba ANTES de los cambios. Un registro que ya existe conserva su orden
// (o sigue sin él, si es anterior a este campo), aunque quien lo edita no lo mande. Uno nuevo recibe el siguiente.
// Uno que vuelve con "Deshacer" ya trae el suyo y lo conserva.
function ponerOrden(preparados, estado) {
  let ultimo = 0;
  for (const store of CON_ORDEN) {
    for (const r of estado[store].values()) ultimo = Math.max(ultimo, r.orden ?? 0);
  }
  // Parte de la hora actual: así no se repite el número de un registro que se borró y puede volver
  let siguiente = Math.max(Date.now(), ultimo + 1);
  for (const { store, obj } of preparados) {
    if (!CON_ORDEN.includes(store)) continue;
    const previo = estado[store].get(obj.id);
    if (previo) {
      if (previo.orden === undefined) delete obj.orden;
      else obj.orden = previo.orden;
    } else if (obj.orden === undefined) {
      obj.orden = siguiente;
      siguiente += 1;
    }
  }
}

// ---------- Último cambio ----------

// Lo que cuenta como cambio en los registros. Editar o borrar no deja huella en el registro,
// así que la fecha se anota aparte, en la misma transacción
const SON_REGISTROS = ['movimientos', 'ahorro', 'periodos', 'planificados', 'clases'];

function fechaLocal() {
  const d = new Date();
  const dos = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

// ---------- Escritura ----------

// Una sola transacción: quedan todas las escrituras o ninguna. «encolar» recibe la transacción y las pide
async function escribir(nombres, encolar) {
  const tx = await abrirTransaccion(nombres, 'readwrite');
  const fin = finTransaccion(tx);
  try {
    encolar(tx);
  } catch (e) {
    // Un error al pedir la escritura no anula solo la transacción: hay que anularla
    fin.catch(() => {});
    tx.abort();
    throw e;
  }
  await fin;
}

// ---------- Un guardado a la vez ----------

// Cada guardado lee toda la base, revisa y recién ahí escribe. Si dos corren a la vez (un Deshacer junto a otra
// operación, o la app abierta en dos pestañas) los dos revisan contra lo mismo y pueden aceptar algo que juntos
// no es válido. Por eso van de a uno, también entre pestañas. Sin candados del navegador, van de a uno
// dentro de esta pestaña
const CANDADO = 'sprout-escritura';
let colaEscritura = Promise.resolve();

function deAUno(tarea) {
  if (globalThis.navigator?.locks?.request) return navigator.locks.request(CANDADO, tarea);
  const corre = colaEscritura.then(tarea);
  colaEscritura = corre.catch(() => {});
  return corre;
}

// Aplica varios cambios juntos: o se guardan todos, o ninguno.
// cambios = { guardar: [{store, obj}], eliminar: [{store, id}] }
// Devuelve los registros guardados, tal como quedaron.
// Con { soloRevisar: true } hace todas las revisiones pero no escribe nada (lo usa el Cierre
// para avisar de un problema apenas aparece, sin guardar todavía).
// Con { deshacer: true } los cambios revierten uno anterior ("Deshacer"). «fecha» es para las pruebas.
// «soloRevisar» no escribe, así que no espera su turno
export function aplicarCambios(cambios, opciones = {}) {
  if (opciones.soloRevisar) return aplicarSinTurno(cambios, opciones);
  return deAUno(() => aplicarSinTurno(cambios, opciones));
}

async function aplicarSinTurno({ guardar: aGuardar = [], eliminar: aEliminar = [] },
  { soloRevisar = false, deshacer = false, fecha = fechaLocal() } = {}) {
  // 1. Preparar y validar la estructura de cada registro
  const errores = [];
  const preparados = aGuardar.map(({ store, obj }) => {
    revisarStore(store);
    const copia = structuredClone(obj);
    for (const k of Object.keys(copia)) {
      if (copia[k] === null || copia[k] === undefined) delete copia[k];
    }
    if (STORES[store] === 'id' && !copia.id) copia.id = crypto.randomUUID();
    for (const e of validar(store, copia)) errores.push(`${store}: ${e}`);
    return { store, obj: copia };
  });
  for (const { store } of aEliminar) revisarStore(store);
  if (errores.length > 0) throw new ErrorValidacion(errores);

  // 2. Aplicar los cambios a una copia en memoria
  const estado = await cargarTodo();
  // Cómo estaba antes, para el historial
  const anterior = Object.fromEntries(Object.entries(estado).map(([s, mapa]) => [s, new Map(mapa)]));
  // soloRevisar no asigna orden: el orden es el del momento en que de verdad se guarda
  if (!soloRevisar) ponerOrden(preparados, estado);
  const tocados = new Set();
  // Planificados cuyos pagos cambian (por el movimiento de antes o el de después): se revisan
  const conPagosQueCambian = new Set();
  const anotarPlanificado = (store, r) => {
    if (store === 'movimientos' && r?.planificado_id) conPagosQueCambian.add(r.planificado_id);
  };
  for (const { store, id } of aEliminar) {
    anotarPlanificado(store, estado[store].get(id));
    estado[store].delete(id);
    tocados.add(`${store}|${id}`);
  }
  for (const { store, obj } of preparados) {
    const clave = obj[STORES[store]];
    anotarPlanificado(store, estado[store].get(clave));
    anotarPlanificado(store, obj);
    estado[store].set(clave, obj);
    tocados.add(`${store}|${clave}`);
  }

  // Si cambian los movimientos de un mes ya cerrado, su resumen se recalcula y se guarda en la misma
  // transacción: no pueden quedar uno sin el otro
  const tocaMovimientos = [...preparados, ...aEliminar].some((c) => c.store === 'movimientos');
  if (tocaMovimientos && !soloRevisar) {
    const listas = (e) => Object.fromEntries(['cuentas', 'categorias', 'planificados', 'movimientos', 'periodos']
      .map((s) => [s, [...e[s].values()]]));
    for (const obj of resumenesCorregidos(listas(anterior), listas(estado), fecha)) {
      for (const e of validar('periodos', obj)) errores.push(`periodos: ${e}`);
      preparados.push({ store: 'periodos', obj });
      estado.periodos.set(obj.id, obj);
      tocados.add(`periodos|${obj.id}`);
    }
  }

  // 3. Revisar los registros que cambian, los que apuntan a algo que cambia
  //    y los planificados cuyos pagos cambian
  for (const [store, mapa] of Object.entries(estado)) {
    for (const r of mapa.values()) {
      const clave = r[STORES[store]];
      const cambia = tocados.has(`${store}|${clave}`);
      const apuntaACambio = referenciasDe(store, r).some((ref) => tocados.has(`${ref.destino}|${ref.valor}`));
      const pagosCambian = store === 'planificados' && conPagosQueCambian.has(clave);
      if (!cambia && !apuntaACambio && !pagosCambian) continue;
      for (const e of revisarCoherencia(store, r, estado)) {
        errores.push(`${store} «${r.nombre ?? clave}»: ${e}`);
      }
    }
  }
  // Reglas de saldados y clases: miran la historia completa con cada persona, antes y después
  if (errores.length === 0) {
    const listas = (e) => Object.fromEntries(['personas', 'movimientos', 'clases', 'periodos']
      .map((s) => [s, [...e[s].values()]]));
    const previo = listas(anterior);
    const despues = soloRevisar ? conCambios(previo, { guardar: preparados, eliminar: aEliminar }) : listas(estado);
    errores.push(...revisarCambios(previo, despues, fecha).map((p) => textoDeProblema(despues, p)));
  }
  if (errores.length > 0) throw new ErrorValidacion(errores);
  if (soloRevisar) return preparados.map((p) => p.obj);

  // 4. Escribir todo en una sola transacción
  const nombres = [...new Set([...preparados, ...aEliminar].map((c) => c.store))];
  if (nombres.length === 0) return [];
  const esRegistro = nombres.some((n) => SON_REGISTROS.includes(n));
  if (esRegistro && !nombres.includes('config')) nombres.push('config');
  // El historial se guarda en la misma transacción: quedan los dos o ninguno
  const tocadosHistorial = [...aEliminar, ...preparados.map(({ store, obj }) => ({ store, id: obj.id }))];
  const evento = eventoDe({ antes: anterior, despues: estado, tocados: tocadosHistorial, fecha, deshacer });
  if (evento) nombres.push('historial');
  await escribir(nombres, (tx) => {
    if (evento) tx.objectStore('historial').add(evento);
    for (const { store, id } of aEliminar) tx.objectStore(store).delete(id);
    for (const { store, obj } of preparados) tx.objectStore(store).put(obj);
    if (esRegistro) tx.objectStore('config').put({ clave: 'ultimo_cambio', valor: fecha });
  });
  if ([...preparados.map((p) => ({ store: p.store, id: p.obj.clave })), ...aEliminar].some(cambiaLosDatos)) avisarCambio();
  return preparados.map((p) => p.obj);
}

// Lo único que no cuenta como un cambio de los datos: las anotaciones del propio respaldo
const ANOTACIONES = ['ultimo_respaldo', 'url_respaldo', 'token_respaldo', 'ultimo_cambio'];
const cambiaLosDatos = ({ store, id }) => !(store === 'config' && ANOTACIONES.includes(id));

// Avisa que cambiaron los datos: de aquí sale el respaldo automático
function avisarCambio() {
  try {
    globalThis.dispatchEvent?.(new Event('sprout:cambio'));
  } catch {
    // avisar no puede hacer fallar un guardado que ya quedó escrito
  }
}

export async function guardar(store, obj) {
  const [guardado] = await aplicarCambios({ guardar: [{ store, obj }] });
  return guardado;
}

export async function eliminar(store, id) {
  await aplicarCambios({ eliminar: [{ store, id }] });
}

// Borra TODOS los datos. Solo para las pruebas.
export async function vaciarBase() {
  const db = await abrirDB();
  const nombres = Object.keys(STORES);
  const tx = db.transaction(nombres, 'readwrite');
  for (const n of nombres) tx.objectStore(n).clear();
  await finTransaccion(tx);
}

// ---------- Respaldo ----------

export const NOMBRES_STORES = Object.keys(STORES);
export const claveDeStore = (store) => STORES[store];

// Toda la base leída en una sola transacción: una foto coherente, sin ordenar ni modificar
export async function leerInstantanea() {
  const tx = await abrirTransaccion(NOMBRES_STORES);
  const listas = await Promise.all(NOMBRES_STORES.map((n) => pedir(tx.objectStore(n).getAll())));
  return Object.fromEntries(NOMBRES_STORES.map((n, i) => [n, listas[i]]));
}

// Referencias que apuntan a registros que no están en "datos" ({ store: [registros] })
export function referenciasRotas(datos) {
  const claves = Object.fromEntries(NOMBRES_STORES.map((s) => [s, new Set(datos[s].map((r) => r[STORES[s]]))]));
  return NOMBRES_STORES.flatMap((s) => datos[s].flatMap((r) => referenciasDe(s, r)
    .filter(({ destino, valor }) => !claves[destino].has(valor))
    .map(({ campo, destino }) => `${s} «${r.nombre ?? r[STORES[s]]}»: ${campo} apunta a un registro de ${destino} que no está`)));
}

// Reemplaza TODO en una sola transacción: queda lo nuevo completo o lo anterior intacto.
// Solo para restaurar un respaldo ya revisado y confirmado. No pasa por aplicarCambios:
// así el historial queda tal como venía
export async function reemplazarTodo(datos) {
  await deAUno(() => escribir(NOMBRES_STORES, (tx) => {
    for (const n of NOMBRES_STORES) {
      const store = tx.objectStore(n);
      store.clear();
      for (const r of datos[n]) store.add(r); // add: un identificador repetido anula todo
    }
  }));
  // Lo que alguien tuviera leído de antes ya no sirve (no es un cambio que respaldar)
  globalThis.dispatchEvent?.(new Event('sprout:reemplazo'));
}

export async function pedirPersistencia() {
  if (navigator.storage?.persist) return navigator.storage.persist();
  return false;
}
// Toda la base como listas: { cuentas: [...], movimientos: [...], ... }
// Es el formato que reciben las funciones de calc.js
// Las listas con nombre vienen ordenadas alfabéticamente (IndexedDB las ordena por id, que es al azar)
export async function cargarDatos() {
  const datos = {};
  for (const store of Object.keys(STORES)) datos[store] = await obtenerTodos(store);
  for (const store of ['cuentas', 'categorias', 'personas', 'fijos']) {
    datos[store].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
  return datos;
}
