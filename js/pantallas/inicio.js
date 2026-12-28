import { chevron } from '../ui.js';
import { MAS_USADAS, masUsadas } from '../componentes/categorias.js';
import { el, clp, hoy, parseMonto, esMonto, errorDeMonto, mostrarErrores } from '../ui.js';
import { cargarDatos } from '../db.js';
import { avisoDeDrive, intentar } from '../respaldo-drive.js';
import { leerBorrador } from '../borrador-registrar.js';
import * as calc from '../calc.js';
import { libreMaximo } from '../historial.js';
import { inputMiles, fechaCorta } from './primer-uso.js';
import { proximosCumpleanos } from './personas.js';
import { contarPendientes, contarAtrasados } from './pendientes.js';
import { PERSONAJE_INICIAL, personajeDelPeriodo, etapaDelPeriodo, estadoDeLaFlor, dibujo } from '../personajes.js';

// Categorías de gasto en orden alfabético, para elegir en qué es la compra
const categoriasDeGasto = (d) => {
  const todas = d.categorias
    .filter((c) => c.activa && c.aplica_a === 'gasto')
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  // Como en Registrar: las más usadas primero (con una línea que las separa) y después el resto
  const favoritas = todas.length > MAS_USADAS ? masUsadas(d.movimientos, 'gasto', todas, true) : null;
  if (!favoritas) return todas;
  const ids = new Set(favoritas.map((c) => c.id));
  const primeras = todas.filter((c) => ids.has(c.id));
  return [...primeras.map((c, i) => ({ ...c, ultimaFavorita: i === primeras.length - 1 })),
    ...todas.filter((c) => !ids.has(c.id))];
};

// ---------- Lo que acompaña a «¿Me alcanza?» ----------

const valorConfig = (datos, clave) => datos.config.find((c) => c.clave === clave)?.valor;
const porcentajeDePocoMargen = (datos) => Number(valorConfig(datos, 'porcentaje_poco_margen') ?? 20);

// Con cuánta anticipación aparecen en Inicio
export const DIAS_AVISO_CUMPLE = 14;
export const DIAS_AVISO_CIERRE = 3; // valor inicial, por revisar con el uso
export const DIAS_AVISO_RESPALDO = 7; // días sin respaldar antes de recordarlo, por revisar con el uso

// Qué flor se muestra. null: sin plan aprobado
export function florDeInicio(datos, hoyF) {
  const x = calc.cifrasPeriodo(datos, hoyF);
  if (!x) return null;
  const maximo = libreMaximo(datos, hoyF);
  return {
    // Cada cierre abre un periodo: los cierres son los periodos que hay además del primero
    personaje: personajeDelPeriodo(valorConfig(datos, 'personaje') ?? PERSONAJE_INICIAL, datos.periodos.length - 1),
    etapa: etapaDelPeriodo(x.diasPeriodo, calc.diasEntre(x.periodo.fecha, hoyF)),
    ...estadoDeLaFlor({
      libre: x.libre,
      libreMaximo: maximo.maximo,
      historialCompleto: maximo.completo,
      porcentaje: porcentajeDePocoMargen(datos),
    }),
  };
}

// Del más cercano al más lejano; los del mismo día, por nombre
export const cumpleanosDeInicio = (datos, hoyF) => proximosCumpleanos(datos.personas, hoyF, DIAS_AVISO_CUMPLE)
  .sort((a, b) => a.faltan - b.faltan || a.persona.nombre.localeCompare(b.persona.nombre, 'es'));

// El texto del aviso, o null si todavía falta
export function avisoDeCierre(cierre, hoyF) {
  const faltan = calc.diasEntre(hoyF, cierre);
  if (faltan > DIAS_AVISO_CIERRE) return null;
  return `${faltan >= 0 ? 'Se acerca el cierre' : 'Cierre pendiente'} · ${fechaCorta(cierre, hoyF)}`;
}

// El recordatorio de respaldo, o null si todavía no toca. Cuenta desde el último respaldo exportado;
// si nunca se exportó, desde el inicio del primer periodo
export function avisoDeRespaldo(datos, hoyF) {
  const ultimo = datos.config.find((c) => c.clave === 'ultimo_respaldo')?.valor;
  const primero = datos.periodos.map((p) => p.fecha).sort()[0];
  const desde = ultimo ? ultimo.slice(0, 10) : primero;
  if (!desde) return null;
  const dias = calc.diasEntre(desde, hoyF);
  if (dias <= DIAS_AVISO_RESPALDO) return null;
  return ultimo ? `Hace ${dias} días que no respaldas tus datos` : 'Todavía no respaldas tus datos';
}

// «Ahora no»: el recordatorio se oculta por unos días (en este navegador)
const CLAVE_RESPALDO_OCULTO = 'sprout_respaldo_oculto';
const DIAS_OCULTO_RESPALDO = 3;
const respaldoOculto = (hoyF) => {
  try {
    const desde = localStorage.getItem(CLAVE_RESPALDO_OCULTO);
    return Boolean(desde) && calc.diasEntre(desde, hoyF) < DIAS_OCULTO_RESPALDO;
  } catch {
    return false;
  }
};
const ocultarRespaldo = (hoyF) => {
  try {
    localStorage.setItem(CLAVE_RESPALDO_OCULTO, hoyF);
  } catch {
    // sin almacenamiento: reaparece al abrir la app otra vez
  }
};

export const textoPendientes = (cuantos) => (cuantos > 0 ? `Pendientes: ${cuantos}` : 'Sin pendientes');
export const textoAtrasados = (atrasados) => (atrasados === 1 ? '1 atrasado' : `${atrasados} atrasados`);

// La fecha del cumpleaños se arma con un año bisiesto, para que el 29 de febrero exista
const textoCumple = ({ nombre, cumpleanos: { dia, mes } }) => {
  const fecha = `2024-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  return `🎂 ${nombre} · ${fechaCorta(fecha, fecha)}`;
};

// ---------- La lista de categorías ----------

// Un campo que abre las categorías en una columna, flotando sobre lo que está debajo (no empuja nada).
// Lo propio de la lista del navegador se repone aquí: teclado (flechas, Inicio, Fin, Escape) y cierre al tocar fuera.
// alElegir recibe el id. mostrar vuelve a dibujar con las categorías y la elegida, y deja la lista cerrada
function listaDeCategorias(alElegir) {
  const texto = el('span', { class: 'texto-elegida' });
  const boton = el('button', { type: 'button', class: 'campo-categoria', 'aria-expanded': 'false',
    onclick: () => (lista.hidden ? abrir() : cerrar()) },
    texto, chevron(false, true));
  const lista = el('div', { class: 'lista-categorias', role: 'group', 'aria-label': 'Categorías', hidden: true });
  // Cubre el resto de la pantalla mientras la lista está abierta: tocar fuera solo la cierra
  const telon = el('div', { class: 'telon-lista', 'aria-hidden': 'true', hidden: true, onclick: () => cerrar() });
  const nodo = el('div', { class: 'selector-lista' }, boton, telon, lista);
  const opciones = () => [...lista.children];

  function cerrar() {
    lista.hidden = true;
    telon.hidden = true;
    boton.setAttribute('aria-expanded', 'false');
  }

  function abrir() {
    lista.hidden = false;
    telon.hidden = false;
    boton.setAttribute('aria-expanded', 'true');
    // Llega hasta antes de la barra y del + (que sobresale); lo demás se recorre dentro de la lista
    const barra = document.getElementById('barra').getBoundingClientRect();
    const espacio = barra.top - lista.getBoundingClientRect().top - 24;
    lista.style.maxHeight = `${Math.max(espacio, 180)}px`;
    // La elegida queda a la vista
    const elegida = lista.querySelector('[aria-pressed="true"]');
    lista.scrollTop = elegida ? elegida.offsetTop - (lista.clientHeight - elegida.offsetHeight) / 2 : 0;
  }

  nodo.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !lista.hidden) {
      cerrar();
      boton.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    if (lista.hidden) abrir();
    const todas = opciones();
    const i = todas.indexOf(document.activeElement);
    const destino = { Home: 0, End: todas.length - 1,
      ArrowDown: Math.min(i + 1, todas.length - 1), ArrowUp: Math.max(i - 1, 0) }[e.key];
    todas[destino]?.focus();
  });
  // Al salir con Tab, se cierra (con el dedo, de eso se encarga el telón)
  nodo.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !nodo.contains(e.relatedTarget)) cerrar();
  });

  function mostrar(categorias, elegidaId) {
    cerrar();
    const elegida = categorias.find((c) => c.id === elegidaId);
    texto.textContent = elegida?.nombre ?? 'Categoría';
    texto.classList.toggle('suave', !elegida);
    boton.setAttribute('aria-label', elegida ? `Categoría: ${elegida.nombre}` : 'Categoría');
    lista.replaceChildren(...categorias.map((cat) => el('button', {
      type: 'button', class: cat.ultimaFavorita ? 'opcion-lista ultima-favorita' : 'opcion-lista', 'aria-pressed': String(cat.id === elegidaId),
      onclick: () => {
        mostrar(categorias, cat.id);
        boton.focus({ preventScroll: true });
        alElegir(cat.id);
      },
    }, cat.nombre)));
  }

  return { nodo, mostrar, cerrar };
}

// ---------- Inicio: «¿Me alcanza?» ----------

export const SIN_HISTORIAL = 'No se pudo revisar si queda poco dinero libre.';

// Reúne los datos reales de una compra y le aplica la regla (calc.evaluarCompra)
export function consultarCompra(datos, { monto, categoriaId }, hoyF = hoy()) {
  const x = calc.cifrasPeriodo(datos, hoyF);
  const categoria = datos.categorias.find((c) => c.id === categoriaId);
  if (!x || !categoria) return null;
  const config = (clave) => valorConfig(datos, clave);
  const porcentaje = porcentajeDePocoMargen(datos);
  const maximo = libreMaximo(datos, hoyF);

  // La cuenta habitual de la categoría. En la cuenta del ahorro, lo apartado no se puede usar
  const habitual = datos.cuentas.find((c) => c.id === (categoria.cuenta_id ?? config('billetera_id')));
  const cuenta = habitual ? {
    nombre: habitual.nombre,
    utilizable: calc.saldoCuenta(datos, habitual.id) -
      (habitual.id === calc.cuentaDeAhorro(datos).id ? x.ahorro : 0),
  } : null;

  const r = calc.evaluarCompra({
    monto,
    esPresupuesto: categoria.tipo_default === 'cotidiano',
    disponible: x.disponible,
    presupuestoQueda: x.presupuestoQueda,
    porApartar: x.porApartar,
    libreMaximo: maximo.maximo,
    porcentajePocoMargen: porcentaje,
    presupuesto: x.presupuesto,
    traspasado: x.traspasado,
    diasPeriodo: x.diasPeriodo,
    diasQueFaltan: x.diasQueFaltan,
    cuenta,
  });

  return {
    ...r,
    monto,
    categoria,
    cubre: monto - r.sinCubrir, // min(x, r_c)
    // Para mostrar «antes → después» en «Ver cuánto y por qué»
    presupuestoQueda: x.presupuestoQueda,
    presupuestoDespues: x.presupuestoQueda - (monto - r.sinCubrir),
    disponible: x.disponible,
    disponibleDespues: x.disponible - monto,
    libreMaximo: maximo.maximo,
    porcentaje,
    // Solo se avisa si «poco margen» podía aparecer: no es «no», p > 0 y L − e ≥ 0
    sinHistorial: !maximo.completo && r.respuesta !== 'no' && porcentaje > 0 && r.libreDespues >= 0,
  };
}

// La compra que se abre con «Ver cuánto y por qué». Mi plata la toma una sola vez: al salir se olvida.
// Va por memoria y no por la dirección, para que no quede en el historial del navegador
let porDetallar = null;
export function tomarCompraPorDetallar() {
  const compra = porDetallar;
  porDetallar = null;
  return compra;
}

const ICONOS_RESPUESTA = { si: '✓', justo: '≈', no: '✕' };
const CLASES_RESPUESTA = { si: 'si', justo: 'justo', no: 'pasas' };

// La respuesta en palabras, sin cifras. Se usa en Inicio y arriba de Mi plata
export function cajaRespuesta(r) {
  return el('div', { class: `resultado compra ${CLASES_RESPUESTA[r.respuesta]}` },
    el('span', { class: 'resultado-icono', 'aria-hidden': 'true' }, ICONOS_RESPUESTA[r.respuesta]),
    el('span', { class: 'texto-mov' }, ...[
      ...r.frases.map((frase) => el('span', { class: 'frase-compra' }, frase)),
      r.avisoCuenta && el('span', { class: 'detalle' }, r.avisoCuenta),
      r.sinHistorial && el('span', { class: 'detalle' }, SIN_HISTORIAL),
    ].filter(Boolean)));
}

// La flor, con el nombre de su estado. Sin nombre, la nota de que no se pudo revisar
async function bloqueFlor(flor) {
  const dibujado = el('div', {});
  // El dibujo viene de nuestros propios archivos (js/personajes/), nunca de lo que escribes
  dibujado.innerHTML = await dibujo(flor.personaje, flor.etapa, flor.estado);
  return [
    dibujado,
    flor.nombre
      ? el('p', { class: 'estado-flor' }, flor.nombre)
      : el('p', { class: 'nota-flor suave' }, SIN_HISTORIAL),
  ];
}

// El más cercano; si hay más, la línea se despliega
function bloqueCumpleanos(cumples) {
  if (cumples.length === 0) return null;
  const [primero, ...resto] = cumples.map((x) => textoCumple(x.persona));
  if (resto.length === 0) return el('div', { class: 'tarjeta aviso-inicio' }, el('p', {}, primero));
  const lista = el('div', { hidden: true }, resto.map((texto) => el('p', {}, texto)));
  const flecha = chevron(false);
  const boton = el('button', {
    type: 'button', class: 'linea-aviso', 'aria-expanded': 'false',
    onclick: () => {
      lista.hidden = !lista.hidden;
      flecha.classList.toggle('abierto', !lista.hidden);
      boton.setAttribute('aria-expanded', String(!lista.hidden));
    },
  }, el('span', {}, `${primero} y ${resto.length} más`), flecha);
  return el('div', { class: 'tarjeta aviso-inicio' }, boton, lista);
}

// Lo que quedó a medias en Registrar (el borrador dura 24 horas). Sin esto, al abrir la app en Inicio parece que se perdió
export function avisoDeBorrador(borrador) {
  if (!borrador) return null;
  return borrador.tipo === 'ingreso' ? 'Tienes un ingreso a medias' : 'Tienes un gasto a medias';
}

const bloqueBorrador = (texto) => texto && el('a', { href: '#/registrar', class: 'tarjeta aviso-inicio linea-aviso' },
  el('strong', {}, texto), chevron());

const bloqueCierre = (texto) => texto && el('a', { href: '#/cierre', class: 'tarjeta aviso-inicio linea-aviso' },
  el('strong', {}, texto), chevron());

// El respaldo en Drive que no pudo enviarse: se queda hasta que se envíe
const bloqueDrive = (texto, reintentar) => texto && el('div', { class: 'tarjeta aviso-inicio linea-aviso' },
  el('a', { href: '#/ajustes/respaldo', class: 'enlace-respaldo' }, texto, '\u00a0›'),
  el('button', { type: 'button', class: 'enlace', onclick: reintentar }, 'Reintentar'));

const bloqueRespaldo = (texto, ocultar) => texto && el('div', { class: 'tarjeta aviso-inicio linea-aviso' },
  el('a', { href: '#/ajustes/respaldo', class: 'enlace-respaldo' }, texto, '\u00a0›'),
  el('button', { type: 'button', class: 'enlace', onclick: ocultar }, 'Ahora no'));

export async function renderInicioPlan(c) {
  const d = await cargarDatos();
  // Siempre se parte limpio: al salir de Inicio no queda nada de la consulta
  const f = { monto: '', categoriaId: '' };

  const zonaFlor = el('div', { class: 'flor-inicio' });
  const zonaBajo = el('div', {});
  const zonaErrores = el('div', { class: 'errores', role: 'alert' });
  const zonaResultado = el('div', { class: 'zona-resultado', 'aria-live': 'polite' });
  const entrada = el('div', {});

  // Quita la respuesta y vuelve a mostrar los campos, con lo escrito
  const quitarRespuesta = () => {
    zonaResultado.replaceChildren();
    zonaErrores.replaceChildren();
    entrada.hidden = false;
  };

  const consultar = (evento) => {
    evento.preventDefault();
    categorias.cerrar();
    quitarRespuesta();
    const monto = parseMonto(f.monto);
    const { categoriaId } = f;
    const faltan = [
      errorDeMonto(monto, 1, 'Falta el monto (mayor que 0)'),
      !categoriaId && 'Falta la categoría',
    ].filter(Boolean);
    if (faltan.length > 0) {
      mostrarErrores(zonaErrores, faltan);
      return;
    }
    let r;
    try {
      r = consultarCompra(d, { monto, categoriaId });
    } catch (e) {
      mostrarErrores(zonaErrores, [`No se pudo consultar: ${e.message}`]);
      return;
    }
    document.activeElement?.blur(); // cierra el teclado
    // Los campos se reducen a una línea
    entrada.hidden = true;
    zonaResultado.replaceChildren(
      el('div', { class: 'linea-consulta' },
        el('span', {}, `${clp(monto)} · ${r.categoria.nombre}`),
        el('button', { type: 'button', class: 'enlace', onclick: quitarRespuesta }, 'Cambiar')),
      cajaRespuesta(r),
      el('a', { class: 'boton ancho', href: `#/registrar/monto/${monto}/categoria/${categoriaId}` }, 'Registrarlo'),
      el('a', { class: 'enlace enlace-detalle', href: '#/plan',
        onclick: () => { porDetallar = { monto, categoriaId }; } }, 'Ver cuánto y por qué ›'),
    );
  };

  const categorias = listaDeCategorias((id) => {
    f.categoriaId = id;
    quitarRespuesta();
  });

  // Todo lo que sale de los datos: se vuelve a dibujar si la app quedó en segundo plano
  const dibujarDatos = async () => {
    const hoyF = hoy();
    categorias.mostrar(categoriasDeGasto(d), f.categoriaId);

    const flor = florDeInicio(d, hoyF);
    zonaFlor.replaceChildren(...(flor ? await bloqueFlor(flor) : []));

    const cuantos = contarPendientes(d, hoyF);
    const atrasados = contarAtrasados(d, hoyF);
    const cierre = calc.periodoActual(d)?.cierre_estimado;
    zonaBajo.replaceChildren(...[
      // En Inicio, de las clases solo va un acceso discreto: se anotan adentro
      el('div', { class: 'accesos-inicio' },
        // Lo atrasado va en una segunda línea: así el texto no llega al centro, donde sobresale el botón +
        cuantos === null ? el('span', {}) : el('a', { href: '#/pendientes', class: 'enlace enlace-pendientes' },
          el('span', {}, textoPendientes(cuantos), '\u00a0›'),
          atrasados > 0 && el('span', { class: 'negativo' }, textoAtrasados(atrasados))),
        el('a', { href: '#/clases', class: 'enlace' }, 'Clases ›')),
      bloqueCumpleanos(cumpleanosDeInicio(d, hoyF)),
      cierre && bloqueCierre(avisoDeCierre(cierre, hoyF)),
      bloqueBorrador(avisoDeBorrador(leerBorrador())),
      bloqueDrive(avisoDeDrive(d), async () => {
        await intentar();
        dibujarDatos();
      }),
      !respaldoOculto(hoyF) && bloqueRespaldo(avisoDeRespaldo(d, hoyF), () => {
        ocultarRespaldo(hoyF);
        dibujarDatos();
      }),
    ].filter(Boolean));
  };

  const montoCompra = inputMiles(f, 'monto', quitarRespuesta);
  montoCompra.setAttribute('placeholder', '$ monto');
  montoCompra.setAttribute('aria-label', 'Monto');
  entrada.append(
    el('h2', {}, '¿Me alcanza?'),
    el('div', { class: 'campos-consulta' }, montoCompra, categorias.nodo),
    zonaErrores,
    el('button', { type: 'submit', class: 'boton consultar' }, 'Consultar'));
  const formulario = el('form', { class: 'tarjeta consulta-compra', onsubmit: consultar, novalidate: true },
    entrada, zonaResultado);

  const pantalla = el('div', { class: 'inicio' },
    el('h1', { class: 'logo' }, 'Sprout'), zonaFlor, formulario, zonaBajo);

  // La respuesta se calcula con los datos de este momento: se vuelven a leer si la app quedó en segundo plano
  const alVolver = async () => {
    if (!pantalla.isConnected) {
      document.removeEventListener('visibilitychange', alVolver);
    } else if (document.visibilityState === 'visible') {
      Object.assign(d, await cargarDatos());
      quitarRespuesta();
      await dibujarDatos();
    }
  };
  document.addEventListener('visibilitychange', alVolver);

  await dibujarDatos();
  c.replaceChildren(pantalla);
}
