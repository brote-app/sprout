// Libro de cuentas con UNA persona: qué deudas hay en cada sentido y qué cubrió cada compensación o saldado.
// Funciones puras, sin pantalla ni base de datos. No guarda resultados: se recalcula desde cero, así
// corregir o borrar algo recalcula solas las compensaciones posteriores.
//
import { efectoEnPersona, cifrasPeriodo } from './calc.js';
import { fechaPartida, DESDE_LA_PARTIDA, textoAnteriorAPartida } from './clases.js';

// deuda:   { tipo: 'deuda', id, sentido: 'me_debe' | 'le_debo', monto, fecha, orden,
//            inicial?, compensa?, clase? }
//   compensa: al aparecer compensa sola (gasto mío que pagó la persona, o clase sin «Ya me pagó»)
// saldado: { tipo: 'saldado', id, monto, direccion: 'me_pago' | 'le_pague' | null, fecha, orden }
//   monto es el neto que se movió; 0 (sin dirección) si las dos deudas eran iguales

const OPUESTO = { me_debe: 'le_debo', le_debo: 'me_debe' };
const LADO_QUE_PAGA = { me_pago: 'me_debe', le_pague: 'le_debo' };

// Qué deuda es más antigua: lo inicial primero; después por fecha y, en el mismo día, por orden de registro
export const porAntiguedad = (a, b) => Number(Boolean(b.inicial)) - Number(Boolean(a.inicial)) ||
  (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0) || a.orden - b.orden;

// En qué secuencia se calcula: como se fue registrando. Así, anotar después algo olvidado
// no cambia lo que un saldado anterior ya cubrió
export const porRegistro = (a, b) => Number(Boolean(b.inicial)) - Number(Boolean(a.inicial)) || a.orden - b.orden ||
  (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);

// La secuencia de cálculo. Es la de registro, salvo que un saldado respeta su fecha: las compensaciones
// automáticas con fecha posterior a él se calculan después. Nunca pasa por delante de un saldado anterior,
// así que lo que ese cubrió no cambia
export function secuencia(eventos) {
  let lista = [];
  for (const ev of [...eventos].sort(porRegistro)) {
    if (ev.tipo !== 'saldado') {
      lista.push(ev);
      continue;
    }
    const corte = lista.findLastIndex((x) => x.tipo === 'saldado') + 1;
    const despues = (x) => Boolean(x.compensa) && x.fecha > ev.fecha;
    const cola = lista.slice(corte);
    lista = [...lista.slice(0, corte), ...cola.filter((x) => !despues(x)), ev, ...cola.filter(despues)];
  }
  return lista;
}

const total = (lista) => lista.reduce((s, x) => s + x.pendiente, 0);
const todas = () => true;
// Las deudas que puede cubrir un saldado con esa fecha
const hasta = (fecha) => (d) => d.inicial || d.fecha <= fecha;

// Lo guardado en la app, como las deudas y saldados de una persona. partida: fecha del primer plan
export function eventosDePersona(datos, personaId, partida) {
  const persona = datos.personas.find((p) => p.id === personaId);
  const eventos = [];
  const deuda = (id, sentido, monto, fecha, orden, extra = {}) => {
    if (monto > 0) eventos.push({ tipo: 'deuda', id, sentido, monto, fecha, orden: orden ?? 0, ...extra });
  };

  // Lo de la partida: por separado si se anotó así; si no, solo el neto
  const separados = persona.me_debe_inicial !== undefined || persona.le_debo_inicial !== undefined;
  const inicial = { inicial: true };
  deuda(`inicial-me-${personaId}`, 'me_debe',
    separados ? persona.me_debe_inicial ?? 0 : persona.saldo_inicial, partida, 0, inicial);
  deuda(`inicial-le-${personaId}`, 'le_debo',
    separados ? persona.le_debo_inicial ?? 0 : -persona.saldo_inicial, partida, 0, inicial);

  for (const m of datos.movimientos) {
    if (m.tipo === 'pago_persona') {
      if (m.persona_id === personaId) {
        eventos.push({ tipo: 'saldado', id: m.id, monto: m.monto, direccion: m.direccion ?? null,
          fecha: m.fecha, orden: m.orden ?? 0 });
      }
      continue;
    }
    const efecto = efectoEnPersona(m, personaId);
    // Compensa solo lo que la persona pagó por mí; lo que me debe por un gasto mío queda hasta saldar
    if (efecto < 0) deuda(m.id, 'le_debo', -efecto, m.fecha, m.orden, { compensa: true });
    else deuda(m.id, 'me_debe', efecto, m.fecha, m.orden);
  }

  for (const c of datos.clases ?? []) {
    if (c.persona_id === personaId && !c.ya_me_pago) {
      deuda(c.id, 'me_debe', c.monto ?? 0, c.fecha, c.orden, { compensa: true, clase: true });
    }
  }
  return eventos;
}

export const armarLibro = (eventos) => calcular(secuencia(eventos));

// Para mostrar: null si lo guardado no calza (un saldado sin deuda que cubrir). La base no deja guardar algo así;
// solo puede venir de datos del sistema anterior, y las pantallas no deben caerse por eso
export function libroSiCalza(eventos) {
  try {
    return armarLibro(eventos);
  } catch (e) {
    if (e instanceof ErrorSaldado) return null;
    throw e;
  }
}

function calcular(enSecuencia) {
  const deudas = new Map(); // id → { ...deuda, pendiente }
  const abiertas = { me_debe: [], le_debo: [] }; // de la más antigua a la más nueva
  const aplicaciones = []; // { deudaId, monto, via: 'compensacion' | 'pago', fecha, origen: { tipo, id } }

  const cubrir = (lado, monto, via, fecha, origen, entra = todas) => {
    let resta = monto;
    for (const d of abiertas[lado].filter(entra)) {
      if (resta === 0) break;
      const parte = Math.min(d.pendiente, resta);
      if (parte === 0) continue;
      d.pendiente -= parte;
      resta -= parte;
      aplicaciones.push({ deudaId: d.id, monto: parte, via, fecha, origen });
    }
    abiertas[lado] = abiertas[lado].filter((d) => d.pendiente > 0);
  };

  for (const ev of enSecuencia) {
    if (ev.tipo === 'deuda') {
      const nueva = { ...ev, pendiente: ev.monto };
      deudas.set(ev.id, nueva);
      if (ev.compensa) {
        // min(m, max(neto a favor del otro lado, 0)), con los saldos previos
        const otro = OPUESTO[ev.sentido];
        const parte = Math.min(ev.monto, Math.max(total(abiertas[otro]) - total(abiertas[ev.sentido]), 0));
        if (parte > 0) {
          const origen = { tipo: 'automatica', id: ev.id };
          cubrir(otro, parte, 'compensacion', ev.fecha, origen);
          nueva.pendiente -= parte;
          aplicaciones.push({ deudaId: ev.id, monto: parte, via: 'compensacion', fecha: ev.fecha, origen });
        }
      }
      if (nueva.pendiente > 0) {
        abiertas[ev.sentido].push(nueva);
        abiertas[ev.sentido].sort(porAntiguedad);
      }
      continue;
    }

    const origen = { tipo: 'saldado', id: ev.id };
    const entra = hasta(ev.fecha);
    const mutuo = Math.min(total(abiertas.me_debe.filter(entra)), total(abiertas.le_debo.filter(entra)));
    cubrir('me_debe', mutuo, 'compensacion', ev.fecha, origen, entra);
    cubrir('le_debo', mutuo, 'compensacion', ev.fecha, origen, entra);
    if (ev.monto === 0) {
      if (mutuo === 0) throw new ErrorSaldado(ev.id, 0);
      continue;
    }
    const lado = LADO_QUE_PAGA[ev.direccion];
    const pendiente = total(abiertas[lado]?.filter(entra) ?? []);
    if (ev.monto > pendiente) throw new ErrorSaldado(ev.id, pendiente);
    cubrir(lado, ev.monto, 'pago', ev.fecha, origen, entra);
  }

  const meDebe = total(abiertas.me_debe);
  const leDebo = total(abiertas.le_debo);
  return { deudas, aplicaciones, meDebe, leDebo, neto: meDebe - leDebo };
}

export class ErrorSaldado extends Error {
  constructor(saldadoId, pendiente) {
    super(`El saldado supera lo pendiente (${pendiente})`);
    this.saldadoId = saldadoId;
    this.pendiente = pendiente;
  }
}

// Lo que se propone al saldar en una fecha: solo entran las deudas hasta ese día
export function propuestaSaldado(eventos, fecha) {
  // Lo que habría abierto justo donde quedaría un saldado nuevo con esa fecha
  const nuevo = { tipo: 'saldado', id: '(nuevo)', fecha, orden: Infinity };
  const todo = secuencia([...eventos, nuevo]);
  const previo = calcular(todo.slice(0, todo.findIndex((x) => x.id === nuevo.id)));
  const abiertas = [...previo.deudas.values()].filter(hasta(fecha));
  const [meDebe, leDebo] = ['me_debe', 'le_debo'].map((l) => total(abiertas.filter((d) => d.sentido === l)));
  const neto = meDebe - leDebo;
  return {
    meDebe, leDebo,
    compensan: Math.min(meDebe, leDebo),
    monto: Math.abs(neto),
    direccion: neto > 0 ? 'me_pago' : neto < 0 ? 'le_pague' : null,
  };
}

export const ultimoSaldado = (eventos) =>
  eventos.filter((e) => e.tipo === 'saldado').sort(porRegistro).at(-1) ?? null;

// Por qué no se puede usar esa fecha en un saldado nuevo (null: se puede)
export function errorFechaSaldado(eventos, fecha, { partida, hoy }) {
  if (fecha > hoy) return 'futura';
  if (partida && fecha < partida) return 'antes_de_la_partida';
  const previo = ultimoSaldado(eventos);
  if (previo && fecha < previo.fecha) return 'antes_del_saldado_previo';
  return null;
}

// Qué saldados hay que deshacer antes de corregir o borrar una deuda (o clase).
// Del más nuevo al más antiguo, que es el orden en que se pueden deshacer.
export function saldadosQueBloquean(eventos, deudaId) {
  const libro = armarLibro(eventos);
  const deuda = libro.deudas.get(deudaId);
  if (!deuda) return [];
  const enSecuencia = secuencia(eventos);
  const posicion = new Map(enSecuencia.map((e, i) => [e.id, i]));
  const saldados = enSecuencia.filter((e) => e.tipo === 'saldado');
  const usan = new Set(libro.aplicaciones
    .filter((a) => a.deudaId === deudaId && a.origen.tipo === 'saldado').map((a) => a.origen.id));
  const huboAutomatica = libro.aplicaciones.some((a) =>
    a.origen.tipo === 'automatica' && (a.origen.id === deudaId || a.deudaId === deudaId));
  // Con compensación automática: bloquean todos los saldados posteriores a la deuda.
  // Pagada al saldar: el primero que la usó y todos los que vinieron después
  const primero = saldados.findIndex((s) => usan.has(s.id) ||
    (huboAutomatica && posicion.get(deudaId) < posicion.get(s.id)));
  return primero < 0 ? [] : saldados.slice(primero).reverse();
}

// Estado de pago de una clase y lo que de ella cuenta como ingreso de «Clases y tutorías»
export function estadoClase(libro, claseId) {
  const d = libro.deudas.get(claseId);
  if (!d) return null;
  const ingresos = libro.aplicaciones.filter((a) => a.deudaId === claseId);
  return {
    estado: d.pendiente === 0 ? 'pagada' : d.pendiente === d.monto ? 'pendiente' : 'parcial',
    falta: d.pendiente,
    compensacion: ingresos.some((a) => a.via === 'compensacion'),
    ingresos,
  };
}

export const ingresosDeClases = (libro) =>
  libro.aplicaciones.filter((a) => libro.deudas.get(a.deudaId).clase);

// ---------- Qué cambios se permiten ----------

const sinReventar = (eventos) => {
  try {
    return armarLibro(eventos);
  } catch (e) {
    if (e instanceof ErrorSaldado) return e;
    throw e;
  }
};

const firma = (d) => JSON.stringify([d.sentido, d.monto, d.fecha, Boolean(d.compensa)]);

// Lo que cubrió un saldado, para comparar antes y después
const cubierto = (libro, saldadoId) => JSON.stringify(libro.aplicaciones
  .filter((a) => a.origen.tipo === 'saldado' && a.origen.id === saldadoId)
  .map((a) => [a.deudaId, a.monto, a.via]));

const compensa = (libro, deudaId) => libro.aplicaciones
  .some((a) => a.origen.tipo === 'automatica' && a.origen.id === deudaId);

// Problemas de pasar de «antes» a «despues» (listas de personas, movimientos, clases y periodos).
// Cada uno: { tipo, personaId, saldados?, pendiente? }. Sin plan aprobado no se revisa nada
export function revisarCambios(antes, despues, hoy = null) {
  const partida = fechaPartida(despues);
  if (partida === null) return [];
  const problemas = [];

  // Una clase nueva o corregida no puede ser anterior a la partida
  const clasesAntes = new Map((antes.clases ?? []).map((c) => [c.id, c]));
  for (const c of despues.clases ?? []) {
    if (JSON.stringify(clasesAntes.get(c.id)) !== JSON.stringify(c) && c.fecha < partida) {
      problemas.push({ tipo: 'clase_antes_de_la_partida', personaId: c.persona_id, partida });
    }
  }

  // Tampoco un gasto, ingreso o traspaso nuevo o corregido. Los ajustes de cuadre no entran en esta regla.
  // Se avisa una sola vez, aunque sean varios
  const movimientosAntes = new Map(antes.movimientos.map((m) => [m.id, m]));
  if (despues.movimientos.some((m) => DESDE_LA_PARTIDA.includes(m.tipo) && m.fecha < partida &&
      JSON.stringify(movimientosAntes.get(m.id)) !== JSON.stringify(m))) {
    problemas.push({ tipo: 'movimiento_antes_de_la_partida', partida });
  }

  const existian = new Set([...antes.movimientos, ...(antes.clases ?? [])].map((r) => r.id));
  const eventosDe = (datos, id) =>
    (datos.personas.some((p) => p.id === id) ? eventosDePersona(datos, id, fechaPartida(datos) ?? partida) : []);
  const guardado = (datos, id) => datos.movimientos.find((m) => m.id === id);

  for (const { id: personaId } of despues.personas) {
    const e0 = eventosDe(antes, personaId);
    const e1 = eventosDe(despues, personaId);
    if (JSON.stringify(e0) === JSON.stringify(e1)) {
      // Un saldado no se edita, tampoco su cuenta
      const cambiaCuenta = e1.some((x) => x.tipo === 'saldado' &&
        guardado(antes, x.id)?.cuenta_id !== guardado(despues, x.id)?.cuenta_id);
      if (cambiaCuenta) problemas.push({ tipo: 'saldado_editado', personaId });
      continue;
    }
    const libro0 = sinReventar(e0);
    // Datos que ya venían incoherentes: no se bloquea el arreglo
    if (libro0 instanceof ErrorSaldado) continue;

    const en0 = new Map(e0.map((x) => [x.id, x]));
    const en1 = new Map(e1.map((x) => [x.id, x]));
    const saldados0 = e0.filter((x) => x.tipo === 'saldado');
    const quedan = saldados0.filter((s) => en1.has(s.id));
    const quitados = saldados0.filter((s) => !en1.has(s.id));

    // Solo se puede deshacer el último saldado con cada persona
    const posteriores = quedan.filter((s) => quitados.some((q) => porRegistro(s, q) > 0));
    if (posteriores.length > 0) {
      problemas.push({ tipo: 'no_es_el_ultimo', personaId, saldados: [...posteriores].sort(porRegistro).reverse() });
      continue;
    }
    if (quedan.some((s) => ['monto', 'direccion', 'fecha'].some((k) => s[k] !== en1.get(s.id)[k]) ||
        guardado(antes, s.id)?.cuenta_id !== guardado(despues, s.id)?.cuenta_id)) {
      problemas.push({ tipo: 'saldado_editado', personaId });
      continue;
    }

    // Un saldado nuevo no puede ser anterior a la partida ni al saldado previo
    let malaFecha = null;
    for (const s of e1.filter((x) => x.tipo === 'saldado' && !en0.has(x.id))) {
      const previos = e1.filter((x) => x.tipo === 'saldado' && x.id !== s.id && porRegistro(x, s) < 0);
      malaFecha ??= errorFechaSaldado(previos, s.fecha, { partida, hoy: hoy ?? s.fecha });
    }
    if (malaFecha) {
      problemas.push({ tipo: malaFecha, personaId });
      continue;
    }

    const libro1 = sinReventar(e1);
    const bloquean = new Map();
    const anotar = (lista) => {
      for (const s of lista) if (en1.has(s.id)) bloquean.set(s.id, s);
    };
    // Corregir o borrar una deuda que un saldado usó, o que compensó antes de un saldado
    for (const x of e0.filter((x) => x.tipo === 'deuda')) {
      const y = en1.get(x.id);
      if (!y || firma(x) !== firma(y)) anotar(saldadosQueBloquean(e0, x.id));
    }
    // Un registro que ya existía y ahora debe algo distinto (p. ej. se desmarca «Ya me pagó»)
    for (const y of e1.filter((x) => x.tipo === 'deuda' && x.compensa)) {
      const x = en0.get(y.id);
      const yaExistia = existian.has(y.id);
      if (!yaExistia || (x && firma(x) === firma(y))) continue;
      if (!x || libro1 instanceof ErrorSaldado || compensa(libro1, y.id)) {
        const orden = secuencia(e1).map((e) => e.id);
        anotar(quedan.filter((s) => orden.indexOf(s.id) > orden.indexOf(y.id)));
      }
    }
    if (bloquean.size === 0 && !(libro1 instanceof ErrorSaldado)) {
      // Red de seguridad: lo que cubrió cada saldado no puede cambiar
      const primero = [...quedan].sort(porRegistro).find((s) => cubierto(libro0, s.id) !== cubierto(libro1, s.id));
      if (primero) anotar(quedan.filter((s) => porRegistro(s, primero) >= 0));
    }

    if (bloquean.size > 0) {
      problemas.push({ tipo: 'primero_deshacer', personaId, saldados: [...bloquean.values()].sort(porRegistro).reverse() });
    } else if (libro1 instanceof ErrorSaldado) {
      const falla = en1.get(libro1.saldadoId);
      problemas.push(en0.has(falla.id)
        ? { tipo: 'primero_deshacer', personaId, saldados: quedan.filter((s) => porRegistro(s, falla) >= 0).reverse() }
        : { tipo: 'excede', personaId, pendiente: libro1.pendiente });
    }
  }
  return problemas;
}

const fechaEscrita = (f) => {
  const [a, m, d] = f.split('-').map(Number);
  return `${d}/${m}/${a}`;
};

export function textoDeProblema(datos, p) {
  const nombre = datos.personas.find((x) => x.id === p.personaId)?.nombre ?? 'esa persona';
  const lista = () => p.saldados.map((s) => fechaEscrita(s.fecha)).join(', ');
  const textos = {
    primero_deshacer: () => (p.saldados.length === 1
      ? `Primero deshaz el saldado del ${lista()} con ${nombre}, desde su ficha.`
      : `Primero deshaz estos saldados con ${nombre} desde su ficha, en este orden: ${lista()}.`),
    no_es_el_ultimo: () => `Solo se puede deshacer el último saldado con ${nombre}. Antes deshaz: ${lista()}.`,
    saldado_editado: () => `Un saldado no se edita: deshazlo desde la ficha de ${nombre} y anótalo de nuevo.`,
    excede: () => (p.pendiente === 0
      ? `Con ${nombre} no hay nada pendiente que saldar así hasta esa fecha.`
      : `Hasta esa fecha, lo pendiente con ${nombre} es $${p.pendiente.toLocaleString('es-CL')}: el monto no puede ser mayor.`),
    antes_de_la_partida: () => 'El saldado no puede ser anterior a tu partida.',
    movimiento_antes_de_la_partida: () => textoAnteriorAPartida(p.partida),
    antes_del_saldado_previo: () => `El saldado no puede ser anterior al saldado previo con ${nombre}.`,
    futura: () => 'El saldado no puede tener una fecha futura.',
    clase_antes_de_la_partida: () => `La clase no puede ser anterior a tu partida (${fechaEscrita(p.partida)}). ` +
      'Lo que te debían de antes va en «Me debe».',
  };
  return textos[p.tipo]();
}

// ---------- Qué mostrar antes y después de guardar ----------

// Cuánto compensó cada gasto o clase por sí solo: { id del registro → monto }
const porOrigen = (libro, ignorar) => {
  const montos = new Map();
  for (const a of libro.aplicaciones) {
    if (a.origen.tipo !== 'automatica' || ignorar.has(a.origen.id) || a.deudaId !== a.origen.id) continue;
    montos.set(a.origen.id, a.monto);
  }
  return montos;
};

const detalle = (libro, ignorar) => JSON.stringify(libro.aplicaciones
  .filter((a) => a.origen.tipo === 'automatica' && !ignorar.has(a.origen.id))
  .map((a) => [a.origen.id, a.deudaId, a.monto]).sort());

// Los datos como quedarían con un cambio todavía sin guardar. Lo nuevo cuenta como lo último registrado
export function conCambios(datos, { guardar = [], eliminar = [] }) {
  const copia = { ...datos };
  const stores = new Set(['personas', 'movimientos', 'clases', ...[...guardar, ...eliminar].map((c) => c.store)]);
  for (const store of stores) {
    const mapa = new Map((datos[store] ?? []).map((r) => [r.id, r]));
    for (const c of eliminar.filter((x) => x.store === store)) mapa.delete(c.id);
    for (const c of guardar.filter((x) => x.store === store)) {
      const previo = mapa.get(c.obj.id);
      mapa.set(c.obj.id, { ...c.obj, orden: previo ? previo.orden : c.obj.orden ?? Number.MAX_SAFE_INTEGER });
    }
    copia[store] = [...mapa.values()];
  }
  return copia;
}

// Antes de confirmar: en qué cambian las compensaciones automáticas que ya había (o las de un registro
// que se corrige). Lista vacía si no cambia ninguna. Se asume que el cambio ya pasó revisarCambios
export function cambiosEnCompensaciones(antes, despues) {
  const partida = fechaPartida(despues);
  if (partida === null) return [];
  const existian = new Set([...antes.movimientos, ...(antes.clases ?? [])].map((r) => r.id));
  const nuevos = new Set([...despues.movimientos, ...(despues.clases ?? [])]
    .map((r) => r.id).filter((id) => !existian.has(id)));
  return despues.personas.filter((p) => antes.personas.some((x) => x.id === p.id)).flatMap((p) => {
    const l0 = libroSiCalza(eventosDePersona(antes, p.id, partida));
    const l1 = libroSiCalza(eventosDePersona(despues, p.id, partida));
    if (!l0 || !l1) return [];
    if (detalle(l0, nuevos) === detalle(l1, nuevos)) return [];
    const [m0, m1] = [porOrigen(l0, nuevos), porOrigen(l1, nuevos)];
    const compensaciones = [...new Set([...m0.keys(), ...m1.keys()])]
      .map((id) => ({ id, antes: m0.get(id) ?? 0, despues: m1.get(id) ?? 0 }))
      .filter((c) => c.antes !== c.despues);
    const clases = [...l0.deudas.values()].filter((d) => d.clase && l1.deudas.has(d.id))
      .map((d) => ({ id: d.id, fecha: d.fecha, antes: estadoClase(l0, d.id), despues: estadoClase(l1, d.id) }))
      .filter((c) => c.antes.estado !== c.despues.estado || c.antes.falta !== c.despues.falta);
    return [{ personaId: p.id, nombre: p.nombre, netoAntes: l0.neto, netoDespues: l1.neto, compensaciones, clases }];
  });
}

// ¿El registro nuevo compensó algo solo? Devuelve el id de la persona, o null
export function personaQueCompenso(datos, registroId) {
  const partida = fechaPartida(datos);
  if (partida === null) return null;
  return datos.personas.find((p) => {
    const libro = libroSiCalza(eventosDePersona(datos, p.id, partida));
    return libro !== null && compensa(libro, registroId);
  })?.id ?? null;
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const diaCorto = (f) => `${Number(f.slice(8))} ${MESES_CORTOS[Number(f.slice(5, 7)) - 1]}`;
const pesos = (n) => `$${Math.abs(n).toLocaleString('es-CL')}`;
const comoEstan = (nombre, neto) => (neto > 0 ? `${nombre} te debe ${pesos(neto)}`
  : neto < 0 ? `le debes ${pesos(neto)} a ${nombre}` : 'quedan a mano');

// El gasto o la clase que compensó, dicho para una persona
function nombreDeRegistro(datos, id) {
  const clase = (datos.clases ?? []).find((c) => c.id === id);
  if (clase) return `Clase del ${diaCorto(clase.fecha)}`;
  const m = datos.movimientos.find((x) => x.id === id);
  if (!m) return 'Un registro';
  const categoria = datos.categorias?.find((c) => c.id === m.categoria_id)?.nombre ?? 'Gasto';
  return `${categoria} del ${diaCorto(m.fecha)}`;
}

export function textoDeCambios(antes, despues, cambios) {
  const ESTADOS = { pendiente: 'pendiente', parcial: 'parcial', pagada: 'pagada' };
  return cambios.map((p) => [
    `Cambian compensaciones con ${p.nombre}:`,
    ...p.compensaciones.map((c) => {
      const que = nombreDeRegistro(despues.movimientos.some((m) => m.id === c.id) ||
        (despues.clases ?? []).some((x) => x.id === c.id) ? despues : antes, c.id);
      return `· ${que}: compensaba ${pesos(c.antes)} y ahora ${c.despues ? pesos(c.despues) : 'nada'}.`;
    }),
    ...p.clases.filter((c) => c.antes.estado !== c.despues.estado)
      .map((c) => `· Clase del ${diaCorto(c.fecha)}: pasa de ${ESTADOS[c.antes.estado]} a ${ESTADOS[c.despues.estado]}.`),
    `Ahora: ${comoEstan(p.nombre, p.netoAntes)}. Después: ${comoEstan(p.nombre, p.netoDespues)}.`,
  ].join('\n')).join('\n\n');
}

// Lo que una pantalla revisa antes de guardar una corrección: por qué no se puede (errores)
// y, si cambian compensaciones, qué hay que mostrar antes de confirmar (aviso)
export function revisarAntesDeGuardar(datos, cambios) {
  const despues = conCambios(datos, cambios);
  const errores = revisarCambios(datos, despues).map((p) => textoDeProblema(despues, p));
  if (errores.length > 0) return { errores, aviso: null };
  const distintas = cambiosEnCompensaciones(datos, despues);
  return { errores, aviso: distintas.length > 0 ? textoDeCambios(datos, despues, distintas) : null };
}

// La frase aprobada, solo si un registro nuevo compensó solo y con eso subió lo libre. Sin montos
export function avisoDeCompensacion(datos, cambios, registroId, hoy) {
  const despues = conCambios(datos, cambios);
  const personaId = personaQueCompenso(despues, registroId);
  if (!personaId || !(cifrasPeriodo(despues, hoy).libre > cifrasPeriodo(datos, hoy).libre)) return null;
  const { nombre } = despues.personas.find((p) => p.id === personaId);
  return `Se compensó una deuda con ${nombre}: sube lo libre.`;
}
