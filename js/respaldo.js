// Respaldo: un solo archivo JSON, sin cifrar, con todos los datos y ajustes.
// Restaurar reemplaza todo (no mezcla). El archivo se revisa completo antes de tocar la base.
import { el, MESES, mostrarErrores, idDialogo } from './ui.js';
import {
  NOMBRES_STORES, claveDeStore, leerInstantanea, referenciasRotas, reemplazarTodo, obtener, obtenerTodos,
  aplicarCambios,
} from './db.js';
import { validar } from './validar.js';
import { borrarBorradorIdeas } from './pantallas/ideas.js';
import { CON_HISTORIAL } from './historial.js';
import { descartarPendiente } from './respaldo-drive.js';

export const APP = 'sprout';
export const FORMATO = 1; // subir si cambia la forma del archivo

// La dirección y el código de Drive son de este aparato: no viajan en ningún respaldo
export const SECRETAS = ['url_respaldo', 'token_respaldo'];

export const NO_ES_RESPALDO = 'Ese archivo no es un respaldo de Sprout.';
export const ES_MAS_NUEVO = 'Ese respaldo es de una versión más nueva de Sprout.';
export const ESTA_DANADO = 'El respaldo está dañado o incompleto.';
export const SIN_PARTIDA = 'Ese respaldo no tiene una partida, así que Sprout ya no puede abrirlo.';

// ---------- Fechas ----------

const dos = (n) => String(n).padStart(2, '0');

// "AAAA-MM-DDTHH:MM", en hora local
export const momento = (d = new Date()) =>
  `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}T${dos(d.getHours())}:${dos(d.getMinutes())}`;

// "2026-11-27T17:05" → "27 de noviembre de 2026, 17:05"
export function fechaHora(m) {
  const [fecha, hora] = m.split('T');
  const [a, mes, dia] = fecha.split('-').map(Number);
  return `${dia} de ${MESES[mes - 1].toLowerCase()} de ${a}, ${hora}`;
}

export const nombreArchivo = (m) => `sprout-respaldo-${m.replace('T', '-').replace(':', '')}.json`;

// ---------- Revisar ----------

const esObjeto = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const esTexto = (v) => typeof v === 'string' && v !== '';

// El momento tiene que cumplir la misma regla que cuando se guarda en la base
const esMomento = (v) => typeof v === 'string' && validar('config', { clave: 'ultimo_respaldo', valor: v }).length === 0;

// El historial no pasa por validar(): aquí se revisa que tenga la forma que lee libreMaximo
function eventoBienFormado(e) {
  if (!Number.isSafeInteger(e.n) || e.n < 1 || !esTexto(e.fecha)) return false;
  if (e.tipo === 'inicio') {
    return esTexto(e.periodo_id) && esObjeto(e.estado) && Object.values(e.estado)
      .every((lista) => Array.isArray(lista) && lista.every((r) => esObjeto(r) && esTexto(r.id)));
  }
  return e.tipo === 'cambio' && Array.isArray(e.cambios) && e.cambios.every((c) => esObjeto(c) &&
    CON_HISTORIAL.includes(c.store) && esTexto(c.id) &&
    [c.antes, c.despues].every((v) => v === undefined || esObjeto(v)));
}

const mal = (error, detalles = []) => ({ error, detalles });

// Revisa el contenido ya leído. error = null si se puede restaurar; detalles es para la consola.
// Se revisa la forma de cada registro y que las referencias existan. No se repiten las reglas
// de coherencia entre registros: aplicarCambios las exige solo sobre lo que cambia
export function revisarRespaldo(r) {
  if (!esObjeto(r) || r.app !== APP || !Number.isSafeInteger(r.formato) || r.formato < 1) return mal(NO_ES_RESPALDO);
  if (r.formato > FORMATO) return mal(ES_MAS_NUEVO);
  if (!esMomento(r.fecha) || !esObjeto(r.datos)) return mal(ESTA_DANADO, ['falta la fecha o los datos']);

  // Un store desconocido se perdería al restaurar: mejor no seguir
  const sobran = Object.keys(r.datos).filter((s) => !NOMBRES_STORES.includes(s));
  if (sobran.length > 0) return mal(ES_MAS_NUEVO, sobran.map((s) => `store desconocido: ${s}`));
  const faltan = NOMBRES_STORES.filter((s) => !Array.isArray(r.datos[s]));
  if (faltan.length > 0) return mal(ESTA_DANADO, faltan.map((s) => `falta ${s}`));

  // Sin partida son datos de la versión mensual antigua, que la app ya no sabe usar. Se revisa antes que
  // cada registro: pueden traer valores que ya no existen y se informarían como un archivo dañado
  const configurado = r.datos.config.some((c) => c?.clave === 'billetera_id');
  if (configurado && r.datos.periodos.length === 0) return mal(SIN_PARTIDA, ['sin periodos']);

  const problemas = [];
  for (const store of NOMBRES_STORES) {
    const vistas = new Set();
    for (const registro of r.datos[store]) {
      const clave = esObjeto(registro) ? registro[claveDeStore(store)] : undefined;
      if (!esTexto(clave) || vistas.has(clave)) {
        problemas.push(`${store}: registro sin identificador o repetido`);
        continue;
      }
      vistas.add(clave);
      if (store === 'historial') {
        if (!eventoBienFormado(registro)) problemas.push(`historial ${clave}: evento mal formado`);
      } else {
        for (const p of validar(store, registro)) problemas.push(`${store} «${registro.nombre ?? clave}»: ${p}`);
      }
    }
  }
  if (problemas.length > 0) return mal(ESTA_DANADO, problemas);

  const rotas = referenciasRotas(r.datos);
  if (rotas.length > 0) return mal(ESTA_DANADO, rotas);
  // Sin billetera la app no está configurada: no hay nada que restaurar
  if (!r.datos.config.some((c) => c.clave === 'billetera_id')) return mal(ESTA_DANADO, ['sin billetera definida']);
  return mal(null);
}

// Texto del archivo → { error, detalles, respaldo }
export function leerRespaldo(texto) {
  let respaldo;
  try {
    respaldo = JSON.parse(texto);
  } catch {
    return mal(NO_ES_RESPALDO, ['no es JSON']);
  }
  return { ...revisarRespaldo(respaldo), respaldo };
}

// ---------- Exportar y restaurar ----------

const conUltimoRespaldo = (config, valor) =>
  [...config.filter((c) => c.clave !== 'ultimo_respaldo'), { clave: 'ultimo_respaldo', valor }];

// El respaldo de lo que hay ahora, sin escribir nada. El archivo ya lleva su propia fecha
// como "último respaldo", así al restaurarlo esa fecha queda bien
export async function armarRespaldo(fecha = momento()) {
  const datos = await leerInstantanea();
  datos.config = conUltimoRespaldo(datos.config.filter((c) => !SECRETAS.includes(c.clave)), fecha);
  return { app: APP, formato: FORMATO, fecha, datos };
}

// Reemplaza la base por la del respaldo (ya revisado). "Último respaldo" se queda con el más reciente:
// si acabas de exportar lo de ahora, esa fecha no se pierde
export async function restaurar(respaldo) {
  const { error } = revisarRespaldo(respaldo);
  if (error) throw new Error(error);
  const previo = (await obtener('config', 'ultimo_respaldo'))?.valor;
  const ultimo = previo && previo > respaldo.fecha ? previo : respaldo.fecha;
  // La conexión a Drive es de este aparato: se conserva la que ya tiene y nunca se importa la de un archivo
  const propias = (await obtenerTodos('config')).filter((c) => SECRETAS.includes(c.clave));
  const config = [...respaldo.datos.config.filter((c) => !SECRETAS.includes(c.clave)), ...propias];
  await reemplazarTodo({ ...respaldo.datos, config: conUltimoRespaldo(config, ultimo) });
  descartarPendiente();
  borrarBorradorIdeas();
}

function descargar(nombre, texto) {
  const url = URL.createObjectURL(new Blob([texto], { type: 'application/json' }));
  const enlace = el('a', { href: url, download: nombre });
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Descarga el archivo y anota la fecha. El navegador no avisa si el archivo de verdad quedó guardado.
// revision: lo que diría "Restaurar" sobre este mismo archivo (para avisar de inmediato)
export async function exportar(fecha = momento()) {
  const respaldo = await armarRespaldo(fecha);
  const texto = JSON.stringify(respaldo, null, 1);
  const nombre = nombreArchivo(fecha);
  descargar(nombre, texto);
  await aplicarCambios({ guardar: [{ store: 'config', obj: { clave: 'ultimo_respaldo', valor: fecha } }] });
  return { nombre, fecha, revision: leerRespaldo(texto) };
}

// ---------- Pantalla ----------

// Exporta y cuenta el resultado dentro de "zona"
export async function exportarConAviso(zona) {
  try {
    const { nombre, fecha, revision } = await exportar();
    if (revision.error) {
      console.warn('El respaldo tiene problemas:', revision.detalles);
      mostrarErrores(zona, [`Se descargó ${nombre}, pero Sprout no podría restaurarlo. No borres nada y avisa de este mensaje.`]);
      return null;
    }
    zona.replaceChildren(el('p', { class: 'suave' }, `Se descargó ${nombre}. Revisa que esté en tus descargas.`));
    return fecha;
  } catch (e) {
    console.error('No se pudo exportar', e);
    mostrarErrores(zona, ['No se pudo exportar el respaldo']);
    return null;
  }
}

const cantidad = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Lo que tiene un conjunto de datos, dicho corto: «112 movimientos y 4 personas»
export const resumenDeDatos = ({ movimientos = [], personas = [] }) =>
  `${cantidad(movimientos.length, 'movimiento', 'movimientos')} y ${cantidad(personas.length, 'persona', 'personas')}`;

// Antes de reemplazar: fecha del respaldo, cuánto trae y cuánto hay ahora, y, si hay datos, la opción de exportarlos.
// true = restaurar
function confirmarRestaurar(fecha, hayDatos, delRespaldo, deAhora) {
  return new Promise((resolve) => {
    const cerrar = (valor) => {
      dialogo.close();
      dialogo.remove();
      resolve(valor);
    };
    const zona = el('div', { class: 'errores', role: 'status' });
    const idTitulo = idDialogo();
    const dialogo = el('dialog', { class: 'dialogo-confirmar dialogo-respaldo', 'aria-labelledby': idTitulo },
      el('h2', { id: idTitulo }, 'Restaurar respaldo'),
      el('p', {}, `Este respaldo es del ${fechaHora(fecha)}.`),
      el('p', {}, `El respaldo tiene ${resumenDeDatos(delRespaldo)}.${hayDatos ? ` Ahora tienes ${resumenDeDatos(deAhora)}.` : ''}`),
      hayDatos && el('p', {}, 'Va a reemplazar todos los datos que hay ahora. Lo que cambiaste después de esa fecha se pierde.'),
      hayDatos && el('button', { type: 'button', class: 'boton secundario ancho',
        onclick: () => exportarConAviso(zona) }, 'Exportar lo de ahora'),
      zona,
      el('div', { class: 'botones-acciones' },
        el('button', { type: 'button', class: 'boton secundario', onclick: () => cerrar(false) }, 'Cancelar'),
        el('button', { type: 'button', class: `boton secundario${hayDatos ? ' peligro' : ''}`,
          onclick: () => cerrar(true) }, hayDatos ? 'Reemplazar' : 'Restaurar')));
    dialogo.addEventListener('cancel', (e) => {
      e.preventDefault();
      cerrar(false);
    });
    document.body.append(dialogo);
    dialogo.showModal();
  });
}

// El flujo desde que se elige el archivo. alTerminar(fecha) solo se llama si se restauró
async function restaurarArchivo(archivo, zona, alTerminar) {
  zona.replaceChildren();
  let leido;
  try {
    leido = leerRespaldo(await archivo.text());
  } catch (e) {
    console.error('No se pudo leer el archivo', e);
    mostrarErrores(zona, ['No se pudo leer el archivo. No se cambió nada.']);
    return;
  }
  if (leido.error) {
    console.warn('Respaldo rechazado:', leido.detalles);
    mostrarErrores(zona, [`${leido.error} No se cambió nada.`]);
    return;
  }
  const [cuentas, movimientos, personas] = await Promise.all(['cuentas', 'movimientos', 'personas'].map(obtenerTodos));
  const hayDatos = cuentas.length > 0;
  if (!await confirmarRestaurar(leido.respaldo.fecha, hayDatos, leido.respaldo.datos, { movimientos, personas })) return;
  try {
    await restaurar(leido.respaldo);
  } catch (e) {
    console.error('No se pudo restaurar', e);
    mostrarErrores(zona, ['No se pudo restaurar. Tus datos siguen como estaban.']);
    return;
  }
  alTerminar(leido.respaldo.fecha);
}

// Un botón que abre el selector de archivos del sistema. Devuelve los dos elementos
export function botonRestaurar(texto, clase, zona, alTerminar) {
  const selectorArchivo = el('input', { type: 'file', accept: '.json,application/json', class: 'archivo-respaldo',
    hidden: true, onchange: async () => {
      const archivo = selectorArchivo.files[0];
      selectorArchivo.value = ''; // así se puede volver a elegir el mismo
      if (archivo) await restaurarArchivo(archivo, zona, alTerminar);
    } });
  return [
    el('button', { type: 'button', class: clase, onclick: () => selectorArchivo.click() }, texto),
    selectorArchivo,
  ];
}

// Datos configurados pero sin partida. Solo se pueden exportar: para empezar de nuevo se borran
// los datos del sitio desde el navegador (la app no tiene ningún botón que borre todo).
// No se usa exportarConAviso: ese archivo nunca se podrá restaurar y aquí es lo esperado
export function pantallaSinPlan(c) {
  const zona = el('div', { class: 'errores', role: 'status' });
  const boton = el('button', { type: 'button', class: 'boton ancho', onclick: async () => {
    boton.disabled = true;
    try {
      const { nombre } = await exportar();
      zona.replaceChildren(el('p', { class: 'suave' }, `Se descargó ${nombre}. Revisa que esté en tus descargas.`));
    } catch (e) {
      console.error('No se pudo exportar', e);
      mostrarErrores(zona, ['No se pudo exportar el respaldo']);
    }
    boton.disabled = false;
  } }, 'Exportar respaldo');
  c.replaceChildren(el('section', { class: 'tarjeta' },
    el('h1', {}, 'Estos datos son de una versión anterior'),
    el('p', {}, 'No tienen una partida y Sprout ya no puede usarlos. No se ha cambiado nada.'),
    el('p', {}, 'Si quieres conservar una copia, expórtala primero. Es solo para consultarla: no se puede restaurar en Sprout.'),
    el('p', {}, 'Para empezar de nuevo, borra los datos de este sitio desde el navegador. Ese borrado no se puede deshacer.'),
    boton,
    zona));
  window.scrollTo(0, 0);
}

// Después de restaurar se vuelve a cargar la app, para que nada quede con datos de antes
export function pantallaRestaurado(c, fecha) {
  const barra = document.getElementById('barra');
  if (barra) barra.hidden = true;
  c.replaceChildren(el('section', { class: 'tarjeta pantalla-listo' },
    el('h1', {}, 'Listo'),
    el('p', {}, `Quedaron los datos del respaldo del ${fechaHora(fecha)}.`),
    el('button', { type: 'button', class: 'boton', onclick: () => {
      history.replaceState(null, '', '#/inicio');
      location.reload();
    } }, 'Ir a Inicio')));
  window.scrollTo(0, 0);
}
