// Cierre de mes con un plan aprobado: el resumen del periodo que termina y el plan del que empieza.
// Funciones puras, sin pantalla ni base de datos. El «mes» es el periodo: va de un plan aprobado al siguiente.
import {
  cifrasPeriodo, periodoActual, estadoMeta, sumarMeses, montoHasta, esDePresupuesto, saldoPersona,
  figurasDePeriodo, periodoDe, efectoEnCuenta, faltaPlanificado,
} from './calc.js';
import { parseMonto, esMonto } from './ui.js';
import { listaPorVenir, listaPorHacer } from './porvenir.js';
import { ingresosPorClases } from './clases.js';
import { paraPedirle } from './deposito.js';

const suma = (xs, f) => xs.reduce((s, x) => s + f(x), 0);

// Lo que pasó en el periodo vigente. Es lo que queda guardado al cerrarlo
export function resumenPeriodo(datos, hoy) {
  const x = cifrasPeriodo(datos, hoy);
  return { ...figurasDePeriodo(datos, x.periodo), ahorro_mes: x.ahorroNeto, ahorro_acumulado: x.ahorro };
}

// Lo que se suma al resumen sin guardarlo: total gastado, ingresos del periodo y el saldo de cada cuenta
// al día «hasta». Se calcula al mirar, así que un mes corregido se ve siempre con sus cifras de ahora
export function totalesDelPeriodo(datos, periodo, resumen, hasta) {
  // Ingresos como los cuenta Movimientos: los de tipo ingreso, lo que un saldado cobró o compensó de clases
  // y las clases pagadas o compensadas al anotarlas
  const { sueltos, porSaldado } = ingresosPorClases(datos);
  const clases = new Map((datos.clases ?? []).map((c) => [c.id, c]));
  const delPeriodo = (r) => periodoDe(datos.periodos, r)?.id === periodo.id;
  const deClases = (m) => {
    const x = porSaldado.get(m.id);
    return x ? x.cobrado + x.compensado : 0;
  };
  const ingresos = suma(datos.movimientos.filter(delPeriodo), (m) => (m.tipo === 'ingreso' ? m.monto : deClases(m))) +
    suma(sueltos.filter((x) => delPeriodo({ fecha: x.fecha, orden: clases.get(x.claseId)?.orden })), (x) => x.monto);
  // Lo registrado cuando ya había empezado un plan posterior no cuenta en este periodo, aunque lleve la fecha del
  // cierre: así los saldos se cortan igual que el total gastado y los ingresos
  const deUnPlanPosterior = (r) => (periodoDe(datos.periodos, r)?.orden ?? -Infinity) > periodo.orden;
  const alDia = (r) => r.fecha <= hasta && !deUnPlanPosterior(r);
  const saldos = Object.fromEntries(datos.cuentas.map((c) => [c.id, c.saldo_inicial +
    suma(datos.movimientos.filter(alDia), (m) => efectoEnCuenta('movimientos', m, c.id)) +
    suma((datos.clases ?? []).filter(alDia), (x) => efectoEnCuenta('clases', x, c.id))]));
  return { gastado: resumen.gasto_presupuesto + resumen.gasto_libre, ingresos, saldos };
}

// Los meses ya cerrados, del más reciente al más antiguo
export const mesesCerrados = (datos) => (datos.periodos ?? []).filter((p) => p.resumen)
  .sort((a, b) => b.orden - a.orden);

// ---------- El plan nuevo ----------

// f: { cierre, presupuesto, meta }, como se escribieron. null en presupuesto o meta: sin tocar, va la propuesta
export function periodoNuevo(f, hoy, id = crypto.randomUUID()) {
  return {
    id, fecha: hoy, cierre_estimado: f.cierre,
    presupuesto: parseMonto(f.presupuesto), meta_ahorro: parseMonto(f.meta),
  };
}

// Los datos como quedarían con ese plan aprobado ahora: todavía no hay nada registrado en él
const conPlanNuevo = (datos, periodo) =>
  ({ ...datos, periodos: [...datos.periodos, { ...periodo, orden: Number.MAX_SAFE_INTEGER }] });

const fechaSirve = (cierre, hoy) => Boolean(cierre) && cierre > hoy;

// Cerrando el día estimado o después: el mes siguiente al cierre estimado (el mismo día), o si ya pasó, el
// siguiente que quede después de hoy. Cerrando antes, un mes desde hoy
export function proximoCierre(estimado, hoy) {
  if (hoy < estimado) return sumarMeses(hoy, 1);
  let k = 1;
  while (sumarMeses(estimado, k) <= hoy) k += 1;
  return sumarMeses(estimado, k);
}

// Lo escrito, completado con la propuesta: el presupuesto anterior y, como ahorro del mes, la sugerencia
// de la meta si tiene fecha (si no, el anterior)
export function formaDelPlan(datos, f, hoy) {
  const anterior = periodoActual(datos);
  const cierre = f.cierre ?? proximoCierre(anterior.cierre_estimado, hoy);
  let sugerencia = null;
  if (fechaSirve(cierre, hoy)) {
    const base = conPlanNuevo(datos, { id: '(nuevo)', fecha: hoy, cierre_estimado: cierre,
      presupuesto: anterior.presupuesto, meta_ahorro: anterior.meta_ahorro });
    sugerencia = estadoMeta(base, hoy)?.sugerencia ?? null;
  }
  return {
    cierre,
    presupuesto: f.presupuesto ?? String(anterior.presupuesto),
    meta: f.meta ?? String(sugerencia ?? anterior.meta_ahorro),
    sugerencia,
  };
}

export function revisarPlanNuevo(f, hoy) {
  const e = [];
  if (!fechaSirve(f.cierre, hoy)) e.push('El próximo cierre tiene que ser posterior a hoy.');
  const montos = [f.presupuesto, f.meta].map(parseMonto);
  if (montos.some((n) => n === null)) e.push('Completa el presupuesto y el ahorro del mes. Si no hay, escribe 0.');
  else if (montos.some((n) => !esMonto(n))) e.push('Revisa los montos: van en pesos, sin decimales ni negativos.');
  return e;
}

// Cómo quedarían las cifras al aprobar (null si todavía no se puede)
export function planPrevisto(datos, f, hoy) {
  if (revisarPlanNuevo(f, hoy).length > 0) return null;
  return cifrasPeriodo(conPlanNuevo(datos, periodoNuevo(f, hoy, '(nuevo)')), hoy);
}

// Lo más que se puede poner como ahorro del mes sin que el libre estimado quede negativo: cuenta lo que falta
// llegar. Negativo: es lo que falta aun sin ahorrar. No depende del ahorro escrito
export const puedeAhorrar = (previsto) => previsto.libreEstimado + previsto.porApartar;

// Lo que viene hasta el cierre nuevo, separado en lo tuyo y lo de cada persona. Lo de una persona es lo mismo
// que «Para pedirle» de su ficha, con la fecha del plan que se está armando
export function loQueViene(datos, hoy, hasta) {
  const mios = (tipo) => datos.planificados.filter((p) => p.tipo === tipo && !p.persona_id)
    .map((p) => ({ id: p.id, nombre: p.nombre, vence: p.vence, monto: montoHasta(datos, p, hasta),
      repetido: Boolean(p.cada_mes) && montoHasta(datos, p, hasta) > faltaPlanificado(datos, p) }))
    .filter((x) => x.monto > 0)
    .sort((a, b) => (a.vence ?? '9999').localeCompare(b.vence ?? '9999'));
  const personas = datos.personas.map((p) => {
    const x = paraPedirle(datos, p.id, hoy, hasta);
    const saldo = x?.saldo ?? saldoPersona(datos, p.id);
    return { id: p.id, nombre: p.nombre, saldo, porPagar: x?.porPagar ?? [], porRecibir: x?.porRecibir ?? [],
      total: x?.total ?? saldo };
  }).filter((p) => p.saldo !== 0 || p.porPagar.length > 0 || p.porRecibir.length > 0);
  return { mio: { porPagar: mios('gasto'), porRecibir: mios('ingreso') }, personas };
}

// Los gastos anotados que el plan nuevo cuenta (hasta su cierre, con las repeticiones)
export function anotadosHasta(datos, cierre) {
  return datos.planificados.filter((p) => p.tipo === 'gasto')
    .map((p) => ({ nombre: p.nombre, vence: p.vence, monto: montoHasta(datos, p, cierre),
      enPresupuesto: esDePresupuesto(datos, p) }))
    .filter((p) => p.monto > 0)
    .sort((a, b) => (a.vence ?? '9999').localeCompare(b.vence ?? '9999'));
}

// ---------- Cerrar ----------

// Los cambios que cierran el periodo vigente y aprueban el plan nuevo, y los que lo deshacen.
// El resumen queda guardado en el periodo que se cierra
export function cambiosAlCerrar(datos, f, hoy) {
  const fallas = revisarPlanNuevo(f, hoy);
  if (fallas.length > 0) throw new Error(fallas.join(' '));
  const anterior = periodoActual(datos);
  const nuevo = periodoNuevo(f, hoy);
  const cerrado = { ...anterior, resumen: { fecha: hoy, ...resumenPeriodo(datos, hoy) } };
  // Antes de cerrar se confirma que los saldos coinciden: cuenta como cuadre
  const cuadre = datos.config.find((c) => c.clave === 'ultimo_cuadre');
  return {
    cambios: { guardar: [
      { store: 'periodos', obj: cerrado }, { store: 'periodos', obj: nuevo },
      { store: 'config', obj: { clave: 'ultimo_cuadre', valor: hoy } },
    ] },
    inverso: {
      guardar: [{ store: 'periodos', obj: anterior }, ...(cuadre ? [{ store: 'config', obj: cuadre }] : [])],
      eliminar: [{ store: 'periodos', id: nuevo.id },
        ...(cuadre ? [] : [{ store: 'config', id: 'ultimo_cuadre' }])],
    },
  };
}

// Deshace el cierre del último mes: vuelve a ser el vigente, sin resumen, y se descarta el plan del mes nuevo.
// Lo anotado desde el cierre queda en el mes reabierto (los movimientos van según su fecha)
export function cambiosAlReabrir(datos) {
  const ultimo = mesesCerrados(datos)[0];
  const vigente = periodoActual(datos);
  if (!ultimo || vigente.resumen) throw new Error('No hay un mes cerrado que reabrir');
  const { resumen, ...abierto } = ultimo;
  return { guardar: [{ store: 'periodos', obj: abierto }], eliminar: [{ store: 'periodos', id: vigente.id }] };
}

// ---------- Resolver ----------

// Lo que sigue pendiente (se puede cerrar igual)
export function loPendiente(datos, hoy) {
  return {
    porVenir: listaPorVenir(datos, hoy).antes,
    porHacer: listaPorHacer(datos, hoy).antes, // traspasos y trámites
    personas: datos.personas.map((p) => ({ nombre: p.nombre, saldo: saldoPersona(datos, p.id) }))
      .filter((p) => p.saldo !== 0),
    notas: datos.movimientos.filter((m) => m.pendiente && !m.pendiente_hecho),
  };
}
