// Ideas: una hoja para anotar qué cambiar en Sprout, con texto, casillas y subtítulos. Vive en la base (clave
// «notas_ideas» de config), así entra al respaldo de Drive y vuelve al restaurar.
// Se guarda como un solo texto: «## » es un subtítulo y «- [ ] » / «- [x] », una casilla.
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

// ---------- La hoja: el texto, línea por línea ----------

const PARTIDAS = [
  [/^## (.*)$/, (m) => ({ tipo: 'titulo', texto: m[1] })],
  [/^- \[( |x)\] (.*)$/, (m) => ({ tipo: 'tarea', texto: m[2], hecha: m[1] === 'x' })],
];

const leerLinea = (texto) => {
  for (const [forma, crear] of PARTIDAS) {
    const m = forma.exec(texto);
    if (m) return crear(m);
  }
  return { tipo: 'texto', texto };
};
export const leerLineas = (texto) => texto.split('\n').map(leerLinea);

const MARCAS = { texto: () => '', titulo: () => '## ', tarea: (l) => (l.hecha ? '- [x] ' : '- [ ] ') };
export const escribirLineas = (lineas) => lineas.map((l) => MARCAS[l.tipo](l) + l.texto).join('\n');

// Las líneas de «desde» a «hasta» pasan a ser casillas o subtítulos; si todas ya lo eran, vuelven a ser texto
export function cambiarTipo(lineas, desde, hasta, tipo) {
  const quitar = lineas.slice(desde, hasta + 1).every((l) => l.tipo === tipo);
  return lineas.map((l, k) => {
    if (k < desde || k > hasta || (!quitar && l.tipo === tipo)) return l;
    if (quitar) return { tipo: 'texto', texto: l.texto };
    return { tipo, texto: l.texto, ...(tipo === 'tarea' && { hecha: false }) };
  });
}

// ---------- La hoja en pantalla ----------
// Una sola zona editable, con un <div> por línea: así seleccionar todo, borrar hacia arriba o cortar varias líneas
// lo hace el teléfono, como en cualquier app de notas. Aquí solo se cuida el formato de cada línea.

function nodoDeLinea(l) {
  return el('div', { class: 'linea', 'data-tipo': l.tipo, 'data-hecha': l.hecha ? '' : null },
    l.texto === '' ? el('br') : l.texto);
}

const leerNodo = (n) => {
  const texto = (n.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\n/g, ' ');
  const tipo = n.dataset?.tipo ?? 'texto';
  return { tipo, texto, ...(tipo === 'tarea' && { hecha: 'hecha' in n.dataset }) };
};

// Como la deja la app: cada línea en su <div>, con texto o un salto vacío. El navegador a veces agrega otras cosas
const estaLimpia = (hoja) => hoja.childNodes.length > 0 && [...hoja.childNodes].every((n) =>
  n.nodeName === 'DIV' && n.dataset.tipo && !n.hasAttribute('style') &&
  ([...n.childNodes].every((x) => x.nodeType === Node.TEXT_NODE) ? n.childNodes.length > 0
    : n.childNodes.length === 1 && n.firstChild.nodeName === 'BR'));

// Las líneas de un nodo que quizá trae otras adentro (un <div> dentro de otro, o un salto en medio)
function lineasDe(n) {
  if (n.nodeType === Node.TEXT_NODE) return [{ tipo: 'texto', texto: n.textContent }];
  const partes = [[]];
  const recorrer = (x) => {
    if (x.nodeType === Node.TEXT_NODE) partes.at(-1).push(x.textContent);
    else if (x.nodeName === 'BR') { if (x.nextSibling) partes.push([]); } else {
      if (x.nodeName === 'DIV' && partes.at(-1).length > 0) partes.push([]);
      x.childNodes.forEach(recorrer);
    }
  };
  n.childNodes.forEach(recorrer);
  const base = leerNodo(n);
  return partes.map((p) => ({ ...base, texto: p.join('').replace(/\u00a0/g, ' ') }));
}

// Dónde está un punto de la selección: { linea, columna }. null: fuera de la hoja
function lugarDe(hoja, nodo, posicion) {
  if (!nodo || !hoja.contains(nodo)) return null;
  if (nodo === hoja) {
    const linea = Math.min(posicion, hoja.childNodes.length - 1);
    return { linea: Math.max(linea, 0), columna: posicion > linea ? hoja.childNodes[linea]?.textContent.length ?? 0 : 0 };
  }
  let linea = nodo;
  while (linea.parentNode !== hoja) linea = linea.parentNode;
  const rango = document.createRange();
  rango.setStart(linea, 0);
  rango.setEnd(nodo, posicion);
  return { linea: [...hoja.childNodes].indexOf(linea), columna: rango.toString().length };
}

function seleccionEn(hoja) {
  const s = window.getSelection();
  if (!s || s.rangeCount === 0) return null;
  const r = s.getRangeAt(0);
  const desde = lugarDe(hoja, r.startContainer, r.startOffset);
  const hasta = lugarDe(hoja, r.endContainer, r.endOffset);
  return desde && hasta ? { desde, hasta, vacia: r.collapsed } : null;
}

function ponerCursor(hoja, { linea, columna }) {
  const n = hoja.childNodes[Math.min(linea, hoja.childNodes.length - 1)];
  const texto = n.firstChild?.nodeType === Node.TEXT_NODE ? n.firstChild : null;
  const r = document.createRange();
  r.setStart(texto ?? n, texto ? Math.min(columna, texto.length) : 0);
  r.collapse(true);
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

// ---------- La barra sobre el teclado ----------

// En iPhone el teclado no achica la página: tapa lo de abajo, y lo fijo arriba se va de la vista.
// visualViewport dice qué parte se ve de verdad; con eso la barra queda pegada al borde de arriba del teclado
const vista = () => window.visualViewport ?? { height: window.innerHeight, offsetTop: 0 };
const MARGEN_CURSOR = 12;

// Aparece mientras se escribe en la hoja y se va al salir de ella
function barraSobreTeclado(hoja, botones) {
  const barra = el('div', { class: 'barra-ideas', role: 'toolbar', 'aria-label': 'Formato', hidden: true }, botones);
  // Mientras se escribe, el menú de abajo y su «+» se esconden: con el teclado abierto quedarían encima de la hoja
  const mostrar = (si) => {
    barra.hidden = !si;
    document.body.classList.toggle('escribiendo-ideas', si);
  };
  let cierre = null;
  let cuadro = null;

  const ubicar = () => {
    if (barra.hidden) return;
    const v = vista();
    const tapado = window.innerHeight - v.height;
    barra.style.transform = `translateY(${Math.round(v.offsetTop + v.height - barra.offsetHeight)}px)`;
    // Espacio para poder subir lo último que se escribe
    hoja.style.marginBottom = tapado > 100 ? `${Math.round(tapado)}px` : '';
  };
  // Que la barra no tape la línea que se está escribiendo
  const mostrarCursor = () => {
    const s = window.getSelection();
    if (barra.hidden || !s?.isCollapsed || !hoja.contains(s.anchorNode)) return;
    const r = s.getRangeAt(0).getClientRects()[0];
    // En una línea vacía el cursor no tiene medidas: vale la línea
    const nodo = s.anchorNode.nodeType === Node.TEXT_NODE ? s.anchorNode.parentNode : s.anchorNode;
    const fin = r?.height ? r.bottom : nodo.getBoundingClientRect().bottom;
    const sobra = fin + MARGEN_CURSOR - barra.getBoundingClientRect().top;
    if (sobra > 0) window.scrollBy(0, sobra);
  };
  const alMoverse = () => {
    cancelAnimationFrame(cuadro);
    cuadro = requestAnimationFrame(ubicar);
  };
  const alCambiarAlto = () => {
    cancelAnimationFrame(cuadro);
    cuadro = requestAnimationFrame(() => { ubicar(); mostrarCursor(); });
  };

  hoja.addEventListener('focus', () => {
    clearTimeout(cierre);
    mostrar(true);
    alCambiarAlto();
  });
  hoja.addEventListener('blur', () => {
    clearTimeout(cierre);
    cierre = setTimeout(() => {
      mostrar(false);
      hoja.style.marginBottom = '';
    }, 150);
  });
  hoja.addEventListener('input', alCambiarAlto);
  window.visualViewport?.addEventListener('resize', alCambiarAlto);
  window.visualViewport?.addEventListener('scroll', alMoverse);
  window.addEventListener('scroll', alMoverse, { passive: true });
  document.body.append(barra);

  window.addEventListener('hashchange', () => {
    clearTimeout(cierre);
    cancelAnimationFrame(cuadro);
    window.visualViewport?.removeEventListener('resize', alCambiarAlto);
    window.visualViewport?.removeEventListener('scroll', alMoverse);
    window.removeEventListener('scroll', alMoverse);
    mostrar(false);
    barra.remove();
  }, { once: true });
}

// Lo que ocupa la casilla a la izquierda de su línea (px): tocar ahí la marca
const ANCHO_CASILLA = 36;

export async function renderIdeas(c) {
  const d = await cargarDatos();
  const estado = el('p', { class: 'suave estado-ideas', role: 'status' }, '');
  avisarEstado = (t) => { estado.textContent = t; };
  const hoja = el('div', { class: 'tarjeta hoja-ideas', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true',
    'aria-label': 'Ideas para modificar Sprout', spellcheck: 'true', autocapitalize: 'sentences',
    'data-ejemplo': 'Anota acá lo que quieres cambiar o agregar…' });

  const guardado = leerIdeas(d);
  // Una copia más larga que el límite (de antes del tope) se corta: si no, la base la rechazaría para siempre
  const borrador = leerBorrador()?.slice(0, LIMITE_IDEAS) ?? null;
  let anterior = borrador ?? guardado;

  const leerHoja = () => (estaLimpia(hoja) ? [...hoja.childNodes].map(leerNodo) : [...hoja.childNodes].flatMap(lineasDe));
  const dibujar = (lineas) => {
    hoja.replaceChildren(...(lineas.length > 0 ? lineas : leerLineas('')).map(nodoDeLinea));
    hoja.classList.toggle('vacia', escribirLineas(lineas) === '');
  };

  // Lee lo escrito y lo deja por guardar. Si se pasó del límite, vuelve a como estaba
  const anotar = () => {
    let lineas = leerHoja();
    let texto = escribirLineas(lineas);
    const lugar = seleccionEn(hoja)?.hasta;
    if (texto.length > LIMITE_IDEAS) {
      texto = anterior;
      lineas = leerLineas(texto);
      dibujar(lineas);
      if (lugar) ponerCursor(hoja, lugar);
      avisarEstado(AVISO_LIMITE);
      return;
    }
    if (!estaLimpia(hoja)) {
      dibujar(lineas);
      if (lugar) ponerCursor(hoja, lugar);
    }
    hoja.classList.toggle('vacia', texto === '');
    anterior = texto;
    sinGuardar = texto;
    enElLimite = texto.length >= LIMITE_IDEAS;
    ponerBorrador(texto);
    avisarEstado(enElLimite ? AVISO_LIMITE : '');
    clearTimeout(pendiente);
    pendiente = setTimeout(vaciar, PAUSA_MS);
  };

  // Cambiar el formato no toca el texto ni el cursor: solo la marca de la línea
  const formatear = (n, l) => {
    n.dataset.tipo = l.tipo;
    if (l.hecha) n.dataset.hecha = '';
    else delete n.dataset.hecha;
  };

  hoja.addEventListener('beforeinput', (e) => {
    const s = seleccionEn(hoja);
    if (!s?.vacia || e.isComposing) return;
    const n = hoja.childNodes[s.desde.linea];
    if (!n?.dataset || n.dataset.tipo === 'texto') return;
    // Enter en una casilla o subtítulo vacíos, o borrar al principio, le quita el formato
    const sale = (e.inputType === 'insertParagraph' && n.textContent === '') ||
      (e.inputType.startsWith('delete') && e.inputType.endsWith('Backward') && s.desde.columna === 0);
    if (!sale) return;
    e.preventDefault();
    formatear(n, { tipo: 'texto' });
    anotar();
  });
  hoja.addEventListener('input', (e) => {
    if (e.isComposing) return; // con un acento a medio escribir no se toca nada
    // La línea nueva copia el formato de la anterior: una casilla parte sin marcar, y después de un subtítulo va texto
    if (e.inputType === 'insertParagraph') {
      const s = seleccionEn(hoja);
      const n = s && hoja.childNodes[s.desde.linea];
      if (n?.dataset?.tipo) formatear(n, { tipo: n.dataset.tipo === 'titulo' && n.textContent === '' ? 'texto' : n.dataset.tipo });
    }
    anotar();
  });
  hoja.addEventListener('compositionend', () => anotar());

  // Pegar: solo el texto, sin colores ni letras de otra parte. Varias líneas siguen el formato de donde se pega
  hoja.addEventListener('paste', (e) => {
    e.preventDefault();
    const s = seleccionEn(hoja);
    if (!s) return;
    const lineas = leerHoja();
    const [a, b] = [lineas[s.desde.linea], lineas[s.hasta.linea]];
    const trozos = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n').split('\n');
    const resto = b.texto.slice(s.hasta.columna);
    const nuevas = trozos.map((t, i) => {
      if (i === 0) return { ...a, texto: a.texto.slice(0, s.desde.columna) + t };
      const l = leerLinea(t);
      return a.tipo === 'tarea' && l.tipo === 'texto' ? { tipo: 'tarea', texto: t, hecha: false } : l;
    });
    const cursor = { linea: s.desde.linea + nuevas.length - 1, columna: nuevas.at(-1).texto.length };
    nuevas[nuevas.length - 1] = { ...nuevas.at(-1), texto: nuevas.at(-1).texto + resto };
    dibujar([...lineas.slice(0, s.desde.linea), ...nuevas, ...lineas.slice(s.hasta.linea + 1)]);
    ponerCursor(hoja, cursor);
    anotar();
  });

  // ---------- Marcar una casilla ----------
  const casillaEn = (x, blanco) => {
    const n = blanco.closest?.('.linea[data-tipo="tarea"]') ?? blanco.parentNode?.closest?.('.linea[data-tipo="tarea"]');
    return n && x < n.getBoundingClientRect().left + ANCHO_CASILLA ? n : null;
  };
  const marcar = (n) => {
    formatear(n, { tipo: 'tarea', hecha: !('hecha' in n.dataset) });
    anotar();
    vaciar();
  };
  // Con el dedo se atiende al levantarlo y se frena lo demás, para que marcar no abra el teclado
  let toque = null;
  hoja.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    toque = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  hoja.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    const n = toque && Math.hypot(t.clientX - toque.x, t.clientY - toque.y) < 10 && casillaEn(t.clientX, e.target);
    if (!n) return;
    e.preventDefault();
    marcar(n);
  });
  hoja.addEventListener('mousedown', (e) => { if (casillaEn(e.clientX, e.target)) e.preventDefault(); });
  hoja.addEventListener('click', (e) => {
    const n = casillaEn(e.clientX, e.target);
    if (n) marcar(n);
  });
  hoja.addEventListener('blur', vaciar);

  // El formato vale para todas las líneas seleccionadas
  const poner = (tipo) => () => {
    const s = seleccionEn(hoja);
    if (!s) return;
    const nuevas = cambiarTipo(leerHoja(), s.desde.linea, s.hasta.linea, tipo);
    for (let k = s.desde.linea; k <= s.hasta.linea; k += 1) formatear(hoja.childNodes[k], nuevas[k]);
    anotar();
  };
  // Que tocar el botón no le quite el cursor (ni el teclado) a la hoja
  const boton = (texto, tipo) => el('button', { type: 'button', class: 'enlace',
    onpointerdown: (e) => e.preventDefault(), onmousedown: (e) => e.preventDefault(), onclick: poner(tipo) }, texto);

  dibujar(leerLineas(anterior));
  enElLimite = anterior.length >= LIMITE_IDEAS;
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
    el('p', { class: 'suave' }, 'Lo que quieres modificar en la app. Se guarda solo, y va en el respaldo. ' +
      'Al escribir aparecen «Casilla» y «Subtítulo».'),
    hoja,
    estado,
  );
  barraSobreTeclado(hoja, [boton('☑ Casilla', 'tarea'), boton('Subtítulo', 'titulo')]);
}
