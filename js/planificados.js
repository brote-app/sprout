// El estado de lo anotado como pendiente (tabla «planificados»). Lo usan Registrar y porvenir.js.
// Nada se guarda aquí: se devuelven registros a guardar ({store, obj}).
//
// Un planificado puede tener varios pagos: los movimientos con planificado_id = su id.
// Su estado sigue a los pagos (db.js lo revisa al guardar):
//   hecho     si los pagos suman al menos el estimado, o si se marcó a mano (hecho_a_mano)
//   pendiente si no
//   cancelado solo si no tiene pagos
// conEstados() agrega a unos cambios las actualizaciones de estado que esos cambios provocan.

import { pagosPlanificado, pagadoPlanificado } from './calc.js';

const plan = (obj) => ({ store: 'planificados', obj });
const vacio = (v) => v === undefined || v === null;

// Datos como quedarían con los cambios aplicados (solo movimientos y planificados)
function simular(datos, guardar, eliminar) {
  const aplicar = (store) => {
    const mapa = new Map(datos[store].map((x) => [x.id, x]));
    for (const { store: s, id } of eliminar) if (s === store) mapa.delete(id);
    for (const { store: s, obj } of guardar) {
      if (s !== store) continue;
      mapa.set(obj.id, Object.fromEntries(Object.entries(obj).filter(([, v]) => !vacio(v))));
    }
    return [...mapa.values()];
  };
  return { ...datos, movimientos: aplicar('movimientos'), planificados: aplicar('planificados') };
}

// Agrega a "guardar" las actualizaciones de estado de los planificados cuyos pagos cambian.
// No toca los cancelados (si uno cancelado recibe un pago, db.js lo rechaza).
export function conEstados(datos, guardar, eliminar = []) {
  const afectados = new Set();
  const antes = (id) => datos.movimientos.find((m) => m.id === id);
  for (const { store, id } of eliminar) {
    if (store === 'movimientos') afectados.add(antes(id)?.planificado_id);
  }
  for (const { store, obj } of guardar) {
    if (store === 'movimientos') {
      afectados.add(antes(obj.id)?.planificado_id);
      afectados.add(obj.planificado_id);
    }
    if (store === 'planificados') afectados.add(obj.id);
  }
  afectados.delete(undefined);
  afectados.delete(null);

  const despues = simular(datos, guardar, eliminar);
  const extra = [];
  for (const id of afectados) {
    const p = despues.planificados.find((x) => x.id === id);
    if (!p || p.estado === 'cancelado') continue;
    const pagado = pagadoPlanificado(despues, id);
    const completo = pagosPlanificado(despues, id).length > 0 && pagado >= p.monto_estimado;
    const estado = completo || p.hecho_a_mano ? 'hecho' : 'pendiente';
    if (estado !== p.estado) extra.push(plan({ ...p, estado, hecho_a_mano: estado === 'hecho' ? p.hecho_a_mano : undefined }));
  }

  // Si el planificado ya venía en "guardar", su nueva versión reemplaza a la anterior
  const reemplazados = new Set(extra.map((c) => c.obj.id));
  return [...guardar.filter((c) => !(c.store === 'planificados' && reemplazados.has(c.obj.id))), ...extra];
}

// Lo da por hecho aunque los pagos no completen el estimado
export const marcarHecho = (p) => plan({ ...p, estado: 'hecho', hecho_a_mano: true });
