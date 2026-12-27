import { chevron } from '../ui.js';
import { el, clp, hoy, MESES, selector, botonMontos, preguntar, mostrarAviso, dejarAvisoPendiente, traducirError } from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';
import { mesDe, mesSiguiente, mesAnterior, miParte, MES_INICIO } from '../calc.js';
import { ingresosPorClases } from '../clases.js';
import { detalleEscrito, inverso } from '../porvenir.js';
import { sePuedeCobrar, cambiosParaPersona } from '../deposito.js';
import { revisarAntesDeGuardar } from '../libro.js';
import { confirmarCambios } from '../componentes/antes-de-guardar.js';
import { fechaCorta } from './primer-uso.js';

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const NOMBRES_TIPO = {
  gasto: 'Gasto', ingreso: 'Ingreso', transferencia: 'Transferencia', ajuste: 'Ajuste', pago_persona: 'Saldar',
  prestamo: 'Me pasaron plata',
};

// Se mantiene mientras navegas (al volver de editar sigues en el mismo mes y con los mismos filtros)
const estado = {
  mes: null,
  abiertoFiltros: false,
  filtros: { cuenta: '', categoria: '', tipo: '', persona: '', texto: '' },
  dias: {}, // fecha → true/false: lo que abriste o cerraste a mano (sin eso, solo hoy y ayer parten abiertos)
  elegidos: null, // «Seleccionar»: ids marcados. null: no se está seleccionando
  scroll: null, // al abrir un movimiento para editarlo: dónde estabas, para volver ahí
};

// «Revisar movimientos» del cierre: la lista parte mostrando solo esa cuenta
export function filtrarPorCuenta(id) {
  Object.keys(estado.filtros).forEach((k) => { estado.filtros[k] = ''; });
  estado.filtros.cuenta = id;
  estado.mes = null;
}

// Si te vas a otra pantalla que no sea la de editar, ya no hay a dónde volver
window.addEventListener('hashchange', () => {
  if (location.hash !== '#/movimientos' && !location.hash.startsWith('#/editar')) estado.scroll = null;
  estado.elegidos = null;
});

// Antes del 1 de diciembre la app simula que hoy es el 1 (vista previa)
const mesDeHoy = () => (hoy() < `${MES_INICIO}-01` ? MES_INICIO : mesDe(hoy()));

// ---------- Ayudas ----------

// Ayer en formato 2026-11-24 (UTC para que la zona horaria no cambie el día)
function fechaDeAyer() {
  const [a, mes, d] = hoy().split('-').map(Number);
  return new Date(Date.UTC(a, mes - 1, d - 1)).toISOString().slice(0, 10);
}

function nombreMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${MESES[m - 1]} ${a}`;
}

// "2026-12-10" → "Jue 10 dic" (UTC para que la zona horaria no cambie el día)
function nombreDia(fecha) {
  const [a, m, d] = fecha.split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return `${DIAS[dia]} ${d} ${MESES_CORTOS[m - 1]}`;
}

// Personas que aparecen en un movimiento, de cualquier forma
function personasDe(m) {
  return [
    m.persona_id, m.pagado_por_persona_id, m.persona_reembolso_id,
    ...(m.division ?? []).map((p) => p.persona_id),
  ].filter(Boolean);
}

// Minúsculas y sin tildes, para que "cafe" encuentre "Café"
const sinTildes = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Todo lo que se puede buscar de un movimiento: nota, por hacer, categoría, planificado, cuentas, personas y monto
function textoDe(m, d) {
  const cuenta = (id) => d.cuentas.find((c) => c.id === id)?.nombre;
  const persona = (id) => d.personas.find((p) => p.id === id)?.nombre;
  return sinTildes([
    d.categorias.find((c) => c.id === m.categoria_id)?.nombre,
    m.nota,
    m.pendiente,
    d.planificados.find((p) => p.id === m.planificado_id)?.nombre,
    cuenta(m.cuenta_id),
    cuenta(m.cuenta_destino_id),
    ...personasDe(m).map(persona),
    String(Math.abs(m.monto)),
  ].filter(Boolean).join(' '));
}

// Cada palabra tiene que aparecer; un monto se puede escribir con puntos ("12.000")
function coincideTexto(m, d, texto) {
  const palabras = sinTildes(texto).split(/\s+/).filter(Boolean)
    .map((p) => (/^[\d.$]+$/.test(p) ? p.replace(/[.$]/g, '') : p));
  if (palabras.length === 0) return true;
  const hay = textoDe(m, d);
  return palabras.every((p) => hay.includes(p));
}

// ---------- Ingresos por clases ----------

// Lo de las clases que es ingreso de «Clases y tutorías». Lo que no tiene otra fila entra como una propia
// («Ya me pagó» y compensaciones automáticas); lo cobrado o compensado al saldar va en la fila del saldado
function conIngresosDeClases(d) {
  const { sueltos, porSaldado } = ingresosPorClases(d);
  const categoria = d.categorias.find((x) => x.de_clases)?.id;
  const filas = sueltos.map((x) => ({
    id: `clase-${x.claseId}-${x.fecha}`, tipo: 'ingreso', categoria_id: categoria, cuenta_id: x.cuentaId,
    persona_id: x.personaId, fecha: x.fecha, monto: x.monto, clase: d.clases.find((c) => c.id === x.claseId),
    compensacion: x.compensacion,
  }));
  const saldados = d.movimientos.map((m) => {
    const x = porSaldado.get(m.id);
    return x ? { ...m, deClases: { ...x, categoria } } : m;
  });
  return [...saldados, ...filas];
}

const ingresoDe = (m) => {
  if (m.tipo === 'ingreso') return m.monto;
  return m.deClases ? m.deClases.cobrado + m.deClases.compensado : 0;
};

function pasaFiltros(m, d) {
  const { cuenta, categoria, tipo, persona, texto } = estado.filtros;
  if (!coincideTexto(m, d, texto)) return false;
  if (cuenta && m.cuenta_id !== cuenta && m.cuenta_destino_id !== cuenta) return false;
  // Un saldado que cobra clases también aparece al buscar su ingreso
  if (categoria && m.categoria_id !== categoria && m.deClases?.categoria !== categoria) return false;
  if (tipo && m.tipo !== tipo && !(tipo === 'ingreso' && m.deClases)) return false;
  if (persona && !personasDe(m).includes(persona)) return false;
  return true;
}

// ---------- Una fila de la lista ----------

// alElegir: se está seleccionando. Se llama al marcar o desmarcar
function fila(m, d, alElegir = null) {
  const cuenta = (id) => d.cuentas.find((c) => c.id === id)?.nombre ?? '';
  const persona = (id) => d.personas.find((p) => p.id === id)?.nombre ?? '';
  const cat = d.categorias.find((c) => c.id === m.categoria_id);

  let icono;
  let titulo;
  let monto;
  const detalles = [];

  if (m.tipo === 'gasto' || m.tipo === 'ingreso') {
    icono = el('span', { class: 'punto' });
    icono.style.backgroundColor = cat?.color ?? 'transparent';
    titulo = cat?.nombre ?? '';
    monto = m.tipo === 'gasto' ? `−${clp(m.monto)}` : `+${clp(m.monto)}`;
  } else if (m.tipo === 'transferencia') {
    icono = el('span', { class: 'simbolo' }, '⇄');
    titulo = `${cuenta(m.cuenta_id)} → ${cuenta(m.cuenta_destino_id)}`;
    monto = clp(m.monto);
  } else if (m.tipo === 'ajuste') {
    icono = el('span', { class: 'simbolo' }, '±');
    titulo = `Ajuste · ${cuenta(m.cuenta_id)}`;
    monto = m.monto < 0 ? clp(m.monto) : `+${clp(m.monto)}`;
  } else if (m.tipo === 'prestamo') {
    icono = el('span', { class: 'simbolo' }, '↙');
    titulo = `${persona(m.persona_id)} me pasó plata`;
    monto = `+${clp(m.monto)}`;
    detalles.push(cuenta(m.cuenta_id), 'queda a su favor');
  } else if (m.monto === 0) {
    icono = el('span', { class: 'simbolo' }, '↔');
    titulo = `Compensación con ${persona(m.persona_id)}`;
    monto = clp(0);
    detalles.push('sin transferencia');
  } else {
    icono = el('span', { class: 'simbolo' }, '↔');
    const meDio = m.direccion === 'me_pago';
    titulo = meDio ? `${persona(m.persona_id)} me pagó` : `Le pagué a ${persona(m.persona_id)}`;
    monto = meDio ? `+${clp(m.monto)}` : `−${clp(m.monto)}`;
  }

  // La cuenta va primero, en texto, para ver de un vistazo con cuál se hizo cada movimiento
  // (transferencias, ajustes, préstamos y clases ya la dicen en su propia línea)
  if ((m.tipo === 'gasto' || m.tipo === 'ingreso' || m.tipo === 'pago_persona') && !m.clase && !m.compensacion &&
      m.monto !== 0 && cuenta(m.cuenta_id)) {
    detalles.push(cuenta(m.cuenta_id));
  }
  if (m.tipo === 'gasto') {
    if (m.pagado_por_persona_id) detalles.push(`pagó ${persona(m.pagado_por_persona_id)}`);
    const para = [
      ...(m.reembolsable ? [persona(m.persona_reembolso_id)] : miParte(m) > 0 ? ['mí'] : []),
      ...(m.division ?? []).map((p) => persona(p.persona_id)),
    ];
    if (!(para.length === 1 && para[0] === 'mí')) detalles.push(`para ${para.join(', ')}`);
    if (miParte(m) !== m.monto && miParte(m) > 0 && !m.reembolsable) detalles.push(`mi parte ${clp(miParte(m))}`);
  }
  if (m.planificado_id) {
    const p = d.planificados.find((x) => x.id === m.planificado_id);
    // Sin detalle propio se llama igual que la categoría: no se repite
    if (p && detalleEscrito(d, p)) detalles.push(`anotado: ${p.nombre}`);
  }
  if (m.clase) {
    detalles.push(`${persona(m.persona_id)} · clase del ${fechaCorta(m.clase.fecha, hoy())}`,
      m.compensacion ? 'compensación, no mueve cuentas' : cuenta(m.cuenta_id));
  }
  if (m.deClases) {
    const nombre = d.categorias.find((x) => x.id === m.deClases.categoria)?.nombre ?? 'clases';
    if (m.deClases.cobrado > 0) detalles.push(`${nombre}: ${clp(m.deClases.cobrado)}`);
    if (m.deClases.compensado > 0) detalles.push(`${nombre} (compensación): ${clp(m.deClases.compensado)}`);
  }
  if (m.nota) detalles.push(m.nota);
  if (m.pendiente) detalles.push(m.pendiente_hecho ? `✓ ${m.pendiente}` : `○ ${m.pendiente}`);

  const entra = (m.tipo === 'ingreso' && !m.compensacion) || m.tipo === 'prestamo' ||
    (m.tipo === 'pago_persona' && m.direccion === 'me_pago');

  if (alElegir) {
    const se = sePuedeCobrar(m);
    return el(se ? 'label' : 'div', { class: se ? 'fila-mov' : 'fila-mov no-elegible' },
      el('input', { type: 'checkbox', disabled: !se, checked: estado.elegidos.has(m.id), onchange: (e) => {
        if (e.target.checked) estado.elegidos.add(m.id);
        else estado.elegidos.delete(m.id);
        alElegir();
      } }),
      el('span', { class: 'texto-mov' }, el('span', {}, titulo),
        detalles.length > 0 && el('span', { class: 'suave detalle' }, detalles.join(' · '))),
      el('span', { class: 'monto-mov' }, monto));
  }

  const href = m.clase ? `#/clases/editar/${m.clase.id}` : `#/editar/${m.id}`;
  return el('a', { href, class: 'fila-mov', onclick: () => { estado.scroll = window.scrollY; } },
    icono,
    el('span', { class: 'texto-mov' },
      el('span', {}, titulo),
      detalles.length > 0 && el('span', { class: 'suave detalle' }, detalles.join(' · ')),
    ),
    el('span', { class: entra ? 'monto-mov positivo' : 'monto-mov' }, monto),
  );
}

// ---------- Filtros ----------

// redibujar: toda la pantalla. pintarLista: solo los totales y la lista (así el campo de búsqueda no pierde el foco)
function seccionFiltros(d, redibujar, pintarLista) {
  const f = estado.filtros;
  const opciones = {
    cuenta: ['Cuenta', d.cuentas.map((c) => [c.id, c.nombre])],
    categoria: ['Categoría', d.categorias.map((c) => [c.id, c.nombre])],
    tipo: ['Tipo', Object.entries(NOMBRES_TIPO)],
    persona: ['Persona', d.personas.map((p) => [p.id, p.nombre])],
  };

  const etiqueta = (texto, clave) => el('button', {
    type: 'button', class: 'etiqueta-filtro',
    onclick: () => { f[clave] = ''; redibujar(); },
  }, `${texto} ×`);

  // Etiquetas de los filtros activos, con × para quitarlos. La búsqueda se ve en su campo mientras el panel está abierto
  const activos = [
    !estado.abiertoFiltros && f.texto.trim() && etiqueta(`“${f.texto.trim()}”`, 'texto'),
    ...Object.entries(opciones).filter(([clave]) => f[clave]).map(([clave, [, lista]]) =>
      etiqueta(lista.find(([id]) => id === f[clave])?.[1] ?? '', clave)),
  ];

  return el('div', { class: 'filtros' },
    el('div', { class: 'fila-filtros' },
      el('button', {
        type: 'button', class: 'boton secundario',
        onclick: () => { estado.abiertoFiltros = !estado.abiertoFiltros; redibujar(); },
      }, ['Filtrar', chevron(estado.abiertoFiltros, true)]),
      activos,
    ),
    estado.abiertoFiltros && el('div', { class: 'tarjeta rejilla-filtros' },
      el('label', { class: 'campo busqueda' },
        el('span', { class: 'etiqueta' }, 'Buscar'),
        el('input', {
          type: 'search', value: f.texto, placeholder: 'Detalle, categoría, persona o monto',
          autocomplete: 'off', enterkeyhint: 'search',
          oninput: (e) => { f.texto = e.target.value; pintarLista(); },
        })),
      Object.entries(opciones).map(([clave, [titulo, lista]]) =>
        el('label', { class: 'campo' },
          el('span', { class: 'etiqueta' }, titulo),
          selector(f, clave, [['', clave === 'tipo' ? 'Todos' : 'Todas'], ...lista], redibujar))),
    ),
  );
}

// ---------- Seleccionar: «eran para…» ----------

async function eranPara(d) {
  const personaId = await preguntar('¿Para quién eran?', [...d.personas]
    .sort((a, b) => Number(b.guardada) - Number(a.guardada) || a.nombre.localeCompare(b.nombre, 'es'))
    .map((p) => ({ valor: p.id, texto: p.nombre })));
  if (!personaId) return;
  const nombre = d.personas.find((p) => p.id === personaId).nombre;
  const recargar = () => window.dispatchEvent(new Event('hashchange'));
  try {
    const datos = await cargarDatos();
    const gastos = datos.movimientos.filter((m) => estado.elegidos?.has(m.id) && sePuedeCobrar(m));
    if (gastos.length === 0) return;
    let cambios = cambiosParaPersona(gastos, personaId);
    let revision = revisarAntesDeGuardar(datos, cambios);
    if (revision.errores.length > 0) {
      cambios = cambiosParaPersona(gastos, personaId, true);
      revision = revisarAntesDeGuardar(datos, cambios);
    }
    if (revision.errores.length > 0) throw Object.assign(new Error(revision.errores[0]), { errores: revision.errores });
    const final = await confirmarCambios(datos, cambios, { avisos: [revision.aviso] });
    if (!final) return;
    await aplicarCambios(final);
    const volver = inverso(datos, final);
    const total = gastos.reduce((s, m) => s + m.monto, 0);
    dejarAvisoPendiente(`${nombre} te debe ${clp(total)} por ${gastos.length === 1 ? 'ese gasto' : `esos ${gastos.length} gastos`}`, async () => {
      try {
        await aplicarCambios(volver, { deshacer: true });
        recargar();
      } catch (e) {
        mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
      }
    });
    recargar();
  } catch (e) {
    mostrarAviso(`No se guardó: ${traducirError(e.errores?.[0] ?? e.message)}`);
  }
}

// ---------- Pantalla ----------

export async function renderMovimientos(c) {
  const d = await cargarDatos();
  if (!estado.mes) estado.mes = mesDeHoy();

  const todos = conIngresosDeClases(d);

  function dibujar() {
    const hayPosteriores = todos.some((m) => mesDe(m.fecha) > estado.mes);
    const zonaLista = el('div', { class: 'lista-movimientos' });

    // Totales, días y movimientos: lo único que cambia al escribir en la búsqueda
    function pintarLista() {
      const delMes = todos.filter((m) => mesDe(m.fecha) === estado.mes);
      const filtrados = delMes.filter((m) => pasaFiltros(m, d));

      // Totales de lo filtrado: gastos en mi parte, ingresos en su monto
      const gastado = filtrados.filter((m) => m.tipo === 'gasto').reduce((s, m) => s + miParte(m), 0);
      const ingresos = filtrados.reduce((s, m) => s + ingresoDe(m), 0);

      // Agrupar por día, lo más reciente arriba
      const dias = [...new Set(filtrados.map((m) => m.fecha))].sort().reverse();
      // Cada día se puede plegar; hoy y ayer parten abiertos. Si buscas o filtras, todo queda abierto.
      const plegable = !estado.elegidos && !Object.values(estado.filtros).some((v) => String(v).trim());
      const ayer = fechaDeAyer();

      const vacio = delMes.length === 0
        ? el('div', { class: 'vacio-mov' },
          el('p', { class: 'suave' }, 'Sin movimientos este mes.'),
          estado.mes === mesDeHoy() && el('a', { href: '#/registrar', class: 'enlace' }, 'Registrar uno'))
        : el('div', { class: 'vacio-mov' },
          el('p', { class: 'suave' }, 'Nada coincide con los filtros.'),
          el('button', {
            type: 'button', class: 'enlace',
            onclick: () => { Object.keys(estado.filtros).forEach((k) => { estado.filtros[k] = ''; }); dibujar(); },
          }, 'Quitar filtros'));

      zonaLista.replaceChildren(...[
        (gastado > 0 || ingresos > 0) && el('div', { class: 'tarjeta totales' },
          el('div', {}, el('p', { class: 'etiqueta' }, 'Mis gastos'), el('p', { class: 'numero-medio' }, clp(gastado))),
          el('div', {}, el('p', { class: 'etiqueta' }, 'Ingresos'), el('p', { class: 'numero-medio' }, clp(ingresos))),
        ),
        filtrados.length === 0
          ? vacio
          : dias.map((dia) => {
            // Dentro del día, lo último que anotaste arriba
            const delDia = filtrados.filter((m) => m.fecha === dia).sort((x, y) => (y.orden ?? 0) - (x.orden ?? 0));
            const gastoDelDia = delDia.filter((m) => m.tipo === 'gasto').reduce((s, m) => s + miParte(m), 0);
            const abierto = !plegable || (estado.dias[dia] ?? dia >= ayer);
            // Cerrado: cuántos movimientos tiene y tu gasto del día. Abierto: solo tu gasto del día.
            const resumen = abierto
              ? gastoDelDia > 0 && `Mis gastos ${clp(gastoDelDia)}`
              : [`${delDia.length} mov`, gastoDelDia > 0 && clp(gastoDelDia)].filter(Boolean).join(' · ');
            return el('section', { class: 'dia' },
              el('div', { class: 'fila-titulo-dia' },
                el('h2', { class: 'titulo-dia' }, plegable
                  ? el('button', {
                    type: 'button', class: 'boton-titulo', 'aria-expanded': String(abierto),
                    onclick: () => { estado.dias[dia] = !abierto; pintarLista(); },
                  }, nombreDia(dia), chevron(abierto))
                  : nombreDia(dia)),
                resumen && el('span', { class: 'suave total-dia' }, resumen)),
              abierto && el('div', { class: 'lista' }, delDia.map((m) => fila(m, d, estado.elegidos && pintarBarra))),
            );
          }),
      ].flat().filter(Boolean));
    }

    // Lo elegido y qué hacer con eso
    const barra = el('div', { class: 'barra-elegidos', hidden: !estado.elegidos });
    function pintarBarra() {
      if (!estado.elegidos) return;
      const elegidos = d.movimientos.filter((m) => estado.elegidos.has(m.id));
      const total = elegidos.reduce((s, m) => s + m.monto, 0);
      barra.replaceChildren(
        el('span', { 'aria-live': 'polite' }, elegidos.length === 0 ? 'Marca los gastos'
          : `${elegidos.length === 1 ? '1 gasto' : `${elegidos.length} gastos`} · ${clp(total)}`),
        el('button', { type: 'button', class: 'boton', disabled: elegidos.length === 0, onclick: () => eranPara(d) }, 'Eran para…'));
    }
    pintarBarra();
    pintarLista();

    c.replaceChildren(...[
      el('h1', {}, 'Movimientos'),
      el('div', { class: 'nav-mes' },
        el('button', {
          type: 'button', class: 'boton-icono', 'aria-label': 'Mes anterior',
          disabled: estado.mes <= MES_INICIO,
          onclick: () => { estado.mes = mesAnterior(estado.mes); dibujar(); },
        }, chevron(false, false)),
        el('h2', { class: 'mes-actual' }, nombreMes(estado.mes)),
        el('button', {
          type: 'button', class: 'boton-icono', 'aria-label': 'Mes siguiente',
          // Registrar no deja fechas futuras: más allá del mes actual no hay nada, salvo que ya haya movimientos
          disabled: estado.mes >= mesDeHoy() && !hayPosteriores,
          onclick: () => { estado.mes = mesSiguiente(estado.mes); dibujar(); },
        }, chevron()),
      ),
      el('div', { class: 'acciones-movimientos' }, botonMontos(),
        el('button', { type: 'button', class: 'enlace',
          onclick: () => { estado.elegidos = estado.elegidos ? null : new Set(); dibujar(); } },
        estado.elegidos ? 'Cancelar' : 'Seleccionar')),
      seccionFiltros(d, dibujar, pintarLista),
      zonaLista,
      barra,
    ].filter(Boolean));
  }

  dibujar();

  // Al volver de editar un movimiento, la lista queda donde estabas (app.js sube al inicio después de dibujar)
  if (estado.scroll !== null) {
    const y = estado.scroll;
    estado.scroll = null;
    setTimeout(() => window.scrollTo(0, y), 0);
  }
}
