import { pedirPersistencia, obtener, cargarDatos, aplicarCambios } from './db.js';
import { el, chevron, confirmar, cancelarPreguntas, mostrarAvisoPendiente, registrarRuta } from './ui.js';
import { pantallaSinPlan } from './respaldo.js';
import { iniciarRespaldoAutomatico } from './respaldo-drive.js';
import { renderPrimerUso } from './pantallas/primer-uso.js';
import { renderRegistrar, abrirRegistrar, haySinGuardar, esMovimientoNuevo } from './pantallas/registrar.js';
import { borrarBorrador } from './borrador-registrar.js';
import { renderInicioPlan } from './pantallas/inicio.js';
import { renderMovimientos } from './pantallas/movimientos.js';
import { renderPersonas } from './pantallas/personas.js';
import { renderAjustes } from './pantallas/ajustes.js';
import { renderCierrePlan, cierreEnCurso } from './pantallas/cierre-plan.js';
import { renderClases } from './pantallas/clases.js';
import { renderPendientes } from './pantallas/pendientes.js';
import { renderMiPlata } from './pantallas/mi-plata.js';
import { renderIdeas } from './pantallas/ideas.js';
import { iniciarGestos, entrar } from './gestos.js';

const contenedor = document.getElementById('app');
const barra = document.getElementById('barra');

// Con un cierre a medias, desde las otras pantallas se vuelve con este enlace
const volverAlCierre = el('a', { href: '#/cierre', class: 'volver-cierre', hidden: true });
contenedor.before(volverAlCierre);

// Íconos del menú Más: trazos simples que toman el color del texto (no cargan nada de internet)
const ICONOS_MAS = {
  pendientes: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plan: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  movimientos: '<path d="M9 7h11M9 12h11M9 17h11"/><circle cx="4.5" cy="7" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="17" r="1" fill="currentColor"/>',
  personas: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.5-3.2 2.8-5 5.5-5s5 1.8 5.5 5"/><circle cx="17" cy="9.5" r="2.5"/><path d="M16 14.2c2.6-.3 4.6 1.2 5 4.3"/>',
  clases: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="2.5"/><path d="M8 20h8M12 16v4"/>',
  cierre: '<circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.3l2.6 2.6 5-5.4"/>',
  ideas: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  ajustes: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};

function iconoMas(ruta) {
  const caja = el('span', { class: 'icono-mas', 'aria-hidden': 'true' });
  caja.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONOS_MAS[ruta]}</svg>`;
  return caja;
}

const filaMas = (ruta, nombre) => el('a', { href: `#/${ruta}`, class: 'fila fila-mas' },
  iconoMas(ruta),
  el('span', { class: 'texto-mas' }, el('span', {}, nombre)),
  el('span', { class: 'flecha-mas', 'aria-hidden': 'true' }, chevron()));

// Los lugares que más se visitan van arriba, grandes; el resto, en lista
const DESTACADAS_MAS = [
  ['pendientes', 'Pendientes'],
  ['plan', 'Mi plata'],
  ['clases', 'Clases'],
];

const tarjetaDestacada = (ruta, nombre) => el('a', { href: `#/${ruta}`, class: 'tarjeta tarjeta-destacada' },
  iconoMas(ruta), el('span', {}, nombre));

function pantallaMas(c) {
  const opciones = [
    ['movimientos', 'Movimientos'],
    ['personas', 'Personas'],
    ['cierre', 'Cierre de mes'],
    ['ideas', 'Ideas'],
    ['ajustes', 'Ajustes'],
  ];
  c.append(
    el('h1', {}, 'Más'),
    el('div', { class: 'destacadas-mas' }, DESTACADAS_MAS.map(([ruta, nombre]) => tarjetaDestacada(ruta, nombre))),
    el('ul', { class: 'lista menu-mas' },
      opciones.map(([ruta, nombre]) => el('li', {}, filaMas(ruta, nombre)))));
}

// Lo que viene después de #/registrar, como opciones de la pantalla
const opcionesDeRegistrar = ([que, id, , categoria]) => ({
  resolver: { resolver: id },
  'editar-porvenir': { editarPorVenir: id },
  porvenir: { nuevoPorVenir: true },
  pago: { pagoA: id },
  para: { para: id }, // un gasto para esa persona
  de: { de: id }, // plata que pasó esa persona
  monto: { monto: id, categoria },
})[que] ?? {};

// Cada ruta (lo que va después de #/ en la dirección) y su pantalla.
// Lo que viene después de la ruta llega como parámetros: #/personas/abc → personas, ['abc'].
// grupo: qué botón de la barra queda marcado. sinBarra: oculta la barra (ej. primer uso).
const RUTAS = {
  inicio: { render: renderInicioPlan },
  movimientos: { render: renderMovimientos, grupo: 'mas' },
  editar: { render: (c, p) => renderRegistrar(c, { editar: p[0] }), grupo: 'mas' },
  pendientes: { render: renderPendientes, grupo: 'mas' },
  registrar: { render: (c, p) => renderRegistrar(c, opcionesDeRegistrar(p)) },
  plan: { render: renderMiPlata, grupo: 'mas' },
  mas: { render: pantallaMas },
  personas: { render: renderPersonas, grupo: 'mas' },
  clases: { render: renderClases, grupo: 'mas' },
  cierre: { render: renderCierrePlan, grupo: 'mas' },
  ideas: { render: renderIdeas, grupo: 'mas' },
  ajustes: { render: renderAjustes, grupo: 'mas' },
  'primer-uso': { render: renderPrimerUso, sinBarra: true },
};

// Al abrir la app: limpia dos restos de versiones antiguas que bloquean guardar cambios
let revisadoAlAbrir = false;
async function revisarAlAbrir() {
  if (revisadoAlAbrir) return;
  revisadoAlAbrir = true;
  const datos = await cargarDatos();

  // El tipo de categoría "Planificado" ya no existe: las que lo tenían pasan a "Aparte" (hacían lo mismo)
  const viejas = datos.categorias.filter((c) => c.tipo_default === 'planificado');
  if (viejas.length > 0) {
    try {
      await aplicarCambios({ guardar: viejas.map((c) => ({ store: 'categorias', obj: { ...c, tipo_default: 'fuera' } })) });
    } catch (e) {
      console.error('No se pudieron pasar las categorías "Planificado" a "Aparte"', e);
    }
  }

  // Los planificados de versiones antiguas traen un campo "movimiento_id" que ya no existe y bloquea guardar cambios
  const conCampoViejo = datos.planificados.filter((p) => 'movimiento_id' in p);
  if (conCampoViejo.length > 0) {
    try {
      const limpios = conCampoViejo.map(({ movimiento_id, ...resto }) => {
        const tienePagos = datos.movimientos.some((m) => m.planificado_id === resto.id);
        return resto.estado === 'hecho' && !tienePagos ? { ...resto, hecho_a_mano: true } : resto;
      });
      await aplicarCambios({ guardar: limpios.map((obj) => ({ store: 'planificados', obj })) });
    } catch (e) {
      console.error('No se pudo limpiar el campo viejo de los planificados', e);
    }
  }
}

// Si los datos del aparato no se pueden abrir, se dice en vez de dejar la pantalla en blanco
function pantallaSinDatos(error) {
  barra.hidden = true;
  volverAlCierre.hidden = true;
  contenedor.replaceChildren(
    el('h1', {}, 'No se pudieron abrir los datos'),
    el('p', { role: 'alert' }, 'Sprout no pudo leer lo guardado en este aparato. Cerrar la app y abrirla de nuevo suele bastar.'),
    el('p', { class: 'suave' }, 'Si sigue igual, conviene no desinstalar la app ni borrar los datos del navegador hasta tener a mano el último respaldo.'),
    el('button', { type: 'button', class: 'boton ancho', onclick: () => mostrarRuta() }, 'Probar de nuevo'),
    el('p', { class: 'suave' }, `Detalle: ${error?.message ?? error}`),
  );
}

async function mostrarRuta() {
  try {
    await dibujarRuta();
  } catch (e) {
    console.error('No se pudo abrir la pantalla', e);
    pantallaSinDatos(e);
  }
}

// Qué botón de la barra queda marcado y si se ofrece volver a un cierre a medias
function marcarPantalla(nombre, ruta, params) {
  const pantalla = RUTAS[nombre];
  barra.hidden = Boolean(pantalla.sinBarra);
  // Resolver o editar algo por venir se hace en Registrar, pero es parte de Pendientes
  const marcada = ['resolver', 'editar-porvenir'].includes(params[0]) ? 'mas' : pantalla.grupo ?? ruta;
  for (const boton of barra.querySelectorAll('a')) {
    boton.classList.toggle('activa', boton.dataset.ruta === marcada);
  }

  volverAlCierre.hidden = !cierreEnCurso() || nombre === 'cierre' || Boolean(pantalla.sinBarra);
  volverAlCierre.textContent = '‹ Volver a Empezar el mes';
}

// ---------- Registrar al tiro ----------
// iPhone abre el teclado solo si el campo recibe el cursor dentro del mismo toque. Leer la base tarda más que eso,
// así que los datos se dejan leídos de antes: al tocar «Registrar», la pantalla se dibuja y el monto recibe el
// cursor ahí mismo. Si los datos todavía no están listos, se abre como siempre (sin teclado)
let datosListos = null;
let lectura = 0;
async function dejarDatosListos() {
  datosListos = null;
  const esta = ++lectura;
  try {
    const datos = await cargarDatos();
    if (esta === lectura && datos.periodos.length > 0) datosListos = datos; // si cambió algo mientras leía, no sirve
  } catch {
    // sin datos listos, Registrar los lee al abrirse
  }
}
window.addEventListener('sprout:cambio', dejarDatosListos);
window.addEventListener('sprout:reemplazo', dejarDatosListos); // se restauró un respaldo
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') dejarDatosListos(); });

let yaDibujada = false;
document.addEventListener('click', (ev) => {
  const enlace = ev.target.closest?.('a[href="#/registrar"], a[href="#/registrar/porvenir"], ' +
    'a[href^="#/registrar/para/"], a[href^="#/registrar/de/"]');
  if (!enlace || !datosListos || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
  if (esRegistrar(location.hash)) return; // desde otro formulario, primero se pregunta si se descarta
  ev.preventDefault();
  const oldURL = location.href;
  const params = enlace.getAttribute('href').split('/').slice(2);
  history.pushState(null, '', enlace.getAttribute('href'));
  // Las pantallas que esperan un cambio de dirección se enteran igual; la de ahora ya se dibuja aquí
  yaDibujada = true;
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }));
  registrarRuta(location.hash);
  marcarPantalla('registrar', 'registrar', []);
  hashDibujado = location.hash;
  contenedor.replaceChildren();
  try {
    abrirRegistrar(contenedor, datosListos, opcionesDeRegistrar(params));
  } catch (e) {
    contenedor.replaceChildren(el('p', { class: 'error' }, `Error: ${e.message}`));
  }
  window.scrollTo(0, 0);
  mostrarAvisoPendiente();
});

// La altura en que quedó cada paso del historial: al volver, la pantalla aparece donde la dejaste
window.history.scrollRestoration = 'manual';
const alturas = new Map();
window.addEventListener('scroll', () => alturas.set(posicion, window.scrollY), { passive: true });
let alturaDeVuelta = null; // solo cuando se llegó con «volver»
let hashDibujado = null;

async function dibujarRuta() {
  registrarRuta(location.hash);
  const vuelta = alturaDeVuelta;
  alturaDeVuelta = null;

  const [ruta = 'inicio', ...params] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);

  // Sin billetera definida, la app no está configurada: va al primer uso.
  // Ya configurada, el primer uso no se puede volver a abrir.
  const configurada = Boolean(await obtener('config', 'billetera_id'));
  if (!configurada && ruta !== 'primer-uso') {
    location.replace('#/primer-uso');
    return;
  }
  if (configurada && ruta === 'primer-uso') {
    location.replace('#/inicio');
    return;
  }
  if (configurada) {
    // Datos sin partida (de la versión mensual antigua): no se abren ni se modifican
    if ((await cargarDatos()).periodos.length === 0) {
      barra.hidden = true;
      volverAlCierre.hidden = true;
      pantallaSinPlan(contenedor);
      return;
    }
    try {
      await revisarAlAbrir();
    } catch (e) {
      console.error('No se pudieron revisar los datos al abrir', e);
    }
  }

  const nombre = Object.hasOwn(RUTAS, ruta) ? ruta : 'inicio';
  const pantalla = RUTAS[nombre];
  marcarPantalla(nombre, ruta, params);

  const hash = location.hash;
  const misma = hash === hashDibujado; // redibujar la misma pantalla no la mueve de donde está
  const altura = misma ? window.scrollY : vuelta ?? 0;
  // Al volver no se anima: el iPhone ya muestra el gesto. Registrar tampoco, para no estorbar al teclado
  const animar = !misma && hashDibujado !== null && vuelta === null && !esRegistrar(hash);
  hashDibujado = hash;

  contenedor.replaceChildren();
  try {
    await pantalla.render(contenedor, params);
  } catch (e) {
    contenedor.replaceChildren(el('p', { class: 'error' }, `Error: ${e.message}`));
  }
  window.scrollTo(0, altura);
  if (animar) entrar(contenedor, ['inicio', 'mas'].includes(nombre) ? 'none' : 'translateX(28px)');
  mostrarAvisoPendiente();
  dejarDatosListos();
}

// Si dejas Registrar con algo escrito, se pregunta antes. Con «Cancelar» se vuelve atrás sin dibujar la pantalla
// de nuevo, para que lo escrito siga ahí. Dentro de Registrar el enlace nunca cambia solo: si cambia de un
// formulario a otro (editar un movimiento y tocar «Registrar» en la barra, por ejemplo), también se dejó el formulario
const esRegistrar = (url) => /#\/(registrar|editar)(\/|$)/.test(url ?? '');
let volviendoAtras = false;
let preguntandoDescarte = false;

// Cada pantalla del historial lleva su número. Así se sabe si se llegó a la de ahora con «Atrás» (número menor)
// o tocando algo (número mayor), y qué hacer para quedarse donde se estaba
let posicion = history.state?.pos ?? 0;
history.replaceState({ ...history.state, pos: posicion }, '');
function moverPosicion() {
  const nueva = history.state?.pos ?? posicion + 1;
  if (history.state?.pos === undefined) history.replaceState({ ...history.state, pos: nueva }, '');
  const llegoAtras = nueva < posicion;
  posicion = nueva;
  return llegoAtras;
}

window.addEventListener('hashchange', async (ev) => {
  const llegoAtras = moverPosicion();
  const dibujar = !yaDibujada;
  yaDibujada = false;
  if (volviendoAtras) {
    volviendoAtras = false;
    return;
  }
  if (esRegistrar(ev.oldURL) && haySinGuardar()) {
    preguntandoDescarte = true;
    document.documentElement.dataset.sinCapa = '1';
    const descartar = await confirmar('¿Descartar lo que escribiste?', 'Descartar');
    delete document.documentElement.dataset.sinCapa;
    preguntandoDescarte = false;
    if (!descartar) {
      volviendoAtras = true;
      history.go(llegoAtras ? 1 : -1); // de vuelta a Registrar, sin dibujarla de nuevo
      return;
    }
    if (esMovimientoNuevo()) borrarBorrador(); // lo descartaste: no vuelve la próxima vez (al editar no se toca el de otro movimiento)
  }
  // Se dejó el formulario: sus preguntas (¿es otro?, ¿es un pago anotado?, ¿eliminar?) se cancelan.
  // Mientras está abierta la de descartar no se toca nada
  if (esRegistrar(ev.oldURL) && !preguntandoDescarte) cancelarPreguntas();
  if (dibujar) {
    alturaDeVuelta = llegoAtras ? alturas.get(posicion) ?? 0 : null;
    mostrarRuta();
  }
});
// Sin rebote: en iPhone, una pantalla que cabe entera no se debería poder arrastrar.
// Solo se frena cuando lo que se toca no está dentro de algo que se desplace (una lista, una tabla ancha)
function sinRebote() {
  const seDesplaza = (nodo) => {
    for (let n = nodo; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const e = getComputedStyle(n);
      if (/(auto|scroll)/.test(e.overflowY) && n.scrollHeight > n.clientHeight + 1) return true;
      if (/(auto|scroll)/.test(e.overflowX) && n.scrollWidth > n.clientWidth + 1) return true;
    }
    return false;
  };
  const frenar = (ev) => {
    if (ev.touches.length !== 1 || !ev.cancelable) return;
    if (seDesplaza(ev.target)) return;
    ev.preventDefault();
  };
  // Solo mientras la pantalla cabe entera: un freno puesto siempre hace que el scroll espere y se sienta trabado
  const ajustar = () => {
    const cabe = document.documentElement.scrollHeight <= window.innerHeight + 1;
    document[cabe ? 'addEventListener' : 'removeEventListener']('touchmove', frenar, { passive: false });
  };
  new ResizeObserver(ajustar).observe(document.body);
  window.addEventListener('resize', ajustar);
  ajustar();
}
sinRebote();
iniciarGestos();
pedirPersistencia();
iniciarRespaldoAutomatico();
// Para abrir la app sin señal (solo con https o en tu computador)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('No se pudo preparar el modo sin señal', e));
}
mostrarRuta();
