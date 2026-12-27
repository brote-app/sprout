// Lo que está por venir: pagos y dinero por recibir (store «planificados»).
// Son funciones puras: reciben los datos y devuelven los cambios { guardar, eliminar },
// que se aplican juntos con aplicarCambios. No leen ni guardan nada.
//
// Cada cosa resuelta queda con un solo movimiento. Si algo llega en partes, se divide en dos
// registros (lo recibido y el resto); «grupo_id» dice que vienen del mismo.
import {
  mesDe, cifrasPeriodo, faltaPlanificado, pagosPlanificado, fechaRepeticion, saldoCuenta,
} from './calc.js';
import { conEstados } from './planificados.js';

const registro = (obj) => ({ store: 'planificados', obj });
const unaVez = { cada_mes: undefined, dia_mensual: undefined };
const nuevoId = () => crypto.randomUUID();

// El día del mes con que se repite. Se guarda aparte para que un 31 no se quede en 28
const diaDe = (p) => p.dia_mensual ?? Number(p.vence.slice(8));

// La siguiente vez de algo mensual, contada desde la fecha programada
export function siguienteVez(p) {
  const dia = diaDe(p);
  const vence = fechaRepeticion(p.vence, 1, dia);
  const r = {
    id: nuevoId(), mes: mesDe(vence), nombre: p.nombre, tipo: p.tipo, categoria_id: p.categoria_id,
    monto_estimado: p.monto_estimado, estado: 'pendiente', vence, cada_mes: true, dia_mensual: dia,
  };
  if (p.cuenta_id) r.cuenta_id = p.cuenta_id;
  if (p.cuenta_destino_id) r.cuenta_destino_id = p.cuenta_destino_id;
  if (p.tipo_gasto) r.tipo_gasto = p.tipo_gasto;
  if (p.nota) r.nota = p.nota;
  if (p.persona_id) r.persona_id = p.persona_id;
  return r;
}

// Cuántas veces cae antes del horizonte (1 si no se repite)
export function vecesHasta(p, horizonte) {
  if (!p.cada_mes || !p.vence || p.vence > horizonte) return 1;
  let veces = 1;
  while (fechaRepeticion(p.vence, veces, diaDe(p)) <= horizonte) veces += 1;
  return veces;
}

const dentro = (vence, horizonte) => !vence || vence <= horizonte;

const marcaDe = (datos, categoriaId) => datos.categorias.find((c) => c.id === categoriaId)?.tipo_default;

// Lo que cambia con la categoría de un pago: la cuenta que se propondrá al pagarlo
function cuentaPropuesta(datos, categoriaId) {
  const categoria = datos.categorias.find((c) => c.id === categoriaId);
  return categoria?.cuenta_id ?? datos.config.find((c) => c.clave === 'billetera_id')?.valor;
}

// El detalle es opcional: sin él, algo por venir se llama como su categoría y un traspaso, como sus cuentas
export function nombreSinDetalle(datos, { tipo, categoria_id, cuenta_id, cuenta_destino_id }) {
  const nombre = (lista, id) => lista.find((x) => x.id === id)?.nombre ?? '';
  if (tipo === 'traspaso') return `${nombre(datos.cuentas, cuenta_id)} → ${nombre(datos.cuentas, cuenta_destino_id)}`;
  return tipo === 'tramite' ? '' : nombre(datos.categorias, categoria_id);
}

// Lo que se escribió como detalle ('' si el nombre es el que le puso la app)
export const detalleEscrito = (datos, p) => (p.nombre === nombreSinDetalle(datos, p) ? '' : p.nombre);

// f: { tipo, monto, nombre, categoriaId, vence, repite, personaId }. personaId: para quién se paga o de quién
// llega (opcional). nombre puede venir vacío
// Un gasto de una categoría de presupuesto va dentro del presupuesto; uno de libre se reserva aparte
export function crearPorVenir(datos, f, hoy) {
  const r = {
    id: nuevoId(), mes: mesDe(f.vence || hoy), nombre: f.nombre.trim() || nombreSinDetalle(datos, { tipo: f.tipo, categoria_id: f.categoriaId }), tipo: f.tipo,
    categoria_id: f.categoriaId, monto_estimado: f.monto, estado: 'pendiente',
  };
  if (f.tipo === 'gasto') {
    r.cuenta_id = cuentaPropuesta(datos, f.categoriaId);
    r.tipo_gasto = marcaDe(datos, f.categoriaId);
  }
  if (f.personaId) r.persona_id = f.personaId;
  if (f.vence) r.vence = f.vence;
  if (f.vence && f.repite) {
    r.cada_mes = true;
    r.dia_mensual = Number(f.vence.slice(8));
  }
  return { guardar: [registro(r)], eliminar: [] };
}

// Si un pendiente se estaba descontando del disponible: lo sin fecha y lo que vence hasta el horizonte.
// Lo que vence después todavía no entraba en las cifras. Sin horizonte (no hay plan) se da por descontado
export const seDescontaba = (p, horizonte) => !p.vence || horizonte === undefined || p.vence <= horizonte;

// Lo que se le dice a quien paga o recibe menos de lo anotado cuando el resto no queda pendiente.
// Un gasto que ya no falta deja de descontarse del disponible, si es que se descontaba; un ingreso que ya no llega
// solo deja de esperarse
export const quedaDelResto = (tipo, descontaba = true) => {
  if (tipo !== 'gasto') return 'ya no se esperan';
  return descontaba ? 'ya no quedan por pagar ni se descuentan del disponible' : 'ya no quedan por pagar';
};
export const siEsMenor = (tipo, descontaba = true) => {
  if (tipo !== 'gasto') return 'queda recibido';
  return descontaba ? 'queda pagado y lo que falta ya no se descuenta del disponible' : 'queda pagado';
};

// m: el movimiento que lo paga o lo recibe. Queda resuelto aunque el monto sea otro.
// Con dejarResto (solo si el monto es menor), lo que falta sigue pendiente, de una sola vez
export function resolverPorVenir(datos, p, m, { dejarResto = false } = {}) {
  if (p.estado !== 'pendiente') throw new Error(`«${p.nombre}» ya no está pendiente`);
  const falta = faltaPlanificado(datos, p);
  const queda = dejarResto && m.monto < falta;
  const guardar = [];
  if (queda) {
    const grupo = p.grupo_id ?? p.id;
    const resuelto = p.monto_estimado - falta + m.monto;
    guardar.push(
      registro({ ...p, ...unaVez, monto_estimado: resuelto, estado: 'hecho', grupo_id: grupo }),
      registro({ ...p, ...unaVez, id: nuevoId(), orden: undefined, monto_estimado: falta - m.monto, grupo_id: grupo }),
    );
  } else {
    guardar.push(registro({ ...p, ...unaVez, estado: 'hecho', hecho_a_mano: m.monto < falta ? true : undefined }));
  }
  if (p.cada_mes) guardar.push(registro(siguienteVez(p)));
  guardar.push({ store: 'movimientos', obj: { ...m, planificado_id: p.id } });
  return { guardar, eliminar: [] };
}

// Borrar un movimiento: lo que había resuelto vuelve a quedar pendiente, de una sola vez.
// reaparece: { nombre, monto } para mostrarlo antes de borrar (o null)
export function borrarMovimientoResuelto(datos, m) {
  const eliminar = [{ store: 'movimientos', id: m.id }];
  const p = datos.planificados.find((x) => x.id === m.planificado_id);
  if (!p) return { guardar: [], eliminar, reaparece: null };

  // Varios pagos en un mismo registro: solo pasa con datos anteriores
  if (pagosPlanificado(datos, p.id).length > 1) {
    return { guardar: conEstados(datos, [], eliminar), eliminar, reaparece: { nombre: p.nombre, monto: m.monto } };
  }

  const resto = p.grupo_id && datos.planificados.find((x) =>
    x.id !== p.id && x.grupo_id === p.grupo_id && x.estado === 'pendiente');
  if (resto) {
    const monto = resto.monto_estimado + p.monto_estimado;
    return {
      guardar: [registro({ ...resto, monto_estimado: monto })],
      eliminar: [...eliminar, { store: 'planificados', id: p.id }],
      reaparece: { nombre: p.nombre, monto },
    };
  }
  return {
    guardar: [registro({ ...p, estado: 'pendiente', hecho_a_mano: undefined })],
    eliminar,
    reaparece: { nombre: p.nombre, monto: p.monto_estimado },
  };
}

// Corregir un monto pagado o recibido cuando quedó un resto pendiente: el resto se ajusta solo con la diferencia.
// antes y m: el movimiento antes y después de corregirlo. No incluye el movimiento en los cambios.
// Devuelve null si no hay nada que ajustar; si no, { guardar, eliminar, nombre, queda }
export function corregirResuelto(datos, antes, m) {
  const p = datos.planificados.find((x) => x.id === m.planificado_id);
  const diferencia = m.monto - antes.monto;
  if (!p?.grupo_id || p.estado !== 'hecho' || diferencia === 0) return null;
  const resto = datos.planificados.find((x) =>
    x.id !== p.id && x.grupo_id === p.grupo_id && x.estado === 'pendiente');
  if (!resto) return null;

  const queda = Math.max(resto.monto_estimado - diferencia, 0);
  // Entre lo resuelto y el resto siguen sumando lo que se esperaba
  const resuelto = registro({
    ...p, monto_estimado: p.monto_estimado + Math.min(diferencia, resto.monto_estimado), hecho_a_mano: undefined,
  });
  let cambios;
  if (queda > 0) {
    cambios = { guardar: [resuelto, registro({ ...resto, monto_estimado: queda })], eliminar: [] };
  } else {
    cambios = quitarPorVenir(resto, { soloEstaVez: true }); // si el resto se repetía, la siguiente se mantiene
    cambios.guardar.unshift(resuelto);
  }
  return { ...cambios, nombre: resto.nombre, queda };
}

// f: { monto, nombre, categoriaId, vence, repite }
// soloEstaVez (algo mensual que sigue repitiéndose): esta queda aparte con los cambios,
// y la siguiente se programa como estaba
export function editarPorVenir(datos, p, f, { soloEstaVez = false } = {}) {
  const r = {
    ...p, nombre: f.nombre.trim() || nombreSinDetalle(datos, { tipo: p.tipo, categoria_id: f.categoriaId }), categoria_id: f.categoriaId, monto_estimado: f.monto,
    vence: f.vence || undefined, mes: f.vence ? mesDe(f.vence) : p.mes,
    // Quien no lo manda (el cierre) no lo cambia
    ...('personaId' in f && { persona_id: f.personaId || undefined }),
  };
  if (r.tipo === 'gasto' && f.categoriaId !== p.categoria_id) {
    r.cuenta_id = cuentaPropuesta(datos, f.categoriaId);
    r.tipo_gasto = marcaDe(datos, f.categoriaId);
  }

  return conRepeticion(p, r, f, soloEstaVez);
}

// Cierra una edición: p es como estaba y r como queda
function conRepeticion(p, r, f, soloEstaVez) {
  const repite = Boolean(f.vence) && f.repite;
  const aparte = Boolean(p.cada_mes) && repite && soloEstaVez;
  if (repite && !aparte) {
    r.cada_mes = true;
    r.dia_mensual = p.cada_mes && f.vence === p.vence ? diaDe(p) : Number(f.vence.slice(8));
  } else {
    Object.assign(r, unaVez);
  }

  return { guardar: [registro(r), ...(aparte ? [registro(siguienteVez(p))] : [])], eliminar: [] };
}

// Con soloEstaVez, algo mensual se salta esta vez y sigue desde la siguiente
export function quitarPorVenir(p, { soloEstaVez = false } = {}) {
  return {
    guardar: p.cada_mes && soloEstaVez ? [registro(siguienteVez(p))] : [],
    eliminar: [{ store: 'planificados', id: p.id }],
  };
}

// Los cambios que deshacen otros. datos: como estaban antes de aplicarlos
export function inverso(datos, { guardar = [], eliminar = [] }) {
  const antes = (store, id) => datos[store].find((x) => x.id === id);
  const r = { guardar: [], eliminar: [] };
  for (const { store, obj } of guardar) {
    const previo = antes(store, obj.id);
    if (previo) r.guardar.push({ store, obj: previo });
    else r.eliminar.push({ store, id: obj.id });
  }
  for (const { store, id } of eliminar) {
    const previo = antes(store, id);
    if (previo) r.guardar.push({ store, obj: previo });
  }
  return r;
}

const porFecha = (a, b) => (a.vence ?? '9999').localeCompare(b.vence ?? '9999') || (a.orden ?? 0) - (b.orden ?? 0);

export const esPorVenir = (p) => p.tipo === 'gasto' || p.tipo === 'ingreso';
export const esDeHacer = (p) => p.tipo === 'traspaso' || p.tipo === 'tramite';

// Pendientes separados según el horizonte. Antes: atrasados, sin fecha y lo que viene
function separar(datos, hoy, cuales) {
  const cifras = cifrasPeriodo(datos, hoy);
  if (!cifras) return null;
  const grupo = (p) => (p.vence && p.vence < hoy ? 0 : p.vence ? 2 : 1);
  const pendientes = datos.planificados.filter((p) => p.estado === 'pendiente' && cuales(p));
  return {
    cierre: cifras.periodo.cierre_estimado,
    horizonte: cifras.horizonte,
    antes: pendientes.filter((p) => dentro(p.vence, cifras.horizonte))
      .sort((a, b) => grupo(a) - grupo(b) || porFecha(a, b)),
    despues: pendientes.filter((p) => !dentro(p.vence, cifras.horizonte)).sort(porFecha),
  };
}

// Pagos e ingresos por venir
export const listaPorVenir = (datos, hoy) => separar(datos, hoy, esPorVenir);

// ---------- Por hacer: traspasos y trámites ----------
// No cambian las cifras. Un traspaso se resuelve con su movimiento (resolverPorVenir);
// un trámite no mueve plata y se marca a mano

export const listaPorHacer = (datos, hoy) => separar(datos, hoy, esDeHacer);

// f: { tipo, nombre, monto, origen, destino, vence, repite }
function conDatosDeHacer(datos, r, f) {
  r.nombre = f.nombre.trim() || nombreSinDetalle(datos, { tipo: r.tipo, cuenta_id: f.origen, cuenta_destino_id: f.destino });
  r.vence = f.vence || undefined;
  if (r.tipo === 'traspaso') {
    r.monto_estimado = f.monto;
    r.cuenta_id = f.origen;
    r.cuenta_destino_id = f.destino;
  }
  return r;
}

export function crearPorHacer(datos, f, hoy) {
  const r = conDatosDeHacer(datos, {
    id: nuevoId(), mes: mesDe(f.vence || hoy), tipo: f.tipo, monto_estimado: 0, estado: 'pendiente',
  }, f);
  if (f.vence && f.repite) {
    r.cada_mes = true;
    r.dia_mensual = Number(f.vence.slice(8));
  }
  return { guardar: [registro(r)], eliminar: [] };
}

// El tipo no cambia al editar. soloEstaVez: como en editarPorVenir
export function editarPorHacer(datos, p, f, { soloEstaVez = false } = {}) {
  const r = conDatosDeHacer(datos, { ...p, mes: f.vence ? mesDe(f.vence) : p.mes }, f);
  return conRepeticion(p, r, f, soloEstaVez);
}

export function hacerTramite(p) {
  if (p.tipo !== 'tramite' || p.estado !== 'pendiente') throw new Error(`«${p.nombre}» no es un trámite pendiente`);
  const hecho = registro({ ...p, ...unaVez, estado: 'hecho', hecho_a_mano: true });
  return { guardar: [hecho, ...(p.cada_mes ? [registro(siguienteVez(p))] : [])], eliminar: [] };
}

// Primero el monto más cercano; si empatan, la fecha más antigua (sin fecha al final) y el orden de registro
function porCercania(datos, monto) {
  const distancia = (p) => Math.abs(faltaPlanificado(datos, p) - monto);
  return (a, b) => distancia(a) - distancia(b) || porFecha(a, b);
}

// Al registrar un gasto o ingreso: lo de «Antes del cierre» de la misma categoría, con cualquier monto
export function coincidencias(datos, { tipo, categoriaId, monto }, hoy) {
  const lista = listaPorVenir(datos, hoy);
  if (!lista) return [];
  return lista.antes.filter((p) => p.tipo === tipo && p.categoria_id === categoriaId)
    .sort(porCercania(datos, monto));
}

// Al registrar un traspaso: los de «Por hacer» que no están en «Más adelante», con el mismo origen y destino
// y cualquier monto
export function coincidenciasDeTraspaso(datos, { origen, destino, monto }, hoy) {
  const lista = listaPorHacer(datos, hoy);
  if (!lista) return [];
  return lista.antes.filter((p) => p.tipo === 'traspaso' && p.cuenta_id === origen && p.cuenta_destino_id === destino)
    .sort(porCercania(datos, monto));
}

// Cuánto depositar en la cuenta del día a día (la billetera) para cubrir lo que sale de ella antes del cierre:
// pagos por pagar y traspasos por hacer que parten de ahí, menos lo que ya tiene. null: no hay plan o billetera
export function sugerenciaParaBilletera(datos, hoy) {
  const cuentaId = datos.config.find((c) => c.clave === 'billetera_id')?.valor;
  const porVenir = listaPorVenir(datos, hoy);
  const porHacer = listaPorHacer(datos, hoy);
  if (!porVenir || !porHacer || !datos.cuentas.some((c) => c.id === cuentaId)) return null;
  const sale = [
    ...porVenir.antes.filter((p) => p.tipo === 'gasto' && (p.cuenta_id ?? cuentaPropuesta(datos, p.categoria_id)) === cuentaId),
    ...porHacer.antes.filter((p) => p.tipo === 'traspaso' && p.cuenta_id === cuentaId),
  ];
  const comprometido = sale.reduce((total, p) => total + faltaPlanificado(datos, p), 0);
  const saldo = saldoCuenta(datos, cuentaId);
  return { cuentaId, comprometido, saldo, sugerido: Math.max(comprometido - saldo, 0) };
}
