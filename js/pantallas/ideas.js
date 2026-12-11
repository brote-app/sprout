// Ideas: un bloc de texto libre para anotar qué cambiar en Sprout. Vive en la base (clave «notas_ideas»
// de config), así entra al respaldo de Drive y vuelve al restaurar.
import { el } from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';

export const CLAVE_IDEAS = 'notas_ideas';

// Lo más largo que admite la base (validar.js); la caja no deja pasar de ahí
export const LIMITE_IDEAS = 50000;
export const AVISO_LIMITE = 'Llegaste al límite de 50.000 caracteres.';

// Lo que se espera sin escribir antes de guardar (ms)
const PAUSA_MS = 700;

export const leerIdeas = (datos) => datos.config.find((c) => c.clave === CLAVE_IDEAS)?.valor ?? '';

// Un bloc vacío no deja registro: se borra la clave
export const cambiosIdeas = (texto) => (texto.trim() === ''
  ? { eliminar: [{ store: 'config', id: CLAVE_IDEAS }] }
  : { guardar: [{ store: 'config', obj: { clave: CLAVE_IDEAS, valor: texto } }] });

// Los guardados van de a uno y en orden, así el último texto siempre es el que queda
let cola = Promise.resolve();
export function guardarIdeas(texto) {
  const tarea = cola.then(() => aplicarCambios(cambiosIdeas(texto)));
  cola = tarea.catch(() => {});
  return tarea;
}

// Copia síncrona de lo que se escribe: si la página muere antes de que termine el guardado en la base, queda aquí
const BORRADOR = 'sprout_ideas_borrador';
const leerBorrador = () => {
  try {
    return localStorage.getItem(BORRADOR);
  } catch {
    return null;
  }
};
const ponerBorrador = (texto) => {
  try {
    if (texto === null) localStorage.removeItem(BORRADOR);
    else localStorage.setItem(BORRADOR, texto);
  } catch { /* sin almacenamiento local: queda solo el guardado en la base */ }
};

// Al restaurar un respaldo, una copia local vieja no debe pisar lo restaurado
export const borrarBorradorIdeas = () => ponerBorrador(null);

// Lo que escribiste y todavía no se guardó: se guarda antes de salir de la pantalla o de la app
let sinGuardar = null;
let pendiente = null;
let avisarEstado = () => {};
let enElLimite = false;
const textoGuardado = () => (enElLimite ? `Guardado. ${AVISO_LIMITE}` : 'Guardado');

async function vaciar() {
  clearTimeout(pendiente);
  pendiente = null;
  if (sinGuardar === null) return;
  const texto = sinGuardar;
  sinGuardar = null;
  avisarEstado('Guardando…');
  try {
    await guardarIdeas(texto);
    if (sinGuardar === null) ponerBorrador(null);
    avisarEstado(sinGuardar === null ? textoGuardado() : 'Guardando…');
  } catch (e) {
    console.error('No se pudieron guardar las ideas', e);
    sinGuardar ??= texto;
    avisarEstado('No se pudo guardar. Se intenta de nuevo al seguir escribiendo.');
  }
}

window.addEventListener('hashchange', vaciar);
window.addEventListener('pagehide', vaciar);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') vaciar(); });

export async function renderIdeas(c) {
  const d = await cargarDatos();
  const estado = el('p', { class: 'suave estado-ideas', role: 'status' }, '');
  avisarEstado = (t) => { estado.textContent = t; };

  const caja = el('textarea', {
    class: 'caja-ideas', rows: 14, maxlength: LIMITE_IDEAS, spellcheck: true, 'aria-label': 'Ideas para modificar Sprout',
    placeholder: 'Anota acá lo que quieres cambiar o agregar…',
    oninput: (e) => {
      sinGuardar = e.target.value;
      enElLimite = sinGuardar.length >= LIMITE_IDEAS;
      ponerBorrador(sinGuardar);
      avisarEstado(enElLimite ? AVISO_LIMITE : '');
      clearTimeout(pendiente);
      pendiente = setTimeout(vaciar, PAUSA_MS);
    },
    onblur: vaciar,
  });
  const guardado = leerIdeas(d);
  // Una copia más larga que el límite (de antes del tope) se corta: si no, la base la rechazaría para siempre
  const borrador = leerBorrador()?.slice(0, LIMITE_IDEAS) ?? null;
  caja.value = borrador ?? guardado;
  enElLimite = caja.value.length >= LIMITE_IDEAS;
  if (enElLimite) avisarEstado(AVISO_LIMITE);
  if (borrador === null || borrador === guardado) {
    ponerBorrador(null);
  } else {
    sinGuardar = borrador;
    vaciar();
  }

  c.replaceChildren(
    el('a', { href: '#/mas', class: 'volver' }, '‹ Volver'),
    el('h1', {}, 'Ideas'),
    el('p', { class: 'suave' }, 'Un bloc libre para lo que quieres modificar en la app. Se guarda solo, y va en el respaldo.'),
    caja,
    estado,
  );
}
