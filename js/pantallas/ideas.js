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

// Las líneas de texto seguidas van en una sola caja; cada casilla o subtítulo, en la suya. inicio: su primera línea
export function agrupar(lineas) {
  const cajas = [];
  lineas.forEach((l, i) => {
    const previa = cajas.at(-1);
    if (l.tipo === 'texto' && previa?.tipo === 'texto') previa.texto += `\n${l.texto}`;
    else cajas.push({ ...l, inicio: i });
  });
  return cajas;
}

// La línea pasa a ser casilla o subtítulo; si ya lo era, vuelve a ser texto
export const cambiarTipo = (lineas, i, tipo) => lineas.map((l, k) => (k !== i ? l
  : l.tipo === tipo ? { tipo: 'texto', texto: l.texto }
    : { tipo, texto: l.texto, ...(tipo === 'tarea' && { hecha: false }) }));

// Lo escrito en una casilla o subtítulo trae saltos de línea (Enter, o un texto pegado).
// Una casilla sigue en otra casilla; con Enter en una vacía se sale de la lista. Después de un subtítulo va texto.
// Devuelve las líneas y en cuál queda el cursor
export function partirLinea(lineas, i, texto) {
  const l = lineas[i];
  if (l.tipo === 'tarea' && texto.trim() === '') {
    return { lineas: lineas.map((x, k) => (k === i ? { tipo: 'texto', texto: '' } : x)), cursor: i };
  }
  const [primera, ...resto] = texto.split('\n');
  const nuevas = resto.map((t) => (l.tipo === 'tarea' ? { tipo: 'tarea', texto: t, hecha: false } : leerLinea(t)));
  return { lineas: [...lineas.slice(0, i), { ...l, texto: primera }, ...nuevas, ...lineas.slice(i + 1)], cursor: i + nuevas.length };
}

const ajustarAlto = (caja) => {
  caja.style.height = 'auto';
  caja.style.height = `${caja.scrollHeight}px`;
};

// ---------- La barra sobre el teclado ----------

// En iPhone el teclado no achica la página: tapa lo de abajo, y lo fijo arriba se va de la vista.
// visualViewport dice qué parte se ve de verdad; con eso la barra queda pegada al borde de arriba del teclado
const vista = () => window.visualViewport ?? { height: window.innerHeight, offsetTop: 0 };
const MARGEN_CURSOR = 12;

// Dónde termina, en la pantalla, la línea del cursor. Una caja de texto no lo dice: se copia su texto en un bloque
// invisible con el mismo ancho y letra, y se mide ahí
function finDelCursor(caja) {
  const estilo = getComputedStyle(caja);
  const copia = el('div', { class: 'copia-ideas', 'aria-hidden': 'true' }, caja.value.slice(0, caja.selectionStart));
  for (const k of ['font', 'lineHeight', 'letterSpacing', 'padding']) copia.style[k] = estilo[k];
  copia.style.width = `${caja.clientWidth}px`;
  const punta = el('span', {}, '\u200b');
  copia.append(punta);
  document.body.append(copia);
  const fin = punta.offsetTop + punta.offsetHeight;
  copia.remove();
  return caja.getBoundingClientRect().top + fin;
}

// Aparece mientras se escribe en la hoja y se va al salir de ella
function barraSobreTeclado(hoja, botones) {
  const barra = el('div', { class: 'barra-ideas', role: 'toolbar', 'aria-label': 'Formato', hidden: true }, botones);
  const menu = document.getElementById('barra');
  let cierre = null;
  let cuadro = null;

  const ubicar = () => {
    if (barra.hidden) return;
    const v = vista();
    const tapado = window.innerHeight - v.height;
    // Sin teclado en pantalla (en un computador), queda sobre el menú de abajo y su «+»
    const abajo = tapado > 100 ? 0 : (menu?.offsetHeight ?? 0) + 32;
    barra.style.transform = `translateY(${Math.round(v.offsetTop + v.height - abajo - barra.offsetHeight)}px)`;
    // Espacio para poder subir lo último que se escribe
    hoja.style.marginBottom = tapado > 100 ? `${Math.round(tapado)}px` : '';
  };
  // Que la barra no tape la línea que se está escribiendo
  const mostrarCursor = () => {
    const caja = document.activeElement;
    if (barra.hidden || !hoja.contains(caja) || caja.tagName !== 'TEXTAREA') return;
    const sobra = finDelCursor(caja) + MARGEN_CURSOR - barra.getBoundingClientRect().top;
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

  hoja.addEventListener('focusin', (e) => {
    if (e.target.tagName !== 'TEXTAREA') return;
    clearTimeout(cierre);
    barra.hidden = false;
    alCambiarAlto();
  });
  // Al cambiar de casilla el cursor sale y entra: se espera un momento antes de cerrar
  hoja.addEventListener('focusout', () => {
    clearTimeout(cierre);
    cierre = setTimeout(() => {
      barra.hidden = true;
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
    barra.remove();
  }, { once: true });
}

export async function renderIdeas(c) {
  const d = await cargarDatos();
  const estado = el('p', { class: 'suave estado-ideas', role: 'status' }, '');
  avisarEstado = (t) => { estado.textContent = t; };
  const hoja = el('div', { class: 'tarjeta hoja-ideas' });

  const guardado = leerIdeas(d);
  // Una copia más larga que el límite (de antes del tope) se corta: si no, la base la rechazaría para siempre
  const borrador = leerBorrador()?.slice(0, LIMITE_IDEAS) ?? null;
  let lineas = leerLineas(borrador ?? guardado);
  let lugar = null; // { linea, columna }: dónde estuvo el cursor por última vez

  // Devuelve false si se pasa del límite: en ese caso no cambia nada
  const anotar = (nuevas) => {
    const texto = escribirLineas(nuevas);
    if (texto.length > LIMITE_IDEAS) {
      avisarEstado(AVISO_LIMITE);
      return false;
    }
    lineas = nuevas;
    sinGuardar = texto;
    enElLimite = texto.length >= LIMITE_IDEAS;
    ponerBorrador(texto);
    avisarEstado(enElLimite ? AVISO_LIMITE : '');
    clearTimeout(pendiente);
    pendiente = setTimeout(vaciar, PAUSA_MS);
    return true;
  };

  const recordarLugar = (caja, inicio) => {
    const antes = caja.value.slice(0, caja.selectionStart);
    lugar = { linea: inicio + antes.split('\n').length - 1, columna: antes.length - (antes.lastIndexOf('\n') + 1) };
  };

  function cajaDe(bloque) {
    const { tipo, inicio } = bloque;
    let anterior = bloque.texto;
    const vacia = lineas.length === 1 && tipo === 'texto' && bloque.texto === '';
    const caja = el('textarea', { class: tipo === 'titulo' ? 'idea-titulo' : null, rows: 1, maxlength: LIMITE_IDEAS,
      spellcheck: true, 'data-linea': inicio,
      'aria-label': { texto: 'Ideas para modificar Sprout', tarea: 'Casilla', titulo: 'Subtítulo' }[tipo],
      placeholder: vacia ? 'Anota acá lo que quieres cambiar o agregar…' : tipo === 'titulo' ? 'Subtítulo' : null });
    caja.value = bloque.texto;

    caja.addEventListener('input', () => {
      if (tipo !== 'texto' && caja.value.includes('\n')) {
        const r = partirLinea(lineas, inicio, caja.value);
        if (anotar(r.lineas)) dibujar({ linea: r.cursor, columna: 0 });
        else caja.value = anterior;
        return;
      }
      const nuevas = tipo === 'texto'
        ? caja.value.split('\n').map((texto) => ({ tipo: 'texto', texto })) : [{ ...lineas[inicio], texto: caja.value }];
      const cuantas = tipo === 'texto' ? anterior.split('\n').length : 1;
      if (!anotar([...lineas.slice(0, inicio), ...nuevas, ...lineas.slice(inicio + cuantas)])) {
        caja.value = anterior;
        return;
      }
      recordarLugar(caja, inicio);
      // Cambió la cantidad de líneas: las cajas de más abajo parten en otra
      if (nuevas.length !== cuantas) dibujar(lugar);
      else ajustarAlto(caja);
      anterior = caja.value;
    });
    // Borrar al principio de una casilla o subtítulo le quita el formato
    caja.addEventListener('keydown', (e) => {
      if (e.key !== 'Backspace' || tipo === 'texto' || caja.selectionStart !== 0 || caja.selectionEnd !== 0) return;
      e.preventDefault();
      if (anotar(cambiarTipo(lineas, inicio, tipo))) dibujar({ linea: inicio, columna: 0 });
    });
    for (const evento of ['keyup', 'click', 'blur']) caja.addEventListener(evento, () => recordarLugar(caja, inicio));
    caja.addEventListener('blur', vaciar);
    if (tipo !== 'tarea') return caja;

    const marca = el('input', { type: 'checkbox', checked: bloque.hecha, 'aria-label': 'Hecha', onchange: () => {
      const hecha = marca.checked;
      if (!anotar(lineas.map((l, k) => (k === inicio ? { ...l, hecha } : l)))) return;
      fila.classList.toggle('hecha', hecha);
      vaciar();
    } });
    const fila = el('div', { class: bloque.hecha ? 'idea-tarea hecha' : 'idea-tarea' }, el('label', { class: 'marca-idea' }, marca), caja);
    return fila;
  }

  // cursor: { linea, columna }, para seguir escribiendo donde corresponde
  function dibujar(cursor = null) {
    const cajas = agrupar(lineas);
    const altura = window.scrollY; // al vaciar la hoja la pantalla se acorta y saltaría
    hoja.replaceChildren(...cajas.map(cajaDe));
    for (const caja of hoja.querySelectorAll('textarea')) ajustarAlto(caja);
    if (!cursor) return;
    window.scrollTo(0, altura);
    const k = cajas.findLastIndex((x) => x.inicio <= cursor.linea);
    const caja = hoja.querySelectorAll('textarea')[k];
    const previas = caja.value.split('\n').slice(0, cursor.linea - cajas[k].inicio);
    const donde = previas.reduce((s, t) => s + t.length + 1, 0) + cursor.columna;
    caja.focus({ preventScroll: true });
    caja.setSelectionRange(donde, donde);
    if (cajas[k].tipo !== 'texto') caja.scrollIntoView({ block: 'nearest' }); // una caja de texto larga saltaría
    lugar = cursor;
  }

  // Cambia la línea donde está el cursor. Si todavía no se toca la hoja, agrega una al final
  const poner = (tipo) => () => {
    const ultima = lineas.length - 1;
    let nuevas = lineas;
    let donde = lugar && lugar.linea <= ultima ? lugar : null;
    if (!donde) {
      if (lineas[ultima].tipo !== 'texto' || lineas[ultima].texto !== '') nuevas = [...lineas, { tipo: 'texto', texto: '' }];
      donde = { linea: nuevas.length - 1, columna: 0 };
    }
    if (anotar(cambiarTipo(nuevas, donde.linea, tipo))) dibujar(donde);
  };
  // Que tocar el botón no le quite el cursor (ni el teclado) a la hoja
  const boton = (texto, tipo) => el('button', { type: 'button', class: 'enlace',
    onpointerdown: (e) => e.preventDefault(), onmousedown: (e) => e.preventDefault(), onclick: poner(tipo) }, texto);

  // Tocar el espacio vacío de abajo sigue escribiendo al final
  hoja.addEventListener('click', (e) => {
    if (e.target !== hoja) return;
    const nuevas = lineas.at(-1).tipo === 'texto' ? lineas : [...lineas, { tipo: 'texto', texto: '' }];
    if (nuevas !== lineas && !anotar(nuevas)) return;
    dibujar({ linea: nuevas.length - 1, columna: nuevas.at(-1).texto.length });
  });

  const texto = escribirLineas(lineas);
  enElLimite = texto.length >= LIMITE_IDEAS;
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
  dibujar();
  barraSobreTeclado(hoja, [boton('☑ Casilla', 'tarea'), boton('Subtítulo', 'titulo')]);
}
