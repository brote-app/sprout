// Borrador de «Registrar»: lo que vas escribiendo en un movimiento nuevo queda en este aparato (localStorage),
// para que no se pierda si la página se recarga o iOS cierra la app antes de guardar.
// Se borra al guardar el movimiento o al descartarlo. Solo cubre gastos e ingresos nuevos.

export const CLAVE_BORRADOR = 'sprout_registrar_borrador';
const FORMATO = 1;
export const VIDA_MS = 24 * 60 * 60 * 1000; // un borrador más viejo que esto se descarta
const TIPOS = ['gasto', 'ingreso'];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MONTO = /^\d[\d.]{0,19}$/; // lo que deja escribir el campo: dígitos y puntos de miles

// Un 0 es como no haber escrito nada: no deja un movimiento a medias
const montoDe = (v) => (typeof v === 'string' && MONTO.test(v) && !/^[0.]*$/.test(v) ? v : '');
const notaDe = (v) => (typeof v === 'string' ? v : '');

const MODOS = ['iguales', 'proporciones', 'montos'];
const esTexto = (v) => typeof v === 'string';
const esSiNo = (v) => typeof v === 'boolean';
const esParte = (p) => typeof p === 'object' && p !== null && [p.quien, p.nombre, p.monto, p.peso].every(esTexto);

// Lo demás que se ve en el formulario, según el tipo: campo → cómo reconocer un valor que sirve
const DETALLE = {
  gasto: {
    pendiente: esTexto, cuentaGasto: esTexto, cuentaElegida: esSiNo, pagador: esTexto, nombrePagador: esTexto,
    para: (v) => Array.isArray(v) && v.every(esParte), paraPorCategoria: esSiNo, modoPartes: (v) => MODOS.includes(v),
  },
  ingreso: { pendiente: esTexto, cuentaIngreso: esTexto },
};

const detalleDe = (tipo, x) => Object.fromEntries(Object.entries(DETALLE[tipo])
  .filter(([campo, sirve]) => sirve(x[campo]))
  .map(([campo]) => [campo, x[campo]]));

// Lo que se guarda de un formulario nuevo; null si no hay nada que guardar
export function borradorDelFormulario(f, ahora = Date.now()) {
  if (!TIPOS.includes(f?.tipo)) return null;
  const monto = montoDe(f.monto);
  const nota = notaDe(f.nota);
  if (monto === '' && nota.trim() === '') return null;
  return { formato: FORMATO, en: ahora, tipo: f.tipo, monto, categoria: f.categoria ?? null, nota, fecha: f.fecha,
    ...detalleDe(f.tipo, f) };
}

// Un borrador leído del almacenamiento: devuelve lo que sirve, o null. No se fía de lo que haya guardado
export function borradorValido(b, ahora = Date.now()) {
  if (typeof b !== 'object' || b === null || b.formato !== FORMATO) return null;
  const edad = ahora - b.en;
  if (!Number.isFinite(edad) || edad < -60000 || edad > VIDA_MS) return null;
  if (!TIPOS.includes(b.tipo)) return null;
  const monto = montoDe(b.monto);
  const nota = notaDe(b.nota);
  if (monto === '' && nota.trim() === '') return null;
  return {
    tipo: b.tipo,
    monto,
    nota,
    categoria: typeof b.categoria === 'string' ? b.categoria : null,
    fecha: typeof b.fecha === 'string' && FECHA.test(b.fecha) ? b.fecha : null,
    ...detalleDe(b.tipo, b),
  };
}

export function guardarBorrador(b) {
  try {
    localStorage.setItem(CLAVE_BORRADOR, JSON.stringify(b));
  } catch {
    // sin almacenamiento local: no hay borrador, el formulario sigue funcionando igual
  }
}

export function borrarBorrador() {
  try {
    localStorage.removeItem(CLAVE_BORRADOR);
  } catch {
    // nada que borrar
  }
}

// El borrador guardado, si sirve. Uno vencido o dañado se borra
export function leerBorrador(ahora = Date.now()) {
  let crudo;
  try {
    crudo = localStorage.getItem(CLAVE_BORRADOR);
  } catch {
    return null;
  }
  if (crudo === null) return null;
  let b = null;
  try {
    b = borradorValido(JSON.parse(crudo), ahora);
  } catch {
    b = null;
  }
  if (b === null) borrarBorrador();
  return b;
}
