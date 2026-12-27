import { chevron } from '../ui.js';
// La partida: Configuración → Estado inicial → Plan → Listo.
// Nada se guarda en la base hasta tocar «Aprobar plan»: antes, todo queda en el borrador.
import {
  el, clp, hoy, MESES, parseMonto, esMonto, campo, inputTexto, selector, mostrarErrores, mostrarAviso, quitarAviso, idDialogo,
  TEXTO_MONTO_INVALIDO,
} from '../ui.js';
import { diasDelMes } from '../validar.js';
import { mesDe } from '../calc.js';
import { aplicarCambios, cargarDatos } from '../db.js';
import { botonRestaurar, pantallaRestaurado } from '../respaldo.js';

// ---------- Valores iniciales (sección 2 de los acuerdos) ----------

// [nombre, ¿es de presupuesto?]. Ninguna parte con cobro habitual
const GASTOS_INICIALES = [
  ['Comida', true],
  ['Supermercado', true],
  ['Transporte', true],
  ['Salidas', true],
  ['Hogar', true],
  ['Café', true],
  ['Tesoritos', false],
  ['Experiencias', false],
  ['Salud', false],
  ['Movimiento', false],
  ['Ropa', false],
  ['Regalos', false],
  ['Trabajo y estudio', false],
  ['Imprevistos', false],
  ['Suscripciones', false],
];
const INGRESOS_INICIALES = ['Mesada', 'Clases y tutorías', 'Beca'];
// La usan los ingresos por clases. Después se reconoce por su marca (deClases), no por el nombre
const NOMBRE_INICIAL_CLASES = 'Clases y tutorías';
// Las que parten a la vista al registrar
const A_LA_VISTA_INICIALES = ['Comida', 'Supermercado', 'Transporte', 'Salidas', 'Hogar', 'Café'];

export const CUANTAS_A_LA_VISTA = 6;

// Paleta provisoria (se reemplaza con el Design System)
const PALETA = [
  '#e57373', '#f06292', '#ba68c8', '#9575cd', '#7986cb', '#64b5f6', '#4fc3f7', '#4dd0e1', '#4db6ac',
  '#81c784', '#aed581', '#dce775', '#fff176', '#ffd54f', '#ffb74d', '#a1887f', '#90a4ae',
];

const OPCIONES_DIA = [['', 'Día'], ...Array.from({ length: 31 }, (_, k) => [String(k + 1), String(k + 1)])];
const OPCIONES_MES = [['', 'Mes'], ...MESES.map((n, k) => [String(k + 1), n])];
const uuid = () => crypto.randomUUID();

export function borradorInicial() {
  const cuentas = [
    { id: uuid(), nombre: 'Cuenta diaria', tipo: 'debito' },
    { id: uuid(), nombre: 'Cuenta de ahorro', tipo: 'debito' },
    { id: uuid(), nombre: 'Efectivo', tipo: 'efectivo' },
  ];
  return {
    version: 7, // un borrador de otra versión se descarta
    paso: 1,
    cuentas,
    personas: [],
    gastos: GASTOS_INICIALES.map(([nombre, presupuesto]) => ({
      id: uuid(), nombre, presupuesto, cuentaId: cuentas[0].id,
      cobroPersonaId: null,
      aLaVista: A_LA_VISTA_INICIALES.includes(nombre),
    })),
    ingresos: INGRESOS_INICIALES.map((nombre) => ({ id: uuid(), nombre, deClases: nombre === NOMBRE_INICIAL_CLASES })),
    // Paso 2. Los montos se guardan como se escriben: '' es «todavía no lo anoto», distinto de 0
    saldos: Object.fromEntries(cuentas.map((c) => [c.id, ''])),
    ahorro: '',
    fechaSaldos: null, // último día en que se escribió un saldo o el ahorro (lo usa el paso 3)
    deudas: [], // { id, personaId, meDebe, leDebo, nota }: una por persona
    porPagar: [], // { id, monto, nombre, categoriaId, vence, repite }
    porRecibir: [],
    // Paso 3. cierre: null mientras no se cambie (parte en un mes desde hoy)
    cierre: null,
    presupuesto: '',
    meta: '',
    volverAlPlan: false, // se llegó al paso 2 desde «Cambiar»
  };
}

// ---------- Reglas del paso 1 (sin pantalla, para poder probarlas) ----------

const requeridasALaVista = (b) => Math.min(CUANTAS_A_LA_VISTA, b.gastos.length);
const marcadasALaVista = (b) => b.gastos.filter((c) => c.aLaVista).length;

// Si hay 6 o menos, quedan todas a la vista
export function ajustarALaVista(b) {
  if (b.gastos.length <= CUANTAS_A_LA_VISTA) for (const c of b.gastos) c.aLaVista = true;
}

// Marca o desmarca. Con el cupo lleno no se puede marcar otra
export function alternarALaVista(b, id) {
  const cat = b.gastos.find((c) => c.id === id);
  if (b.gastos.length <= CUANTAS_A_LA_VISTA) return;
  if (!cat.aLaVista && marcadasALaVista(b) >= CUANTAS_A_LA_VISTA) return;
  cat.aLaVista = !cat.aLaVista;
}

// Por qué no se puede continuar (lista vacía: se puede)
export function faltaEnConfiguracion(b) {
  const e = [];
  if (b.gastos.length === 0) e.push('Agrega al menos una categoría de gasto.');
  const faltan = requeridasALaVista(b) - marcadasALaVista(b);
  if (faltan > 0) {
    e.push(`Falta elegir ${faltan} ${faltan === 1 ? 'categoría' : 'categorías'} en «A la vista al registrar».`);
  }
  return e;
}

const repetido = (lista, nombre, id) =>
  lista.some((x) => x.id !== id && x.nombre.toLowerCase() === nombre.toLowerCase());

function revisarNombre(lista, texto, id, mensajeRepetido) {
  const nombre = texto.trim();
  if (!nombre) return ['Falta el nombre'];
  return repetido(lista, nombre, id) ? [mensajeRepetido] : [];
}

export function revisarCategoriaGasto(b, f, id) {
  const e = revisarNombre(b.gastos, f.nombre, id, 'Ya hay una categoría de gasto con ese nombre');
  if (f.cobro && !b.personas.some((p) => p.id === f.personaId)) e.push('Cobro habitual: falta la persona');
  return e;
}

export const revisarCategoriaIngreso = (b, f, id) =>
  revisarNombre(b.ingresos, f.nombre, id, 'Ya hay una categoría de ingreso con ese nombre');

export function revisarPersona(b, f, id) {
  const e = revisarNombre(b.personas, f.nombre, id, 'Ya hay una persona con ese nombre');
  if (Boolean(f.dia) !== Boolean(f.mes)) e.push('Cumpleaños: falta el día o el mes');
  // 2024 es bisiesto: así se permite el 29 de febrero
  else if (f.dia && Number(f.dia) > diasDelMes(2024, Number(f.mes))) e.push('Cumpleaños: ese día no existe en ese mes');
  if (f.valorClase !== '' && parseMonto(f.valorClase) !== null && !esMonto(parseMonto(f.valorClase), 1)) {
    e.push('Valor habitual de clase: tiene que ser un monto mayor que 0');
  }
  return e;
}

// Nombres de las categorías donde la persona está como cobro habitual
export const cobrosDe = (b, personaId) =>
  b.gastos.filter((c) => c.cobroPersonaId === personaId).map((c) => c.nombre);

export function guardarCategoriaGasto(b, f, id) {
  const datos = { nombre: f.nombre.trim(), presupuesto: f.presupuesto, cuentaId: f.cuentaId,
    cobroPersonaId: f.cobro ? f.personaId : null };
  if (id) Object.assign(b.gastos.find((c) => c.id === id), datos);
  else b.gastos.push({ id: uuid(), ...datos, aLaVista: false });
  ajustarALaVista(b);
}

// La categoría de clases se puede renombrar, pero no quitar
export const sePuedeQuitar = (item) => !item.deClases;

// Por qué no se puede quitar algo todavía (null: se puede)
export function impedimentoParaQuitar(b, lista, id) {
  const item = b[lista].find((x) => x.id === id);
  if (!sePuedeQuitar(item)) return 'La usan los ingresos por clases: puedes renombrarla, no quitarla.';
  if (lista === 'personas') {
    const en = cobrosDe(b, id);
    if (en.length > 0) return `Está en el cobro habitual de ${en.join(', ')}. Quítalo ahí primero.`;
    if (b.deudas.some((d) => d.personaId === id)) return 'Tiene una deuda o cobro anotado en el paso 2. Quítalo ahí primero.';
  }
  const porVenir = { gastos: b.porPagar, ingresos: b.porRecibir }[lista];
  const usos = porVenir?.filter((x) => x.categoriaId === id) ?? [];
  if (usos.length > 0) {
    return `La usa ${usos.map((x) => `«${x.nombre}»`).join(', ')}, anotado en el paso 2. Cambia la categoría o quítalo ahí primero.`;
  }
  return null;
}

// Quita de una lista del borrador y devuelve cómo deshacerlo
export function quitarDe(b, lista, id) {
  const i = b[lista].findIndex((x) => x.id === id);
  const impedimento = impedimentoParaQuitar(b, lista, id);
  if (impedimento) throw new Error(impedimento);
  const marcas = new Map(b.gastos.map((c) => [c.id, c.aLaVista]));
  const [quitado] = b[lista].splice(i, 1);
  if (lista === 'gastos') ajustarALaVista(b);
  return () => {
    b[lista].splice(i, 0, quitado);
    if (lista !== 'gastos') return;
    for (const c of b.gastos) c.aLaVista = marcas.get(c.id) ?? c.aLaVista;
  };
}

export function resumenCategorias(b) {
  const nombres = (filtro) => b.gastos.filter(filtro).map((c) => c.nombre);
  return {
    presupuesto: nombres((c) => c.presupuesto),
    libre: nombres((c) => !c.presupuesto),
    aLaVista: nombres((c) => c.aLaVista),
  };
}

// Lo configurado, como registros de la base (se guardarán al aprobar el plan)
export function registrosConfiguracion(b) {
  let color = 0;
  const base = (c) => ({ id: c.id, nombre: c.nombre, color: PALETA[color++ % PALETA.length], activa: true });
  const categorias = [
    ...b.gastos.map((c) => {
      const r = { ...base(c), aplica_a: 'gasto',
        tipo_default: c.presupuesto ? 'cotidiano' : 'fuera', // nombres internos de presupuesto / libre
        reembolsable_default: c.cobroPersonaId !== null, cuenta_id: c.cuentaId, a_la_vista: c.aLaVista };
      if (c.cobroPersonaId !== null) r.persona_reembolso_default = c.cobroPersonaId;
      return r;
    }),
    ...b.ingresos.map((c) => ({ ...base(c), aplica_a: 'ingreso', ...(c.deClases && { de_clases: true }) })),
  ];
  // saldo_inicial: las deudas y cobros se anotan en el paso 2
  const personas = b.personas.map((p) => {
    const r = { id: p.id, nombre: p.nombre, guardada: true, saldo_inicial: 0 };
    if (p.dia && p.mes) r.cumpleanos = { dia: Number(p.dia), mes: Number(p.mes) };
    if (parseMonto(p.valorClase) !== null) r.valor_clase = parseMonto(p.valorClase);
    return r;
  });
  return { categorias, personas };
}

// ---------- Reglas del paso 2 ----------

// Monto escrito → entero ≥ 0, o null si está vacío o no sirve
const montoValido = (texto) => {
  const n = parseMonto(texto);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};
// Las cuentas de la partida van en este orden: la de todos los días, la del ahorro y el efectivo (no se editan aquí)
const [CUENTA_DIARIA, CUENTA_AHORRO] = [0, 1];
const cuentaAhorro = (b) => b.cuentas[CUENTA_AHORRO];
const camposSaldo = (b) => [...b.cuentas.map((c) => b.saldos[c.id]), b.ahorro];

// El ahorro está dentro de la cuenta del ahorro: no puede superar su saldo
export function ahorroExcede(b) {
  const a = montoValido(b.ahorro);
  const s = montoValido(b.saldos[cuentaAhorro(b).id]);
  return a !== null && s !== null && a > s;
}

// Qué falta o no sirve en los cuatro obligatorios (el exceso de ahorro se avisa aparte, bajo su campo)
export function faltaEnEstadoInicial(b) {
  const e = [];
  const campos = camposSaldo(b);
  if (campos.some((t) => parseMonto(t) === null)) e.push('Completa los saldos y el ahorro. Si no hay, escribe 0.');
  if (campos.some((t) => parseMonto(t) !== null && montoValido(t) === null)) {
    e.push('Revisa los montos: van en pesos, sin decimales ni negativos.');
  }
  return e;
}

export const puedeContinuarEstadoInicial = (b) => faltaEnEstadoInicial(b).length === 0 && !ahorroExcede(b);

export const deudaDe = (b, personaId) => b.deudas.find((d) => d.personaId === personaId);

// «Me debe» y «Le debo»: vacío o 0 es «nada»; hay que anotar al menos uno
export function revisarDeuda(b, f, id) {
  const e = [];
  if (!b.personas.some((p) => p.id === f.personaId)) e.push('Falta la persona');
  else if (b.deudas.some((d) => d.id !== id && d.personaId === f.personaId)) e.push('Esa persona ya tiene un registro');
  const montos = [f.meDebe, f.leDebo];
  if (montos.some((t) => parseMonto(t) !== null && montoValido(t) === null)) {
    e.push('Los montos van en pesos, sin decimales ni negativos');
  } else if (!montos.some((t) => montoValido(t) > 0)) {
    e.push('Anota «Me debe», «Le debo» o ambos');
  }
  return e;
}

export function guardarDeuda(b, f, id) {
  const limpio = (t) => (montoValido(t) > 0 ? String(montoValido(t)) : '');
  const datos = { personaId: f.personaId, meDebe: limpio(f.meDebe), leDebo: limpio(f.leDebo), nota: f.nota.trim() };
  if (id) Object.assign(b.deudas.find((d) => d.id === id), datos);
  else b.deudas.push({ id: uuid(), ...datos });
}

// lista: 'porPagar' o 'porRecibir'
const categoriasPara = (b, lista) => (lista === 'porPagar' ? b.gastos : b.ingresos);

export function revisarPorVenir(b, lista, f) {
  const e = [];
  if (!(montoValido(f.monto) > 0)) e.push('El monto tiene que ser mayor que 0');
  if (!f.nombre.trim()) e.push('Falta el nombre');
  if (!categoriasPara(b, lista).some((c) => c.id === f.categoriaId)) e.push('Falta la categoría');
  if (f.repite && !f.vence) e.push('Para repetir cada mes falta la fecha');
  return e;
}

export function guardarPorVenir(b, lista, f, id) {
  const datos = { monto: String(montoValido(f.monto)), nombre: f.nombre.trim(), categoriaId: f.categoriaId,
    vence: f.vence, repite: Boolean(f.vence) && f.repite };
  if (id) Object.assign(b[lista].find((x) => x.id === id), datos);
  else b[lista].push({ id: uuid(), ...datos });
}

// «5 dic», o «5 ene 2027» si es de otro año
export function fechaCorta(fecha, referencia = hoy()) {
  const [a, m, d] = fecha.split('-').map(Number);
  const texto = `${d} ${MESES[m - 1].slice(0, 3).toLowerCase()}`;
  return fecha.slice(0, 4) === referencia.slice(0, 4) ? texto : `${texto} ${a}`;
}

// Saldos, ahorro y deudas como registros de la base (se guardarán al aprobar el plan).
// Lo que está por venir todavía no se convierte: se resuelve al programar la aprobación
export function registrosEstadoInicial(b, personas, fechaAprobacion) {
  if (!puedeContinuarEstadoInicial(b)) throw new Error('El estado inicial está incompleto');
  const cuentas = b.cuentas.map((c) => ({ ...c, saldo_inicial: montoValido(b.saldos[c.id]), activa: true }));
  const conSaldo = personas.map((p) => {
    const d = deudaDe(b, p.id);
    if (!d) return p;
    const meDebe = montoValido(d.meDebe) ?? 0;
    const leDebo = montoValido(d.leDebo) ?? 0;
    const r = { ...p, saldo_inicial: meDebe - leDebo }; // el neto es lo que usan los cálculos
    if (meDebe > 0) r.me_debe_inicial = meDebe;
    if (leDebo > 0) r.le_debo_inicial = leDebo;
    if (d.nota) r.nota_saldo = d.nota;
    return r;
  });
  const a = montoValido(b.ahorro);
  const ahorro = a > 0 ? [{ id: uuid(), fecha: fechaAprobacion, monto: a, inicial: true }] : [];
  return { cuentas, personas: conSaldo, ahorro };
}

// ---------- Reglas del paso 3 ----------

// La misma fecha k meses después. Si ese día no existe, el último del mes
export function sumarMeses(fecha, k) {
  const [a, m, d] = fecha.split('-').map(Number);
  const total = a * 12 + (m - 1) + k;
  const anio = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const dia = Math.min(d, diasDelMes(anio, mes));
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

export const cierreDe = (b, hoyF) => b.cierre ?? sumarMeses(hoyF, 1);

const cierreSirve = (cierre, hoyF) => cierre !== '' && cierre > hoyF;

// Separa lo que está por venir según el cierre.
// hasta: sin fecha, atrasado y hasta el cierre, una entrada por cada repetición mensual.
// despues: lo que recién parte después del cierre (una vez cada cosa)
export function segunCierre(lista, cierre) {
  const hasta = [];
  const despues = [];
  for (const x of lista) {
    const entrada = (fecha) => ({ nombre: x.nombre, fecha, monto: montoValido(x.monto), categoriaId: x.categoriaId });
    if (!x.vence) hasta.push(entrada(''));
    else if (x.vence > cierre) despues.push(entrada(x.vence));
    else if (!x.repite) hasta.push(entrada(x.vence));
    else {
      // Cada repetición se cuenta desde la fecha original, para que un día 31 no se quede en 28
      for (let k = 0, f = x.vence; f <= cierre; k += 1, f = sumarMeses(x.vence, k)) hasta.push(entrada(f));
    }
  }
  // Por fecha, y lo sin fecha al final
  const porFecha = (p, q) => (p.fecha || '9999').localeCompare(q.fecha || '9999');
  return { hasta: hasta.sort(porFecha), despues: despues.sort(porFecha) };
}

export const total = (lista) => lista.reduce((s, x) => s + x.monto, 0);

// Cifras del plan (sección 3), con U = 0. Lo anotado en categorías de presupuesto (T) va dentro de B,
// así que R = max(B − T, 0). libre y libreEstimado son null mientras falte B o M, o no sirva la fecha
export function calcularPlan(b, hoyF) {
  const cierre = cierreDe(b, hoyF);
  const sirve = cierreSirve(cierre, hoyF);
  const pagar = segunCierre(b.porPagar, cierre);
  const marcadas = new Set(b.gastos.filter((c) => c.presupuesto).map((c) => c.id));
  for (const x of [...pagar.hasta, ...pagar.despues]) x.enPresupuesto = marcadas.has(x.categoriaId);
  const recibir = segunCierre(b.porRecibir, cierre);
  const netos = b.deudas.map((d) => (montoValido(d.meDebe) ?? 0) - (montoValido(d.leDebo) ?? 0));

  const S = b.cuentas.reduce((s, c) => s + (montoValido(b.saldos[c.id]) ?? 0), 0);
  const A = montoValido(b.ahorro) ?? 0;
  const G = total(pagar.hasta);
  const debo = netos.reduce((s, n) => s + Math.max(-n, 0), 0); // Σ max(Q − C, 0)
  const D = S - A - G - debo;
  const F = S - A - G + netos.reduce((s, n) => s + n, 0) + total(recibir.hasta);

  const B = montoValido(b.presupuesto);
  const M = montoValido(b.meta);
  const completo = sirve && B !== null && M !== null && puedeContinuarEstadoInicial(b);
  const T = total(pagar.hasta.filter((x) => x.enPresupuesto));
  const resto = Math.max((B ?? 0) - T, 0); // R
  // En pantalla, lo anotado en presupuesto se descuenta junto con el presupuesto, no antes:
  // «Para repartir» (D + T) − presupuesto − meta = libre
  return { cierre, cierreSirve: sirve, pagar, recibir, S, A, G, T, debo, D, F,
    paraRepartir: D + T, conRecibir: F + T,
    libre: completo ? D - resto - M : null, libreEstimado: completo ? F - resto - M : null };
}

// Por qué todavía no se puede aprobar (lista vacía: se puede)
export function faltaEnPlan(b, hoyF) {
  const e = [...faltaEnConfiguracion(b), ...faltaEnEstadoInicial(b)];
  if (ahorroExcede(b)) e.push(`El ahorro no puede superar el saldo de ${cuentaAhorro(b).nombre}.`);
  if (!cierreSirve(cierreDe(b, hoyF), hoyF)) e.push('El próximo cierre tiene que ser posterior a hoy.');
  const campos = [b.presupuesto, b.meta];
  if (campos.some((t) => parseMonto(t) === null)) e.push('Completa el presupuesto y el ahorro del mes. Si no hay, escribe 0.');
  if (campos.some((t) => parseMonto(t) !== null && montoValido(t) === null)) {
    e.push('Revisa los montos: van en pesos, sin decimales ni negativos.');
  }
  return e;
}

// Todo lo de la partida como registros de la base, para guardarlo de una sola vez
export function registrosPartida(b, hoyF) {
  const falta = faltaEnPlan(b, hoyF);
  if (falta.length > 0) throw new Error(falta.join(' '));
  const conf = registrosConfiguracion(b);
  const ini = registrosEstadoInicial(b, conf.personas, hoyF);

  const planificado = (tipo) => (x) => {
    const r = { id: x.id, mes: mesDe(x.vence || hoyF), nombre: x.nombre, tipo, categoria_id: x.categoriaId,
      monto_estimado: montoValido(x.monto), estado: 'pendiente' };
    if (x.vence) r.vence = x.vence;
    if (x.repite) r.cada_mes = true;
    // Por pagar: se propone la cuenta habitual de la categoría y se confirma al pagar.
    // Por recibir: la cuenta se elige al recibirlo
    if (tipo === 'gasto') {
      const categoria = b.gastos.find((c) => c.id === x.categoriaId);
      r.cuenta_id = categoria.cuentaId;
      r.tipo_gasto = categoria.presupuesto ? 'cotidiano' : 'fuera';
    }
    return r;
  };

  const lote = (store, lista) => lista.map((obj) => ({ store, obj }));
  return [
    ...lote('cuentas', ini.cuentas),
    ...lote('personas', ini.personas),
    ...lote('categorias', conf.categorias),
    ...lote('ahorro', ini.ahorro),
    ...lote('planificados', [...b.porPagar.map(planificado('gasto')), ...b.porRecibir.map(planificado('ingreso'))]),
    ...lote('periodos', [{ id: uuid(), fecha: hoyF, cierre_estimado: cierreDe(b, hoyF),
      presupuesto: montoValido(b.presupuesto), meta_ahorro: montoValido(b.meta) }]),
    // billetera_id es lo que marca la app como configurada
    ...lote('config', [{ clave: 'billetera_id', valor: b.cuentas[CUENTA_DIARIA].id },
      { clave: 'cuenta_ingresos_id', valor: cuentaAhorro(b).id }]),
  ];
}

// Guarda la partida. No escribe encima de datos que ya existan (por ejemplo, desde otra pestaña)
export async function guardarPartida(b, hoyF) {
  const datos = await cargarDatos();
  if (datos.cuentas.length > 0 || datos.config.some((c) => c.clave === 'billetera_id')) {
    throw new Error('Ya hay datos guardados en la app. No se puede aprobar una partida encima.');
  }
  await aplicarCambios({ guardar: registrosPartida(b, hoyF) });
}

// ---------- Borrador ----------

// Se guarda en este navegador con cada cambio, para retomarlo si la página se recarga
const CLAVE_BORRADOR = 'sprout-partida';
let b = null;
let bloqueAbierto = false;
const abiertas = new Set(); // filas de la cuenta del paso 3 que están abiertas

function guardarBorrador() {
  try {
    localStorage.setItem(CLAVE_BORRADOR, JSON.stringify(b));
  } catch {
    // sin almacenamiento: se sigue sin guardar el borrador
  }
}

function borrarBorrador() {
  try {
    localStorage.removeItem(CLAVE_BORRADOR);
  } catch {
    // sin almacenamiento no hay borrador que borrar
  }
}

function leerBorrador() {
  try {
    const texto = localStorage.getItem(CLAVE_BORRADOR);
    const x = JSON.parse(texto);
    // Un borrador de otra versión no se usa, pero se aparta antes de que el nuevo lo pise
    if (x?.version !== undefined && x.version !== 7) localStorage.setItem(`${CLAVE_BORRADOR}-v${x.version}`, texto);
    const valido = x && x.version === 7 && [1, 2, 3].includes(x.paso) && typeof x.saldos === 'object'
      && [x.cuentas, x.personas, x.gastos, x.ingresos, x.deudas, x.porPagar, x.porRecibir].every(Array.isArray);
    return valido ? x : null;
  } catch {
    return null;
  }
}

// ---------- Formularios (se abren sobre la pantalla) ----------

// Campo de pesos. Parte vacío, sin un «0» de ejemplo: aquí escribir 0 significa algo
const inputPesos = (obj, clave, alEscribir) => el('input', {
  type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '$', value: obj[clave],
  oninput: (e) => { obj[clave] = e.target.value; alEscribir?.(); },
});

// Puntos de miles. Si hay algo que no es dígito ni punto, se deja tal cual para que se avise el error
export const conPuntos = (texto) => (/^[\d.]*$/.test(texto)
  ? texto.replace(/\./g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.') : texto);

// Dónde dejar el cursor después de poner los puntos: tras la misma cantidad de dígitos
export function posicionTrasPuntos(antes, cursor, despues) {
  let faltan = antes.slice(0, cursor).replace(/\D/g, '').length;
  let i = 0;
  while (faltan > 0 && i < despues.length) {
    if (despues[i] !== '.') faltan -= 1;
    i += 1;
  }
  return i;
}

// Campo de pesos de la pantalla: pone los puntos de miles mientras se escribe
// Si la persona escribe o pega un punto o una coma, el texto se deja como lo escribió hasta salir del campo:
// si los puntos no son de miles («12.99»), no se reordena en silencio, se avisa y el monto no se acepta
const puntosDeMiles = (texto) => /^\d+$/.test(texto) || /^\d{1,3}(\.\d{3})+$/.test(texto);

// Un aviso que aparece justo cuando se está tocando otro botón mueve la pantalla y ese toque se pierde.
// Si hay un dedo o un clic apretado, el aviso espera a que termine el toque
let apretado = false;
document.addEventListener('pointerdown', () => { apretado = true; }, true);
for (const fin of ['pointerup', 'pointercancel']) document.addEventListener(fin, () => { apretado = false; }, true);

function despuesDelToque(accion) {
  if (!apretado) {
    accion();
    return;
  }
  let hecho = false;
  const una = () => {
    if (hecho) return;
    hecho = true;
    accion();
  };
  document.addEventListener('click', una, { once: true });
  setTimeout(una, 600);
}

export const inputMiles = (obj, clave, alEscribir) => {
  const campoPesos = inputPesos(obj, clave);
  campoPesos.value = conPuntos(String(obj[clave] ?? '')); // lo ya guardado también se ve con puntos
  let aMano = false;
  let aviso = null;
  const quitarMensaje = () => {
    aviso?.remove();
    aviso = null;
  };
  campoPesos.addEventListener('input', (ev) => {
    const antes = campoPesos.value;
    if (antes === '') {
      aMano = false;
      quitarMensaje();
    } else if (/[.,]/.test(ev.data ?? '') || (ev.inputType === 'insertFromPaste' && /[.,]/.test(antes))) {
      aMano = true;
    }
    if (aMano) {
      obj[clave] = antes;
      quitarMensaje();
      alEscribir?.();
      return;
    }
    const despues = conPuntos(antes);
    if (despues !== antes) {
      const posicion = posicionTrasPuntos(antes, campoPesos.selectionStart, despues);
      campoPesos.value = despues;
      campoPesos.setSelectionRange(posicion, posicion);
    }
    obj[clave] = despues;
    alEscribir?.();
  });
  // Al salir del campo: si los puntos eran de miles, se ordenan; si no, se avisa y el texto queda como está
  campoPesos.addEventListener('change', () => {
    if (!aMano) return;
    const texto = campoPesos.value.trim();
    if (puntosDeMiles(texto)) {
      aMano = false;
      quitarMensaje();
      obj[clave] = campoPesos.value = conPuntos(texto);
      alEscribir?.();
      return;
    }
    if (aviso) return;
    despuesDelToque(() => {
      if (aviso || !aMano) return;
      aviso = el('p', { class: 'error', role: 'alert' }, TEXTO_MONTO_INVALIDO);
      (campoPesos.closest('.campo') ?? campoPesos).after(aviso);
    });
  });
  return campoPesos;
};

// cuerpo(redibujar): los campos. revisar(): lista de problemas. quitar: solo al editar. Devuelve cómo cerrarlo
export function abrirFormulario({ titulo, cuerpo, revisar, guardar, quitar, aceptar = 'Guardar', sinFoco = false }) {
  quitarAviso();
  const zona = el('div', { class: 'errores', role: 'alert' });
  const campos = el('div', {});
  const redibujar = () => campos.replaceChildren(...cuerpo(redibujar).filter(Boolean));
  const cerrar = () => {
    dialogo.close();
    dialogo.remove();
  };
  const alEnviar = (ev) => {
    ev.preventDefault();
    const fallas = revisar();
    if (fallas.length > 0) {
      mostrarErrores(zona, fallas);
      return;
    }
    cerrar();
    guardar();
  };
  const idTitulo = idDialogo();
  const dialogo = el('dialog', { class: 'dialogo-confirmar hoja', 'aria-labelledby': idTitulo },
    // Al corregir algo se quita el aviso anterior
    el('form', { onsubmit: alEnviar, oninput: () => zona.replaceChildren(), onchange: () => zona.replaceChildren() },
      el('h2', { id: idTitulo, ...(sinFoco && { tabindex: '-1', autofocus: '' }) }, titulo),
      campos,
      quitar && el('button', { type: 'button', class: 'boton secundario peligro quitar',
        onclick: () => {
          const impedimento = quitar.impedimento?.();
          if (impedimento) {
            mostrarErrores(zona, [impedimento]);
            return;
          }
          cerrar();
          quitar.hacer();
        } }, 'Quitar'),
      zona,
      el('div', { class: 'botones-hoja' },
        el('button', { type: 'button', class: 'boton secundario', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'submit', class: 'boton' }, aceptar))));
  dialogo.addEventListener('cancel', (e) => {
    e.preventDefault();
    cerrar();
  });
  redibujar();
  document.body.append(dialogo);
  dialogo.showModal();
  return cerrar;
}

// El botón «Quitar» de un formulario
const quitable = (lista, item, redibujar, nombre = item.nombre) => ({
  impedimento: () => impedimentoParaQuitar(b, lista, item.id),
  hacer: () => quitarConAviso(lista, item, redibujar, nombre),
});

// Quitar con "Deshacer": nada de esto está todavía en la base
function quitarConAviso(lista, item, redibujar, nombre) {
  const deshacer = quitarDe(b, lista, item.id);
  guardarBorrador();
  redibujar();
  mostrarAviso(`Quitaste «${nombre}»`, () => {
    deshacer();
    guardarBorrador();
    redibujar();
  });
}

const alGuardar = (redibujar) => {
  guardarBorrador();
  redibujar();
};

function formPersona(redibujar, persona, alCrear) {
  const f = { nombre: persona?.nombre ?? '', dia: persona?.dia ?? '', mes: persona?.mes ?? '',
    valorClase: persona?.valorClase ?? '' };
  abrirFormulario({
    titulo: persona ? 'Editar persona' : 'Nueva persona',
    cuerpo: () => [
      campo('Nombre', inputTexto(f, 'nombre', { autocomplete: 'off' })),
      el('p', { class: 'etiqueta' }, 'Cumpleaños (opcional)'),
      el('div', { class: 'grupo' },
        el('div', { class: 'campo' }, selector(f, 'dia', OPCIONES_DIA)),
        el('div', { class: 'campo' }, selector(f, 'mes', OPCIONES_MES))),
      campo('Valor habitual de clase (opcional)', inputMiles(f, 'valorClase')),
    ],
    revisar: () => revisarPersona(b, f, persona?.id),
    guardar: () => {
      const datos = { ...f, nombre: f.nombre.trim(),
        valorClase: parseMonto(f.valorClase) === null ? '' : String(parseMonto(f.valorClase)) };
      const id = persona?.id ?? uuid();
      if (persona) Object.assign(persona, datos);
      else b.personas.push({ id, ...datos });
      alGuardar(redibujar);
      alCrear?.(id);
    },
    quitar: persona && quitable('personas', persona, redibujar),
  });
}

function formCategoriaGasto(redibujar, cat) {
  const f = {
    nombre: cat?.nombre ?? '',
    cuentaId: cat?.cuentaId ?? b.cuentas[0].id,
    presupuesto: cat?.presupuesto ?? false,
    cobro: Boolean(cat?.cobroPersonaId),
    personaId: cat?.cobroPersonaId ?? '',
  };
  const radio = (redibujarCampos, valor, nombre, detalle) => el('label', { class: 'check' },
    el('input', { type: 'radio', name: 'tipo-categoria', checked: f.presupuesto === valor,
      onchange: () => { f.presupuesto = valor; redibujarCampos(); } }),
    el('span', { class: 'texto-opcion' }, el('span', {}, nombre), el('span', { class: 'suave' }, detalle)));

  abrirFormulario({
    titulo: cat ? 'Editar categoría de gasto' : 'Nueva categoría de gasto',
    cuerpo: (redibujarCampos) => [
      campo('Nombre', inputTexto(f, 'nombre', { autocomplete: 'off' })),
      campo('Cuenta habitual', selector(f, 'cuentaId', b.cuentas.map((c) => [c.id, c.nombre]))),
      el('p', { class: 'titulo-grupo' }, 'Tipo'),
      radio(redibujarCampos, true, 'Presupuesto', 'Gasto de sí o sí'),
      radio(redibujarCampos, false, 'Libre', 'Puede esperar'),
      el('label', { class: 'check' },
        el('input', { type: 'checkbox', checked: f.cobro,
          onchange: (e) => { f.cobro = e.target.checked; redibujarCampos(); } }),
        el('span', {}, 'Cobro habitual')),
      f.cobro && campo('Persona', selector(f, 'personaId',
        [['', 'Elegir'], ...b.personas.map((p) => [p.id, p.nombre])])),
      f.cobro && el('button', { type: 'button', class: 'enlace enlace-agregar',
        onclick: () => formPersona(redibujar, null, (id) => { f.personaId = id; redibujarCampos(); }) },
      '+ Agregar persona'),
      f.cobro && el('p', { class: 'suave' }, 'Parte por el total; editable en cada gasto'),
    ],
    revisar: () => revisarCategoriaGasto(b, f, cat?.id),
    guardar: () => {
      guardarCategoriaGasto(b, f, cat?.id);
      alGuardar(redibujar);
    },
    quitar: cat && quitable('gastos', cat, redibujar),
  });
}

function formCategoriaIngreso(redibujar, cat) {
  const f = { nombre: cat?.nombre ?? '' };
  abrirFormulario({
    titulo: cat ? 'Editar categoría de ingreso' : 'Nueva categoría de ingreso',
    cuerpo: () => [
      campo('Nombre', inputTexto(f, 'nombre', { autocomplete: 'off' })),
      cat?.deClases && el('p', { class: 'suave' }, 'La usan los ingresos por clases: puedes renombrarla, no quitarla.'),
    ],
    revisar: () => revisarCategoriaIngreso(b, f, cat?.id),
    guardar: () => {
      if (cat) cat.nombre = f.nombre.trim();
      else b.ingresos.push({ id: uuid(), nombre: f.nombre.trim() });
      alGuardar(redibujar);
    },
    quitar: cat && sePuedeQuitar(cat) && quitable('ingresos', cat, redibujar),
  });
}

function confirmarCategorias(alConfirmar) {
  quitarAviso();
  const r = resumenCategorias(b);
  const cerrar = () => {
    dialogo.close();
    dialogo.remove();
  };
  const grupo = (titulo, nombres) => [
    el('p', { class: 'titulo-grupo' }, titulo),
    el('p', {}, nombres.length > 0 ? nombres.join(', ') : 'Ninguna'),
  ];
  const idTitulo = idDialogo();
  const dialogo = el('dialog', { class: 'dialogo-confirmar hoja', 'aria-labelledby': idTitulo },
    el('h2', { id: idTitulo }, '¿Confirmas tus categorías?'),
    grupo('Presupuesto', r.presupuesto),
    grupo('Libre', r.libre),
    grupo(r.aLaVista.length === CUANTAS_A_LA_VISTA ? 'Seis iniciales' : 'Iniciales', r.aLaVista),
    el('div', { class: 'botones-hoja' },
      el('button', { type: 'button', class: 'boton secundario', onclick: cerrar }, 'Revisar'),
      el('button', { type: 'button', class: 'boton', onclick: () => { cerrar(); alConfirmar(); } }, 'Confirmar')));
  dialogo.addEventListener('cancel', (e) => {
    e.preventDefault();
    cerrar();
  });
  document.body.append(dialogo);
  dialogo.showModal();
}

// ---------- Paso 1: Configuración ----------

// Fila que se abre al tocarla
const filaAbrible = (nombre, alAbrir) => el('button', { type: 'button', class: 'fila-abrible', onclick: alAbrir },
  el('span', {}, nombre), chevron());

const enlaceAgregar = (texto, alTocar) =>
  el('button', { type: 'button', class: 'enlace enlace-agregar', onclick: alTocar }, texto);

const seccion = (titulo, ...hijos) =>
  el('section', { class: 'tarjeta' }, el('h2', { class: 'titulo-grupo' }, titulo), ...hijos);

// Sección a la que se puede llegar desde «Cambiar» en el plan
function seccionConId(id, titulo, ...hijos) {
  const s = seccion(titulo, ...hijos);
  s.id = `partida-${id}`;
  return s;
}

// La marca se cambia en la misma fila, sin redibujar la pantalla
function marcaEnFila(cat) {
  const botones = [[true, 'Presupuesto'], [false, 'Libre']].map(([valor, texto]) => el('button', {
    type: 'button',
    onclick: () => {
      cat.presupuesto = valor;
      guardarBorrador();
      pintar();
    },
  }, texto));
  const pintar = () => botones.forEach((boton, i) => {
    const activo = cat.presupuesto === (i === 0);
    boton.className = activo ? 'activo' : '';
    boton.setAttribute('aria-pressed', String(activo));
  });
  pintar();
  return el('div', { class: 'segmentado', role: 'group', 'aria-label': `Tipo de ${cat.nombre}` }, botones);
}

function bloqueALaVista(redibujar) {
  const todas = b.gastos.length <= CUANTAS_A_LA_VISTA;
  const llenas = marcadasALaVista(b) >= CUANTAS_A_LA_VISTA;
  return el('section', { class: 'tarjeta bloque-vista' },
    el('button', { type: 'button', class: 'fila-abrible titulo-grupo', 'aria-expanded': String(bloqueAbierto),
      onclick: () => { bloqueAbierto = !bloqueAbierto; redibujar(); } },
    el('span', {}, `A la vista al registrar (${marcadasALaVista(b)}/${requeridasALaVista(b)})`),
    chevron(bloqueAbierto)),
    bloqueAbierto && el('div', { class: 'chips chips-vista' }, b.gastos.map((cat) => el('button', {
      type: 'button',
      class: cat.aLaVista ? 'chip activo' : 'chip',
      'aria-pressed': String(cat.aLaVista),
      disabled: todas || (llenas && !cat.aLaVista),
      onclick: () => {
        alternarALaVista(b, cat.id);
        guardarBorrador();
        redibujar();
      },
    }, cat.aLaVista ? `✓ ${cat.nombre}` : cat.nombre))),
    bloqueAbierto && !todas && llenas && el('p', { class: 'suave nota-vista' }, 'Para cambiar una, desmarca otra primero.'),
  );
}

// Para recuperar los datos antes de configurar nada
function enlaceRestaurar(irA) {
  const zona = el('div', { class: 'errores', role: 'alert' });
  return el('div', { class: 'restaurar-partida' },
    ...botonRestaurar('Restaurar un respaldo', 'enlace enlace-agregar', zona, irA.restaurado),
    zona);
}

function pasoConfiguracion(redibujar, irA) {
  const falta = faltaEnConfiguracion(b);
  return [
    el('p', { class: 'suave pasos' }, 'Paso 1 de 3'),
    el('h1', {}, 'Configuración'),
    enlaceRestaurar(irA),
    seccion('Cuentas', el('p', {}, b.cuentas.map((c) => c.nombre).join(' · '))),
    seccion('Categorías de gasto',
      el('ul', { class: 'filas-partida' }, b.gastos.map((cat) => el('li', {},
        filaAbrible(cat.nombre, () => formCategoriaGasto(redibujar, cat)),
        marcaEnFila(cat)))),
      enlaceAgregar('+ Agregar categoría', () => formCategoriaGasto(redibujar))),
    bloqueALaVista(redibujar),
    seccion('Categorías de ingreso',
      el('ul', { class: 'filas-partida' }, b.ingresos.map((cat) => el('li', {},
        filaAbrible(cat.nombre, () => formCategoriaIngreso(redibujar, cat))))),
      enlaceAgregar('+ Agregar categoría', () => formCategoriaIngreso(redibujar))),
    seccion('Personas',
      el('ul', { class: 'filas-partida' }, b.personas.map((p) => el('li', {},
        filaAbrible(p.nombre, () => formPersona(redibujar, p))))),
      enlaceAgregar('+ Agregar persona', () => formPersona(redibujar))),
    el('button', { type: 'button', class: 'boton ancho', disabled: falta.length > 0,
      onclick: () => confirmarCategorias(() => irA(2)) }, 'Continuar'),
    falta.map((texto) => el('p', { class: 'suave falta', role: 'status' }, texto)),
  ];
}

// ---------- Paso 2: Estado inicial ----------

function formDeuda(redibujar, deuda) {
  const f = { personaId: deuda?.personaId ?? '', meDebe: deuda?.meDebe ?? '', leDebo: deuda?.leDebo ?? '',
    nota: deuda?.nota ?? '' };
  const nombreDe = (personaId) => b.personas.find((p) => p.id === personaId)?.nombre;
  let cerrar; // cierra este formulario (para abrir el que ya existe)

  // Una sola anotación por persona: si ya tiene, se abre para editarla
  const alElegirPersona = () => {
    const otra = deudaDe(b, f.personaId);
    if (otra && otra.id !== deuda?.id) {
      cerrar();
      formDeuda(redibujar, otra);
    }
  };

  cerrar = abrirFormulario({
    titulo: 'Deuda o cobro',
    cuerpo: (redibujarCampos) => [
      campo('Persona', selector(f, 'personaId',
        [['', 'Elegir'], ...b.personas.map((p) => [p.id, p.nombre])], alElegirPersona)),
      el('button', { type: 'button', class: 'enlace enlace-agregar',
        onclick: () => formPersona(redibujar, null, (id) => { f.personaId = id; redibujarCampos(); }) },
      '+ Agregar persona'),
      campo('Me debe', inputMiles(f, 'meDebe')),
      campo('Le debo', inputMiles(f, 'leDebo')),
      campo('Nota (opcional)', inputTexto(f, 'nota', { autocomplete: 'off' })),
    ],
    revisar: () => revisarDeuda(b, f, deuda?.id),
    guardar: () => {
      guardarDeuda(b, f, deuda?.id);
      alGuardar(redibujar);
    },
    quitar: deuda && quitable('deudas', deuda, redibujar, `Deuda o cobro de ${nombreDe(deuda.personaId)}`),
  });
}

const TEXTOS_POR_VENIR = {
  porPagar: { nuevo: 'Nuevo por pagar', editar: 'Editar por pagar', categoria: 'Categoría de gasto', fecha: 'Vence (opcional)' },
  porRecibir: { nuevo: 'Nuevo por recibir', editar: 'Editar por recibir', categoria: 'Categoría de ingreso', fecha: 'Fecha (opcional)' },
};

function formPorVenir(redibujar, lista, item) {
  const textos = TEXTOS_POR_VENIR[lista];
  const f = { monto: item?.monto ?? '', nombre: item?.nombre ?? '', categoriaId: item?.categoriaId ?? '',
    vence: item?.vence ?? '', repite: item?.repite ?? false };

  abrirFormulario({
    titulo: item ? textos.editar : textos.nuevo,
    cuerpo: () => {
      // «Repetir cada mes» necesita fecha: se activa y apaga sin redibujar, para no interrumpir la escritura
      const repetir = el('input', { type: 'checkbox', checked: f.repite, disabled: !f.vence,
        onchange: (e) => { f.repite = e.target.checked; } });
      const alCambiarFecha = (e) => {
        f.vence = e.target.value;
        repetir.disabled = !f.vence;
        if (!f.vence) {
          f.repite = false;
          repetir.checked = false;
        }
      };
      return [
        campo('Monto', inputMiles(f, 'monto')),
        campo('Nombre', inputTexto(f, 'nombre', { autocomplete: 'off' })),
        campo(textos.categoria, selector(f, 'categoriaId',
          [['', 'Elegir'], ...categoriasPara(b, lista).map((c) => [c.id, c.nombre])])),
        campo(textos.fecha, el('input', { type: 'date', value: f.vence, oninput: alCambiarFecha, onchange: alCambiarFecha })),
        el('label', { class: 'check' }, repetir, el('span', { class: 'texto-opcion' },
          el('span', {}, 'Repetir cada mes'), el('span', { class: 'suave' }, 'Requiere una fecha'))),
      ];
    },
    revisar: () => revisarPorVenir(b, lista, f),
    guardar: () => {
      guardarPorVenir(b, lista, f, item?.id);
      alGuardar(redibujar);
    },
    quitar: item && quitable(lista, item, redibujar),
  });
}

// Fila de dos líneas que se abre al tocarla
const filaDetalle = (titulo, detalle, alAbrir) => el('li', {},
  el('button', { type: 'button', class: 'fila-abrible', onclick: alAbrir },
    el('span', { class: 'texto-opcion' }, el('span', {}, titulo), el('span', { class: 'suave' }, detalle)),
    chevron()));

const pesos = (texto) => clp(parseMonto(texto));

function seccionPorVenir(redibujar, lista, titulo, agregar) {
  return seccionConId(lista === 'porPagar' ? 'por-pagar' : 'por-recibir', titulo,
    el('ul', { class: 'filas-partida' }, b[lista].map((x) => filaDetalle(
      `${x.nombre} · ${pesos(x.monto)}`,
      x.vence ? [`${lista === 'porPagar' ? 'Vence ' : ''}${fechaCorta(x.vence)}`, x.repite && 'Cada mes'].filter(Boolean).join(' · ') : 'Sin fecha',
      () => formPorVenir(redibujar, lista, x)))),
    enlaceAgregar(agregar, () => formPorVenir(redibujar, lista)));
}

function pasoEstadoInicial(redibujar, irA) {
  const aviso = el('p', { class: 'errores aviso-campo', role: 'alert' }, `El ahorro no puede superar el saldo de ${cuentaAhorro(b).nombre}.`);
  const falta = el('div', { role: 'status' });
  const continuar = el('button', { type: 'button', class: 'boton', onclick: () => irA(3) },
    b.volverAlPlan ? 'Volver al plan' : 'Continuar');
  // Se actualiza sin redibujar la pantalla, para no perder el foco mientras se escribe
  const actualizar = () => {
    aviso.hidden = !ahorroExcede(b);
    continuar.disabled = !puedeContinuarEstadoInicial(b);
    falta.replaceChildren(...faltaEnEstadoInicial(b).map((texto) => el('p', { class: 'suave falta' }, texto)));
  };
  const filaSaldo = (etiqueta, obj, clave) => el('label', { class: 'fila-saldo' },
    el('span', {}, etiqueta),
    inputMiles(obj, clave, () => {
      b.fechaSaldos = hoy();
      guardarBorrador();
      actualizar();
    }));
  actualizar();

  const deudas = b.deudas.map((d) => filaDetalle(
    b.personas.find((p) => p.id === d.personaId).nombre,
    [d.meDebe && `Me debe · ${pesos(d.meDebe)}`, d.leDebo && `Le debo · ${pesos(d.leDebo)}`].filter(Boolean).join(' — '),
    () => formDeuda(redibujar, d)));

  return [
    el('p', { class: 'suave pasos' }, 'Paso 2 de 3'),
    el('h1', {}, 'Estado inicial'),
    seccionConId('saldos', 'Saldos de hoy', ...b.cuentas.map((c) => filaSaldo(c.nombre, b.saldos, c.id))),
    seccionConId('ahorro', 'Ahorro acumulado', filaSaldo(`En ${cuentaAhorro(b).nombre}, incluido en su saldo`, b, 'ahorro'), aviso),
    seccionConId('deudas', 'Deudas y cobros',
      el('p', { class: 'suave nota-seccion' }, 'No los repitas más abajo'),
      el('ul', { class: 'filas-partida' }, deudas),
      enlaceAgregar('+ Agregar deuda o cobro', () => formDeuda(redibujar))),
    seccionPorVenir(redibujar, 'porPagar', 'Por pagar', '+ Agregar pago'),
    seccionPorVenir(redibujar, 'porRecibir', 'Por recibir', '+ Agregar ingreso'),
    el('div', { class: 'botones-hoja' },
      el('button', { type: 'button', class: 'boton secundario', onclick: () => irA(1) }, 'Atrás'),
      continuar),
    falta,
  ];
}

// ---------- Paso 3: Plan inicial ----------

const linea = (texto, monto, clase) => el('p', { class: clase ? `linea-plan ${clase}` : 'linea-plan' },
  el('span', {}, texto), monto !== undefined && el('span', { class: 'monto-linea' }, monto));

const notaCuenta = (texto) => el('p', { class: 'suave nota-seccion' }, texto);

// Lo que se debe y lo que deben, compensado por persona (positivo: te deben)
const netosPorPersona = (b) => b.deudas.map((d) => {
  const meDebe = montoValido(d.meDebe) ?? 0;
  const leDebo = montoValido(d.leDebo) ?? 0;
  return { nombre: b.personas.find((p) => p.id === d.personaId)?.nombre ?? '', meDebe, leDebo, neto: meDebe - leDebo };
});

function pasoPlan(redibujar, irA) {
  const hoyF = hoy();
  // «Cambiar» lleva a esa parte del paso 2, que entonces ofrece «Volver al plan»
  const cambiar = (parte, texto = 'Cambiar ›', que = parte) => el('button', {
    type: 'button', class: 'enlace enlace-agregar', 'aria-label': `Cambiar ${que.replace('-', ' ')}`,
    onclick: () => {
      b.volverAlPlan = true;
      irA(2);
      document.getElementById(`partida-${parte}`)?.scrollIntoView();
    } }, texto);
  const cuando = (fecha) => (fecha ? fechaCorta(fecha, hoyF) : 'Sin fecha');
  const filas = (lista) => lista.map((x) => linea(`${x.nombre} · ${cuando(x.fecha)}`, clp(x.monto)));
  // Lo que cae después del cierre va en la misma lista, apagado y marcado
  const filasDespues = (lista) => lista.map((x) => linea(`${x.nombre} · ${cuando(x.fecha)} · no cuenta`,
    clp(x.monto), 'no-cuenta'));
  const alPie = (...enlaces) => el('div', { class: 'pie-detalle' }, ...enlaces);

  const cuenta = el('section', { class: 'tarjeta cuenta-plan' });
  const libres = el('section', { class: 'tarjeta' });
  const falta = el('div', { role: 'status' });
  const aprobar = el('button', { type: 'button', class: 'boton' }, 'Aprobar plan');
  const zonaErrores = el('div', { class: 'errores', role: 'alert' });

  // Una fila de la cuenta: se abre para ver de dónde sale la cifra y cambiarla
  const filaCuenta = (clave, texto, monto, detalle, alTocar) => {
    const abierta = abiertas.has(clave);
    return [
      el('button', { type: 'button', class: 'fila-cuenta', 'data-fila': clave, 'aria-expanded': String(abierta),
        onclick: () => alTocar(clave) },
      el('span', {}, texto), el('span', { class: 'monto-linea' }, monto),
      chevron(abierta)),
      abierta && el('div', { class: 'detalle-cuenta' }, ...detalle().flat(Infinity).filter(Boolean)),
    ];
  };

  // Lo que depende de lo escrito se vuelve a dibujar sin tocar los campos, para no perder el foco
  const actualizar = () => {
    const plan = calcularPlan(b, hoyF);
    const { pagar, recibir } = plan;
    const conSaldos = plan.cierreSirve && puedeContinuarEstadoInicial(b);
    const cifra = (n) => (conSaldos ? clp(n) : '—');
    const resta = (n) => (conSaldos && n > 0 ? `− ${clp(n)}` : cifra(n));
    const personas = netosPorPersona(b);
    const alTocar = (clave) => {
      const estaba = abiertas.has(clave);
      abiertas.clear();
      if (!estaba) abiertas.add(clave);
      actualizar();
      cuenta.querySelector(`[data-fila="${clave}"]`)?.focus();
    };
    const fila = (clave, texto, monto, detalle) => filaCuenta(clave, texto, monto, detalle, alTocar);

    const detalleDeudas = () => [
      personas.filter((p) => p.neto < 0).map((p) => [
        linea(p.nombre, clp(-p.neto)),
        p.meDebe > 0 && notaCuenta(`Le debes ${clp(p.leDebo)} − te debe ${clp(p.meDebe)}`),
      ]),
      alPie(cambiar('deudas')),
    ];
    const teDeben = personas.filter((p) => p.neto > 0 || (p.neto === 0 && p.meDebe > 0));
    const detallePorRecibir = () => [
      teDeben.map((p) => [
        linea(`${p.nombre} te debe`, clp(p.neto)),
        p.leDebo > 0 && notaCuenta(`${clp(p.meDebe)} − ${clp(p.leDebo)} que le debes`),
      ]),
      filas(recibir.hasta),
      teDeben.length === 0 && recibir.hasta.length === 0 && notaCuenta('Nada anotado hasta el cierre'),
      filasDespues(recibir.despues),
      alPie(cambiar('deudas', 'Cambiar deudas ›'), cambiar('por-recibir', 'Cambiar ingresos ›', 'ingresos')),
    ];

    cuenta.replaceChildren(...[
      b.fechaSaldos && b.fechaSaldos !== hoyF && el('p', { class: 'aviso-saldos' },
        `Anotaste los saldos el ${fechaCorta(b.fechaSaldos, hoyF)}. Revisa que sigan iguales.`),
      fila('saldos', 'Saldos', cifra(plan.S),
        () => [b.cuentas.map((c) => linea(c.nombre, pesos(b.saldos[c.id]))), alPie(cambiar('saldos'))]),
      fila('ahorro', 'Ahorro acumulado', resta(plan.A),
        () => [notaCuenta(`Incluido en el saldo de ${cuentaAhorro(b).nombre}`), alPie(cambiar('ahorro'))]),
      fila('anotados', 'Gastos anotados', resta(plan.G - plan.T), () => [
        plan.cierreSirve && [
          pagar.hasta.length === 0 && notaCuenta('Nada anotado hasta el cierre'),
          filas(pagar.hasta.filter((x) => !x.enPresupuesto)),
          // Se restan más abajo, dentro del presupuesto
          pagar.hasta.filter((x) => x.enPresupuesto).map((x) =>
            linea(`${x.nombre} · ${cuando(x.fecha)} · en presupuesto`, clp(x.monto), 'no-cuenta')),
          filasDespues(pagar.despues),
        ],
        alPie(cambiar('por-pagar')),
      ]),
      // Solo si, compensando por persona, se debe algo
      conSaldos && plan.debo > 0 && fila('deudas', 'Deudas por pagar', resta(plan.debo), detalleDeudas),
      el('p', { class: 'total-repartir' }, el('span', {}, 'Para repartir'),
        el('span', { class: 'monto-linea' }, cifra(plan.paraRepartir))),
      el('p', { class: 'suave' }, 'Es lo que puedes repartir entre el presupuesto, el ahorro del mes y lo libre.'),
      fila('recibir', 'Con lo por recibir', cifra(plan.conRecibir), detallePorRecibir),
    ].flat(Infinity).filter(Boolean));

    const incluido = plan.cierreSirve ? plan.T : 0;
    ayudaPresupuesto.textContent = incluido > 0
      ? `Sí o sí. Incluye ${clp(incluido)} anotado` : 'Lo que gastarás sí o sí';

    const numero = (n) => (n === null ? '—' : clp(n));
    const escrito = parseMonto(b.presupuesto);
    libres.replaceChildren(...[
      incluido > 0 && escrito !== null && escrito < incluido && el('p', { class: 'aviso-negativo' },
        `El presupuesto no cubre lo anotado: ${clp(incluido - escrito)} salen de lo libre.`),
      linea('Libre hoy', numero(plan.libre), 'cifra-libre'),
      plan.libre !== null && plan.libre < 0 && el('p', { class: 'aviso-negativo' },
        'Mientras sea negativo, lo que no cubra el presupuesto recibirá “no”.'),
      linea('Libre estimado', numero(plan.libreEstimado), 'cifra-libre'),
      notaCuenta('El estimado suma lo por recibir'),
    ].filter(Boolean));

    const pendiente = faltaEnPlan(b, hoyF);
    aprobar.disabled = pendiente.length > 0;
    falta.replaceChildren(...pendiente.map((texto) => el('p', { class: 'suave falta' }, texto)));
  };

  const cambiarCierre = (e) => {
    b.cierre = e.target.value;
    guardarBorrador();
    actualizar();
  };
  const ayudaPresupuesto = el('span', { class: 'suave' });
  const filaMonto = (titulo, ayuda, clave) => el('label', { class: 'fila-saldo monto-plan-inicial' },
    el('span', { class: 'texto-opcion' }, el('span', {}, titulo),
      typeof ayuda === 'string' ? el('span', { class: 'suave' }, ayuda) : ayuda),
    inputMiles(b, clave, () => { guardarBorrador(); actualizar(); }));

  aprobar.addEventListener('click', async () => {
    quitarAviso();
    zonaErrores.replaceChildren();
    aprobar.disabled = true; // evita guardar dos veces
    const fechaAprobacion = hoy();
    const cierre = cierreDe(b, fechaAprobacion);
    try {
      await guardarPartida(b, fechaAprobacion);
    } catch (e) {
      mostrarErrores(zonaErrores, e.errores ?? [e.message]);
      actualizar();
      return;
    }
    borrarBorrador();
    irA.listo(cierre, fechaAprobacion);
  });
  actualizar();

  return [
    el('p', { class: 'suave pasos' }, 'Paso 3 de 3'),
    el('h1', { class: 'titulo-plan' }, 'Plan inicial'),
    el('section', { class: 'tarjeta compacta-plan' }, el('label', { class: 'fila-saldo fila-cierre' },
      el('span', {}, 'Próximo cierre'), el('input', { type: 'date',
        value: cierreDe(b, hoyF), oninput: cambiarCierre, onchange: cambiarCierre }))),
    cuenta,
    el('section', { class: 'tarjeta compacta-plan' },
      filaMonto('Presupuesto', ayudaPresupuesto, 'presupuesto'),
      filaMonto('Ahorro del mes', 'Lo que quieres guardar', 'meta')),
    libres,
    el('div', { class: 'botones-hoja' },
      el('button', { type: 'button', class: 'boton secundario', onclick: () => irA(2) }, 'Atrás'),
      aprobar),
    falta,
    zonaErrores,
  ];
}

const pantallaListo = (cierre, fechaAprobacion) => el('section', { class: 'tarjeta pantalla-listo' },
  el('h1', {}, 'Listo'),
  el('p', {}, 'Tu plan quedó aprobado.'),
  el('p', {}, `Próximo cierre: ${fechaCorta(cierre, fechaAprobacion)}`),
  el('button', { type: 'button', class: 'boton', onclick: () => { location.hash = '#/inicio'; } }, 'Ir a Inicio'));

const PASOS = { 1: pasoConfiguracion, 2: pasoEstadoInicial, 3: pasoPlan };

// ---------- Pantalla ----------

function dibujar(c) {
  const redibujar = () => dibujar(c);
  const irA = (n) => {
    quitarAviso();
    b.paso = n;
    if (n === 3) b.volverAlPlan = false;
    guardarBorrador();
    redibujar();
    window.scrollTo(0, 0);
  };
  irA.listo = (cierre, fechaAprobacion) => {
    b = null;
    c.replaceChildren(pantallaListo(cierre, fechaAprobacion));
    window.scrollTo(0, 0);
  };
  // Con un respaldo restaurado, el borrador de la partida ya no sirve
  irA.restaurado = (fecha) => {
    borrarBorrador();
    b = null;
    pantallaRestaurado(c, fecha);
  };
  c.replaceChildren(...PASOS[b.paso](redibujar, irA).flat(Infinity).filter(Boolean));
}

export function renderPrimerUso(c) {
  if (!b) b = leerBorrador() ?? borradorInicial();
  dibujar(c);
}
