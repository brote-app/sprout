// Revisiones antes de guardar un movimiento: uno idéntico ya anotado, cuentas que quedarían bajo cero
// o bajo el ahorro apartado, y un ingreso que parece el cobro de algo que te deben.
// Funciones puras, sin pantalla ni base de datos.
import { saldoCuenta, ahorroAcumulado, cuentaDeAhorro } from './calc.js';
import { conCambios, eventosDePersona, libroSiCalza, propuestaSaldado, errorFechaSaldado } from './libro.js';
import { fechaPartida } from './clases.js';
import { clp } from './ui.js';

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const diaCorto = (fecha) => `${Number(fecha.slice(8))} ${MESES_CORTOS[Number(fecha.slice(5, 7)) - 1]}`;

// ---------- Movimiento idéntico ----------

// Otro movimiento del mismo día, tipo, monto, cuenta y categoría (y con la misma nota). null si no hay
export function duplicadoDe(datos, mov) {
  const igualesEnLoComun = (m) => m.id !== mov.id && m.tipo === mov.tipo && m.fecha === mov.fecha &&
    m.monto === mov.monto && (m.nota ?? '') === (mov.nota ?? '');
  const iguales = {
    gasto: (m) => m.categoria_id === mov.categoria_id && m.cuenta_id === mov.cuenta_id &&
      m.pagado_por_persona_id === mov.pagado_por_persona_id,
    ingreso: (m) => m.categoria_id === mov.categoria_id && m.cuenta_id === mov.cuenta_id,
    transferencia: (m) => m.cuenta_id === mov.cuenta_id && m.cuenta_destino_id === mov.cuenta_destino_id,
  }[mov.tipo];
  if (!iguales) return null;
  return datos.movimientos.find((m) => igualesEnLoComun(m) && iguales(m)) ?? null;
}

export function textoDeRepetido(datos, mov, hoyF) {
  const nombre = (lista, id) => lista.find((x) => x.id === id)?.nombre ?? '';
  const que = mov.tipo === 'transferencia'
    ? `un traspaso de ${nombre(datos.cuentas, mov.cuenta_id)} a ${nombre(datos.cuentas, mov.cuenta_destino_id)}`
    : nombre(datos.categorias, mov.categoria_id) || (mov.tipo === 'gasto' ? 'un gasto' : 'un ingreso');
  return `Ya anotaste ${que} por ${clp(mov.monto)} ${mov.fecha === hoyF ? 'hoy' : `el ${diaCorto(mov.fecha)}`}.`;
}

// ---------- Cuentas que bajan ----------

// Las cuentas que el cambio hace bajar y que quedarían bajo cero o, la del ahorro, bajo el ahorro apartado.
// Una cuenta que ya estaba así y no baja con este cambio no se menciona
export function cuentasQueBajan(datos, cambios) {
  const despues = conCambios(datos, cambios);
  const ahorro = ahorroAcumulado(despues);
  let idAhorro = null;
  try {
    idAhorro = cuentaDeAhorro(datos).id;
  } catch {
    idAhorro = null; // sin cuenta del ahorro: solo se revisa que ninguna quede bajo cero
  }
  const avisos = [];
  for (const cuenta of datos.cuentas) {
    if (!despues.cuentas.some((c) => c.id === cuenta.id)) continue;
    const antes = saldoCuenta(datos, cuenta.id);
    const luego = saldoCuenta(despues, cuenta.id);
    if (luego >= antes) continue;
    if (cuenta.id === idAhorro && luego < ahorro) avisos.push({ tipo: 'ahorro', cuenta: cuenta.nombre, saldo: luego, ahorro });
    else if (luego < 0) avisos.push({ tipo: 'negativo', cuenta: cuenta.nombre, saldo: luego });
  }
  return avisos;
}

export const textoDeSaldo = (a) => (a.tipo === 'ahorro'
  ? `${a.cuenta} quedaría en ${clp(a.saldo)}, bajo tu ahorro apartado (${clp(a.ahorro)}).`
  : `${a.cuenta} quedaría en ${clp(a.saldo)}.`);

// ---------- Un ingreso que parece el cobro de una deuda ----------

// Las personas a las que, según el libro, les cobrarías justo ese monto en esa fecha: lo que te deben en total
// o una de sus deudas abiertas. Solo si el cobro se puede anotar como saldado (fecha válida, no más de lo que debe)
export function cobrosQueCoinciden(datos, mov, hoyF) {
  const partida = fechaPartida(datos);
  if (partida === null || mov.tipo !== 'ingreso') return [];
  return datos.personas.flatMap((persona) => {
    const eventos = eventosDePersona(datos, persona.id, partida);
    const libro = libroSiCalza(eventos);
    if (!libro || errorFechaSaldado(eventos, mov.fecha, { partida, hoy: hoyF })) return [];
    const propuesta = propuestaSaldado(eventos, mov.fecha);
    if (propuesta.direccion !== 'me_pago' || mov.monto > propuesta.monto) return [];
    const unaDeuda = [...libro.deudas.values()].some((x) => x.sentido === 'me_debe' &&
      x.pendiente === mov.monto && (x.inicial || x.fecha <= mov.fecha));
    return mov.monto === propuesta.monto || unaDeuda ? [{ persona, debe: propuesta.monto }] : [];
  });
}

// El ingreso, anotado como lo que cobra: un saldado «me pagó». Conserva su nota y su recordatorio
export function cobroComoSaldado(mov, personaId) {
  return {
    id: mov.id, tipo: 'pago_persona', persona_id: personaId, direccion: 'me_pago',
    monto: mov.monto, fecha: mov.fecha, cuenta_id: mov.cuenta_id,
    ...(mov.nota && { nota: mov.nota }),
    ...(mov.pendiente && { pendiente: mov.pendiente, pendiente_hecho: mov.pendiente_hecho ?? false }),
  };
}

// ---------- Préstamo recibido ----------

// Plata que entra a una cuenta y que se debe devolver: no es ingreso ni sube lo libre, porque queda como deuda
export function prestamoRecibido({ id = crypto.randomUUID(), personaId, cuentaId, monto, fecha, nota }) {
  return {
    id, tipo: 'prestamo', persona_id: personaId, cuenta_id: cuentaId, monto, fecha,
    ...(nota && { nota }),
  };
}
