// Clases particulares: anotar, estado de pago y resúmenes. Funciones puras, sin pantalla ni base de datos.
// Una clase: { id, persona_id, fecha, monto, ya_me_pago?, cuenta_id? }. Si está pendiente, parcial o pagada
// no se guarda: sale del libro de cuentas con esa persona (libro.js).

import { mesesEntre, periodoActual, clasesVigentes } from './calc.js';
import { eventosDePersona, libroSiCalza, estadoClase, ingresosDeClases } from './libro.js';

const suma = (xs, f) => xs.reduce((s, x) => s + f(x), 0);

export const mesDeClase = (c) => c.fecha.slice(0, 7);

// La fecha de la partida es la del primer plan aprobado. null si no hay plan
export const fechaPartida = (datos) =>
  (datos.periodos ?? []).reduce((min, p) => (min === null || p.fecha < min ? p.fecha : min), null);

// Gastos, ingresos y traspasos tampoco pueden ser anteriores a la partida: los saldos cargados ya los reflejan.
// El mismo día de la partida sí se puede
export const DESDE_LA_PARTIDA = ['gasto', 'ingreso', 'transferencia', 'prestamo'];

export const textoAnteriorAPartida = (partida) => {
  const [a, m, d] = partida.split('-').map(Number);
  return `La fecha no puede ser anterior a tu partida (${d}/${m}/${a}).`;
};

export function errorFechaMovimiento(datos, fecha) {
  const partida = fechaPartida(datos);
  return partida === null || fecha >= partida ? null : textoAnteriorAPartida(partida);
}

// Por qué no se puede anotar una clase en esa fecha (null: se puede)
export function errorFechaClase(datos, fecha) {
  const partida = fechaPartida(datos);
  if (partida === null || fecha >= partida) return null;
  const [a, m, d] = partida.split('-').map(Number);
  return `La clase no puede ser anterior a tu partida (${d}/${m}/${a}). Lo que te debían de antes va en «Me debe».`;
}

// Los cambios para guardar una clase nueva. La primera vez, su monto queda como valor habitual de la persona;
// después, un monto distinto vale solo para esa clase
export function cambiosAlAnotar(datos, clase) {
  const persona = datos.personas.find((p) => p.id === clase.persona_id);
  return [
    ...(persona && persona.valor_clase === undefined
      ? [{ store: 'personas', obj: { ...persona, valor_clase: clase.monto } }] : []),
    { store: 'clases', obj: clase },
  ];
}

// ---------- Estudiantes ----------

// La marca «Estudiante» de la ficha. Mientras no se haya tocado, lo es quien tiene valor habitual o clases
export const esEstudiante = (datos, persona) => persona.estudiante ??
  (persona.valor_clase !== undefined || clasesVigentes(datos).some((c) => c.persona_id === persona.id));

// Les estudiantes suelen pagar a la cuenta de ingresos: viene elegida si está activa ('' si no)
export const cuentaDePagoDeEstudiantes = (datos) => {
  const id = datos.config.find((c) => c.clave === 'cuenta_ingresos_id')?.valor;
  return datos.cuentas.find((c) => c.id === id && c.activa)?.id ?? '';
};

// ---------- Estado de pago ----------

// { claseId → { estado: 'pendiente' | 'parcial' | 'pagada', falta, compensacion } }
export function estadosDeClases(datos) {
  const partida = fechaPartida(datos);
  const estados = new Map();
  const libros = new Map();
  for (const c of clasesVigentes(datos)) {
    if (c.ya_me_pago) {
      estados.set(c.id, { estado: 'pagada', falta: 0, compensacion: false });
      continue;
    }
    if (!libros.has(c.persona_id)) {
      libros.set(c.persona_id, libroSiCalza(eventosDePersona(datos, c.persona_id, partida ?? c.fecha)));
    }
    const libro = libros.get(c.persona_id);
    if (!libro) {
      estados.set(c.id, { estado: 'sin_calzar', falta: 0, compensacion: false });
      continue;
    }
    const { estado, falta, compensacion } = estadoClase(libro, c.id);
    estados.set(c.id, { estado, falta, compensacion });
  }
  return estados;
}

const porFecha = (a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : (a.orden ?? 0) - (b.orden ?? 0));

// La pantalla de Clases: lo del periodo agrupado por persona, y aparte lo anterior que sigue sin pagarse
// (no se suma al total del periodo). null si no hay plan aprobado
export function vistaClases(datos) {
  const periodo = periodoActual(datos);
  if (!periodo) return null;
  const estados = estadosDeClases(datos);
  const filas = clasesVigentes(datos).map((c) => ({ clase: c, ...estados.get(c.id) }))
    .sort((a, b) => porFecha(a.clase, b.clase));
  const nombre = (id) => datos.personas.find((p) => p.id === id)?.nombre ?? '';

  const delPeriodo = filas.filter((x) => x.clase.fecha >= periodo.fecha);
  const grupos = [...new Set(delPeriodo.map((x) => x.clase.persona_id))]
    .map((id) => {
      const suyas = delPeriodo.filter((x) => x.clase.persona_id === id);
      return { personaId: id, nombre: nombre(id), filas: suyas, cantidad: suyas.length, total: suma(suyas, (x) => x.clase.monto) };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  return {
    grupos,
    cantidad: delPeriodo.length,
    total: suma(delPeriodo, (x) => x.clase.monto),
    antes: filas.filter((x) => x.clase.fecha < periodo.fecha && x.estado !== 'pagada')
      .map((x) => ({ ...x, nombre: nombre(x.clase.persona_id) })),
  };
}

// ---------- Ingresos ----------

// Lo que de las clases cuenta como ingreso de «Clases y tutorías».
//   sueltos: sin otra fila que los muestre («Ya me pagó» y compensaciones automáticas)
//   porSaldado: saldadoId → { cobrado, compensado }, que se muestran en la fila del saldado
export function ingresosPorClases(datos) {
  const partida = fechaPartida(datos);
  const sueltos = clasesVigentes(datos).filter((c) => c.ya_me_pago)
    .map((c) => ({ claseId: c.id, personaId: c.persona_id, fecha: c.fecha, monto: c.monto, cuentaId: c.cuenta_id,
      compensacion: false }));
  const porSaldado = new Map();
  if (partida === null) return { sueltos, porSaldado };
  const conClases = new Set(clasesVigentes(datos).filter((c) => !c.ya_me_pago).map((c) => c.persona_id));
  for (const personaId of conClases) {
    const libro = libroSiCalza(eventosDePersona(datos, personaId, partida));
    if (!libro) continue;
    for (const a of ingresosDeClases(libro)) {
      if (a.origen.tipo === 'saldado') {
        const x = porSaldado.get(a.origen.id) ?? { cobrado: 0, compensado: 0 };
        x[a.via === 'pago' ? 'cobrado' : 'compensado'] += a.monto;
        porSaldado.set(a.origen.id, x);
      } else {
        sueltos.push({ claseId: a.deudaId, personaId, fecha: a.fecha, monto: a.monto, compensacion: true });
      }
    }
  }
  return { sueltos, porSaldado };
}

// ---------- Mes a mes ----------

// Desde la primera clase hasta "hastaMes" (con los meses sin clases en cero)
export function historialMeses(datos, hastaMes) {
  const clases = clasesVigentes(datos);
  if (clases.length === 0) return [];
  const primero = clases.reduce((m, c) => (mesDeClase(c) < m ? mesDeClase(c) : m), hastaMes);
  return mesesEntre(primero, hastaMes).map((mes) => {
    const delMes = clases.filter((c) => mesDeClase(c) === mes);
    return { mes, cantidad: delMes.length, total: suma(delMes, (c) => c.monto) };
  });
}

// Promedio de lo hecho en los meses anteriores a "mes" (redondeado hacia abajo). null si no hay ninguno.
export function promedioAnteriores(historial, mes) {
  const anteriores = historial.filter((h) => h.mes < mes);
  if (anteriores.length === 0) return null;
  return Math.floor(suma(anteriores, (h) => h.total) / anteriores.length);
}
