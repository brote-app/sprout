// Historial de cambios del periodo y lo libre máximo (L_max), la base del aviso de «poco margen».
// Son funciones puras. El historial solo crece: db.js agrega cada evento en la misma transacción que el cambio.
//
// Evento de inicio:  { id, n, fecha, tipo: 'inicio', periodo_id, estado: { store: [registros] } }
// Evento de cambio:  { id, n, fecha, tipo: 'cambio', deshacer?, cambios: [{ store, id, antes?, despues? }] }
import { cifrasPeriodo, periodoActual, miParte } from './calc.js';

// Los stores de los que dependen las cifras del plan
export const CON_HISTORIAL = [
  'cuentas', 'categorias', 'personas', 'movimientos', 'planificados', 'ahorro', 'periodos', 'clases',
  'cobros_clase', // del sistema anterior de clases: se mantiene para leer historiales guardados antes
];

// Dos registros son iguales si tienen los mismos datos, sin importar el orden de los campos
function iguales(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const campos = Object.keys(a);
  return campos.length === Object.keys(b).length && campos.every((k) => k in b && iguales(a[k], b[k]));
}

const claveDe = (c) => `${c.store}|${c.id}`;

// El resumen de un periodo cerrado no entra en ninguna cifra: para el historial no cuenta. Si contara,
// recalcularlo parecería una edición del plan
const sinResumen = (store, r) => {
  if (store !== 'periodos' || !r) return r;
  const { resumen, ...resto } = r;
  return resto;
};
const mismoRegistro = (store, a, b) => iguales(sinResumen(store, a), sinResumen(store, b));

const cambio = (store, id, antes, despues) => ({
  store, id, ...(antes && { antes }), ...(despues && { despues }),
});

// ---------- Anotar ----------

// El evento que corresponde a una escritura, o null si no hay nada que anotar.
// antes y despues: la base como { store: Map(id → registro) }. tocados: [{ store, id }]
export function eventoDe({ antes, despues, tocados, fecha, deshacer = false }) {
  const historial = [...antes.historial.values()];
  const n = Math.max(0, ...historial.map((e) => e.n)) + 1;
  const base = { id: crypto.randomUUID(), n, fecha };

  const nuevo = [...despues.periodos.values()].find((p) => !antes.periodos.has(p.id));
  const vigente = periodoActual({ periodos: [...despues.periodos.values()] });
  // Aprobar un plan abre un periodo: se guarda cómo quedó todo en ese momento
  if (nuevo && nuevo.id === vigente?.id) {
    const estado = Object.fromEntries(CON_HISTORIAL.map((s) => [s, [...despues[s].values()]]));
    return { ...base, fecha: nuevo.fecha, tipo: 'inicio', periodo_id: nuevo.id, estado: structuredClone(estado) };
  }
  if (antes.periodos.size === 0) return null; // sin plan aprobado no hay L_max

  const unicos = new Map(tocados.filter((t) => CON_HISTORIAL.includes(t.store)).map((t) => [claveDe(t), t]));
  const cambios = [...unicos.values()]
    .map(({ store, id }) => cambio(store, id, antes[store].get(id), despues[store].get(id)))
    .filter((c) => !mismoRegistro(c.store, c.antes, c.despues));
  if (cambios.length === 0) return null;
  return { ...base, tipo: 'cambio', ...(deshacer && { deshacer: true }), cambios: structuredClone(cambios) };
}

// ---------- Deshacer y correcciones ----------

// "Deshacer" deja todo como si no hubiera pasado: se quitan el cambio deshecho y el que lo deshace
function sinDeshechos(eventos) {
  const quedan = [];
  for (const ev of eventos) {
    if (ev.deshacer) {
      const porClave = new Map(ev.cambios.map((c) => [claveDe(c), c]));
      const i = quedan.findLastIndex((e) => e.cambios.length === porClave.size && e.cambios.every((c) => {
        const v = porClave.get(claveDe(c));
        return v && iguales(v.despues, c.antes) && iguales(v.antes, c.despues);
      }));
      if (i >= 0) {
        quedan.splice(i, 1);
        continue;
      }
    }
    quedan.push(ev);
  }
  return quedan;
}

// Lo que se corrige: un movimiento o una clase que ya existía (editado o borrado),
// o el saldo inicial de una cuenta o de una persona
const esCorregido = (c) => Boolean(c.antes) && (c.store === 'movimientos' || c.store === 'clases' ||
  ((c.store === 'cuentas' || c.store === 'personas') && Boolean(c.despues) &&
    c.antes.saldo_inicial !== c.despues.saldo_inicial));

const esAjuste = (c) => c.store === 'movimientos' && c.antes?.tipo === 'ajuste';

// Una corrección se aplica donde estaba lo erróneo, como si se hubiera registrado bien desde el principio.
// Al responder «Sí» a un ajuste de cuadre cambian juntos el ajuste y lo que cubría: cada ajuste se corrige
// donde apareció él, y lo demás donde estaba lo erróneo (si es nuevo, en el primer cuadre que ya lo incluía).
// Lo que después cambió por otro motivo no se reescribe: se corrige en el momento de la corrección.
// Modifica "base" (el estado inicial) y devuelve los eventos ya corregidos
function conCorrecciones(base, eventos) {
  const listos = [];
  const toca = (desde, clave) => listos.slice(desde).some((e) => e.cambios.some((c) => claveDe(c) === clave));
  // Dónde apareció un registro: en un cambio del periodo o, si es anterior, en el estado inicial (-1)
  const origenDe = (corregido) => listos.findLastIndex((e) =>
    e.cambios.some((c) => claveDe(c) === claveDe(corregido) && !c.antes));
  for (const ev of eventos) {
    const corregidos = ev.cambios.filter(esCorregido);
    if (corregidos.length === 0) {
      listos.push(ev);
      continue;
    }
    const erroneo = corregidos.find((c) => !esAjuste(c));
    const general = erroneo ? origenDe(erroneo) : Math.min(...corregidos.map(origenDe));
    // Los destinos se calculan antes de unir nada, que los movería
    // (un ajuste anterior a lo corregido cambia recién con ello: antes de eso no hay qué compensar)
    const destinos = ev.cambios.map((c) => [c, esAjuste(c) ? Math.max(origenDe(c), general) : general]);
    const resto = [];
    for (const [c, origen] of destinos) {
      if (toca(origen + 1, claveDe(c))) {
        resto.push(c);
      } else if (origen < 0) {
        if (c.despues) base[c.store].set(c.id, c.despues);
        else base[c.store].delete(c.id);
      } else {
        const cambios = listos[origen].cambios;
        const i = cambios.findIndex((x) => claveDe(x) === claveDe(c));
        const unido = cambio(c.store, c.id, i >= 0 ? cambios[i].antes : c.antes, c.despues);
        listos[origen] = {
          ...listos[origen],
          cambios: i >= 0 ? cambios.with(i, unido) : [...cambios, unido],
        };
      }
    }
    if (resto.length > 0) listos.push({ ...ev, cambios: resto });
  }
  return listos;
}

// Un saldado anotado después con una fecha anterior cuenta desde su fecha
function conSaldadosEnSuFecha(eventos) {
  const lista = [];
  for (const ev of eventos) {
    const m = ev.cambios.length === 1 && !ev.cambios[0].antes && ev.cambios[0].despues;
    if (m && ev.cambios[0].store === 'movimientos' && m.tipo === 'pago_persona' && m.fecha < ev.fecha) {
      const i = lista.findIndex((x) => x.fecha > m.fecha);
      lista.splice(i < 0 ? lista.length : i, 0, { ...ev, fecha: m.fecha });
    } else {
      lista.push(ev);
    }
  }
  return lista;
}

// ---------- Calcular ----------

const comoDatos = (estado) =>
  Object.fromEntries(CON_HISTORIAL.map((s) => [s, [...estado[s].values()]]));

const libreEn = (estado, fecha) => cifrasPeriodo(comoDatos(estado), fecha).libre;

function aplicar(estado, cambios) {
  const r = Object.fromEntries(CON_HISTORIAL.map((s) => [s, new Map(estado[s])]));
  for (const c of cambios) {
    if (c.despues) r[c.store].set(c.id, c.despues);
    else r[c.store].delete(c.id);
  }
  return r;
}

// El mismo gasto como si solo hubiera pagado mi parte yo: sirve para separar
// «pagué otro monto» de la plata que entra por compensar
const soloMiParte = (estado, m) => {
  const { division, pagado_por_persona_id: pagador, ...resto } = m;
  return {
    ...resto,
    monto: miParte(m),
    cuenta_id: m.cuenta_id ?? estado.cuentas.keys().next().value,
  };
};

// Cuánto de este cambio mueve L_max junto con lo libre (lo demás solo puede subirlo)
function ajusteDe(estado, cambios, fecha, libreAntes, libreDespues) {
  const toca = (...stores) => cambios.some((c) => stores.includes(c.store));
  // (un movimiento registrado y luego borrado queda sin «antes» ni «despues»: no cuenta)
  const nuevos = cambios.filter((c) => c.store === 'movimientos' && !c.antes && c.despues);
  if (nuevos.length === 0) {
    // Por venir, edición del plan y ahorro
    return toca('planificados', 'periodos', 'ahorro', 'categorias') ? libreDespues - libreAntes : 0;
  }
  // Registrar plata que se movió. Si además paga algo anotado, la diferencia con lo anotado es un ajuste
  if (!toca('planificados') || !nuevos.some((c) => c.despues.tipo === 'gasto')) return 0;
  // Pagar algo que ya estaba anotado para otra persona no cambia lo libre: sale la plata y queda debiéndola
  const eraParaOtra = (c) => Boolean(estado.planificados.get(c.despues.planificado_id)?.persona_id);
  const referencia = cambios.map((c) => (nuevos.includes(c) && c.despues.tipo === 'gasto' && !eraParaOtra(c)
    ? { ...c, despues: soloMiParte(estado, c.despues) } : c));
  return libreEn(aplicar(estado, referencia), fecha) - libreAntes;
}

const SIN_HISTORIAL = { maximo: null, completo: false };

// L_max del periodo vigente en la fecha "hoy". null si no hay plan aprobado.
// completo = false: el historial no alcanza para calcularlo (el plan se aprobó antes de que existiera,
// o hay cambios que no quedaron anotados). En ese caso no se inventa un valor
export function libreMaximo(datos, hoy) {
  const periodo = periodoActual(datos);
  if (!periodo) return null;
  const historial = [...(datos.historial ?? [])].sort((a, b) => a.n - b.n);
  const inicio = historial.findLast((e) => e.tipo === 'inicio' && e.periodo_id === periodo.id);
  if (!inicio) return SIN_HISTORIAL;

  let estado = Object.fromEntries(CON_HISTORIAL.map((s) =>
    [s, new Map((inicio.estado[s] ?? []).map((r) => [r.id, r]))]));
  const eventos = conSaldadosEnSuFecha(conCorrecciones(estado,
    sinDeshechos(historial.filter((e) => e.tipo === 'cambio' && e.n > inicio.n))));

  let fecha = inicio.fecha;
  let maximo = libreEn(estado, fecha);
  // Al pasar los días puede avanzar el horizonte: entran gastos y L_max se mueve lo mismo
  const avanzarA = (nueva) => {
    if (nueva <= fecha) return;
    maximo += libreEn(estado, nueva) - libreEn(estado, fecha);
    fecha = nueva;
  };
  for (const ev of eventos) {
    avanzarA(ev.fecha);
    const antes = libreEn(estado, fecha);
    const siguiente = aplicar(estado, ev.cambios);
    const despues = libreEn(siguiente, fecha);
    maximo = Math.max(maximo + ajusteDe(estado, ev.cambios, fecha, antes, despues), despues);
    estado = siguiente;
  }
  avanzarA(hoy);

  // Lo reconstruido tiene que coincidir con lo guardado
  const coincide = CON_HISTORIAL.every((s) => {
    const guardados = datos[s] ?? [];
    return guardados.length === estado[s].size && guardados.every((r) => mismoRegistro(s, r, estado[s].get(r.id)));
  });
  return coincide ? { maximo, completo: true } : SIN_HISTORIAL;
}
