// «Me pasó plata»: lo que entra de una persona y qué cubre. Puede ser algo por recibir (como una mesada),
// lo que te debe, o plata de más, que queda a su favor (le debes eso hasta que pagues algo para ella).
// Funciones puras, sin pantalla ni base de datos.
import { faltaPlanificado, montoHasta, periodoActual, saldoPersona } from './calc.js';
import { resolverPorVenir } from './porvenir.js';
import { eventosDePersona, libroSiCalza, propuestaSaldado, errorFechaSaldado } from './libro.js';
import { fechaPartida } from './clases.js';

export const DEUDA = 'deuda';

const suma = (xs) => xs.reduce((s, x) => s + x.monto, 0);

// Cuánto te debe en neto en esa fecha, y si hay algo que impide saldarlo con ella
export function deudaDe(datos, personaId, fecha, hoy) {
  const partida = fechaPartida(datos);
  if (!datos.personas.some((p) => p.id === personaId) || !fecha) return { monto: 0, error: null };
  const eventos = eventosDePersona(datos, personaId, partida);
  if (!libroSiCalza(eventos)) return { monto: 0, error: 'no_calza' };
  const error = errorFechaSaldado(eventos, fecha, { partida, hoy });
  const p = propuestaSaldado(eventos, error ? hoy : fecha);
  return { monto: p.direccion === 'me_pago' ? p.monto : 0, error };
}

const palabras = (t) => (t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

// Si algo por recibir es de esa persona: porque lo dice o, si no dice de quién es, porque la nombra («Mesada Ana»)
export function esDePersona(p, persona) {
  if (p.persona_id) return p.persona_id === persona.id;
  const nombre = palabras(persona.nombre);
  const suyas = palabras(p.nombre);
  return nombre.length > 0 && nombre.every((x) => suyas.includes(x));
}

// Lo que ese depósito podría cubrir: su deuda y lo por recibir que es de esa persona.
// conOtros: también lo por recibir que no dice de quién es
export function posiblesDe(datos, personaId, fecha, hoy, conOtros = false) {
  const { monto, error } = deudaDe(datos, personaId, fecha, hoy);
  const persona = datos.personas.find((p) => p.id === personaId);
  const suyo = (p) => Boolean(persona) && esDePersona(p, persona);
  const esperados = datos.planificados
    .filter((p) => p.tipo === 'ingreso' && p.estado === 'pendiente' &&
      (suyo(p) || (conOtros && !p.persona_id)))
    .sort((a, b) => Number(suyo(b)) - Number(suyo(a)) ||
      (a.vence ?? '9999').localeCompare(b.vence ?? '9999') || (a.orden ?? 0) - (b.orden ?? 0))
    .map((p) => ({ clave: p.id, nombre: p.nombre, vence: p.vence, monto: faltaPlanificado(datos, p) }));
  return [...(monto > 0 && !error ? [{ clave: DEUDA, nombre: 'Me devuelve lo que pagué', monto }] : []), ...esperados];
}

// Qué marcar de entrada. Si una combinación suma justo el depósito, esa (la de menos cosas);
// si no, lo que vaya cabiendo en orden, y la deuda aunque sea en parte
export function proponer(posibles, monto) {
  if (!Number.isInteger(monto) || monto <= 0) return [];
  const n = Math.min(posibles.length, 12);
  let mejor = null;
  for (let k = 1; k < 2 ** n; k += 1) {
    const grupo = posibles.slice(0, n).filter((_, i) => k & (1 << i));
    if (suma(grupo) === monto && (!mejor || grupo.length < mejor.length)) mejor = grupo;
  }
  if (mejor) return mejor.map((x) => x.clave);
  const elegidos = [];
  let queda = monto;
  for (const x of posibles) {
    if (queda === 0 || (x.monto > queda && x.clave !== DEUDA)) continue;
    elegidos.push(x.clave);
    queda = Math.max(queda - x.monto, 0);
  }
  return elegidos;
}

// Cómo se reparte: esperado (por recibir), saldado (de su deuda) y aFavor (de más). falta > 0: lo marcado no cabe.
// La deuda se paga con lo que queda después de lo por recibir, así que puede ser en parte
export function repartir(posibles, marcados, monto) {
  const elegidos = posibles.filter((x) => marcados.includes(x.clave));
  const esperado = suma(elegidos.filter((x) => x.clave !== DEUDA));
  const debe = elegidos.find((x) => x.clave === DEUDA)?.monto ?? 0;
  const queda = monto - esperado;
  const saldado = Math.min(Math.max(queda, 0), debe);
  return { esperado, saldado, aFavor: Math.max(queda - saldado, 0), falta: Math.max(-queda, 0), sigueDebiendo: debe - saldado };
}

// Los cambios que lo guardan. Cada parte es un movimiento: un ingreso por cada cosa por recibir, un saldado y,
// si sobra, lo que queda a su favor
export function cambiosDeDeposito(datos, { personaId, monto, cuentaId, fecha, marcados, posibles, nota, pendiente }) {
  const { saldado, aFavor, falta } = repartir(posibles, marcados, monto);
  if (falta > 0) throw new Error('Lo marcado suma más que el depósito');
  const esperados = posibles.filter((x) => x.clave !== DEUDA && marcados.includes(x.clave));
  const comun = { fecha, cuenta_id: cuentaId };
  const guardar = esperados.flatMap((x) => {
    const p = datos.planificados.find((y) => y.id === x.clave);
    // La próxima vez ya se sabe de quién es
    return resolverPorVenir(datos, { ...p, persona_id: personaId },
      { ...comun, id: crypto.randomUUID(), tipo: 'ingreso', monto: x.monto, categoria_id: p.categoria_id }).guardar;
  });
  const mover = (obj) => guardar.push({ store: 'movimientos',
    obj: { ...comun, id: crypto.randomUUID(), persona_id: personaId, ...obj } });
  if (saldado > 0) mover({ tipo: 'pago_persona', direccion: 'me_pago', monto: saldado });
  if (aFavor > 0) mover({ tipo: 'prestamo', monto: aFavor });

  const movimientos = guardar.filter((x) => x.store === 'movimientos');
  const deQue = movimientos.length > 1 ? `Parte de un depósito de $${monto.toLocaleString('es-CL')}` : '';
  movimientos.forEach(({ obj }, i) => {
    const texto = [nota, deQue].filter(Boolean).join(' · ');
    if (texto) obj.nota = texto;
    if (pendiente && i === 0) Object.assign(obj, { pendiente, pendiente_hecho: false });
  });
  return { guardar, eliminar: [] };
}

// ---------- Lo que hay que pedirle ----------

// Hasta el cierre del periodo (como el Libre estimado): lo que ya te debe, lo que vas a pagar por la persona
// y lo por recibir de ella. Un saldo a su favor se resta. null: sin plan, o no hay nada por venir
export function paraPedirle(datos, personaId, hoy, hastaCuando) {
  const persona = datos.personas.find((p) => p.id === personaId);
  const periodo = periodoActual(datos);
  if (!persona || !periodo) return null;
  const hasta = hastaCuando ?? (periodo.cierre_estimado > hoy ? periodo.cierre_estimado : hoy);
  const filas = (tipo, esSuyo) => datos.planificados.filter((p) => p.tipo === tipo && esSuyo(p))
    .map((p) => ({ id: p.id, nombre: p.nombre, vence: p.vence, monto: montoHasta(datos, p, hasta),
      // Un mensual atrasado cuenta una vez por cada mes que entra
      repetido: Boolean(p.cada_mes) && montoHasta(datos, p, hasta) > faltaPlanificado(datos, p) }))
    .filter((x) => x.monto > 0)
    .sort((a, b) => (a.vence ?? '9999').localeCompare(b.vence ?? '9999'));
  const porPagar = filas('gasto', (p) => p.persona_id === personaId);
  // Aquí no se adivina por el nombre: «Regalo Ana» no es algo que se le cobre
  const porRecibir = filas('ingreso', (p) => p.persona_id === personaId);
  if (porPagar.length === 0 && porRecibir.length === 0) return null;
  const saldo = saldoPersona(datos, personaId);
  return { hasta, saldo, porPagar, porRecibir, total: saldo + suma(porPagar) + suma(porRecibir) };
}

// ---------- Gastos que eran para otra persona ----------

// Un gasto que pagaste tú y era solo tuyo: se puede decir después para quién era
export const sePuedeCobrar = (m) => m.tipo === 'gasto' && !m.pagado_por_persona_id && !m.reembolsable &&
  (m.division ?? []).length === 0;

// comoNuevos: se registran otra vez en lugar de corregirse. Hace falta si ya hubo un saldado después: así lo que
// ese pago cubrió no cambia, y el gasto queda pendiente
export function cambiosParaPersona(gastos, personaId, comoNuevos = false) {
  const para = (m) => ({ ...m, division: [{ persona_id: personaId, monto: m.monto }] });
  if (!comoNuevos) return { guardar: gastos.map((m) => ({ store: 'movimientos', obj: para(m) })), eliminar: [] };
  return {
    guardar: gastos.map((m) => ({ store: 'movimientos', obj: { ...para(m), id: crypto.randomUUID(), orden: undefined } })),
    eliminar: gastos.map((m) => ({ store: 'movimientos', id: m.id })),
  };
}
