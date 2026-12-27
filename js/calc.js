import { diasDelMes } from './validar.js';

// Primer mes de uso: no hay movimientos antes
export const MES_INICIO = '2026-12';

const suma = (lista, f) => lista.reduce((s, x, i) => s + f(x, i), 0);

// ---------- Fechas (siempre como texto) ----------

export const mesDe = (fecha) => fecha.slice(0, 7);

export function mesSiguiente(mes) {
  let [a, m] = mes.split('-').map(Number);
  m += 1;
  if (m > 12) {
    m = 1;
    a += 1;
  }
  return `${a}-${String(m).padStart(2, '0')}`;
}

export function mesAnterior(mes) {
  let [a, m] = mes.split('-').map(Number);
  m -= 1;
  if (m < 1) {
    m = 12;
    a -= 1;
  }
  return `${a}-${String(m).padStart(2, '0')}`;
}

// Meses desde "desde" hasta "hasta", ambos incluidos (vacío si desde > hasta).
// Los textos AAAA-MM se pueden comparar con <= porque el orden alfabético coincide con el cronológico.
export function mesesEntre(desde, hasta) {
  const meses = [];
  for (let k = desde; k <= hasta; k = mesSiguiente(k)) meses.push(k);
  return meses;
}

// ---------- Gastos ----------

export const miParte = (g) => g.monto - suma(g.division ?? [], (p) => p.monto);

// ---------- Saldos ----------

export function saldoCuenta(datos, cuentaId) {
  const cuenta = datos.cuentas.find((c) => c.id === cuentaId);
  if (!cuenta) throw new Error(`No existe la cuenta ${cuentaId}`);
  return cuenta.saldo_inicial + suma(datos.movimientos, (m) => efectoEnCuenta('movimientos', m, cuentaId)) +
    suma(datos.clases ?? [], (c) => efectoEnCuenta('clases', c, cuentaId));
}

// Cuánto cambia un movimiento o una clase el saldo de una cuenta
export function efectoEnCuenta(store, r, cuentaId) {
  // «Ya me pagó»: la plata de la clase entra a la cuenta elegida
  if (store === 'clases') return r.ya_me_pago && r.cuenta_id === cuentaId ? r.monto : 0;
  if (r.tipo === 'transferencia') {
    return (r.cuenta_destino_id === cuentaId ? r.monto : 0) - (r.cuenta_id === cuentaId ? r.monto : 0);
  }
  if (r.cuenta_id !== cuentaId) return 0;
  if (r.tipo === 'gasto') return -r.monto;
  if (r.tipo === 'ingreso' || r.tipo === 'ajuste' || r.tipo === 'prestamo') return r.monto; // el ajuste ya trae signo
  if (r.tipo === 'pago_persona') return r.direccion === 'me_pago' ? r.monto : -r.monto;
  return 0;
}

// Cuánto cambia un movimiento el saldo con una persona (positivo = me debe más)
export function efectoEnPersona(m, personaId) {
  if (m.tipo === 'gasto') {
    if (m.pagado_por_persona_id) {
      // Pagó por mí: le debo mi parte. La división solo sirvió para calcular mi_parte.
      return m.pagado_por_persona_id === personaId ? -miParte(m) : 0;
    }
    let e = suma((m.division ?? []).filter((p) => p.persona_id === personaId), (p) => p.monto);
    if (m.reembolsable && m.persona_reembolso_id === personaId) e += miParte(m);
    return e;
  }
  // Un préstamo recibido: la plata entra a una cuenta y le debo esa plata a la persona
  if (m.tipo === 'prestamo') return m.persona_id === personaId ? -m.monto : 0;
  if (m.tipo === 'pago_persona' && m.persona_id === personaId) {
    // Si me pagó, me debe menos; si le pagué, le debo menos (el saldo sube)
    return m.direccion === 'me_pago' ? -m.monto : m.monto;
  }
  return 0;
}

// Positivo = me debe · negativo = le debo
export function saldoPersona(datos, personaId) {
  const persona = datos.personas.find((p) => p.id === personaId);
  if (!persona) throw new Error(`No existe la persona ${personaId}`);
  // Una clase se debe desde que se anota, salvo «Ya me pagó»
  const porClases = suma(datos.clases ?? [], (c) => (c.persona_id === personaId && !c.ya_me_pago ? c.monto ?? 0 : 0));
  return persona.saldo_inicial + suma(datos.movimientos, (m) => efectoEnPersona(m, personaId)) + porClases;
}

// Las clases del sistema anterior no tienen monto: no se convierten y no se muestran
export const clasesVigentes = (datos) => (datos.clases ?? []).filter((c) => c.monto !== undefined);

export const ahorroAcumulado = (datos) => suma(datos.ahorro, (a) => a.monto);

// ---------- Planificados ----------

// Pagos de un planificado: los movimientos que apuntan a él (pueden ser varios)
export const pagosPlanificado = (datos, planificadoId) =>
  datos.movimientos.filter((m) => m.planificado_id === planificadoId);

export const pagadoPlanificado = (datos, planificadoId) =>
  suma(pagosPlanificado(datos, planificadoId), (m) => m.monto);

// Lo que falta de un planificado pendiente (nunca negativo). Uno hecho o cancelado no debe nada.
export const faltaPlanificado = (datos, p) =>
  p.estado === 'pendiente' ? Math.max(p.monto_estimado - pagadoPlanificado(datos, p.id), 0) : 0;

// ---------- Cumpleaños ----------

// Días que faltan para el próximo cumpleaños (0 = hoy). Un 29 de febrero se celebra el 28 en años no bisiestos.
export function diasHastaCumpleanos(hoy, { dia, mes }) {
  const [a, m, d] = hoy.split('-').map(Number);
  const fechaEn = (anio) => Date.UTC(anio, mes - 1, Math.min(dia, diasDelMes(anio, mes)));
  const hoyUTC = Date.UTC(a, m - 1, d);
  let proximo = fechaEn(a);
  if (proximo < hoyUTC) proximo = fechaEn(a + 1);
  return Math.round((proximo - hoyUTC) / 86400000);
}

// ---------- Cifras del periodo (sección 3 de los acuerdos) ----------

// Las del sistema por periodos. Son funciones puras sobre los datos guardados.

// La fecha k meses después, en el día pedido. Si ese día no existe, el último del mes
export function fechaRepeticion(fecha, k, diaPedido) {
  const [a, m, d] = fecha.split('-').map(Number);
  const total = a * 12 + (m - 1) + k;
  const anio = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const dia = Math.min(diaPedido ?? d, diasDelMes(anio, mes));
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

export const sumarMeses = (fecha, k) => fechaRepeticion(fecha, k);

// Días desde una fecha hasta otra (negativo si "hasta" es anterior)
export function diasEntre(desde, hasta) {
  const utc = (f) => {
    const [a, m, d] = f.split('-').map(Number);
    return Date.UTC(a, m - 1, d);
  };
  return Math.round((utc(hasta) - utc(desde)) / 86400000);
}

// El periodo vigente es el último que se registró. null: todavía no hay plan aprobado
export const periodoActual = (datos) =>
  (datos.periodos ?? []).reduce((ultimo, p) => (!ultimo || p.orden > ultimo.orden ? p : ultimo), null);

// Pertenece al periodo lo que se registró después de aprobar el plan, aunque tenga la misma fecha.
// Lo que no tiene orden es anterior a ese campo, así que queda fuera
const registradoEn = (periodo, r) => r.orden !== undefined && r.orden > periodo.orden;

// El periodo al que pertenece un registro según su fecha. Cada uno va desde su aprobación hasta la del
// siguiente; el día que comparten dos, decide el orden de registro. null: anterior a la partida
export function periodoDe(periodos, r) {
  if (r.orden === undefined) return null;
  const lista = [...periodos].sort((a, b) => a.orden - b.orden);
  const contienen = lista.filter((p, i) => r.fecha >= p.fecha &&
    (i === lista.length - 1 || r.fecha <= lista[i + 1].fecha));
  const elegido = contienen.findLast((p) => r.orden > p.orden) ?? contienen[0] ?? null;
  return elegido && (elegido.id !== lista[0].id || r.orden > elegido.orden) ? elegido : null;
}

// En el resumen de un periodo, el pago de algo anotado cuenta donde se registró, aunque su fecha sea
// anterior (igual que en «Presupuesto restante»). Lo demás va según su fecha
export function periodoDelGasto(periodos, m) {
  if (!m.planificado_id) return periodoDe(periodos, m);
  return periodos.filter((p) => registradoEn(p, m))
    .reduce((ultimo, p) => (!ultimo || p.orden > ultimo.orden ? p : ultimo), null);
}

// Lo que todavía falta de un pendiente y cuenta hasta "horizonte": lo atrasado, lo sin fecha y,
// si se repite cada mes, cada repetición. La primera descuenta lo ya pagado; las siguientes van completas
export function montoHasta(datos, p, horizonte) {
  const falta = faltaPlanificado(datos, p);
  if (p.estado !== 'pendiente') return 0;
  if (!p.vence) return falta;
  if (p.vence > horizonte) return 0;
  if (!p.cada_mes) return falta;
  let total = falta;
  // Cada repetición se cuenta desde la fecha original, para que un día 31 no se quede en 28
  for (let k = 1; fechaRepeticion(p.vence, k, p.dia_mensual) <= horizonte; k += 1) total += p.monto_estimado;
  return total;
}

const totalHasta = (datos, tipo, horizonte, condicion = () => true) =>
  suma(datos.planificados.filter((p) => p.tipo === tipo && condicion(p)), (p) => montoHasta(datos, p, horizonte));

// Un gasto por venir es de presupuesto si su categoría lo era al anotarlo. Va dentro del presupuesto.
// Los que no guardan la marca toman la que tiene hoy su categoría
// Lo que se pagará para otra persona no es gasto propio: no va en el presupuesto
export const esDePresupuesto = (datos, p) => p.tipo === 'gasto' && !p.persona_id &&
  (p.tipo_gasto ?? datos.categorias?.find((c) => c.id === p.categoria_id)?.tipo_default) === 'cotidiano';

// Todas las cifras del plan vigente en la fecha "hoy". null si no hay plan aprobado.
// Entre paréntesis, el símbolo de cada una en las reglas
export function cifrasPeriodo(datos, hoy) {
  const periodo = periodoActual(datos);
  if (!periodo) return null;
  if (periodo.orden === undefined) throw new Error('El periodo no tiene orden de registro');

  // Si la fecha estimada de cierre ya pasó sin cerrar, el horizonte avanza hasta hoy
  const horizonte = periodo.cierre_estimado > hoy ? periodo.cierre_estimado : hoy;

  const total = suma(datos.cuentas, (c) => saldoCuenta(datos, c.id)); // S
  const ahorro = ahorroAcumulado(datos); // A
  const gastosFuturos = totalHasta(datos, 'gasto', horizonte); // G
  const netos = datos.personas.map((p) => saldoPersona(datos, p.id)); // C_p − Q_p
  // Lo por pagar para cada persona. Si dejó plata a su favor, esa plata es la que lo paga: no se descuenta dos veces
  const paraPersona = datos.personas.map((p) => totalHasta(datos, 'gasto', horizonte, (x) => x.persona_id === p.id));
  const deudas = suma(netos, (n, i) => Math.max(-n - paraPersona[i], 0)); // Σ max(Q_p − C_p, 0)
  const disponible = total - ahorro - gastosFuturos - deudas; // D

  // Mis gastos de presupuesto registrados en el periodo. La marca es la que tenía la categoría al registrar
  const dePresupuesto = datos.movimientos.filter((m) => m.tipo === 'gasto' && m.tipo_gasto === 'cotidiano' &&
    !m.reembolsable && registradoEn(periodo, m));
  // T: lo del presupuesto que va a gastos futuros: lo que falta pagar hasta el horizonte más lo ya pagado.
  // Se calcula cada vez: si el monto final es otro, la diferencia vuelve al presupuesto o sale de él
  const porPagarPresupuesto = totalHasta(datos, 'gasto', horizonte, (p) => esDePresupuesto(datos, p));
  const traspasado = porPagarPresupuesto +
    suma(dePresupuesto.filter((m) => m.planificado_id), miParte);
  // U: los que no vienen de un gasto futuro. Uno olvidado, con fecha anterior al plan,
  // baja el saldo pero no gasta el presupuesto nuevo: es del periodo de su fecha
  const gastado = suma(datos.movimientos.filter((m) => m.tipo === 'gasto' && m.tipo_gasto === 'cotidiano' &&
    !m.reembolsable && !m.planificado_id && periodoDe(datos.periodos, m)?.id === periodo.id), miParte);
  const presupuestoQueda = Math.max(periodo.presupuesto - traspasado - gastado, 0); // R

  // H: apartado menos retirado en el periodo
  const ahorroNeto = suma(datos.ahorro.filter((a) => !a.inicial && registradoEn(periodo, a)), (a) => a.monto);
  const meta = periodo.meta_ahorro; // M_0
  const porApartar = meta - Math.min(Math.max(ahorroNeto, 0), meta); // M

  const ingresosEsperados = totalHasta(datos, 'ingreso', horizonte); // I
  const proyeccion = total - ahorro - gastosFuturos + suma(netos, (n) => n) +
    suma(paraPersona, (n) => n) + ingresosEsperados; // F (lo que se paga para otra persona, después vuelve)

  return {
    periodo,
    horizonte,
    total,
    ahorro,
    gastosFuturos,
    deudas,
    disponible,
    presupuesto: periodo.presupuesto,
    porPagarPresupuesto,
    traspasado,
    gastado,
    presupuestoQueda,
    meta,
    ahorroNeto,
    porApartar,
    libre: disponible - presupuestoQueda - porApartar, // L = D − R − M
    ingresosEsperados,
    proyeccion,
    libreEstimado: proyeccion - presupuestoQueda - porApartar, // F − R − M
    diasPeriodo: diasEntre(periodo.fecha, periodo.cierre_estimado), // n
    diasQueFaltan: Math.max(diasEntre(hoy, periodo.cierre_estimado), 1), // d
  };
}

// ---------- Resumen de un periodo ----------

// Las cifras del resumen que salen de los movimientos (el ahorro queda como estaba al cerrar)
export const FIGURAS_RESUMEN = ['gasto_presupuesto', 'gasto_libre', 'ajustes', 'categorias', 'anotados'];

const mayorPrimero = (a, b) => b.monto - a.monto || a.nombre.localeCompare(b.nombre, 'es');

// Sumas por nombre, de mayor a menor
function porNombre(filas) {
  const total = new Map();
  for (const [nombre, monto] of filas) total.set(nombre, (total.get(nombre) ?? 0) + monto);
  return [...total].map(([nombre, monto]) => ({ nombre, monto })).sort(mayorPrimero);
}

// Sumas por registro (categoría o cuenta): además del nombre guarda su id, para reconocerlo si se renombra
function porRegistro(lista, filas) {
  const total = new Map();
  for (const [id, monto] of filas) total.set(id, (total.get(id) ?? 0) + monto);
  return [...total].map(([id, monto]) => ({ id, nombre: lista.find((r) => r.id === id)?.nombre ?? '(sin nombre)', monto }))
    .sort(mayorPrimero);
}

// Guarda los nombres: así el resumen no cambia si después se renombra o se quita una categoría.
// En categorías y ajustes guarda además el id, que solo sirve para comparar
export function figurasDePeriodo(datos, periodo) {
  const es = (p) => p?.id === periodo.id;
  const gastos = datos.movimientos.filter((m) => m.tipo === 'gasto' && !m.reembolsable && miParte(m) > 0 &&
    es(periodoDelGasto(datos.periodos, m)));
  const nombre = (lista, id) => lista.find((r) => r.id === id)?.nombre ?? '(sin nombre)';
  return {
    gasto_presupuesto: suma(gastos.filter((m) => m.tipo_gasto === 'cotidiano'), miParte),
    gasto_libre: suma(gastos.filter((m) => m.tipo_gasto !== 'cotidiano'), miParte),
    ajustes: porRegistro(datos.cuentas, datos.movimientos
      .filter((m) => m.tipo === 'ajuste' && es(periodoDe(datos.periodos, m)))
      .map((m) => [m.cuenta_id, m.monto])).filter((a) => a.monto !== 0),
    categorias: porRegistro(datos.categorias, gastos.map((m) => [m.categoria_id, miParte(m)])),
    anotados: porNombre(gastos.filter((m) => m.planificado_id)
      .map((m) => [nombre(datos.planificados, m.planificado_id), miParte(m)])),
  };
}

// ¿Dos juegos de cifras iguales? No importa el orden. Cada fila se reconoce por su id;
// si en «b» no lo tiene (anotados y resúmenes guardados sin id), por su nombre
function mismasCifras(a, b) {
  return FIGURAS_RESUMEN.every((k) => {
    if (!Array.isArray(b[k])) return a[k] === b[k];
    const conId = b[k].every((x) => x.id);
    const filas = (lista) => JSON.stringify(lista.map((x) => JSON.stringify([conId ? x.id : x.nombre, x.monto])).sort());
    return filas(a[k]) === filas(b[k]);
  });
}

// Lo que ya estaba al cerrar conserva el nombre de ese momento, aunque se haya renombrado
const conNombresDelCierre = (cifras, original) => Object.fromEntries(FIGURAS_RESUMEN.map((k) => [k,
  Array.isArray(cifras[k])
    ? cifras[k].map((x) => {
      const antes = x.id && original[k].find((o) => o.id === x.id);
      return antes ? { ...x, nombre: antes.nombre } : x;
    })
    : cifras[k]]));

// Los periodos cerrados cuyas cifras cambian al pasar de «antes» a «despues», ya recalculados.
// Quedan «corregido» y guardan las cifras del cierre; si vuelven a ser esas, deja de estarlo
export function resumenesCorregidos(antes, despues, fecha) {
  return despues.periodos.filter((p) => p.resumen && antes.periodos.some((x) => x.id === p.id && x.resumen))
    .flatMap((p) => {
      const nuevas = figurasDePeriodo(despues, p);
      if (mismasCifras(figurasDePeriodo(antes, p), nuevas)) return [];
      const { corregido, original: guardado, ...resumen } = p.resumen;
      const original = guardado ?? Object.fromEntries(FIGURAS_RESUMEN.map((k) => [k, resumen[k]]));
      return [{ ...p, resumen: mismasCifras(nuevas, original)
        ? { ...resumen, ...original }
        : { ...resumen, ...conNombresDelCierre(nuevas, original), corregido: corregido ?? fecha, original } }];
    });
}

// ---------- Cuadres ----------

// Un ajuste de cuadre dejó la app igual a la cuenta ese día. Si después se agrega, corrige o borra algo
// de antes, el ajuste podría estar compensándolo ya, y dejarlo igual lo contaría dos veces.
// Para cada cuenta devuelve los ajustes que podrían estar afectados, del más antiguo al más nuevo.
// «delta»: cuánto cambia lo que había en la cuenta hasta el día de ese ajuste
export function cuadresAfectados(datos, { guardar = [], eliminar = [] }) {
  const antes = (store, id) => (datos[store] ?? []).find((x) => x.id === id);
  const cambiados = [
    ...guardar.map((c) => ({ store: c.store, viejo: antes(c.store, c.obj.id), nuevo: c.obj })),
    ...eliminar.map((c) => ({ store: c.store, viejo: antes(c.store, c.id), nuevo: undefined })),
  ].filter((c) => (c.store === 'movimientos' || c.store === 'clases') &&
    (c.viejo ?? c.nuevo) !== undefined && (c.viejo ?? c.nuevo).tipo !== 'ajuste');
  const tocados = new Set([...guardar.map((c) => c.obj.id), ...eliminar.map((c) => c.id)]);

  return datos.cuentas.flatMap((cuenta) => {
    const hasta = (store, r, dia) => (r && r.fecha <= dia ? efectoEnCuenta(store, r, cuenta.id) : 0);
    const ajustes = datos.movimientos
      .filter((a) => a.tipo === 'ajuste' && a.cuenta_id === cuenta.id && !tocados.has(a.id))
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.orden ?? 0) - (b.orden ?? 0))
      .map((ajuste) => ({ ajuste, delta: suma(cambiados, (c) =>
        hasta(c.store, c.nuevo, ajuste.fecha) - hasta(c.store, c.viejo, ajuste.fecha)) }))
      .filter((x) => x.delta !== 0);
    if (ajustes.length === 0) return [];
    const soloNuevos = cambiados.every((c) => !c.viejo);
    const soloBorrados = cambiados.every((c) => !c.nuevo);
    return [{ cuenta, ajustes, accion: soloNuevos ? 'agregar' : soloBorrados ? 'borrar' : 'corregir' }];
  });
}

// El ajuste que ya compensaba ese cambio pasa a «a − delta»: el saldo no se cuenta dos veces. En 0 se elimina
export function descontarDeAjuste(cambios, { ajuste, delta }) {
  const monto = ajuste.monto - delta;
  return {
    guardar: [...(cambios.guardar ?? []), ...(monto === 0 ? [] : [{ store: 'movimientos', obj: { ...ajuste, monto } }])],
    eliminar: [...(cambios.eliminar ?? []), ...(monto === 0 ? [{ store: 'movimientos', id: ajuste.id }] : [])],
  };
}

// ---------- Ahorro y plan (Mi plata) ----------

// El ahorro está siempre en la cuenta de ingresos (config.cuenta_ingresos_id), se llame como se llame
export function cuentaDeAhorro(datos) {
  const ingresos = datos.config.find((c) => c.clave === 'cuenta_ingresos_id')?.valor;
  const cuenta = datos.cuentas.find((c) => c.id === ingresos);
  if (!cuenta) throw new Error('No se encontró la cuenta del ahorro');
  return cuenta;
}

// Orden en que se muestran las cuentas: la billetera, la del ahorro, el efectivo y el resto
export function posicionCuenta(datos) {
  const id = (clave) => datos.config.find((c) => c.clave === clave)?.valor;
  const billetera = id('billetera_id');
  const ahorro = id('cuenta_ingresos_id');
  return (c) => (c.id === billetera ? 0 : c.id === ahorro ? 1 : c.tipo === 'efectivo' ? 2 : 3);
}

// Lo que hay en la cuenta del ahorro y todavía no está apartado (negativo: quedó bajo el ahorro apartado)
export const sinApartar = (datos) => saldoCuenta(datos, cuentaDeAhorro(datos).id) - ahorroAcumulado(datos);

// Para ver cómo quedarían las cifras antes de guardar: un registro de ahorro todavía sin guardar
// cuenta como lo último registrado
export const conAhorro = (datos, registro) =>
  ({ ...datos, ahorro: [...datos.ahorro, { orden: Number.MAX_SAFE_INTEGER, ...registro }] });

export const conPeriodo = (datos, periodo) =>
  ({ ...datos, periodos: datos.periodos.map((p) => (p.id === periodo.id ? periodo : p)) });

// ---------- Meta de ahorro (a largo plazo, opcional) ----------

// «meta_ahorro» del periodo es el ahorro del mes (M_0). Esto es otra cosa: un total al que llegar.
// No reserva plata, así que no entra en ninguna fórmula de lo libre
export function leerMeta(datos) {
  const valor = (clave) => datos.config.find((c) => c.clave === clave)?.valor;
  const total = valor('meta_total');
  return total === undefined ? null : { total: Number(total), fecha: valor('meta_total_fecha') ?? null };
}

// Cuántos meses quedan: este y uno más por cada cierre mensual anterior a la fecha de la meta
export function mesesHastaMeta(cierre, fechaMeta) {
  let n = 1;
  while (sumarMeses(cierre, n - 1) < fechaMeta) n += 1;
  return n;
}

// Cómo va la meta; null si no hay
export function estadoMeta(datos, hoy) {
  const meta = leerMeta(datos);
  if (!meta) return null;
  const { ahorro, ahorroNeto, periodo } = cifrasPeriodo(datos, hoy);
  const cumplida = ahorro >= meta.total;
  const fechaLlego = !cumplida && meta.fecha !== null && meta.fecha <= hoy;
  // Se calcula sobre lo que faltaba al empezar el periodo (A − H): apartar durante el mes no la mueve
  const faltaba = Math.max(meta.total - (ahorro - ahorroNeto), 0);
  const conSugerencia = !cumplida && !fechaLlego && meta.fecha !== null && faltaba > 0;
  return {
    ...meta,
    cumplida,
    fechaLlego,
    porcentaje: Math.floor((Math.max(ahorro, 0) * 100) / meta.total), // hacia abajo: 100 solo al llegar
    sugerencia: conSugerencia ? Math.ceil(faltaba / mesesHastaMeta(periodo.cierre_estimado, meta.fecha)) : null,
  };
}

// ---------- Regla de "¿Me alcanza?" ----------

// La usa Inicio.
// Es una función pura: recibe las cifras ya calculadas y no lee ni guarda datos.

export const FRASES_COMPRA = {
  si: '¡Sí, alcanza!',
  noSinAhorro: 'No alcanza sin usar el ahorro del mes.',
  noNiConAhorro: 'No alcanza, ni usando el ahorro del mes.',
  noASecas: 'No alcanza.', // cuando no queda nada por apartar del ahorro del mes
  excede: 'Se supera lo que queda del presupuesto.',
  pocoMargen: 'Queda poco dinero libre.',
  apretado: 'Se cubre con el presupuesto, pero el mes está apretado.',
  ritmo: 'Queda poco presupuesto para los días que faltan.',
};

// Aviso por ritmo: lo que quedaría por día es menos que esta fracción del promedio diario del plan.
// Valor inicial, por revisar con el uso.
const FACTOR_RITMO = 0.5;

const exigirEntero = (nombre, v, minimo = -Infinity, maximo = Infinity) => {
  if (!Number.isSafeInteger(v) || v < minimo || v > maximo) throw new Error(`${nombre}: valor no válido (${v})`);
};

// Entre paréntesis, el símbolo de cada dato en las reglas:
//   monto (x), esPresupuesto (c ∈ P), disponible (D), presupuestoQueda (R), porApartar (M),
//   libreMaximo (L_max; null si no hay plan aprobado), porcentajePocoMargen (100·p),
//   presupuesto (B), traspasado (T), diasPeriodo (n), diasQueFaltan (d, contando hoy),
//   cuenta: la habitual de la categoría como { nombre, utilizable } (en la cuenta del ahorro, saldo − A), o null
export function evaluarCompra({
  monto, esPresupuesto, disponible, presupuestoQueda, porApartar,
  libreMaximo = null, porcentajePocoMargen = 20,
  presupuesto, traspasado = 0, diasPeriodo, diasQueFaltan, cuenta = null,
}) {
  exigirEntero('monto', monto, 1);
  if (typeof esPresupuesto !== 'boolean') throw new Error('esPresupuesto: tiene que ser true o false');
  exigirEntero('disponible', disponible);
  exigirEntero('presupuestoQueda', presupuestoQueda, 0);
  exigirEntero('porApartar', porApartar, 0);
  if (libreMaximo !== null) exigirEntero('libreMaximo', libreMaximo);
  exigirEntero('porcentajePocoMargen', porcentajePocoMargen, 0, 100);
  exigirEntero('presupuesto', presupuesto, 0);
  exigirEntero('traspasado', traspasado, 0);
  exigirEntero('diasPeriodo', diasPeriodo, 1);
  exigirEntero('diasQueFaltan', diasQueFaltan);
  if (cuenta !== null) exigirEntero('cuenta.utilizable', cuenta.utilizable);

  const libre = disponible - presupuestoQueda - porApartar; // L = D − R − M
  const sinCubrir = Math.max(monto - (esPresupuesto ? presupuestoQueda : 0), 0); // e
  const libreDespues = libre - sinCubrir; // L − e
  // τ = max(p·L_max, 0), multiplicado por 100 para comparar solo con enteros
  const umbralPor100 = libreMaximo === null ? 0 : Math.max(porcentajePocoMargen * libreMaximo, 0);

  const resultado = (respuesta, frases) => ({
    respuesta,
    frases,
    // El aviso de cuenta no cambia la respuesta, y con "no" se omite
    avisoCuenta: respuesta !== 'no' && cuenta !== null && monto > cuenta.utilizable
      ? `Ojo: en ${cuenta.nombre} no alcanza; usa otra cuenta o traspasa.`
      : null,
    sinCubrir,
    libre,
    libreDespues,
    umbral: umbralPor100 / 100,
  });

  if (monto > disponible || (sinCubrir > 0 && sinCubrir > libre)) {
    const usandoElAhorro = monto <= disponible && sinCubrir <= libre + porApartar;
    const siNo = porApartar > 0 ? FRASES_COMPRA.noNiConAhorro : FRASES_COMPRA.noASecas;
    return resultado('no', [usandoElAhorro ? FRASES_COMPRA.noSinAhorro : siNo]);
  }

  // Razones de "justo": se muestran todas las que apliquen, en este orden
  const razones = [];
  if (esPresupuesto && sinCubrir > 0) razones.push(FRASES_COMPRA.excede);
  if (libreDespues >= 0 && libreDespues * 100 < umbralPor100) razones.push(FRASES_COMPRA.pocoMargen);
  if (sinCubrir === 0 && libre < 0) razones.push(FRASES_COMPRA.apretado);
  // (R − x) / d < factor · (B − T) / n, sin dividir. Si la fecha de cierre ya pasó, d = 1
  const dias = Math.max(diasQueFaltan, 1);
  if (esPresupuesto && sinCubrir === 0 &&
      (presupuestoQueda - monto) * diasPeriodo < FACTOR_RITMO * (presupuesto - traspasado) * dias) {
    razones.push(FRASES_COMPRA.ritmo);
  }

  return razones.length > 0 ? resultado('justo', razones) : resultado('si', [FRASES_COMPRA.si]);
}
