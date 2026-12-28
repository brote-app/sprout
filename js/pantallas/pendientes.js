import { chevron } from '../ui.js';
// Pendientes: lo que falta resolver. «Por venir», «Con personas» y «Por hacer» (apartar el ahorro del mes,
// traspasos, trámites y las notas de los gastos)
import {
  el, clp, hoy, mostrarAviso, traducirError, campo, inputTexto, selector, parseMonto, esMonto, errorDeMonto, preguntar,
  dejarAvisoPendiente,
} from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';
import { saldoPersona, faltaPlanificado, efectoEnPersona, clasesVigentes, cifrasPeriodo } from '../calc.js';
import {
  listaPorVenir, listaPorHacer, vecesHasta, crearPorHacer, editarPorHacer, hacerTramite, quitarPorVenir, inverso, esPorVenir,
  detalleEscrito,
} from '../porvenir.js';
import { eventosDePersona, libroSiCalza } from '../libro.js';
import { fechaPartida } from '../clases.js';
import { fechaCorta, abrirFormulario, inputMiles } from './primer-uso.js';
import { formAhorro } from './mi-plata.js';
import { ordenar, marcarArrastrable, arrastrable } from '../gestos.js';

// Se mantiene mientras navegas
const abiertas = {
  porVenir: true, personas: true, porHacer: true, adelante: false, adelanteHacer: false, sinSaldo: false,
};

// Deja desplegada solo esa sección, para llegar directo a ella (la usa el cierre)
export function mostrarSeccion(clave) {
  for (const k of ['porVenir', 'personas', 'porHacer']) abiertas[k] = k === clave;
}

// Notas «Por hacer» anotadas en un movimiento y todavía sin marcar, la más antigua primero
export const notasPorHacer = (d) => d.movimientos
  .filter((m) => m.pendiente && !m.pendiente_hecho)
  .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));

// Cómo se dice de dónde viene una nota, si el movimiento no tiene categoría
const NOMBRES_SIN_CATEGORIA = {
  transferencia: 'Traspaso', prestamo: 'Me pasaron plata', ajuste: 'Ajuste', pago_persona: 'Saldado',
};

// La cantidad que muestra Inicio: lo de «Antes del cierre» en Por venir, lo de Por hacer fuera de
// «Más adelante» (con el ahorro por apartar y las notas) y cada persona con saldo neto distinto de 0.
// null: sin plan aprobado
export function contarPendientes(d, hoyF) {
  const porVenir = listaPorVenir(d, hoyF);
  if (!porVenir) return null;
  const porApartar = cifrasPeriodo(d, hoyF).porApartar > 0 ? 1 : 0;
  return porVenir.antes.length + porApartar + listaPorHacer(d, hoyF).antes.length + notasPorHacer(d).length +
    d.personas.filter((p) => saldoPersona(d, p.id) !== 0).length;
}

// Lo que ya venció: pagos, ingresos y traspasos de «Antes del cierre» con fecha anterior a hoy
const esAtrasado = (hoyF) => (p) => Boolean(p.vence) && p.vence < hoyF;
export function contarAtrasados(d, hoyF) {
  const porVenir = listaPorVenir(d, hoyF);
  if (!porVenir) return 0;
  return [...porVenir.antes, ...listaPorHacer(d, hoyF).antes].filter(esAtrasado(hoyF)).length;
}

function plegable(clave, titulo, contenido, redibujar, clase = 'titulo-grupo') {
  const abierta = abiertas[clave];
  return [
    el('button', { type: 'button', class: `fila-plegable ${clase}`, 'data-seccion': clave,
      'aria-expanded': String(abierta), onclick: () => { abiertas[clave] = !abierta; redibujar(clave); } },
    el('span', {}, titulo), chevron(abierta)),
    abierta && contenido(),
  ];
}

// «3 gastos»: cuántos de los que pagaste siguen sin devolverse. null: hay otras deudas o ninguna
function cuantosGastos(d, id) {
  const libro = libroSiCalza(eventosDePersona(d, id, fechaPartida(d)));
  const abiertas = [...(libro?.deudas.values() ?? [])].filter((x) => x.sentido === 'me_debe' && x.pendiente > 0);
  if (abiertas.length === 0 || abiertas.some((x) => x.inicial || x.clase)) return null;
  return abiertas.length === 1 ? '1 gasto' : `${abiertas.length} gastos`;
}

function filaPendiente(href, titulo, monto, detalle) {
  return el('li', {}, el('a', { href, class: 'fila-pendiente-nueva' },
    el('span', { class: 'texto-opcion' }, el('span', {}, titulo), el('span', { class: 'suave' }, detalle)),
    el('span', { class: 'monto-linea' }, monto),
    chevron()));
}

// estado: lo que se dice de lo que ya cuenta («Reservado» o «Aún no suma a libre»)
// conTipo: dice además si es por pagar o por recibir (en Atrasados van juntos)
// Lo de «Antes del cierre» (con horizonte) se ordena arrastrando; lo de más adelante va por fecha
function filasPorVenir(d, lista, hoyF, horizonte) {
  if (!horizonte) return el('ul', { class: 'lista-pendientes' }, lista.map((p) => filaPorVenir(d, p, hoyF, null)));
  return arrastrable(el('ul', { class: 'lista-pendientes' },
    ordenar(lista).map((p) => marcarArrastrable(filaPorVenir(d, p, hoyF, horizonte), p))));
}

function filaPorVenir(d, p, hoyF, horizonte, conTipo = false) {
  const veces = horizonte ? vecesHasta(p, horizonte) : 1;
  const fecha = !p.vence ? 'Sin fecha'
    : p.vence < hoyF ? `Atrasado · ${fechaCorta(p.vence, hoyF)}` : fechaCorta(p.vence, hoyF);
  const repite = p.cada_mes && (veces > 1 ? `Cada mes (${veces} veces hasta el cierre)` : 'Cada mes');
  const persona = d.personas.find((x) => x.id === p.persona_id)?.nombre;
  const estado = horizonte && (p.tipo === 'gasto' ? 'Reservado' : 'Aún no suma a libre');
  return filaPendiente(`#/registrar/resolver/${p.id}`, p.nombre, clp(faltaPlanificado(d, p)),
    [conTipo && (p.tipo === 'gasto' ? 'Por pagar' : 'Por recibir'),
      persona && `${p.tipo === 'gasto' ? 'Para' : 'De'} ${persona}`, fecha, repite, estado].filter(Boolean).join(' · '));
}

function porTipo(d, lista, hoyF, horizonte) {
  return [['gasto', 'Por pagar'], ['ingreso', 'Por recibir']].map(([tipo, titulo]) => {
    const suyos = lista.filter((p) => p.tipo === tipo);
    return suyos.length > 0 && [el('p', { class: 'subtitulo-pendientes' }, titulo),
      filasPorVenir(d, suyos, hoyF, horizonte)];
  });
}

// Marcar (o desmarcar con «Deshacer») no mueve plata: solo cambia la marca de la nota
async function marcarNota(c, m, casilla) {
  casilla.disabled = true;
  const redibujar = async () => {
    c.replaceChildren();
    await renderPendientes(c);
  };
  const guardar = async (obj, opciones) => {
    try {
      await aplicarCambios({ guardar: [{ store: 'movimientos', obj }] }, opciones);
      return true;
    } catch (e) {
      mostrarAviso(traducirError(e.errores?.[0] ?? e.message));
      return false;
    } finally {
      await redibujar();
    }
  };
  if (await guardar({ ...m, pendiente_hecho: true })) {
    mostrarAviso('Marcado como hecho', () => guardar(m, { deshacer: true }));
  }
}

// ---------- Por hacer: traspasos y trámites ----------

// «Solo esta vez» o «Esta y las siguientes». null: se canceló
export async function preguntarAlcance(titulo) {
  const valor = await preguntar(titulo, [
    { valor: 'esta', texto: 'Solo esta vez' },
    { valor: 'siguientes', texto: 'Esta y las siguientes' },
  ]);
  return valor && { soloEstaVez: valor === 'esta' };
}

// Vuelve a Pendientes (o la redibuja, si ya estás ahí)
function volverAPendientes() {
  if (location.hash === '#/pendientes') window.dispatchEvent(new Event('hashchange'));
  else location.hash = '#/pendientes';
}

// Aplica los cambios y deja el aviso con «Deshacer». datos: como estaban antes
async function aplicarEnHacer(datos, cambios, texto) {
  await aplicarCambios(cambios);
  const volver = inverso(datos, cambios);
  dejarAvisoPendiente(texto, async () => {
    try {
      await aplicarCambios(volver, { deshacer: true });
      window.dispatchEvent(new Event('hashchange'));
    } catch (e) {
      mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
    }
  });
  volverAPendientes();
}

const avisarFallo = (e) => mostrarAviso(`No se guardó: ${traducirError(e.errores?.[0] ?? e.message)}`);

// El pendiente tal como está guardado ahora
function vigente(datos, id) {
  const p = datos.planificados.find((x) => x.id === id && x.estado === 'pendiente');
  if (!p) throw new Error('Eso ya no está pendiente');
  return p;
}

const formaInicial = (datos, p) => ({
  tipo: p?.tipo ?? 'traspaso', nombre: p ? detalleEscrito(datos, p) : '', monto: p?.tipo === 'traspaso' ? String(p.monto_estimado) : '',
  origen: p?.cuenta_id ?? '', destino: p?.cuenta_destino_id ?? '', vence: p?.vence ?? '',
  repite: Boolean(p?.cada_mes),
});

const valores = (f) => ({
  ...f, monto: f.tipo === 'traspaso' ? parseMonto(f.monto) : 0, repite: Boolean(f.vence) && f.repite,
});

function revisarHacer(f) {
  const v = valores(f);
  return [
    v.tipo === 'tramite' && !v.nombre.trim() && 'Falta qué hay que hacer',
    v.tipo === 'traspaso' && errorDeMonto(v.monto, 1, 'Falta el monto (mayor que 0)'),
    v.tipo === 'traspaso' && !v.origen && 'Falta la cuenta de origen',
    v.tipo === 'traspaso' && !v.destino && 'Falta la cuenta de destino',
  ].filter(Boolean);
}

async function guardarHacer(item, f) {
  try {
    const datos = await cargarDatos();
    const v = valores(f);
    if (!item) {
      await aplicarEnHacer(datos, crearPorHacer(datos, v, hoy()), 'Anotado en Por hacer');
      return;
    }
    const p = vigente(datos, item.id);
    const antes = valores(formaInicial(datos, p));
    const cambio = ['nombre', 'monto', 'origen', 'destino', 'vence'].some((k) => antes[k] !== v[k]);
    let alcance = {};
    // Dejar de repetir no necesita preguntar
    if (p.cada_mes && v.repite && cambio) alcance = await preguntarAlcance('Se repite cada mes. ¿Qué cambias?');
    if (!alcance) {
      formPorHacer(datos, p, f); // se canceló: vuelve el formulario con lo escrito
      return;
    }
    await aplicarEnHacer(datos, editarPorHacer(datos, p, v, alcance), 'Cambios guardados');
  } catch (e) {
    avisarFallo(e);
  }
}

async function quitarDeHacer(item) {
  try {
    const datos = await cargarDatos();
    const p = vigente(datos, item.id);
    const alcance = p.cada_mes ? await preguntarAlcance('Se repite cada mes. ¿Qué quitas?') : {};
    if (!alcance) return;
    await aplicarEnHacer(datos, quitarPorVenir(p, alcance), `Quitado: ${p.nombre}`);
  } catch (e) {
    avisarFallo(e);
  }
}

// item: lo que se edita (sin él, se agrega). f: lo escrito, si el formulario vuelve a abrirse
export function formPorHacer(datos, item = null, f = formaInicial(datos, item)) {
  // Al editar, una cuenta que ya tenía se muestra aunque esté archivada
  const cuentas = datos.cuentas
    .filter((c) => c.activa || c.id === item?.cuenta_id || c.id === item?.cuenta_destino_id)
    .map((c) => [c.id, c.nombre]);
  const cuerpo = (redibujar) => {
    // «Repetir cada mes» necesita fecha: se activa y apaga sin redibujar, para no interrumpir la escritura
    const repetir = el('input', { type: 'checkbox', checked: f.repite, disabled: !f.vence,
      onchange: (e) => { f.repite = e.target.checked; } });
    const alCambiarFecha = (e) => {
      f.vence = e.target.value;
      if (!f.vence) f.repite = false;
      repetir.checked = f.repite;
      repetir.disabled = !f.vence;
    };
    const elegirTipo = (tipo) => () => { f.tipo = tipo; redibujar(); };
    return [
      !item && el('div', { class: 'segmentado' }, [['traspaso', 'Traspaso'], ['tramite', 'Trámite']]
        .map(([tipo, texto]) => el('button', { type: 'button', class: f.tipo === tipo ? 'activo' : null,
          'aria-pressed': String(f.tipo === tipo), onclick: elegirTipo(tipo) }, texto))),
      f.tipo === 'tramite' && campo('Qué hay que hacer', inputTexto(f, 'nombre', { autocomplete: 'off' })),
      f.tipo === 'traspaso' && campo('Monto', inputMiles(f, 'monto')),
      f.tipo === 'traspaso' && campo('Desde', selector(f, 'origen', [['', 'Elegir'], ...cuentas], () => {
        if (f.destino === f.origen) f.destino = '';
        redibujar();
      })),
      f.tipo === 'traspaso' && campo('Hacia',
        selector(f, 'destino', [['', 'Elegir'], ...cuentas.filter(([id]) => id !== f.origen)])),
      campo('Fecha (opcional)',
        el('input', { type: 'date', value: f.vence, oninput: alCambiarFecha, onchange: alCambiarFecha })),
      el('label', { class: 'check' }, repetir,
        el('span', {}, 'Repetir cada mes', el('span', { class: 'suave detalle' }, ' · requiere una fecha'))),
      f.tipo === 'traspaso' && campo('Detalle (opcional)', inputTexto(f, 'nombre', { autocomplete: 'off' })),
    ];
  };
  const cerrar = abrirFormulario({
    titulo: !item ? 'Agregar en Por hacer' : item.tipo === 'traspaso' ? 'Editar traspaso' : 'Editar trámite',
    cuerpo,
    revisar: () => revisarHacer(f),
    guardar: () => guardarHacer(item, f),
    quitar: item && { hacer: () => quitarDeHacer(item) },
  });
  // Si se cambia de pantalla (por ejemplo, con «atrás»), el formulario se cierra
  window.addEventListener('hashchange', cerrar, { once: true });
}

// Un trámite se abre y desde ahí se marca o se edita
async function abrirTramite(d, p) {
  const que = await preguntar(p.nombre, [
    { valor: 'hecho', texto: 'Marcar como hecho' },
    { valor: 'editar', texto: 'Editar' },
  ]);
  if (que === 'editar') {
    formPorHacer(d, p);
    return;
  }
  if (que !== 'hecho') return;
  try {
    const datos = await cargarDatos();
    const cambios = hacerTramite(vigente(datos, p.id));
    const siguiente = cambios.guardar.find((x) => x.obj.cada_mes);
    await aplicarEnHacer(datos, cambios, [`Hecho: ${p.nombre}`,
      siguiente && `el próximo, ${fechaCorta(siguiente.obj.vence, hoy())}`].filter(Boolean).join(' · '));
  } catch (e) {
    avisarFallo(e);
  }
}

// Una fila que no lleva a otra pantalla: abre sus opciones aquí mismo
function filaConAccion(titulo, monto, detalle, alTocar) {
  return el('li', {}, el('button', { type: 'button', class: 'fila-pendiente-nueva', onclick: alTocar },
    el('span', { class: 'texto-opcion' }, el('span', {}, titulo), el('span', { class: 'suave' }, detalle)),
    el('span', { class: 'monto-linea' }, monto),
    chevron()));
}

function filaDeHacer(d, p, hoyF, horizonte) {
  const veces = horizonte ? vecesHasta(p, horizonte) : 1;
  const cuenta = (id) => d.cuentas.find((x) => x.id === id)?.nombre;
  const detalle = [
    p.tipo === 'traspaso' ? detalleEscrito(d, p) && `${cuenta(p.cuenta_id)} → ${cuenta(p.cuenta_destino_id)}` : 'Trámite',
    !p.vence ? 'Sin fecha' : p.vence < hoyF ? `Atrasado · ${fechaCorta(p.vence, hoyF)}` : fechaCorta(p.vence, hoyF),
    p.cada_mes && (veces > 1 ? `Cada mes (${veces} veces hasta el cierre)` : 'Cada mes'),
  ].filter(Boolean).join(' · ');
  return p.tipo === 'traspaso'
    ? filaPendiente(`#/registrar/resolver/${p.id}`, p.nombre, clp(faltaPlanificado(d, p)), detalle)
    : filaConAccion(p.nombre, '', detalle, () => abrirTramite(d, p));
}

function filaDeNota(c, d, m, hoyF) {
  return el('li', {},
    el('label', { class: 'check fila-pendiente fila-nota' },
      el('input', { type: 'checkbox', onchange: (e) => marcarNota(c, m, e.target) }),
      el('span', { class: 'texto-opcion' }, el('span', {}, m.pendiente),
        el('span', { class: 'suave' }, [d.categorias.find((x) => x.id === m.categoria_id)?.nombre ?? NOMBRES_SIN_CATEGORIA[m.tipo],
          fechaCorta(m.fecha, hoyF)].filter(Boolean).join(' · ')))));
}

export async function renderPendientes(c) {
  const d = await cargarDatos();
  const hoyF = hoy();
  const lista = listaPorVenir(d, hoyF);
  if (!lista) {
    c.append(el('h1', {}, 'Pendientes'), el('p', { class: 'suave' }, 'Aparecen al aprobar tu plan.'));
    return;
  }
  const conSaldo = d.personas.map((p) => ({ ...p, saldo: saldoPersona(d, p.id) }));
  const personas = conSaldo.filter((p) => p.saldo !== 0);
  // Sin saldo neto pero con historia: ahí se llega a sus saldados (y a deshacer el último)
  const conHistoria = (p) => p.saldo_inicial !== 0 || Boolean(p.me_debe_inicial) ||
    clasesVigentes(d).some((x) => x.persona_id === p.id) ||
    d.movimientos.some((m) => (m.tipo === 'pago_persona' && m.persona_id === p.id) || efectoEnPersona(m, p.id) !== 0);
  const sinSaldo = conSaldo.filter((p) => p.saldo === 0 && conHistoria(p));
  const hacer = listaPorHacer(d, hoyF);
  const { porApartar } = cifrasPeriodo(d, hoyF);
  // Lo atrasado va aparte, arriba y siempre abierto; en su sección queda solo lo demás
  const atrasado = esAtrasado(hoyF);
  const atrasados = [...lista.antes, ...hacer.antes].filter(atrasado)
    .sort((a, b) => a.vence.localeCompare(b.vence) || (a.orden ?? 0) - (b.orden ?? 0));
  const venirAlDia = lista.antes.filter((p) => !atrasado(p));
  const hacerAlDia = hacer.antes.filter((p) => !atrasado(p));
  // Redibuja la pantalla en que estés (el «Deshacer» puede tocarse desde otra)
  const recargar = () => window.dispatchEvent(new Event('hashchange'));

  const dibujar = (foco) => {
    const porVenir = () => el('div', {},
      el('p', { class: 'suave nota-seccion' }, `Antes del cierre · ${fechaCorta(lista.cierre, hoyF)}`),
      venirAlDia.length === 0 && el('p', { class: 'suave' }, atrasados.length > 0 ? 'Nada más antes del cierre' : 'Nada antes del cierre'),
      ...porTipo(d, venirAlDia, hoyF, lista.horizonte).flat().filter(Boolean),
      lista.despues.length > 0 && el('div', { class: 'mas-adelante' },
        plegable('adelante', `Más adelante (${lista.despues.length})`, () => el('div', {},
          el('p', { class: 'suave nota-seccion' }, 'Todavía no cuenta'),
          ...porTipo(d, lista.despues, hoyF, null).flat().filter(Boolean)), dibujar, 'sub')),
      el('a', { href: '#/registrar/porvenir', class: 'enlace enlace-agregar', 'aria-label': 'Agregar a Por venir' }, '+ Agregar'));

    const conPersonas = () => el('div', {},
      personas.length === 0
        ? el('p', { class: 'suave' }, 'Sin saldos pendientes')
        : el('ul', { class: 'lista-pendientes' }, personas.map((p) => filaPendiente(`#/personas/${p.id}`, p.nombre,
          clp(Math.abs(p.saldo)), p.saldo > 0 ? ['Me debe', cuantosGastos(d, p.id)].filter(Boolean).join(' · ') : 'Le debo'))),
      sinSaldo.length > 0 && el('div', { class: 'mas-adelante' },
        plegable('sinSaldo', 'Sin saldo neto', () => el('ul', { class: 'lista-pendientes' },
          sinSaldo.map((p) => filaPendiente(`#/personas/${p.id}`, p.nombre, '', 'A mano'))), dibujar, 'sub')));

    const notas = notasPorHacer(d);
    const cuantosHacer = (porApartar > 0 ? 1 : 0) + hacerAlDia.length + notas.length;
    const porHacer = () => el('div', {},
      cuantosHacer === 0 && el('p', { class: 'suave' }, 'Nada por hacer'),
      // Todo lo de Por hacer se ordena junto: el ahorro por apartar, los traspasos, los trámites y las notas
      cuantosHacer > 0 && arrastrable(el('ul', { class: 'lista-pendientes' }, ordenar([
        porApartar > 0 && { id: 'apartar-ahorro', fila: () => filaConAccion('Apartar ahorro del mes', clp(porApartar),
          'Falta por apartar', () => formAhorro(d, hoy(), { retirar: false }, recargar)) },
        ...hacerAlDia.map((p) => ({ id: p.id, grupo_id: p.grupo_id, fila: () => filaDeHacer(d, p, hoyF, hacer.horizonte) })),
        ...notas.map((m) => ({ id: m.id, fila: () => filaDeNota(c, d, m, hoyF) })),
      ].filter(Boolean)).map((x) => marcarArrastrable(x.fila(), x)))),
      hacer.despues.length > 0 && el('div', { class: 'mas-adelante' },
        plegable('adelanteHacer', `Más adelante (${hacer.despues.length})`, () => el('div', {},
          el('p', { class: 'suave nota-seccion' }, 'Todavía no cuenta'),
          el('ul', { class: 'lista-pendientes' }, hacer.despues.map((p) => filaDeHacer(d, p, hoyF, null)))),
        dibujar, 'sub')),
      el('button', { type: 'button', class: 'enlace enlace-agregar', 'aria-label': 'Agregar a Por hacer', onclick: () => formPorHacer(d) }, '+ Agregar'));

    c.replaceChildren(...[
      el('h1', { class: 'titulo-pendientes' }, 'Pendientes'),
      atrasados.length > 0 && el('section', { class: 'tarjeta pendientes atrasados' },
        el('h2', { class: 'titulo-grupo' }, `Atrasados (${atrasados.length})`),
        el('ul', { class: 'lista-pendientes' }, atrasados.map((p) => (esPorVenir(p)
          ? filaPorVenir(d, p, hoyF, lista.horizonte, true) : filaDeHacer(d, p, hoyF, hacer.horizonte))))),
      el('section', { class: 'tarjeta pendientes' },
        plegable('porVenir', `Por venir (${venirAlDia.length})`, porVenir, dibujar)),
      el('section', { class: 'tarjeta pendientes' },
        plegable('personas', `Con personas (${personas.length})`, conPersonas, dibujar)),
      el('section', { class: 'tarjeta pendientes' },
        plegable('porHacer', `Por hacer (${cuantosHacer})`, porHacer, dibujar)),
    ].filter(Boolean));
    if (foco) c.querySelector(`[data-seccion="${foco}"]`)?.focus();
  };
  dibujar();
}
