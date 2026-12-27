// Cómo se siente la app al tocarla: el botón se hunde, las hojas entran desde abajo, «volver» cierra primero lo
// que está abierto y los pendientes se reordenan arrastrando. No toca datos ni cifras
const MS = 150;
const CURVA = 'cubic-bezier(.2,.8,.3,1)';
const quieto = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Entrada de pantallas y hojas ----------

// desde: transformación de partida. Sin ella, la pantalla solo aparece
export function entrar(nodo, desde = 'none') {
  if (quieto() || !nodo.animate) return;
  const html = document.documentElement;
  html.classList.add('entrando');
  const animacion = nodo.animate([{ transform: desde, opacity: 0 }, { transform: 'none', opacity: 1 }],
    { duration: MS, easing: CURVA });
  animacion.onfinish = () => html.classList.remove('entrando');
  animacion.oncancel = animacion.onfinish;
}

// ---------- Apretar: responde bajo el dedo; si el dedo se mueve, se suelta ----------

const TOCABLES = 'button, a[href], label.check';

function iniciarTacto() {
  let actual = null;
  const soltar = (ya) => {
    if (!actual) return;
    const { boton, desde, reloj } = actual;
    actual = null;
    clearTimeout(reloj);
    if (ya) {
      boton.classList.remove('apretada');
      return;
    }
    // Un toque muy corto igual se alcanza a ver
    boton.classList.add('apretada');
    setTimeout(() => boton.classList.remove('apretada'), Math.max(0, 90 - (performance.now() - desde)));
  };
  document.addEventListener('pointerdown', (e) => {
    soltar(true);
    const boton = e.target.closest?.(TOCABLES);
    if (!boton || boton.disabled) return;
    // Donde se puede deslizar, espera un instante: así no parpadea al hacer scroll
    const desliza = document.documentElement.scrollHeight > window.innerHeight + 1 || boton.closest('dialog');
    actual = { boton, desde: performance.now(), x: e.clientX, y: e.clientY,
      reloj: setTimeout(() => boton.classList.add('apretada'), desliza ? 50 : 0) };
  }, { capture: true, passive: true });
  document.addEventListener('pointermove', (e) => {
    if (actual && Math.hypot(e.clientX - actual.x, e.clientY - actual.y) > 9) soltar(true);
  }, { capture: true, passive: true });
  document.addEventListener('pointerup', () => soltar(false), { capture: true, passive: true });
  document.addEventListener('pointercancel', () => soltar(true), { capture: true, passive: true });
}

// ---------- Volver cierra primero la hoja o la pregunta abierta ----------
// Al abrirse una, se agrega un paso al historial con la misma dirección. «Volver» consume ese paso

const hojasAbiertas = () => [...document.querySelectorAll('body > dialog[open]')];

function iniciarVolver() {
  let capa = null; // la dirección donde se agregó el paso
  let repetido = null; // un paso que quedó sin usar, porque la app cambió de pantalla justo al cerrar
  let reloj = null;

  const revisar = () => {
    // La pregunta «¿Descartar lo que escribiste?» ya maneja el historial por su cuenta (app.js)
    if (document.documentElement.dataset.sinCapa) return;
    clearTimeout(reloj);
    if (hojasAbiertas().length > 0) {
      if (!window.history.state?.capa) window.history.pushState({ ...window.history.state, capa: true }, '');
      capa = window.location.hash;
    } else if (window.history.state?.capa) {
      // Se cerró con un botón: se saca el paso, con una pausa por si la app va a cambiar de pantalla
      reloj = setTimeout(() => {
        if (hojasAbiertas().length > 0 || !window.history.state?.capa) return;
        capa = null;
        window.history.back();
      }, 400);
    }
  };

  new MutationObserver((cambios) => {
    const nodos = cambios.flatMap((c) => [...c.addedNodes, ...c.removedNodes]);
    if (!nodos.some((n) => n.nodeName === 'DIALOG')) return;
    for (const c of cambios) {
      for (const n of c.addedNodes) if (n.nodeName === 'DIALOG') entrar(n, 'translateY(24px)');
    }
    revisar();
  }).observe(document.body, { childList: true });

  window.addEventListener('popstate', () => {
    const estado = window.history.state;
    const hash = window.location.hash;
    if (capa !== null && !estado?.capa && hash === capa) {
      capa = null;
      hojasAbiertas().at(-1)?.dispatchEvent(new Event('cancel', { cancelable: true }));
      return;
    }
    if (estado?.capa && hojasAbiertas().length === 0) {
      const { capa: sobra, ...resto } = estado;
      window.history.replaceState(resto, '');
      repetido = { hash, pos: resto.pos };
      return;
    }
    if (repetido && hash === repetido.hash && estado?.pos === repetido.pos) {
      repetido = null;
      window.history.back();
      return;
    }
    repetido = null;
  });
}

export function iniciarGestos() {
  iniciarTacto();
  iniciarVolver();
}

// ---------- Orden de los pendientes ----------
// Es una preferencia de este aparato, como «Ocultar montos»: no va en la base ni en el respaldo

const CLAVE_ORDEN = 'sprout_orden_pendientes';
// Lo que se repite o queda por partes conserva su lugar
const claveDeOrden = (p) => p.grupo_id ?? p.id;

function leerOrden() {
  try {
    return JSON.parse(window.localStorage.getItem(CLAVE_ORDEN)) ?? {};
  } catch {
    return {};
  }
}

// Lo que ya moviste, en su lugar; lo nuevo, al final y en el orden en que venía (por fecha)
export function ordenar(lista, orden = leerOrden()) {
  const lugar = (p) => orden[claveDeOrden(p)] ?? Number.MAX_SAFE_INTEGER;
  return [...lista].sort((a, b) => lugar(a) - lugar(b));
}

function guardarOrden(claves) {
  const orden = leerOrden();
  claves.forEach((k, i) => { orden[k] = i; });
  try {
    window.localStorage.setItem(CLAVE_ORDEN, JSON.stringify(orden));
  } catch {
    // sin espacio o en privado: el orden dura hasta redibujar
  }
}

export const marcarArrastrable = (li, p) => {
  li.dataset.orden = claveDeOrden(p);
  return li;
};

// ---------- Arrastrar ----------
// El arrastre se activa tras 300 ms sin mover el dedo; antes de eso el gesto es scroll

export function arrastrable(lista) {
  let d = null;
  const filas = () => [...lista.querySelectorAll(':scope > li[data-orden]')];

  // Cuántas de las otras filas quedan sobre el dedo
  const destino = () => {
    const y = d.y + window.scrollY;
    return d.otras.filter((o) => o.medio < y).length;
  };

  const mover = () => {
    d.fila.style.transform = `translateY(${d.y - d.y0 + window.scrollY - d.s0}px)`;
    const a = destino();
    d.otras.forEach((o, i) => {
      const corre = i >= a && i < d.i ? d.alto : (i >= d.i && i < a ? -d.alto : 0);
      o.fila.style.transform = corre ? `translateY(${corre}px)` : '';
    });
  };

  // Con el dedo quieto cerca de un borde, la pantalla sigue avanzando
  const avanzar = () => {
    if (!d?.activo) return;
    const paso = d.y < 60 ? -8 : (d.y > window.innerHeight - 130 ? 8 : 0);
    if (paso && d.movido) {
      window.scrollBy(0, paso);
      mover();
    }
    d.cuadro = requestAnimationFrame(avanzar);
  };

  const terminar = (soltado) => {
    if (!d) return;
    const { fila, activo, movido, otras, i, reloj, cuadro } = d;
    const a = activo ? destino() : i;
    d = null;
    clearTimeout(reloj);
    cancelAnimationFrame(cuadro);
    if (!activo) return;
    for (const f of [fila, ...otras.map((o) => o.fila)]) {
      f.style.transform = '';
      f.style.transition = '';
    }
    fila.classList.remove('arrastrando');
    // El toque que viene después de arrastrar no abre la fila
    const frenar = (e) => { e.preventDefault(); e.stopPropagation(); };
    lista.addEventListener('click', frenar, { capture: true });
    setTimeout(() => lista.removeEventListener('click', frenar, { capture: true }), 80);
    if (!soltado || !movido || a === i) return;
    const restantes = otras.map((o) => o.fila);
    if (a < restantes.length) restantes[a].before(fila);
    else restantes.at(-1).after(fila);
    guardarOrden(filas().map((f) => f.dataset.orden));
  };

  lista.addEventListener('pointerdown', (e) => {
    const fila = e.target.closest('li[data-orden]');
    const todas = filas();
    if (!fila || e.button !== 0 || todas.length < 2) return;
    d = { fila, id: e.pointerId, y0: e.clientY, y: e.clientY, activo: false, movido: false };
    d.reloj = setTimeout(() => {
      d.activo = true;
      d.s0 = window.scrollY;
      d.i = todas.indexOf(fila);
      d.alto = fila.getBoundingClientRect().height;
      d.otras = todas.filter((f) => f !== fila).map((f) => {
        const r = f.getBoundingClientRect();
        f.style.transition = 'transform .15s';
        return { fila: f, medio: r.top + r.height / 2 + window.scrollY };
      });
      fila.querySelector('.apretada')?.classList.remove('apretada');
      fila.classList.add('arrastrando');
      try {
        fila.setPointerCapture(d.id);
      } catch {
        // el dedo ya se levantó
      }
      d.cuadro = requestAnimationFrame(avanzar);
    }, 300);
  });
  lista.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    d.y = e.clientY;
    if (!d.activo) {
      if (Math.abs(e.clientY - d.y0) > 8) terminar(false);
      return;
    }
    if (Math.abs(e.clientY - d.y0) > 6) d.movido = true;
    if (d.movido) mover();
  });
  lista.addEventListener('pointerup', (e) => { if (d && e.pointerId === d.id) terminar(true); });
  lista.addEventListener('pointercancel', (e) => { if (d && e.pointerId === d.id) terminar(false); });
  lista.addEventListener('touchmove', (e) => { if (d?.activo && e.cancelable) e.preventDefault(); }, { passive: false });
  lista.addEventListener('contextmenu', (e) => { if (e.target.closest('li[data-orden]')) e.preventDefault(); });
  lista.addEventListener('dragstart', (e) => e.preventDefault());
  return lista;
}
