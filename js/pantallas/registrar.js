import { chevron } from '../ui.js';
import { el, clp, hoy, parseMonto, esMonto, errorDeMonto, campo, inputTexto, selector, mostrarErrores, traducirError, mostrarAviso, dejarAvisoPendiente, mostrarAvisoPendiente, rutaDeVuelta, preguntar, MESES } from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';
import { faltaPlanificado, MES_INICIO, cifrasPeriodo, miParte, saldoPersona } from '../calc.js';
import {
  sugerenciaParaBilletera, crearPorVenir, resolverPorVenir, borrarMovimientoResuelto, editarPorVenir, quitarPorVenir,
  crearPorHacer, detalleEscrito,
  inverso, coincidencias, coincidenciasDeTraspaso, corregirResuelto, quedaDelResto, siEsMenor, seDescontaba,
} from '../porvenir.js';
import { formPorHacer, preguntarAlcance } from './pendientes.js';
import { fechaCorta, inputMiles } from './primer-uso.js';
import { fechaPartida, errorFechaMovimiento, DESDE_LA_PARTIDA } from '../clases.js';
import { revisarAntesDeGuardar, avisoDeCompensacion, conCambios } from '../libro.js';
import { DEUDA, deudaDe, posiblesDe, proponer, repartir, cambiosDeDeposito, paraPedirle } from '../deposito.js';
import { YO, calcularPartes, repartoDesdeMovimiento, efectoReparto } from '../reparto.js';
import { conEstados, marcarHecho } from '../planificados.js';
import { NOMBRE_TIPO_GASTO, MAS_USADAS, masUsadas, selectorCategoria as selectorCategoriaUI } from '../componentes/categorias.js';
import { confirmarCambios, avisarAntesDeGuardar } from '../componentes/antes-de-guardar.js';
import { cobrosQueCoinciden, cobroComoSaldado } from '../revisiones.js';
import { borradorDelFormulario, leerBorrador, guardarBorrador, borrarBorrador } from '../borrador-registrar.js';

// Sprout parte el 1 de diciembre de 2026: no hay movimientos antes
const PRIMER_DIA = `${MES_INICIO}-01`;

// «Saldar» no es un tipo (se hace desde la persona) y lo que viene tiene su pestaña
const TIPOS = [
  ['gasto', 'Gasto'],
  ['ingreso', 'Ingreso'],
  ['transferencia', 'Traspaso'],
  ['por_venir', 'Por venir'],
];

export { NOMBRE_TIPO_GASTO };

const NUEVA = '__nueva__'; // valor especial: "crear una persona nueva"

let d = null; // datos de la base
let f = null; // lo que la persona va llenando
let original = null; // al editar: el movimiento tal como está guardado
let volverA = '#/inicio'; // a dónde ir después de guardar un movimiento nuevo
let contenedor = null; // dónde está dibujada la pantalla
let diaDeApertura = ''; // el "hoy" con que se abrió el formulario
let guardando = false; // evita guardar dos veces con doble toque

const pendienteDe = (datos, id) => datos.planificados.find((p) => p.id === id && p.estado === 'pendiente');

function formularioInicial() {
  const config = (clave) => d.config.find((c) => c.clave === clave)?.valor ?? '';
  return {
    tipo: 'gasto',
    monto: '',
    fecha: hoy() < PRIMER_DIA ? PRIMER_DIA : hoy(),
    nota: '',
    pendiente: '',
    categoria: null,
    planificado: '', // al editar: lo anotado que este movimiento ya resolvió
    abiertoCategorias: false, // con una categoría elegida, el campo parte cerrado; se abre con un toque
    verTodasCategorias: false, // en vez de las más usadas, la grilla completa ("Ver todas")
    verNota: false,
    verRecordar: false,
    // «Por venir»: en vez de un movimiento, se anota algo por pagar o recibir
    cuando: 'ya', // 'ya' | 'por_venir'
    verFecha: false, // mostrar el calendario ("Otra fecha")
    verReparto: false, // la fila «Para» abierta; parte plegada, con su resumen
    modoPara: null, // 'mi' | 'otra' | 'repartir', si se eligió a mano
    personaPlan: '', // por venir: para quién se paga o de quién llega
    // De una persona: qué cubre el depósito. null: lo que propone la app
    cubre: null,
    verOtrosEsperados: null,
    // Gasto
    cuentaGasto: config('billetera_id'),
    cuentaElegida: false, // si la elegiste a mano, la categoría ya no la cambia
    // Por venir
    vence: '',
    cadaMes: false,
    resuelve: null, // id de lo que se está marcando como pagado o recibido
    editaPorVenir: null, // id de lo que se está editando
    dejarResto: false, // si el monto es menor: dejar pendiente lo que falta
    tipoGasto: 'cotidiano', // lo decide la categoría; no se cambia al registrar
    // Quién pagó y para quién era (estilo Tricount)
    pagador: YO, // YO, id de una persona o NUEVA
    nombrePagador: '',
    para: [{ quien: YO, nombre: '', monto: '', peso: '1' }], // quien: YO, id o NUEVA
    paraPorCategoria: false, // true si "para" lo puso la categoría (ej. Salud → una persona)
    modoPartes: 'iguales', // 'iguales' | 'proporciones' | 'montos'
    // Ingreso
    cuentaIngreso: config('cuenta_ingresos_id'),
    // Préstamo recibido: quién te prestó (id de una persona o NUEVA)
    quienPresto: '',
    nombrePrestamo: '',
    // Transferencia
    origen: config('cuenta_ingresos_id'),
    destino: config('billetera_id'),
    // Ajuste (solo se edita; se crea desde Cuadre)
    signo: 'suma',
    cuentaAjuste: '',
  };
}

// Llena el formulario con un movimiento guardado (modo edición)
function formularioDesde(m) {
  const base = formularioInicial();
  const g = {
    ...base,
    tipo: m.tipo,
    monto: String(m.monto),
    fecha: m.fecha,
    nota: m.nota ?? '',
    pendiente: m.pendiente ?? '',
    categoria: m.categoria_id ?? null,
    planificado: m.planificado_id ?? '',
    abiertoCategorias: false,
  };
  if (m.tipo === 'gasto') {
    g.tipoGasto = m.tipo_gasto;
    if (m.cuenta_id) g.cuentaGasto = m.cuenta_id;
    const r = repartoDesdeMovimiento(m);
    g.pagador = r.pagador;
    g.para = r.para.map((x) => ({ quien: x.quien, nombre: '', monto: String(x.monto), peso: '1' }));
    g.modoPartes = r.modo;
  } else if (m.tipo === 'ingreso') {
    g.cuentaIngreso = m.cuenta_id;
  } else if (m.tipo === 'prestamo') {
    g.cuentaIngreso = m.cuenta_id;
    g.quienPresto = m.persona_id;
  } else if (m.tipo === 'transferencia') {
    g.origen = m.cuenta_id;
    g.destino = m.cuenta_destino_id;
  } else if (m.tipo === 'ajuste') {
    g.monto = String(Math.abs(m.monto));
    g.signo = m.monto < 0 ? 'resta' : 'suma';
    g.cuentaAjuste = m.cuenta_id;
  }
  return g;
}

// ---------- Ayudas ----------

// Al editar, también aparece la cuenta que el movimiento ya tenía aunque esté archivada
const cuentasActivas = () => d.cuentas
  .filter((c) => c.activa || c.id === original?.cuenta_id || c.id === original?.cuenta_destino_id)
  .map((c) => [c.id, c.activa ? c.nombre : `${c.nombre} (archivada)`]);
const nombrePersona = (id) => d.personas.find((p) => p.id === id)?.nombre ?? '';

// Una cuenta propuesta que ya no se puede elegir (desactivada) queda sin elegir: si no, la lista mostraría
// la primera y se guardaría la otra
function soltarCuentasDesactivadas() {
  const disponibles = new Set(cuentasActivas().map(([id]) => id));
  for (const campo of ['cuentaGasto', 'cuentaIngreso', 'origen', 'destino']) {
    if (f[campo] && !disponibles.has(f[campo])) f[campo] = '';
  }
}

const opcionesDeCuenta = (campo) => (f[campo] ? cuentasActivas() : [['', 'Elegir'], ...cuentasActivas()]);

// Guardadas primero, después las ocasionales
const opcionesPersonas = () => [
  ...d.personas.filter((p) => p.guardada),
  ...d.personas.filter((p) => !p.guardada),
].map((p) => [p.id, p.nombre]);

const fechaDeHoy = () => (hoy() < PRIMER_DIA ? PRIMER_DIA : hoy());

// Última fecha que se puede elegir. Antes del 1 de diciembre la app simula que hoy es el 1 (vista previa):
// ahí no hay tope, porque si no solo se podría elegir ese día
const fechaTope = () => (hoy() < PRIMER_DIA ? null : hoy());

// Primera fecha que se puede elegir: la de la partida, o PRIMER_DIA si es posterior. Un ajuste no depende de la partida
function fechaMinima() {
  const partida = DESDE_LA_PARTIDA.includes(f.tipo) ? fechaPartida(d) : null;
  return partida > PRIMER_DIA ? partida : PRIMER_DIA;
}

// "2026-12-01" → "2026-11-30"
function diaAnterior(fecha) {
  const [a, m, d] = fecha.split('-').map(Number);
  const x = new Date(Date.UTC(a, m - 1, d - 1));
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`;
}

// Hoy · Ayer · Otra fecha (el calendario solo aparece con "Otra fecha")
function selectorFecha(redibujar) {
  const hoyFecha = fechaDeHoy();
  const ayer = diaAnterior(hoyFecha);
  const otra = f.verFecha || (f.fecha !== hoyFecha && f.fecha !== ayer);
  const elegir = (fecha) => () => { f.fecha = fecha; f.verFecha = false; redibujar(); };
  const boton = (texto, activo, onclick, deshabilitado = false) =>
    el('button', { type: 'button', class: activo ? 'activo' : null, 'aria-pressed': String(Boolean(activo)), disabled: deshabilitado, onclick }, texto);
  return grupo('Fecha', [
    el('div', { class: 'segmentado' },
      boton('Hoy', !otra && f.fecha === hoyFecha, elegir(hoyFecha)),
      boton('Ayer', !otra && f.fecha === ayer, elegir(ayer), ayer < fechaMinima()),
      boton('Otra fecha', otra, () => { f.verFecha = true; redibujar(); })),
    otra && el('input', {
      type: 'date', value: f.fecha, min: fechaMinima(), ...(fechaTope() && { max: fechaTope() }), 'aria-label': 'Fecha',
      onchange: (e) => { f.fecha = e.target.value; redibujar(); },
    }),
  ], 'fecha');
}

// Botones excluyentes (como un selector, pero a la vista)
function segmentado(obj, clave, opciones, redibujar) {
  return el('div', { class: 'segmentado' }, opciones.map(([valor, texto]) =>
    el('button', {
      type: 'button',
      class: obj[clave] === valor ? 'activo' : null,
      'aria-pressed': String(obj[clave] === valor),
      onclick: () => { obj[clave] = valor; redibujar(); },
    }, texto)
  ));
}

// Un "campo" que no es <label>: para grupos de botones
const grupo = (etiqueta, contenido, clave) =>
  el('div', { class: 'campo', 'data-campo': clave }, el('span', { class: 'etiqueta' }, etiqueta), contenido);

// Le pone nombre a un campo para poder marcarlo en rosado si falta o está mal
const marcable = (clave, nodo) => {
  nodo.dataset.campo = clave;
  return nodo;
};

// Con una categoría elegida: un campo de una línea (un toque la cambia); sin elegir, las más usadas y "Ver todas".
// Con siempreALaVista (gasto), las seis no se pliegan
function selectorCategoria(aplicaA, redibujar, alElegir, siempreALaVista = false) {
  return selectorCategoriaUI({
    categorias: d.categorias.filter((c) => c.activa && c.aplica_a === aplicaA),
    elegida: d.categorias.find((c) => c.id === f.categoria && c.aplica_a === aplicaA),
    aplicaA,
    movimientos: d.movimientos,
    abierto: f.abiertoCategorias,
    verTodas: f.verTodasCategorias,
    completarConElegidas: true,
    siempreALaVista,
    alAbrir: () => { f.abiertoCategorias = true; redibujar(); },
    alElegir: (cat) => {
      f.categoria = cat.id;
      f.abiertoCategorias = false;
      f.verTodasCategorias = false;
      alElegir(cat);
      redibujar();
    },
    alVerTodas: (ver) => { f.verTodasCategorias = ver; redibujar(); },
  });
}

// ---------- Pagó / Para quién ----------

const nombreDe = (quien, nombreNueva) =>
  quien === YO ? 'Yo' : quien === NUEVA ? (nombreNueva || 'Persona nueva') : nombrePersona(quien);

const participantes = () => f.para.map((p) => ({
  quien: p.quien, peso: parseMonto(p.peso), monto: parseMonto(p.monto),
}));

const partesActuales = () => calcularPartes(parseMonto(f.monto), participantes(), f.modoPartes);

function alternarPara(quien) {
  const i = f.para.findIndex((p) => p.quien === quien);
  if (i >= 0) f.para.splice(i, 1);
  else f.para.push({ quien, nombre: '', monto: '', peso: '1' });
  f.paraPorCategoria = false;
  modoParaUnaPersona();
}

// Con una sola persona no hay nada que repartir: vuelve a "Iguales" (el selector de reparto no se ve)
function modoParaUnaPersona() {
  if (f.para.length < 2) f.modoPartes = 'iguales';
}

function chipsPara(redibujar) {
  // Yo, las personas guardadas y cualquier otra que ya esté elegida
  const elegidas = new Set(f.para.map((p) => p.quien));
  const visibles = [YO, ...d.personas.filter((p) => p.guardada || elegidas.has(p.id)).map((p) => p.id)];
  const otras = d.personas.filter((p) => !visibles.includes(p.id));

  const chips = visibles.map((quien) => el('button', {
    type: 'button',
    class: elegidas.has(quien) ? 'chip activo' : 'chip',
    'aria-pressed': String(elegidas.has(quien)),
    onclick: () => { alternarPara(quien); redibujar(); },
  }, elegidas.has(quien) ? `✓ ${nombreDe(quien)}` : nombreDe(quien)));

  const agregar = el('select', {
    class: 'chip-select',
    'aria-label': 'Agregar a otra persona',
    onchange: (e) => {
      if (!e.target.value) return;
      if (e.target.value === NUEVA) f.para.push({ quien: NUEVA, nombre: '', monto: '', peso: '1' });
      else alternarPara(e.target.value);
      f.paraPorCategoria = false;
      redibujar();
    },
  },
  el('option', { value: '' }, '+ Otra'),
  otras.map((p) => el('option', { value: p.id }, p.nombre)),
  el('option', { value: NUEVA }, 'Agregar persona…'));

  return el('div', { class: 'chips' }, chips, agregar);
}

function filasReparto(redibujar) {
  const partes = partesActuales();
  return f.para.map((p, i) => {
    const nombre = p.quien === NUEVA
      ? inputTexto(p, 'nombre', { placeholder: 'Nombre', oninput: (e) => { p.nombre = e.target.value; actualizarPartes(); } })
      : el('span', {}, nombreDe(p.quien));
    const calculado = el('span', { class: 'monto-fijo', 'data-parte': String(i) },
      partes ? clp(partes[i]) : '—');
    let control = calculado;
    if (f.modoPartes === 'montos' && p.quien !== YO) {
      control = inputTexto(p, 'monto', { inputmode: 'numeric', placeholder: '0',
        oninput: (e) => { p.monto = e.target.value; actualizarPartes(); } });
    } else if (f.modoPartes === 'proporciones') {
      control = el('span', { class: 'peso' },
        inputTexto(p, 'peso', { inputmode: 'numeric', 'aria-label': 'Partes',
          oninput: (e) => { p.peso = e.target.value; actualizarPartes(); } }),
        calculado);
    }
    return el('div', { class: 'fila-division' },
      nombre,
      control,
      el('button', {
        type: 'button', class: 'boton-icono', 'aria-label': 'Quitar',
        onclick: () => { f.para.splice(i, 1); f.paraPorCategoria = false; modoParaUnaPersona(); redibujar(); },
      }, '×'));
  });
}

// Una línea que dice cómo quedan las cuentas con este gasto
function resumenReparto() {
  const total = parseMonto(f.monto);
  if (!esMonto(total, 1) || f.para.length === 0) return null;
  const partes = partesActuales();
  if (!partes) return null;

  const iYo = f.para.findIndex((p) => p.quien === YO);
  if (f.modoPartes === 'montos') {
    const s = partes.reduce((a, x) => a + x, 0);
    if (iYo >= 0 && partes[iYo] < 0) return el('p', { class: 'error' }, 'Las otras partes suman más que el total');
    if (iYo < 0 && s !== total) {
      return el('p', { class: 'error' },
        s < total ? `Faltan ${clp(total - s)} por repartir` : `Sobran ${clp(s - total)}`);
    }
  }
  if (f.pagador !== YO && (iYo < 0 || partes[iYo] === 0)) {
    return el('p', { class: 'error' }, 'Si no era para mí, no hay nada que registrar');
  }

  const efectos = efectoReparto(f.pagador, f.para.map((p) => ({ quien: p.quien })), partes);
  // Si le debo, es a quien pagó; si me deben, es alguien de "para quién" (mismo orden que efectos)
  const deudores = f.para.filter((p, i) => p.quien !== YO && partes[i] > 0);
  const textos = efectos.map(({ quien, monto }, k) => (monto > 0
    ? `${nombreDe(quien, deudores[k]?.nombre)} me debe ${clp(monto)}`
    : `Le debo ${clp(-monto)} a ${nombreDe(quien, f.nombrePagador)}`));
  return el('p', { class: 'resumen-reparto' }, textos.length ? `→ ${textos.join(' · ')}` : '→ Solo mío');
}

// Una fila de gasto: la etiqueta a la izquierda y el control a la derecha
const fila = (etiqueta, control) => el('label', { class: 'fila-gasto' },
  el('span', { class: 'etiqueta' }, etiqueta), control);

// «Pagó»; la cuenta va en la línea de abajo, junto a la fecha y «Para»
function filasPago(redibujar) {
  const opcionesPagador = [[YO, 'Yo'], ...opcionesPersonas(), [NUEVA, '+ Persona nueva…']];
  return [
    el('div', { 'data-campo': 'pagador' },
      fila('Pagó', selector(f, 'pagador', opcionesPagador, () => {
        // Lo que pagó otra persona y no era para mí no se registra
        if (f.pagador !== YO && modoPara() === 'otra') cambiarPara('mi');
        redibujar();
      })),
      f.pagador === NUEVA && fila('Nombre', inputTexto(f, 'nombrePagador', {
        // Solo se actualiza el resumen: así el primer toque en otro botón no se pierde
        oninput: (e) => { f.nombrePagador = e.target.value; actualizarReparto(redibujar); },
      }))),
  ];
}

// La fecha como una sola lista. Con «Otra fecha», el calendario aparece bajo la línea
function fechaEnLinea(redibujar) {
  const hoyFecha = fechaDeHoy();
  const ayer = diaAnterior(hoyFecha);
  const actual = f.verFecha || (f.fecha !== hoyFecha && f.fecha !== ayer) ? 'otra' : f.fecha === hoyFecha ? 'hoy' : 'ayer';
  const opciones = [['hoy', 'Hoy'], ayer >= fechaMinima() && ['ayer', 'Ayer'], ['otra', 'Otra…']].filter(Boolean);
  const lista = el('select', { 'aria-label': 'Fecha', onchange: (e) => {
    f.verFecha = e.target.value === 'otra';
    if (e.target.value === 'hoy') f.fecha = hoyFecha;
    if (e.target.value === 'ayer') f.fecha = ayer;
    redibujar();
  } }, opciones.map(([valor, texto]) => el('option', { value: valor, selected: valor === actual }, texto)));
  return el('div', { class: 'en-linea en-linea-fecha', 'data-campo': 'fecha' }, lista,
    actual === 'otra' && el('input', {
      type: 'date', value: f.fecha, min: fechaMinima(), ...(fechaTope() && { max: fechaTope() }), 'aria-label': 'Otra fecha',
      onchange: (e) => { f.fecha = e.target.value; redibujar(); },
    }));
}

function lineaDeGasto(redibujar) {
  let cuenta = null;
  if (f.pagador === YO) {
    const lista = selector(f, 'cuentaGasto', opcionesDeCuenta('cuentaGasto'), () => { f.cuentaElegida = true; });
    lista.setAttribute('aria-label', 'Cuenta');
    cuenta = el('div', { class: 'en-linea en-linea-cuenta', 'data-campo': 'cuenta' }, lista);
  }
  return el('div', { class: 'linea-gasto' }, cuenta, fechaEnLinea(redibujar), seccionReparto(redibujar));
}

// Para quién era: 'mi', 'otra' (todo para otra persona) o 'repartir'. Sin elegirlo a mano, se deduce
const modoPara = () => f.modoPara ?? (f.para.length > 1 ? 'repartir' : f.para[0]?.quien === YO ? 'mi' : 'otra');

const participante = (quien) => ({ quien, nombre: '', monto: '', peso: '1' });

// La última persona con la que hubo algo: es la que se propone
function ultimaPersona() {
  const deMovimiento = (m) => m.persona_id ?? m.pagado_por_persona_id ?? m.division?.[0]?.persona_id;
  const ultimo = [...d.movimientos].filter(deMovimiento).sort((a, b) => (b.orden ?? 0) - (a.orden ?? 0))[0];
  return ultimo ? deMovimiento(ultimo) : '';
}

function cambiarPara(modo) {
  const otras = f.para.filter((p) => p.quien !== YO);
  f.modoPara = modo;
  f.paraPorCategoria = false;
  f.modoPartes = 'iguales';
  if (modo === 'mi') f.para = [participante(YO)];
  else if (modo === 'repartir') f.para = [participante(YO), ...otras];
  else f.para = otras.length > 0 ? otras.slice(0, 1) : [ultimaPersona()].filter(Boolean).map(participante);
}

// Lo que dice la fila «Para»: quién y qué deuda queda
function textoPara() {
  const linea = resumenReparto();
  if (linea?.classList.contains('error')) return { texto: linea.textContent, error: true };
  if (f.para.length === 0) return { texto: 'Falta elegir a quién', error: true };
  const quienes = f.para.map((p) => (p.quien === YO ? 'mí' : nombreDe(p.quien, p.nombre)));
  const nombres = quienes.length > 1 ? `${quienes.slice(0, -1).join(', ')} y ${quienes.at(-1)}` : quienes[0];
  const texto = linea?.textContent.replace('→ ', '');
  const deuda = !texto || texto === 'Solo mío' ? null
    : modoPara() === 'otra' ? texto.replace(`${nombres} `, '') : texto; // «Ana · me debe $5.000», sin repetir el nombre
  return { texto: nombres.charAt(0).toUpperCase() + nombres.slice(1), deuda };
}

// Todo para otra persona: se elige una
function chipsUnaPersona(redibujar) {
  const elegida = f.para[0]?.quien;
  const elegir = (quien) => { f.para = [participante(quien)]; f.paraPorCategoria = false; redibujar(); };
  const visibles = d.personas.filter((p) => p.guardada || p.id === elegida);
  const otras = d.personas.filter((p) => !visibles.includes(p));
  return el('div', { class: 'chips' },
    visibles.map((p) => el('button', { type: 'button', class: p.id === elegida ? 'chip activo' : 'chip',
      'aria-pressed': String(p.id === elegida), onclick: () => elegir(p.id) }, p.nombre)),
    el('select', { class: 'chip-select', 'aria-label': 'Otra persona',
      onchange: (e) => { if (e.target.value) elegir(e.target.value); } },
    el('option', { value: '' }, '+ Otra'),
    otras.map((p) => el('option', { value: p.id }, p.nombre)),
    el('option', { value: NUEVA }, 'Agregar persona…')));
}

// «Para»: plegada dice para quién era; abierta, se cambia o se reparte
function seccionReparto(redibujar) {
  const abierto = f.verReparto;
  const modo = modoPara();
  const varios = f.para.length > 1;
  const { texto, deuda, error } = textoPara();
  // Si pagó otra persona, solo interesa mi parte
  const modos = [['mi', 'Para mí'], f.pagador === YO && ['otra', 'Otra persona'], ['repartir', 'Repartir']].filter(Boolean);
  const paraQuien = error ? 'Para…' : `Para ${texto.replace(/^Mí(?= |,|$)/, 'mí')}`;
  return el('div', { class: 'reparto-gasto', 'data-reparto': '' },
    el('button', {
      type: 'button', class: 'boton-reparto', 'data-campo': 'para', 'aria-expanded': String(abierto),
      onclick: () => { f.verReparto = !abierto; actualizarReparto(redibujar); },
    },
    el('span', { class: 'quien' }, paraQuien),
    chevron(abierto, true)),
    (error || deuda) && el('p', { class: error ? 'nota-para error' : 'nota-para suave' }, error ? texto : deuda),
    abierto && el('div', { class: 'reparto-abierto' }, [
      el('div', { class: 'segmentado' }, modos.map(([valor, nombre]) => el('button', { type: 'button',
        class: modo === valor ? 'activo' : null, 'aria-pressed': String(modo === valor),
        onclick: () => { cambiarPara(valor); redibujar(); } }, nombre))),
      modo === 'otra' && chipsUnaPersona(redibujar),
      modo === 'repartir' && grupo('Entre quiénes', chipsPara(redibujar)),
      varios && grupo('Partes', segmentado(f, 'modoPartes',
        [['iguales', 'Iguales'], ['proporciones', 'Proporciones'], ['montos', 'Montos']], redibujar)),
      varios && f.modoPartes === 'proporciones' && el('p', { class: 'suave' }, 'Ej.: 2 y 1 = dos partes y una.'),
      varios && f.modoPartes === 'montos' && el('p', { class: 'suave' },
        f.para.some((p) => p.quien === YO) ? 'Lo mío es el resto.' : 'Tiene que sumar el total.'),
      (varios || f.para.some((p) => p.quien === NUEVA)) && filasReparto(redibujar),
      varios && el('div', { 'data-resumen-reparto': '' }, resumenReparto()),
    ].flat().filter(Boolean)),
  );
}

// Vuelve a dibujar solo «Para»
// Al escribir en las partes solo se cambian los números y el resumen, sin volver a dibujar la pantalla:
// así el primer toque en «Guardar» no se pierde porque algo se movió al salir del campo
function actualizarPartes() {
  const partes = partesActuales();
  for (const s of contenedor.querySelectorAll('[data-parte]')) {
    s.textContent = partes ? clp(partes[Number(s.dataset.parte)]) : '—';
  }
  contenedor.querySelector('[data-resumen-reparto]')?.replaceChildren(...[resumenReparto()].filter(Boolean));
}

function actualizarReparto(redibujar) {
  contenedor.querySelector('[data-reparto]')?.replaceWith(seccionReparto(redibujar));
}

// «+ Detalle» y «+ Por hacer», iguales en todos: el campo aparece al tocar su enlace, con el cursor adentro
function detalleYPorHacer(redibujar) {
  const conDetalle = f.verNota || f.nota !== '';
  const conRecordar = f.verRecordar || f.pendiente !== '';
  const abrir = (cual, clave) => () => {
    f[cual] = true;
    redibujar();
    contenedor.querySelector(`[data-campo="${clave}"] input`)?.focus();
  };
  return [
    conDetalle && marcable('nota', campo('Detalle', inputTexto(f, 'nota', { autocomplete: 'off' }))),
    conRecordar && marcable('pendiente', campo('Por hacer',
      inputTexto(f, 'pendiente', { autocomplete: 'off', placeholder: 'Ej. pedir la boleta' }))),
    (!conDetalle || !conRecordar) && el('div', { class: 'enlaces' },
      !conDetalle && el('button', { type: 'button', class: 'enlace', onclick: abrir('verNota', 'nota') }, '+ Detalle'),
      !conRecordar && el('button', { type: 'button', class: 'enlace', onclick: abrir('verRecordar', 'pendiente') }, '+ Por hacer')),
  ];
}

// ---------- Formularios por tipo ----------

// Lo que cambia en el formulario al elegir la categoría de un gasto (también cuando llega elegida desde Inicio)
function aplicarCategoriaGasto(c) {
  f.tipoGasto = c.tipo_default;
  if (!original && !f.cuentaElegida) {
    f.cuentaGasto = c.cuenta_id ?? d.config.find((x) => x.clave === 'billetera_id')?.valor;
  }
  // Categorías "reembolsables" (ej. Salud → una persona): se proponen como "Para: esa persona"
  const soloYo = f.para.length === 1 && f.para[0].quien === YO;
  if (c.reembolsable_default && f.pagador === YO && (soloYo || f.paraPorCategoria)) {
    f.para = [{ quien: c.persona_reembolso_default, nombre: '', monto: '', peso: '1' }];
    f.paraPorCategoria = true;
  } else if (!c.reembolsable_default && f.paraPorCategoria) {
    f.para = [{ quien: YO, nombre: '', monto: '', peso: '1' }];
    f.paraPorCategoria = false;
  }
}

function formGasto(redibujar) {
  const cat = d.categorias.find((c) => c.id === f.categoria);

  const alElegir = aplicarCategoriaGasto;

  // Lo anotado por venir ya está reservado: no descuenta del presupuesto ni de lo libre al pagarlo
  // Y lo que es todo para otra persona no es gasto mío
  const cuentaEn = !cat || f.resuelve || f.planificado || !f.para.some((p) => p.quien === YO) ? null
    : f.tipoGasto === 'fuera' ? 'Libre' : NOMBRE_TIPO_GASTO[f.tipoGasto];

  return [
    categoriasDe('gasto', cuentaEn, redibujar, alElegir),
    el('section', { class: 'tarjeta filas-gasto' },
      filasPago(redibujar),
      lineaDeGasto(redibujar)),
    detalleYPorHacer(redibujar),
  ];
}

// El título dice de dónde descuenta y lleva «Ver todas»; abajo, las seis a la vista
function categoriasDe(aplicaA, cuentaEn, redibujar, alElegir = () => {}) {
  const activas = d.categorias.filter((c) => c.activa && c.aplica_a === aplicaA);
  // El enlace solo hace falta si hay más categorías que las de la cuadrícula
  const hayMas = activas.length > MAS_USADAS && masUsadas(d.movimientos, aplicaA, activas, true);
  return el('div', { class: 'campo categorias-gasto', 'data-campo': 'categoria' },
    el('div', { class: 'titulo-categorias' },
      el('span', { class: 'etiqueta' }, 'Categoría',
        cuentaEn && [' · ', el('strong', {}, cuentaEn)]),
      hayMas && el('button', { type: 'button', class: 'enlace',
        onclick: () => { f.verTodasCategorias = !f.verTodasCategorias; redibujar(); } },
      f.verTodasCategorias ? 'Ver menos' : 'Ver todas ›')),
    selectorCategoria(aplicaA, redibujar, alElegir, true));
}

// Dentro de Ingreso: un ingreso, o plata que pasó una persona (lo que debe, algo por recibir o de más)
function queEntra(redibujar) {
  if (original || f.resuelve) return null;
  const elegir = (tipo) => () => {
    if (f.tipo === tipo) return;
    if (f.tipo === 'prestamo') soltarSugerido();
    f.tipo = tipo;
    if (tipo === 'prestamo' && !f.quienPresto) f.quienPresto = ultimaPersona();
    f.categoria = null;
    f.abiertoCategorias = false;
    redibujar();
    enfocarMonto(true);
  };
  return el('div', { class: 'segmentado pestanas', 'aria-label': 'Qué entra', role: 'group' }, [['ingreso', 'Un ingreso'], ['prestamo', 'De una persona']]
    .map(([tipo, texto]) => el('button', { type: 'button', class: f.tipo === tipo ? 'activo' : null,
      'aria-pressed': String(f.tipo === tipo), onclick: elegir(tipo) }, texto)));
}

function formIngreso(redibujar) {
  return [
    categoriasDe('ingreso', null, redibujar),
    el('section', { class: 'tarjeta filas-gasto' },
      marcable('cuenta', fila('Cuenta', selector(f, 'cuentaIngreso',
        f.resuelve ? [['', 'Elegir'], ...cuentasActivas()] : opcionesDeCuenta('cuentaIngreso')))),
      selectorFecha(redibujar)),
    detalleYPorHacer(redibujar),
  ];
}

// ---------- De una persona: «me pasó plata» ----------

const personaDeposito = () => (f.quienPresto && f.quienPresto !== NUEVA ? f.quienPresto : null);

// «Me pasó plata» parte con lo que hay para pedirle (o lo que te debe). Si escribiste un monto, no se toca
function sugerirMonto() {
  if (f.monto !== '' && f.monto !== f.montoSugerido) return;
  const persona = personaDeposito();
  let total = 0;
  if (persona) total = paraPedirle(d, persona, hoy())?.total ?? saldoPersona(d, persona);
  f.montoSugerido = total > 0 ? String(total) : '';
  f.monto = f.montoSugerido;
}

const montoSinTocar = () => Boolean(f.montoSugerido) && f.monto === f.montoSugerido;

// Al salir de «De una persona», el monto que puso la app no pasa a otro tipo
const soltarSugerido = () => {
  if (montoSinTocar()) f.monto = '';
  f.montoSugerido = '';
};

// Qué puede cubrir y qué está marcado. Lo por recibir que no es suyo se muestra solo si se pide
function estadoDeposito() {
  const persona = personaDeposito();
  const conOtros = Boolean(f.verOtrosEsperados);
  const suyos = persona ? posiblesDe(d, persona, f.fecha, hoy()) : [];
  const todos = persona ? posiblesDe(d, persona, f.fecha, hoy(), true) : [];
  const posibles = conOtros ? todos : suyos;
  const hayOtros = todos.length > suyos.length;
  const monto = parseMonto(f.monto);
  // Con el monto que puso la app se marca solo lo que está en ese total (no lo que solo la nombra en el título)
  const delTotal = montoSinTocar() ? suyos.filter((x) => x.clave === DEUDA ||
    d.planificados.find((p) => p.id === x.clave)?.persona_id === persona) : suyos;
  const marcados = f.cubre ? f.cubre.filter((k) => posibles.some((x) => x.clave === k)) : proponer(delTotal, monto); // lo que no es suyo, solo lo marca ella
  return { persona, posibles, marcados, monto, conOtros, hayOtros };
}

function zonaCubre() {
  const { persona, posibles, marcados, monto, conOtros, hayOtros } = estadoDeposito();
  const nombre = persona ? nombrePersona(persona) : f.nombrePrestamo.trim() || 'esa persona';
  const repintar = () => contenedor.querySelector('[data-cubre]')?.replaceWith(zonaCubre());
  const r = esMonto(monto, 1) ? repartir(posibles, marcados, monto) : null;
  const lineas = !r ? [] : r.falta > 0
    ? [el('p', { class: 'error' }, `Lo marcado suma ${clp(r.falta)} más que el depósito. Desmarca algo.`)]
    : [r.aFavor > 0 && el('p', { class: 'suave' }, `${clp(r.aFavor)} quedan a favor de ${nombre}: se descuentan cuando le pagues algo.`),
      r.saldado > 0 && r.sigueDebiendo > 0 && el('p', { class: 'suave' }, `Todavía te debe ${clp(r.sigueDebiendo)}.`)].filter(Boolean);
  if (posibles.length === 0 && !hayOtros && lineas.length === 0) return el('div', { 'data-cubre': '', 'data-campo': 'cubre' });
  return el('section', { class: 'tarjeta filas-gasto cubre-deposito', 'data-cubre': '', 'data-campo': 'cubre' },
    posibles.length > 0 && el('p', { class: 'etiqueta' }, '¿Por qué te pasó esta plata?'),
    posibles.map((x) => el('label', { class: 'check fila-cubre' },
      el('input', { type: 'checkbox', checked: marcados.includes(x.clave), onchange: (e) => {
        f.cubre = e.target.checked ? [...marcados, x.clave] : marcados.filter((k) => k !== x.clave);
        repintar();
      } }),
      el('span', { class: 'texto-opcion' }, el('span', {}, x.nombre),
        x.vence && el('span', { class: 'suave' }, fechaCorta(x.vence, hoy()))),
      el('span', { class: 'monto-linea' }, clp(x.monto)))),
    lineas,
    hayOtros && !conOtros && el('button', { type: 'button', class: 'enlace',
      onclick: () => { f.verOtrosEsperados = true; repintar(); } }, 'Ver otros por recibir'));
}

function formDePersona(redibujar) {
  const opciones = [['', 'Elegir'], ...opcionesPersonas(), [NUEVA, '+ Persona nueva…']];
  return [
    el('section', { class: 'tarjeta filas-gasto' },
      el('div', { 'data-campo': 'persona' },
        fila('De', selector(f, 'quienPresto', opciones, () => {
          f.cubre = null;
          f.verOtrosEsperados = null;
          sugerirMonto();
          redibujar();
        })),
        f.quienPresto === NUEVA && fila('Nombre', inputTexto(f, 'nombrePrestamo'))),
      marcable('cuenta', fila('Cuenta', selector(f, 'cuentaIngreso', opcionesDeCuenta('cuentaIngreso')))),
      selectorFecha(redibujar)),
    zonaCubre(),
    detalleYPorHacer(redibujar),
  ];
}

async function guardarDePersona(boton, zona, otro) {
  if (guardando) return;
  const { errores, campos, falla } = nuevosErrores();
  const nuevas = [];
  let personaId = f.quienPresto;
  if (!personaId) falla('persona', 'Falta elegir a la persona');
  else if (personaId === NUEVA) {
    const nombre = f.nombrePrestamo.trim();
    const existente = d.personas.find((p) => p.nombre.toLowerCase() === nombre.toLowerCase());
    if (!nombre) falla('persona', 'Falta el nombre de la persona');
    else if (existente) personaId = existente.id;
    else {
      const nueva = { id: crypto.randomUUID(), nombre, guardada: false, saldo_inicial: 0 };
      nuevas.push(nueva);
      personaId = nueva.id;
    }
  }
  const monto = parseMonto(f.monto);
  const errorMonto = errorDeMonto(monto, 1);
  if (errorMonto) falla('monto', errorMonto);
  if (!f.cuentaIngreso) falla('cuenta', 'Falta la cuenta');
  const errorFecha = !f.fecha ? 'Falta la fecha' : f.fecha > hoy() ? 'La fecha no puede ser futura' : errorFechaMovimiento(d, f.fecha);
  if (errorFecha) falla('fecha', errorFecha);
  const { posibles, marcados } = estadoDeposito();
  if (!errorMonto && repartir(posibles, marcados, monto).falta > 0) falla('cubre', 'Lo marcado suma más que el depósito');
  if (!errorFecha && !nuevas.length && personaId && deudaDe(d, personaId, f.fecha, hoy()).error === 'antes_del_saldado_previo') {
    falla('fecha', `La fecha no puede ser anterior al último pago con ${nombrePersona(personaId)}`);
  }
  if (errores.length > 0) {
    mostrarErrores(zona, errores);
    marcarCampos(campos);
    return;
  }

  guardando = true;
  boton.disabled = true;
  let guardado = false;
  try {
    const datos = await cargarDatos();
    const base = { ...datos, personas: [...datos.personas, ...nuevas] };
    // Con los datos de este momento: si algo marcado ya no está, no se guarda a ciegas
    const vigentes = posiblesDe(base, personaId, f.fecha, hoy(), true);
    if (posibles.some((x) => marcados.includes(x.clave) && vigentes.find((y) => y.clave === x.clave)?.monto !== x.monto)) {
      throw new Error('Algo cambió mientras escribías. Vuelve a abrir Registrar.');
    }
    const cambios = cambiosDeDeposito(base, { personaId, monto, cuentaId: f.cuentaIngreso, fecha: f.fecha, marcados, posibles,
      nota: f.nota.trim(), pendiente: f.pendiente.trim() });
    cambios.guardar.unshift(...nuevas.map((obj) => ({ store: 'personas', obj })));
    const revision = revisarAntesDeGuardar(datos, cambios);
    if (revision.errores.length > 0) throw Object.assign(new Error(revision.errores[0]), { errores: revision.errores });
    const final = await confirmarCambios(datos, cambios, { avisos: [revision.aviso] });
    if (!final) return;
    const nombre = base.personas.find((p) => p.id === personaId).nombre;
    const neto = saldoPersona(conCambios(datos, final), personaId);
    await aplicarConDeshacer(datos, final, `Anotado. ${neto > 0 ? `${nombre} te debe ${clp(neto)}`
      : neto < 0 ? `Le debes ${clp(-neto)} a ${nombre}` : `Con ${nombre} están a mano`}`);
    guardado = true;
    if (otro) {
      mostrarAvisoPendiente({ arriba: true });
      await empezarOtro();
      boton.disabled = false;
    } else {
      location.hash = volverA;
    }
  } catch (e) {
    mostrarErrores(zona, e.errores ?? [e.message]);
  } finally {
    guardando = false;
    if (!guardado) boton.disabled = false;
  }
}

// Solo para corregir uno ya guardado
function formPrestamo(redibujar) {
  const opciones = [['', 'Elegir'], ...opcionesPersonas(), [NUEVA, '+ Persona nueva…']];
  return [
    el('section', { class: 'tarjeta filas-gasto' },
      el('div', { 'data-campo': 'persona' },
        fila('De', selector(f, 'quienPresto', opciones, redibujar)),
        f.quienPresto === NUEVA && fila('Nombre', inputTexto(f, 'nombrePrestamo'))),
      marcable('cuenta', fila('Cuenta', selector(f, 'cuentaIngreso', opcionesDeCuenta('cuentaIngreso')))),
      selectorFecha(redibujar)),
    el('p', { class: 'suave nota-seccion' }, 'Queda a favor de esa persona: no suma a lo libre.'),
    detalleYPorHacer(redibujar),
  ];
}

// Al traspasar a la billetera: cuánto falta para cubrir lo que sale de ella antes del cierre
function sugerenciaDeTraspaso(redibujar) {
  const s = !original && f.destino ? sugerenciaParaBilletera(d, hoy()) : null;
  if (!s || s.cuentaId !== f.destino) return null;
  const nombre = d.cuentas.find((c) => c.id === s.cuentaId).nombre;
  if (s.sugerido === 0) {
    return el('p', { class: 'suave nota-seccion' },
      `${nombre} ya cubre lo que sale antes del cierre (${clp(s.comprometido)}, tiene ${clp(s.saldo)}).`);
  }
  return el('div', { class: 'nota-seccion' },
    el('p', { class: 'suave' },
      `Antes del cierre salen ${clp(s.comprometido)} de ${nombre} (pagos y traspasos por hacer) y tiene ${clp(s.saldo)}: faltan ${clp(s.sugerido)}.`),
    el('button', { type: 'button', class: 'enlace', onclick: () => { f.monto = String(s.sugerido); redibujar(); } },
      `Usar ${clp(s.sugerido)}`));
}

function formTransferencia(redibujar) {
  return [
    el('section', { class: 'tarjeta filas-gasto' },
      marcable('cuentas', fila('Desde', selector(f, 'origen', opcionesDeCuenta('origen')))),
      marcable('cuentas', fila('Hacia', selector(f, 'destino', opcionesDeCuenta('destino'), redibujar))),
      selectorFecha(redibujar)),
    sugerenciaDeTraspaso(redibujar),
    detalleYPorHacer(redibujar),
  ];
}

function formAjuste(redibujar) {
  return [
    grupo('Efecto', segmentado(f, 'signo', [['suma', 'Suma a la cuenta'], ['resta', 'Resta a la cuenta']], redibujar)),
    el('section', { class: 'tarjeta filas-gasto' },
      fila('Cuenta', selector(f, 'cuentaAjuste', d.cuentas.map((c) => [c.id, c.nombre]))),
      selectorFecha(redibujar)),
    detalleYPorHacer(redibujar),
  ];
}

// ---------- Avisos al guardar y eliminar ----------

// Tras deshacer, se vuelve a dibujar la pantalla en que estás
const redibujarPantalla = () => window.dispatchEvent(new Event('hashchange'));

// Si algo falla al deshacer, se dice (sin botón) en vez de quedarse callado
const avisarFalloDeshacer = (e) => {
  console.error('No se pudo deshacer', e);
  mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
};

// Junta los errores y también qué campos fallaron (para marcarlos en rosado)
function nuevosErrores() {
  const errores = [];
  const campos = new Set();
  const falla = (clave, mensaje) => {
    errores.push(mensaje);
    campos.add(clave);
  };
  return { errores, campos, falla };
}

// Marca en rosado los campos que fallaron y lleva la vista al primero (de arriba hacia abajo)
function marcarCampos(claves) {
  contenedor.querySelectorAll('.con-error').forEach((x) => x.classList.remove('con-error'));
  const marcados = [...claves]
    .flatMap((clave) => [...contenedor.querySelectorAll(`[data-campo="${clave}"]`)])
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  marcados.forEach((x) => x.classList.add('con-error'));
  marcados[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ---------- Por venir ----------

// Aplica los cambios y deja el aviso con «Deshacer». datos: como estaban antes
async function aplicarConDeshacer(datos, cambios, texto) {
  await aplicarCambios(cambios);
  marcarGuardado();
  const volver = inverso(datos, cambios);
  dejarAvisoPendiente(texto, async () => {
    try {
      await aplicarCambios(volver, { deshacer: true });
      redibujarPantalla();
    } catch (e) {
      avisarFalloDeshacer(e);
    }
  });
}

const datosPorVenir = () => ({
  tipo: f.tipo, monto: parseMonto(f.monto), nombre: f.nota.trim(), categoriaId: f.categoria,
  vence: f.vence, repite: Boolean(f.vence) && f.cadaMes, personaId: f.personaPlan,
});

function formPorVenirPlan(redibujar) {
  const esPago = f.tipo === 'gasto';
  const repetir = el('input', { type: 'checkbox', checked: f.cadaMes, disabled: !f.vence,
    onchange: (e) => { f.cadaMes = e.target.checked; } });
  const alCambiarFecha = (e) => {
    f.vence = e.target.value;
    repetir.disabled = !f.vence;
    if (!f.vence) {
      f.cadaMes = false;
      repetir.checked = false;
    }
  };
  // No se pregunta: lo decide la categoría. Al editar, se conserva la marca con que se anotó
  const editado = f.editaPorVenir && pendienteDe(d, f.editaPorVenir);
  const categoria = d.categorias.find((x) => x.id === f.categoria);
  const marca = esPago && !f.personaPlan && categoria &&
    ((editado?.categoria_id === categoria.id && editado.tipo_gasto) || categoria.tipo_default);
  return [
    categoriasDe(f.tipo, marca && NOMBRE_TIPO_GASTO[marca], redibujar),
    el('section', { class: 'tarjeta filas-gasto' },
      fila(esPago ? 'Para' : 'De', selector(f, 'personaPlan',
        [['', esPago ? 'Mí' : 'Sin persona'], ...opcionesPersonas()], redibujar)),
      fila(esPago ? 'Vence' : 'Fecha',
        el('input', { type: 'date', value: f.vence, oninput: alCambiarFecha, onchange: alCambiarFecha })),
      el('label', { class: 'check' }, repetir, el('span', { class: 'texto-opcion' },
        el('span', {}, 'Repetir cada mes'), el('span', { class: 'suave' }, 'Requiere una fecha')))),
    detalleYPorHacer(redibujar),
  ];
}

async function guardarPorVenirPlan(boton, zona) {
  if (guardando) return;
  const { errores, campos, falla } = nuevosErrores();
  const nuevo = datosPorVenir();
  if (!esMonto(nuevo.monto, 1)) falla('monto', 'El monto tiene que ser mayor que 0');
  if (!nuevo.categoriaId) falla('categoria', 'Falta la categoría');
  if (errores.length > 0) {
    mostrarErrores(zona, errores);
    marcarCampos(campos);
    return;
  }

  guardando = true;
  boton.disabled = true;
  let quedoGuardado = false;
  try {
    const datos = await cargarDatos();
    let cambios;
    if (f.editaPorVenir) {
      const p = pendienteDe(datos, f.editaPorVenir);
      if (!p) throw new Error('Eso ya no está pendiente');
      const cambio = detalleEscrito(datos, p) !== nuevo.nombre || p.categoria_id !== nuevo.categoriaId ||
        p.monto_estimado !== nuevo.monto || (p.vence ?? '') !== nuevo.vence ||
        (p.persona_id ?? '') !== nuevo.personaId;
      let alcance = {};
      // Dejar de repetir no necesita preguntar
      if (p.cada_mes && nuevo.repite && cambio) alcance = await preguntarAlcance('Se repite cada mes. ¿Qué cambias?');
      if (!alcance) return;
      cambios = editarPorVenir(datos, p, nuevo, alcance);
    } else {
      cambios = crearPorVenir(datos, nuevo, hoy());
    }
    // Lo de «Por hacer» queda como un trámite aparte: el pago puede tardar y esto se marca por su cuenta
    const porHacer = f.pendiente.trim();
    if (porHacer) cambios.guardar.push(...crearPorHacer(datos, { tipo: 'tramite', nombre: porHacer }, hoy()).guardar);
    await aplicarConDeshacer(datos, cambios,
      [f.editaPorVenir ? 'Cambios guardados' : 'Anotado en Por venir', porHacer && 'y en Por hacer'].filter(Boolean).join(' '));
    quedoGuardado = true;
    location.hash = volverA;
  } catch (e) {
    mostrarErrores(zona, e.errores ?? [e.message]);
  } finally {
    guardando = false;
    // Si quedó guardado, el botón sigue desactivado hasta que se dibuje la otra pantalla: un toque más crearía otro
    if (!quedoGuardado) boton.disabled = false;
  }
}

async function quitarLoPorVenir(boton, zona) {
  boton.disabled = true;
  try {
    const datos = await cargarDatos();
    const p = pendienteDe(datos, f.editaPorVenir || f.resuelve);
    if (!p) throw new Error('Eso ya no está pendiente');
    const alcance = p.cada_mes ? await preguntarAlcance('Se repite cada mes. ¿Qué quitas?') : {};
    if (!alcance) return;
    await aplicarConDeshacer(datos, quitarPorVenir(p, alcance), `Quitado: ${p.nombre}`);
    location.hash = volverA;
  } catch (e) {
    mostrarErrores(zona, e.errores ?? [e.message]);
  } finally {
    boton.disabled = false;
  }
}

// Si el monto es menor, queda pagado o recibido; esta línea permite dejar pendiente el resto
function lineaResto(tipo, falta, estado, alCambiar, descontaba) {
  const esPago = tipo === 'gasto';
  const porDefecto = `Los ${clp(falta)} que faltan ${quedaDelResto(tipo, descontaba)}. `;
  return [
    el('span', {}, estado.dejarResto ? `${clp(falta)} quedan pendientes. ` : porDefecto),
    el('button', { type: 'button', class: 'enlace',
      onclick: () => { estado.dejarResto = !estado.dejarResto; alCambiar(); } },
    estado.dejarResto ? `Darlo por ${esPago ? 'pagado' : 'recibido'}` : 'Dejarlos pendientes'),
  ];
}

function pintarResto(zona) {
  const p = f.resuelve && pendienteDe(d, f.resuelve);
  const monto = parseMonto(f.monto);
  // En un traspaso no hay opción por defecto: se pregunta al guardar
  const falta = p && p.tipo !== 'traspaso' && esMonto(monto, 1) ? faltaPlanificado(d, p) - monto : 0;
  const descontaba = p && seDescontaba(p, cifrasPeriodo(d, hoy())?.horizonte);
  zona.replaceChildren(...(falta > 0 ? lineaResto(p.tipo, falta, f, () => pintarResto(zona), descontaba) : []));
}

// Las opciones de «¿es uno que tenías anotado?»: todo lo que coincide, más «Ninguno»
const opcionesDeCoincidencia = (datos, candidatos) => [
  ...candidatos.map((p) => ({
    valor: p.id,
    texto: `${p.nombre} · ${clp(faltaPlanificado(datos, p))}`,
    detalle: p.vence ? fechaCorta(p.vence, hoy()) : 'Sin fecha',
  })),
  { valor: 'ninguno', texto: 'Ninguno' },
];

// Una sola pregunta con todo lo que coincide, más «Ninguno».
// Devuelve { objetivo, dejarResto } (objetivo null si es «Ninguno»), o null si se cancela
async function preguntarCoincidencia(datos, candidatos, monto) {
  const esPago = candidatos[0].tipo === 'gasto';
  const estado = { dejarResto: false };
  const mayor = Math.max(...candidatos.map((p) => faltaPlanificado(datos, p)));
  const nota = mayor > monto && el('p', { class: 'suave nota-seccion' });
  const horizonte = cifrasPeriodo(datos, hoy())?.horizonte;
  const descontaban = candidatos.every((p) => seDescontaba(p, horizonte));
  const [siMenos, resuelto] = esPago ? ['Si pagas menos', 'pagado'] : ['Si llega menos', 'recibido'];
  const pintar = () => nota.replaceChildren(
    el('span', {}, `${siMenos}, ${estado.dejarResto ? 'el resto queda pendiente' : siEsMenor(candidatos[0].tipo, descontaban)}. `),
    el('button', { type: 'button', class: 'enlace',
      onclick: () => { estado.dejarResto = !estado.dejarResto; pintar(); } },
    estado.dejarResto ? `Darlo por ${resuelto}` : 'Dejar el resto pendiente'));
  if (nota) pintar();
  const valor = await preguntar(esPago ? '¿Es un pago que tenías anotado?' : '¿Es un ingreso que esperabas?',
    opcionesDeCoincidencia(datos, candidatos), nota);
  if (valor === null) return null;
  return { objetivo: candidatos.find((p) => p.id === valor) ?? null, dejarResto: estado.dejarResto };
}

// Al marcar un traspaso por un monto menor: ¿queda hecho o falta el resto? null: se canceló
async function preguntarRestoDeTraspaso(falta) {
  const valor = await preguntar(`Es menos que lo anotado: faltan ${clp(falta)}`, [
    { valor: 'hecho', texto: 'Queda hecho' },
    { valor: 'resto', texto: 'Falta el resto', detalle: 'Sigue en Por hacer' },
  ]);
  return valor && { dejarResto: valor === 'resto' };
}

// Si es menor que lo anotado, después se pregunta por el resto. Mismo resultado que preguntarCoincidencia
async function preguntarCoincidenciaDeTraspaso(datos, candidatos) {
  const valor = await preguntar('¿Es un traspaso que tenías anotado?', opcionesDeCoincidencia(datos, candidatos));
  if (valor === null) return null;
  return { objetivo: candidatos.find((p) => p.id === valor) ?? null, dejarResto: false };
}

// Guarda un movimiento nuevo: puede resolver algo por venir o un traspaso de Por hacer.
// Devuelve false si se canceló en la pregunta
// Un ingreso por el mismo monto que alguien te debe: ¿es su cobro? Devuelve el id de la persona, '' si es otro
// ingreso, o null si se canceló
async function preguntarSiEsCobro(candidatos) {
  const valor = await preguntar('¿Es el cobro de una deuda?', [
    ...candidatos.map(({ persona, debe }) => ({ valor: persona.id, texto: persona.nombre,
      detalle: `Te debe ${clp(debe)}. Se anota como saldado y su deuda baja.` })),
    { valor: '', texto: 'No, es otro ingreso', detalle: 'La deuda sigue igual' },
  ], el('p', { class: 'suave nota-seccion' }, 'Si lo guardas como ingreso y después usas Saldar, la plata contaría dos veces.'));
  return valor;
}

async function guardarConPlan(mov, nuevas) {
  const datos = await cargarDatos();
  let objetivo = null;
  let dejarResto = false;
  let cobradoA = null;
  if (f.resuelve) {
    objetivo = pendienteDe(datos, f.resuelve);
    if (!objetivo) throw new Error('Eso ya no está pendiente');
    dejarResto = f.dejarResto;
  } else if (mov.tipo === 'gasto' || mov.tipo === 'ingreso') {
    const candidatos = coincidencias(datos, { tipo: mov.tipo, categoriaId: mov.categoria_id, monto: mov.monto }, hoy());
    if (candidatos.length > 0) {
      const respuesta = await preguntarCoincidencia(datos, candidatos, mov.monto);
      if (!respuesta) return false;
      ({ objetivo, dejarResto } = respuesta);
    }
  } else if (mov.tipo === 'transferencia') {
    const candidatos = coincidenciasDeTraspaso(datos,
      { origen: mov.cuenta_id, destino: mov.cuenta_destino_id, monto: mov.monto }, hoy());
    if (candidatos.length > 0) {
      const respuesta = await preguntarCoincidenciaDeTraspaso(datos, candidatos);
      if (!respuesta) return false;
      ({ objetivo, dejarResto } = respuesta);
    }
  }
  // Un ingreso que no resolvió algo por venir y que coincide con lo que te debe alguien: ¿es su cobro?
  if (!objetivo && mov.tipo === 'ingreso') {
    const candidatos = cobrosQueCoinciden(datos, mov, hoy());
    if (candidatos.length > 0) {
      const personaId = await preguntarSiEsCobro(candidatos);
      if (personaId === null) return false;
      if (personaId) {
        cobradoA = candidatos.find((c) => c.persona.id === personaId).persona;
        mov = cobroComoSaldado(mov, personaId);
      }
    }
  }
  // Un traspaso por menos, marcado desde Pendientes o al registrarlo: se pregunta lo mismo
  const falta = objetivo?.tipo === 'traspaso' ? faltaPlanificado(datos, objetivo) - mov.monto : 0;
  if (falta > 0) {
    const respuesta = await preguntarRestoDeTraspaso(falta);
    if (!respuesta) return false;
    ({ dejarResto } = respuesta);
  }

  const cambios = objetivo
    ? resolverPorVenir(datos, objetivo, mov, { dejarResto })
    : { guardar: [{ store: 'movimientos', obj: mov }], eliminar: [] };
  cambios.guardar.unshift(...nuevas.map((obj) => ({ store: 'personas', obj })));

  let texto = cobradoA ? `Saldado con ${cobradoA.nombre}` : 'Guardado';
  if (cobradoA) {
    const revision = revisarAntesDeGuardar(datos, cambios);
    if (revision.errores.length > 0) throw Object.assign(new Error(revision.errores[0]), { errores: revision.errores });
  }
  if (objetivo) {
    const siguiente = cambios.guardar.find((x) => x.obj.cada_mes);
    const resto = dejarResto && mov.monto < faltaPlanificado(datos, objetivo);
    texto = [
      `${{ gasto: 'Pagado', ingreso: 'Recibido', transferencia: 'Hecho' }[mov.tipo]}: ${objetivo.nombre}`,
      resto && 'el resto sigue pendiente',
      siguiente && `el próximo, ${fechaCorta(siguiente.obj.vence, hoy())}`,
    ].filter(Boolean).join(' · ');
  }
  if (!(await avisarAntesDeGuardar(datos, cambios, { mov: objetivo ? null : mov, hoyF: hoy() }))) return false;
  const final = await confirmarCambios(datos, cambios);
  if (!final) return false;
  const frase = avisoDeCompensacion(datos, final, mov.id, hoy());
  await aplicarConDeshacer(datos, final, [texto, frase, frasePorPasarse(datos, mov, objetivo)].filter(Boolean).join('. '));
  return true;
}

// Un gasto de presupuesto que supera lo que queda del presupuesto: esa parte sale de lo libre. Lo que ya estaba
// anotado (objetivo) ya cuenta dentro del presupuesto, así que no se avisa
function frasePorPasarse(datos, mov, objetivo) {
  if (objetivo || mov.tipo !== 'gasto' || mov.tipo_gasto !== 'cotidiano' || mov.reembolsable) return null;
  const x = cifrasPeriodo(datos, hoy());
  const exceso = x ? miParte(mov) - x.presupuestoQueda : 0;
  return exceso > 0 ? `Te pasaste del presupuesto: ${clp(exceso)} salen de lo libre` : null;
}

// Guarda una corrección. Si se corrige lo pagado o recibido, lo que quedó pendiente
// se ajusta solo y se avisa. «comoSiempre»: los cambios cuando no hay nada de eso.
// Devuelve false si no se puede (se dice por qué) o si se canceló
async function guardarCorreccion(mov, nuevas, comoSiempre, zona) {
  const datos = await cargarDatos();
  const revision = revisarAntesDeGuardar(datos, { guardar: [
    ...nuevas.map((obj) => ({ store: 'personas', obj })),
    { store: 'movimientos', obj: mov },
  ] });
  if (revision.errores.length > 0) {
    mostrarErrores(zona, revision.errores);
    return false;
  }
  const resto = corregirResuelto(datos, original, mov);
  const cambios = {
    guardar: [
      ...nuevas.map((obj) => ({ store: 'personas', obj })),
      ...(resto ? [{ store: 'movimientos', obj: mov }, ...resto.guardar] : comoSiempre),
    ],
    eliminar: resto?.eliminar ?? [],
  };
  if (!(await avisarAntesDeGuardar(datos, cambios, { mov, hoyF: hoy(), duplicados: false }))) return false;
  const final = await confirmarCambios(datos, cambios, { avisos: [revision.aviso] });
  if (!final) return false;
  if (!resto) {
    await aplicarConDeshacer(datos, final, 'Cambios guardados');
    return true;
  }
  await aplicarConDeshacer(datos, final, resto.queda > 0
    ? `Cambios guardados · «${resto.nombre}» pendiente: ${clp(resto.queda)}`
    : `Cambios guardados · «${resto.nombre}» ya no tiene pendiente`);
  return true;
}

// ---------- Guardar ----------

async function guardar(boton, zona, otro = false) {
  if (guardando) return;
  if (!original && f.tipo === 'prestamo') {
    await guardarDePersona(boton, zona, otro);
    return;
  }
  const { errores, campos, falla } = nuevosErrores();
  const nuevas = []; // personas ocasionales nuevas

  // Devuelve el id de la persona; si es nueva, la crea (o reutiliza una con el mismo nombre)
  const idPersona = (valor, nombre, donde) => {
    if (valor !== NUEVA) return valor;
    const n = (nombre ?? '').trim();
    if (!n) {
      falla(donde === 'Quién pagó' ? 'pagador' : donde === 'Quién te prestó' ? 'persona' : 'para',
        `${donde}: falta el nombre de la persona nueva`);
      return null;
    }
    const igual = (p) => p.nombre.toLowerCase() === n.toLowerCase();
    const existente = d.personas.find(igual) ?? nuevas.find(igual);
    if (existente) return existente.id;
    const p = { id: crypto.randomUUID(), nombre: n, guardada: false, saldo_inicial: 0 };
    nuevas.push(p);
    return p.id;
  };

  const monto = parseMonto(f.monto);
  const errorMonto = errorDeMonto(monto, 1);
  if (errorMonto) falla('monto', f.resuelve && monto === 0 ? 'Si ya no hay nada que mover, usa «Ya no va», arriba.' : errorMonto);
  const anteriorAPartida = f.fecha && DESDE_LA_PARTIDA.includes(f.tipo) ? errorFechaMovimiento(d, f.fecha) : null;
  if (!f.fecha) falla('fecha', 'Falta la fecha');
  else if (anteriorAPartida) falla('fecha', anteriorAPartida);
  else if (f.fecha < PRIMER_DIA) falla('fecha', `La fecha tiene que ser desde el 1 de ${MESES[Number(MES_INICIO.slice(5)) - 1].toLowerCase()} de ${MES_INICIO.slice(0, 4)}`);
  else if (fechaTope() && f.fecha > fechaTope() && f.fecha !== original?.fecha) {
    // Al editar, una fecha futura que ya estaba guardada no se bloquea; solo se revisa si la cambias
    falla('fecha', !original && (f.tipo === 'gasto' || f.tipo === 'ingreso')
      ? 'Eso aún no pasa. Si viene más adelante, usa "Por venir"'
      : 'La fecha no puede ser futura');
  }

  const mov = { id: original?.id ?? crypto.randomUUID(), fecha: f.fecha, tipo: f.tipo,
    monto: f.tipo === 'ajuste' && f.signo === 'resta' ? -monto : monto };
  if (f.nota.trim()) mov.nota = f.nota.trim();
  if (f.pendiente.trim()) {
    mov.pendiente = f.pendiente.trim();
    mov.pendiente_hecho = original?.pendiente_hecho ?? false;
  }
  const otrosCambios = [];

  if (f.tipo === 'gasto') {
    if (!f.categoria) falla('categoria', 'Falta la categoría');
    mov.categoria_id = f.categoria;
    mov.tipo_gasto = f.tipoGasto;
    mov.reembolsable = false; // "me lo devuelven" ahora es "Pagué yo · Para: esa persona"

    const partes = errorMonto ? null : partesActuales();
    const iYo = f.para.findIndex((p) => p.quien === YO);
    if (f.para.length === 0) {
      falla('para', 'Falta elegir para quién era');
    } else if (!errorMonto && !partes) {
      falla('para', f.modoPartes === 'montos' ? 'Falta el monto de cada persona' : 'Faltan las partes (números enteros)');
    } else if (partes) {
      const s = partes.reduce((a, x) => a + x, 0);
      if (iYo >= 0 && partes[iYo] < 0) falla('para', 'Las otras partes suman más que el total');
      if (iYo < 0 && s !== monto) falla('para', `Las partes suman ${clp(s)} y el total es ${clp(monto)}`);
      if (f.pagador !== YO && (iYo < 0 || partes[iYo] === 0))
        falla('para', 'Si no era para mí, no hay nada que registrar');

      const division = [];
      f.para.forEach((p, i) => {
        if (p.quien === YO || partes[i] <= 0) return; // una parte en 0 no genera deuda
        division.push({ persona_id: idPersona(p.quien, p.nombre, `Para quién, fila ${i + 1}`), monto: partes[i] });
      });
      const ids = division.map((x) => x.persona_id).filter(Boolean);
      if (new Set(ids).size !== ids.length) falla('para', 'Una persona aparece dos veces en el reparto');
      if (division.length > 0) mov.division = division;
    }

    if (f.pagador === YO) {
      if (!f.cuentaGasto) falla('cuenta', 'Falta la cuenta');
      mov.cuenta_id = f.cuentaGasto;
    } else {
      mov.pagado_por_persona_id = idPersona(f.pagador, f.nombrePagador, 'Quién pagó');
    }
  } else if (f.tipo === 'ingreso') {
    if (!f.categoria) falla('categoria', 'Falta la categoría');
    mov.categoria_id = f.categoria;
    if (!f.cuentaIngreso) falla('cuenta', 'Falta la cuenta');
    mov.cuenta_id = f.cuentaIngreso;
  } else if (f.tipo === 'prestamo') {
    if (!f.quienPresto) falla('persona', 'Falta elegir quién te prestó');
    else mov.persona_id = idPersona(f.quienPresto, f.nombrePrestamo, 'Quién te prestó');
    if (!f.cuentaIngreso) falla('cuenta', 'Falta la cuenta');
    mov.cuenta_id = f.cuentaIngreso;
  } else if (f.tipo === 'ajuste') {
    mov.cuenta_id = f.cuentaAjuste;
  } else if (f.tipo === 'transferencia') {
    if (!f.origen || !f.destino) falla('cuentas', 'Falta la cuenta');
    else if (f.origen === f.destino) falla('cuentas', 'Las cuentas tienen que ser distintas');
    mov.cuenta_id = f.origen;
    mov.cuenta_destino_id = f.destino;
  }

  // Vínculo con lo anotado: el movimiento es un pago más. Su estado lo recalcula conEstados.
  // Un traspaso conserva el vínculo con lo que resolvió en Por hacer
  const vinculo = ['gasto', 'ingreso', 'transferencia'].includes(f.tipo) ? f.planificado : '';
  if (vinculo) {
    mov.planificado_id = vinculo;
    // Corregir el monto no reabre lo que este movimiento ya había resuelto
    const resuelto = d.planificados.find((x) => x.id === vinculo && x.estado === 'hecho');
    if (resuelto && mov.monto < resuelto.monto_estimado) otrosCambios.push(marcarHecho(resuelto));
  }

  if (errores.length > 0) {
    // Con el reparto plegado no se vería qué hay que corregir
    if (campos.has('para') && f.tipo === 'gasto' && !f.verReparto) {
      f.verReparto = true;
      actualizarReparto(() => dibujar(contenedor));
    }
    mostrarErrores(zona, errores);
    marcarCampos(campos);
    return;
  }

  guardando = true;
  boton.disabled = true;
  try {
    if (!original) {
      if (!(await guardarConPlan(mov, nuevas))) {
        boton.disabled = false;
        return;
      }
    } else {
      const comoSiempre = conEstados(d, [{ store: 'movimientos', obj: mov }, ...otrosCambios]);
      if (!(await guardarCorreccion(mov, nuevas, comoSiempre, zona))) {
        boton.disabled = false;
        return;
      }
    }
    if (otro) {
      mostrarAvisoPendiente({ arriba: true }); // abajo taparía «Guardar»
      await empezarOtro().catch((err) => console.error('No se pudo limpiar el formulario', err));
    } else {
      location.hash = volverA;
    }
  } catch (e) {
    boton.disabled = false;
    mostrarErrores(zona, e.errores ?? [e.message]);
  } finally {
    guardando = false;
  }
}

// Si era un pago de un planificado, su estado se recalcula (puede volver a pendiente)
async function eliminarMovimiento(boton, zona) {
  boton.disabled = true;
  const borrado = original;
  try {
    const datos = await cargarDatos();
    const cambios = borrado.planificado_id ? borrarMovimientoResuelto(datos, borrado)
      : { guardar: [], eliminar: [{ store: 'movimientos', id: borrado.id }] };
    const { reaparece, ...soloCambios } = cambios;
    const revision = revisarAntesDeGuardar(datos, soloCambios);
    if (revision.errores.length > 0) {
      mostrarErrores(zona, revision.errores);
      boton.disabled = false;
      return;
    }
    const final = await confirmarCambios(datos, soloCambios, { aceptar: 'Eliminar', avisos: ['¿Eliminar este movimiento?', reaparece &&
      `Al eliminarlo, «${reaparece.nombre}» vuelve a ${borrado.tipo === 'transferencia' ? 'Por hacer' : 'Por venir'} ` +
      `con ${clp(reaparece.monto)}.`, revision.aviso] });
    if (!final) {
      boton.disabled = false;
      return;
    }
    await aplicarConDeshacer(datos, final, 'Movimiento eliminado');
    location.hash = volverA;
  } catch (e) {
    boton.disabled = false;
    mostrarErrores(zona, e.errores ?? [e.message]);
  }
}

// ---------- Pantalla ----------

const MESES_ABREV = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fechaAbrev = (fecha) => `${Number(fecha.slice(8))} ${MESES_ABREV[Number(fecha.slice(5, 7)) - 1]}`;

// Al editar: qué movimiento es, tal como está guardado (arriba, antes del formulario)
function resumenEdicion() {
  const nombreDe = (lista, id) => lista.find((x) => x.id === id)?.nombre;
  const persona = nombreDe(d.personas, original.persona_reembolso_id ?? original.pagado_por_persona_id ?? original.persona_id);
  const categoria = nombreDe(d.categorias, original.categoria_id);
  const titulos = {
    gasto: categoria ?? 'Gasto',
    ingreso: categoria ?? 'Ingreso',
    transferencia: 'Transferencia',
    ajuste: 'Ajuste',
    prestamo: 'Me pasaron plata',
  };
  const anotado = d.planificados.find((x) => x.id === original.planificado_id);
  const plan = anotado && detalleEscrito(d, anotado);
  const chips = [
    nombreDe(d.cuentas, original.cuenta_id),
    original.tipo === 'transferencia' && nombreDe(d.cuentas, original.cuenta_destino_id) && `a ${nombreDe(d.cuentas, original.cuenta_destino_id)}`,
    plan && `anotado: ${plan}`,
    original.reembolsable && persona && `me lo devuelve ${persona}`,
    original.pagado_por_persona_id && persona && `pagó ${persona}`,
    original.tipo === 'prestamo' && persona && `de ${persona}`,
    original.pendiente && !original.pendiente_hecho && 'recordatorio abierto',
  ].filter(Boolean);
  return el('section', { class: 'tarjeta resumen-edicion' },
    el('p', { class: 'etiqueta' }, 'Estás editando'),
    el('p', { class: 'numero-medio' }, `${titulos[original.tipo] ?? 'Movimiento'} · ${fechaAbrev(original.fecha)}`),
    chips.length > 0 && el('span', { class: 'chips-plan' }, chips.map((t) => el('span', { class: 'chip-plan' }, t))));
}

// Si la app quedó abierta y cambió el día, al volver a verla se redibuja (para que «Hoy» y «Ayer» digan la verdad).
// La fecha pasa al nuevo "hoy" solo si no habías escrito nada: lo que dejaste a medias conserva su día
function ponerAlDia() {
  if (!f || original || !contenedor?.isConnected) return;
  if (!location.hash.startsWith('#/registrar')) return;
  const nuevo = fechaDeHoy();
  if (nuevo === diaDeApertura) return;
  const sinTocar = !haySinGuardar();
  if (sinTocar && f.fecha === diaDeApertura) f.fecha = nuevo;
  diaDeApertura = nuevo;
  dibujar(contenedor);
  // El cambio de día no cuenta como algo que hayas escrito
  if (sinTocar) fotoAlAbrir = fotoDelFormulario();
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) ponerAlDia(); });

// Lo escrito y todavía sin guardar: en uno nuevo, un monto o una nota; al editar, cualquier cambio.
// Al salir de la pantalla la app pregunta si se descarta
let guardadoYa = false;
let fotoAlAbrir = null;
let borradorIntacto = false; // el formulario llegó con datos de otra pantalla y todavía no se toca el borrador guardado
const fotoDelFormulario = () => {
  try {
    return JSON.stringify(f);
  } catch {
    return null;
  }
};

export function haySinGuardar() {
  if (!f || guardadoYa || !contenedor?.isConnected || fotoAlAbrir === null) return false;
  if (original || f.editaPorVenir || f.resuelve) return fotoDelFormulario() !== fotoAlAbrir;
  return (!/^[0.]*$/.test(f.monto) && !montoSinTocar()) || f.nota !== '' || f.pendiente !== '';
}

// ¿El formulario abierto es un gasto o ingreso nuevo? Solo ese tiene un borrador propio (la misma regla de anotarBorrador).
// Al editar, al resolver algo por venir o con otros tipos, descartar no puede borrar el borrador de otro movimiento
export function esMovimientoNuevo() {
  if (!f || original || f.editaPorVenir || f.resuelve || f.cuando === 'por_venir') return false;
  return f.tipo === 'gasto' || f.tipo === 'ingreso';
}

// El movimiento quedó guardado: ya no hay nada a medias que recuperar
function marcarGuardado() {
  guardadoYa = true;
  // Solo un gasto o ingreso nuevo tiene borrador propio: guardar o eliminar otra cosa no toca el de otro movimiento
  if (esMovimientoNuevo()) borrarBorrador();
}

// Un gasto o ingreso nuevo con algo escrito queda anotado en este aparato, por si la página se cierra antes de guardar.
// Al editar, al resolver algo por venir o con otros tipos no se toca el borrador que ya hubiera.
// El contenedor es el de toda la app: escribir en otra pantalla no puede revivir lo que se descartó
function anotarBorrador() {
  if (!contenedor?.querySelector('.registrar')) return;
  if (!f || original || guardadoYa || f.editaPorVenir || f.resuelve || f.cuando === 'por_venir') return;
  if (f.tipo !== 'gasto' && f.tipo !== 'ingreso') return;
  // Un formulario que llegó con datos de otra pantalla («¿Me alcanza?») no pisa el borrador guardado hasta que escribas algo
  if (borradorIntacto) {
    if (fotoAlAbrir === null || fotoDelFormulario() === fotoAlAbrir) return;
    borradorIntacto = false;
  }
  const borrador = borradorDelFormulario(f);
  if (borrador) guardarBorrador(borrador);
  else borrarBorrador();
}

// Si la página se cerró con un movimiento a medio escribir, vuelve lo que habías puesto.
// Lo que ya no sirve (una categoría archivada, una fecha fuera de rango) se deja de lado
function recuperarBorrador() {
  const borrador = leerBorrador();
  if (!borrador) return false;
  f.tipo = borrador.tipo;
  f.monto = borrador.monto;
  f.nota = borrador.nota;
  f.verNota = borrador.nota !== '';
  if (borrador.fecha && borrador.fecha >= fechaMinima() && (!fechaTope() || borrador.fecha <= fechaTope())) {
    f.fecha = borrador.fecha;
  }
  const cat = d.categorias.find((x) => x.id === borrador.categoria && x.activa && x.aplica_a === borrador.tipo);
  if (cat) {
    f.categoria = cat.id;
    f.abiertoCategorias = false;
    if (cat.aplica_a === 'gasto') aplicarCategoriaGasto(cat);
  }
  recuperarDetalle(borrador);
  return true;
}

// Cuenta, quién pagó, reparto y «Por hacer», tal como estaban. Manda sobre lo que propone la categoría.
// Si una persona del reparto ya no existe, esa parte queda como la propone la app
function recuperarDetalle(b) {
  if (b.tipo === 'ingreso') {
    if (b.pendiente !== undefined) f.pendiente = b.pendiente;
    if (b.cuentaIngreso !== undefined) f.cuentaIngreso = b.cuentaIngreso;
    return;
  }
  const existe = (quien) => quien === YO || quien === NUEVA || d.personas.some((p) => p.id === quien);
  if (b.pendiente !== undefined) f.pendiente = b.pendiente;
  if (b.cuentaElegida) {
    f.cuentaGasto = b.cuentaGasto ?? f.cuentaGasto;
    f.cuentaElegida = true;
  }
  if (b.pagador !== undefined && existe(b.pagador)) {
    f.pagador = b.pagador;
    f.nombrePagador = b.nombrePagador ?? '';
  }
  if (b.para !== undefined && b.para.every((p) => existe(p.quien))) {
    f.para = b.para.map(({ quien, nombre, monto, peso }) => ({ quien, nombre, monto, peso }));
    f.paraPorCategoria = b.paraPorCategoria ?? false;
    f.modoPartes = b.modoPartes ?? 'iguales';
  }
}

// Enter guarda, como el botón principal. No actúa sobre botones, enlaces, listas ni notas largas, que ya usan Enter,
// ni con una pregunta abierta
let guardarConEnter = null;
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || ev.isComposing || ev.defaultPrevented || !guardarConEnter) return;
  if (document.querySelector('dialog[open]')) return;
  if (ev.target.closest?.('button, a, select, textarea, summary')) return;
  ev.preventDefault();
  guardarConEnter();
});

// Un movimiento nuevo: el teclado numérico queda listo para escribir el monto. Con uno ya puesto (por ejemplo,
// al resolver algo por venir) no, salvo que sea lo que habías dejado a medias: ahí el cursor va al final
function enfocarMonto(aMedias = false) {
  if (original || (f.monto !== '' && !aMedias)) return;
  const monto = contenedor.querySelector('.monto-grande');
  monto?.focus({ preventScroll: true });
  monto?.setSelectionRange(monto.value.length, monto.value.length);
}

// "Guardar y agregar otro": la pantalla queda como recién abierta, con los datos al día
async function empezarOtro() {
  d = await cargarDatos();
  const antes = f;
  f = formularioInicial();
  // Para cargar varios seguidos: se mantienen el tipo (gasto o ingreso), la fecha y las cuentas que elegiste a mano.
  // Monto, categoría, nota y reparto parten de cero
  if (antes.tipo === 'gasto' || antes.tipo === 'ingreso') f.tipo = antes.tipo;
  f.fecha = antes.fecha;
  f.verFecha = antes.verFecha;
  if (antes.cuentaElegida) {
    f.cuentaGasto = antes.cuentaGasto;
    f.cuentaElegida = true;
  }
  f.cuentaIngreso = antes.cuentaIngreso;
  guardadoYa = false;
  diaDeApertura = fechaDeHoy();
  dibujar(contenedor);
  window.scrollTo({ top: 0 });
  enfocarMonto();
}

function dibujar(c) {
  contenedor = c;
  // Misma función cada vez: no se duplica. «change» además de «input»: una lista recién ahí cambia el formulario
  c.addEventListener('input', anotarBorrador);
  c.addEventListener('change', anotarBorrador);
  const redibujar = () => dibujar(c);
  soltarCuentasDesactivadas();
  const zonaErrores = el('div', { class: 'errores', role: 'alert' });

  const pestanaActiva = f.cuando === 'por_venir' ? 'por_venir' : f.tipo === 'prestamo' ? 'ingreso' : f.tipo;
  // Al cambiar de tipo, lo que dependía del anterior no se arrastra
  const cambiarTipo = (tipo) => {
    if (f.tipo === 'prestamo') soltarSugerido();
    f.tipo = tipo;
    f.categoria = null;
    f.planificado = '';
    f.abiertoCategorias = false;
    f.verTodasCategorias = false;
    redibujar();
    enfocarMonto(true); // en el mismo toque, para que el teclado siga abierto o se abra
  };
  const pestanas = el('div', { class: 'segmentado pestanas' }, TIPOS.map(([valor, texto]) =>
    el('button', {
      type: 'button',
      class: pestanaActiva === valor ? 'activo' : null,
      'aria-pressed': String(pestanaActiva === valor),
      onclick: () => {
        if (pestanaActiva === valor) return;
        f.cuando = valor === 'por_venir' ? 'por_venir' : 'ya';
        cambiarTipo(valor === 'por_venir' ? 'gasto' : valor);
      },
    }, texto)
  ));

  const porVenir = !original && f.cuando === 'por_venir' && (f.tipo === 'gasto' || f.tipo === 'ingreso');

  // Los puntos de miles aparecen en el mismo campo mientras se escribe
  const montoInput = inputMiles(f, 'monto');
  montoInput.className = 'monto-grande';
  montoInput.placeholder = '0';
  // Al escribir se actualiza solo lo que depende del monto: en un gasto, la tarjeta de Pagó / Para quién.
  // No se vuelve a dibujar todo al salir del campo: así el primer toque en otro botón no se pierde.
  montoInput.addEventListener('input', () => {
    montoInput.closest('.campo')?.classList.remove('con-error');
    actualizarReparto(redibujar);
    if (!original && f.tipo === 'prestamo') contenedor.querySelector('[data-cubre]')?.replaceWith(zonaCubre());
    pintarResto(zonaResto);
  });
  const zonaResto = el('p', { class: 'suave nota-resto' });
  pintarResto(zonaResto);

  const formulario = porVenir ? formPorVenirPlan(redibujar) : {
    gasto: formGasto,
    ingreso: formIngreso,
    prestamo: original ? formPrestamo : formDePersona,
    transferencia: formTransferencia,
    ajuste: formAjuste,
  }[f.tipo](redibujar);

  // Dentro de «Por venir» se elige pagar o recibir
  const pagarRecibir = porVenir && !f.editaPorVenir && el('div', { class: 'segmentado pestanas' },
    [['gasto', 'Pagar'], ['ingreso', 'Recibir']].map(([valor, texto]) => el('button', {
      type: 'button',
      class: f.tipo === valor ? 'activo' : null,
      'aria-pressed': String(f.tipo === valor),
      onclick: () => { if (f.tipo !== valor) cambiarTipo(valor); },
    }, texto)));

  const boton = el('button', { type: 'button', class: 'boton ancho boton-principal',
    onclick: () => {
      if (porVenir) guardarPorVenirPlan(boton, zonaErrores);
      else guardar(boton, zonaErrores);
    } },
  textoDelBoton(porVenir));

  guardarConEnter = () => { if (boton.isConnected && !boton.disabled) boton.click(); };

  const resuelto = f.resuelve && pendienteDe(d, f.resuelve);
  const botonOtro = !original && !porVenir && !resuelto && el('button', { type: 'button', class: 'boton secundario ancho',
    onclick: () => guardar(botonOtro, zonaErrores, true) }, 'Guardar y agregar otro');

  const botonEliminar = original && el('button', { type: 'button', class: 'boton secundario ancho peligro',
    onclick: () => eliminarMovimiento(botonEliminar, zonaErrores) }, 'Eliminar movimiento');

  const botonQuitar = f.editaPorVenir && el('button', { type: 'button', class: 'boton secundario ancho peligro',
    onclick: () => quitarLoPorVenir(botonQuitar, zonaErrores) }, 'Quitar');
  // Lo anotado que al final no se pagará, recibirá o hará: se quita sin pasar por «Editar»
  const botonYaNoVa = resuelto && el('button', { type: 'button', class: 'enlace enlace-agregar',
    onclick: () => quitarLoPorVenir(botonYaNoVa, zonaErrores) }, 'Ya no va');
  const deResolver = Boolean(resuelto || f.editaPorVenir);
  const volver = original ? [volverA, volverA.startsWith('#/personas') ? '‹ Persona' : '‹ Movimientos']
    : deResolver ? [volverA, '‹ Pendientes'] : null;

  c.replaceChildren(el('div', { class: 'registrar' }, ...[
    volver && el('a', { href: volver[0], class: 'volver' }, volver[1]),
    el('h1', {}, tituloDePantalla(resuelto)),
    original && resumenEdicion(),
    resuelto && resumenPorResolver(resuelto, botonYaNoVa),
    // El tipo no se cambia al editar ni al marcar algo como pagado
    !original && !deResolver && pestanas,
    pagarRecibir,
    !porVenir && (f.tipo === 'ingreso' || f.tipo === 'prestamo') && queEntra(redibujar),
    el('label', { class: 'campo monto-en-linea', 'data-campo': 'monto' },
      el('span', { class: 'etiqueta' }, 'Monto'),
      el('span', { class: 'caja-monto' }, el('span', { 'aria-hidden': 'true' }, '$'), montoInput)),
    resuelto && zonaResto,
    ...formulario.flat().filter(Boolean), // quita los campos ocultos (false/null)
    // Van juntos: si «Guardar» flota sobre la barra, el mensaje de error flota con él
    el('div', { class: 'accion-principal' }, zonaErrores, boton),
    botonOtro,
    botonEliminar && el('div', { class: 'zona-aparte' }, botonEliminar),
    botonQuitar && el('div', { class: 'zona-aparte' }, botonQuitar),
  ].filter(Boolean)));
  anotarBorrador();
}

function textoDelBoton(porVenir) {
  if (original || f.editaPorVenir) return 'Guardar cambios';
  if (porVenir) return 'Guardar';
  if (f.resuelve) {
    return { gasto: 'Marcar como pagado', ingreso: 'Marcar como recibido', transferencia: 'Marcar como hecho' }[f.tipo];
  }
  return 'Guardar';
}

function tituloDePantalla(resuelto) {
  if (original) return 'Editar movimiento';
  if (f.editaPorVenir) return 'Editar por venir';
  if (resuelto) return { gasto: 'Pagar', ingreso: 'Recibir', traspaso: 'Traspasar' }[resuelto.tipo];
  return 'Registrar';
}

// Qué se está marcando como pagado, recibido o hecho, y por dónde se edita
function resumenPorResolver(p, botonYaNoVa) {
  const detalle = [p.vence ? fechaCorta(p.vence, hoy()) : 'Sin fecha', p.cada_mes && 'Cada mes'].filter(Boolean);
  return el('section', { class: 'tarjeta' },
    el('div', { class: 'fila-resumen-pago' },
      el('span', { class: 'texto-opcion' }, el('span', {}, p.nombre), el('span', { class: 'suave' }, detalle.join(' · '))),
      botonYaNoVa,
      p.tipo === 'traspaso'
        ? el('button', { type: 'button', class: 'enlace enlace-agregar', onclick: () => formPorHacer(d, p) }, 'Editar ›')
        : el('a', { href: `#/registrar/editar-porvenir/${p.id}`, class: 'enlace enlace-agregar' }, 'Editar ›')));
}

let origenPorVenir = '#/pendientes';

// Lo que se está marcando o editando desde Pendientes. false: ya no está pendiente
function partirDesdePorVenir(opciones) {
  const p = pendienteDe(d, opciones.resolver ?? opciones.editarPorVenir);
  // Un trámite no pasa por aquí, y un traspaso solo viene a marcarse (se edita en su propia ventana)
  if (!p || p.tipo === 'tramite' || (p.tipo === 'traspaso' && opciones.editarPorVenir)) return false;
  if (p.tipo === 'traspaso') {
    f.tipo = 'transferencia';
    f.monto = String(faltaPlanificado(d, p));
    f.origen = p.cuenta_id;
    f.destino = p.cuenta_destino_id;
    f.resuelve = p.id;
    return true;
  }
  const cat = d.categorias.find((x) => x.id === p.categoria_id);
  f.tipo = p.tipo;
  f.categoria = p.categoria_id;
  f.monto = String(faltaPlanificado(d, p));
  if (opciones.editarPorVenir) {
    f.cuando = 'por_venir';
    f.editaPorVenir = p.id;
    f.nota = detalleEscrito(d, p);
    f.vence = p.vence ?? '';
    f.cadaMes = Boolean(p.cada_mes);
    f.personaPlan = p.persona_id ?? '';
    return true;
  }
  f.resuelve = p.id;
  if (p.nota) f.nota = p.nota;
  if (p.tipo === 'gasto') {
    if (cat) aplicarCategoriaGasto(cat); // incluye el cobro habitual de la categoría
    if (p.tipo_gasto) f.tipoGasto = p.tipo_gasto; // la marca con que se anotó
    // La cuenta es solo una propuesta: la habitual que la categoría tiene hoy (puesta arriba).
    // La guardada al anotarlo se usa solo si la categoría no existe
    if (!cat) f.cuentaGasto = p.cuenta_id;
    f.cuentaElegida = true;
    if (p.persona_id) f.para = [participante(p.persona_id)];
  } else {
    // Viene la cuenta que tenía o, si no, la de ingresos de Ajustes; se puede cambiar al recibirlo
    f.cuentaIngreso = p.cuenta_id ?? d.config.find((x) => x.clave === 'cuenta_ingresos_id')?.valor ?? '';
  }
  return true;
}

// opciones: { editar: id } para editar un movimiento; { pagoA: id } para saldar con esa persona;
// { resolver: id } o { editarPorVenir: id } desde Pendientes; { nuevoPorVenir } para anotar algo;
// { monto, categoria } cuando viene de «¿Me alcanza?»
export async function renderRegistrar(c, opciones = {}) {
  abrirRegistrar(c, await cargarDatos(), opciones);
}

// Lo mismo con los datos ya leídos, sin esperar nada: así el teclado de iPhone se abre en el mismo toque (ver app.js)
export function abrirRegistrar(c, datos, opciones = {}) {
  d = datos;
  original = null;
  volverA = '#/inicio';
  let recuperado = false; // si vuelve un borrador, se avisa
  borradorIntacto = false;

  if (opciones.pagoA) {
    location.replace(`#/personas/${opciones.pagoA}/saldar`);
    return;
  }

  if (opciones.editar) {
    original = d.movimientos.find((m) => m.id === opciones.editar);
    if (!original) {
      c.replaceChildren(el('p', { class: 'error' }, 'Ese movimiento no existe.'));
      return;
    }
    // Un saldado no se edita: desde la persona se deshace y se anota de nuevo
    if (original.tipo === 'pago_persona') {
      location.replace(`#/personas/${original.persona_id}`);
      return;
    }
    f = formularioDesde(original);
    // Se vuelve a donde estabas: la lista de Movimientos o la Persona desde la que llegaste
    volverA = rutaDeVuelta(['#/movimientos', '#/personas'], '#/movimientos');
  } else {
    f = formularioInicial();
    // Después de guardar se vuelve a donde estabas
    volverA = rutaDeVuelta(['#/pendientes', '#/movimientos', '#/personas', '#/mas', '#/ajustes', '#/clases', '#/plan', '#/cierre'],
      '#/inicio');
    if (opciones.nuevoPorVenir) f.cuando = 'por_venir';
    // Desde la ficha de una persona: pagué algo para ella, o me pasó plata
    if (opciones.para && nombrePersona(opciones.para)) f.para = [participante(opciones.para)];
    if (opciones.de && nombrePersona(opciones.de)) {
      f.tipo = 'prestamo';
      f.quienPresto = opciones.de;
      sugerirMonto();
    }
    if (opciones.resolver || opciones.editarPorVenir) {
      // Se vuelve a Pendientes, o a «Empezar el mes» si desde ahí se llegó (también pasando por «Editar»)
      const antes = rutaDeVuelta(['#/cierre', '#/registrar/resolver'], '#/pendientes');
      if (!antes.startsWith('#/registrar')) origenPorVenir = antes;
      volverA = origenPorVenir;
      if (!partirDesdePorVenir(opciones)) {
        c.replaceChildren(el('p', { class: 'suave' }, 'Eso ya no está pendiente.'),
          el('a', { href: '#/pendientes', class: 'enlace enlace-agregar' }, '‹ Pendientes'));
        return;
      }
    }
    if (/^\d+$/.test(opciones.monto ?? '')) f.monto = opciones.monto; // viene de "¿Me alcanza?"
    if (opciones.categoria) {
      // También la categoría que elegiste en "¿Me alcanza?" (si ya no existe o no es de gastos, se ignora)
      const cat = d.categorias.find((x) => x.id === opciones.categoria && x.activa && x.aplica_a === 'gasto');
      if (cat) {
        f.categoria = cat.id;
        f.abiertoCategorias = false;
        aplicarCategoriaGasto(cat);
      }
    }
    // Un movimiento nuevo abierto sin nada de otra pantalla: vuelve lo que habías dejado a medias
    const traeDeOtraPantalla = opciones.monto || opciones.categoria || opciones.nuevoPorVenir
      || opciones.para || opciones.de || opciones.resolver || opciones.editarPorVenir;
    recuperado = !traeDeOtraPantalla && recuperarBorrador();
    borradorIntacto = Boolean(traeDeOtraPantalla);
    // El monto de «¿Me alcanza?» se usa una vez: si quedara en la dirección, al recargar pisaría lo que cambiaste
    if (opciones.monto || opciones.categoria) history.replaceState(history.state, '', '#/registrar');
  }
  diaDeApertura = fechaDeHoy();
  guardadoYa = false;
  fotoAlAbrir = null; // el primer dibujo todavía no tiene su foto: no se anota borrador con la de otro formulario
  dibujar(c);
  fotoAlAbrir = fotoDelFormulario();
  if (recuperado) mostrarAviso('Volvió lo que estabas escribiendo.', null, { arriba: true });
  enfocarMonto(recuperado);
}
