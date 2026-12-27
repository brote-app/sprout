import { chevron } from '../ui.js';
// Mi plata: cómo estás hoy. Desde aquí se aparta y retira ahorro, se edita el plan y la meta de ahorro
import { el, clp, hoy, parseMonto, esMonto, errorDeMonto, campo, mostrarAviso, quitarAviso, botonMontos } from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';
import {
  cifrasPeriodo, saldoCuenta, cuentaDeAhorro, posicionCuenta, sinApartar, conAhorro, conPeriodo, leerMeta, estadoMeta,
  FRASES_COMPRA, figurasDePeriodo,
} from '../calc.js';
import { inputMiles, conPuntos, abrirFormulario, fechaCorta } from './primer-uso.js';
import { consultarCompra, cajaRespuesta, tomarCompraPorDetallar } from './inicio.js';

// ---------- Reglas de los formularios (sin pantalla, para poder probarlas) ----------

// Lista de problemas de apartar o retirar (vacía: se puede). texto: el monto como se escribió
export function revisarAhorro(datos, texto, { retirar }, hoyF = hoy()) {
  const monto = parseMonto(texto);
  const falla = errorDeMonto(monto, 1, 'Falta el monto (mayor que 0)');
  if (falla) return [falla];
  if (retirar) {
    const { ahorro } = cifrasPeriodo(datos, hoyF);
    return monto > ahorro ? [`Tienes ${clp(ahorro)} de ahorro acumulado: no se puede retirar más`] : [];
  }
  const libres = sinApartar(datos);
  if (monto <= libres) return [];
  const nombre = cuentaDeAhorro(datos).nombre;
  const cuanto = libres > 0 ? `En ${nombre} quedan ${clp(libres)} sin apartar.` : `En ${nombre} no queda plata sin apartar.`;
  return [`${cuanto} Si la plata está en otra cuenta, primero registra el traspaso.`];
}

export const registroAhorro = (monto, { retirar }, hoyF = hoy()) =>
  ({ id: crypto.randomUUID(), fecha: hoyF, monto: retirar ? -monto : monto });

// antes, despues: cifrasPeriodo sin y con lo que se va a apartar. Apartar nunca sube lo libre:
// baja lo que se pase de lo que estaba reservado para el ahorro del mes
export function fraseApartar(antes, despues) {
  const baja = antes.libre - despues.libre;
  return baja === 0 ? 'Lo libre no cambia: esta plata ya estaba reservada para el ahorro del mes.'
    : `Lo libre baja ${clp(baja)}: esa parte no estaba reservada para el ahorro del mes.`;
}

// f: { cierre, presupuesto, meta }, los montos como se escribieron
export function revisarPlan(datos, f, hoyF = hoy()) {
  const { periodo } = cifrasPeriodo(datos, hoyF);
  const e = [];
  // Una fecha que ya pasó se puede dejar como está; si se cambia, tiene que ser posterior a hoy
  if (!f.cierre || (f.cierre !== periodo.cierre_estimado && f.cierre <= hoyF)) {
    e.push('El próximo cierre tiene que ser posterior a hoy.');
  }
  const montos = [f.presupuesto, f.meta].map(parseMonto);
  if (montos.some((n) => n === null)) e.push('Completa el presupuesto y el ahorro del mes. Si no hay, escribe 0.');
  else if (montos.some((n) => !esMonto(n))) e.push('Revisa los montos: van en pesos, sin decimales ni negativos.');
  return e;
}

// El periodo con los cambios. Conserva su fecha y su orden: lo registrado en él sigue contando
export const periodoEditado = (periodo, f) => ({
  ...periodo, cierre_estimado: f.cierre, presupuesto: parseMonto(f.presupuesto), meta_ahorro: parseMonto(f.meta),
});

// f: { total, fecha }, como se escribieron. La fecha es opcional ('' es sin fecha)
export function revisarMeta(datos, f, hoyF = hoy()) {
  const e = [];
  if (!esMonto(parseMonto(f.total), 1)) e.push('Falta el total de la meta (mayor que 0)');
  // Igual que el cierre: una fecha que ya llegó se puede dejar, pero no elegir
  if (f.fecha && f.fecha !== leerMeta(datos)?.fecha && f.fecha <= hoyF) {
    e.push('La fecha de la meta tiene que ser posterior a hoy.');
  }
  return e;
}

export const metaEscrita = (f) => ({ total: parseMonto(f.total), fecha: f.fecha || null });

// Los cambios para dejar guardada esa meta; null la quita. Sirve también para «Deshacer»
export function cambiosMeta(meta) {
  const filas = [['meta_total', meta && String(meta.total)], ['meta_total_fecha', meta?.fecha]];
  return {
    guardar: filas.filter(([, valor]) => valor).map(([clave, valor]) => ({ store: 'config', obj: { clave, valor } })),
    eliminar: filas.filter(([, valor]) => !valor).map(([clave]) => ({ store: 'config', id: clave })),
  };
}

export const conMeta = (datos, meta) => ({
  ...datos,
  config: [...datos.config.filter((c) => !c.clave.startsWith('meta_total')),
    ...cambiosMeta(meta).guardar.map((c) => c.obj)],
});

// La fecha del último cambio en los registros. Si todavía no está anotada, sale del último registro:
// «orden» parte de la hora en que se creó
export function ultimoCambio(datos, periodo) {
  const anotado = datos.config.find((c) => c.clave === 'ultimo_cambio')?.valor;
  if (anotado) return anotado;
  const ultimo = ['movimientos', 'ahorro', 'planificados', 'periodos']
    .flatMap((s) => datos[s]).reduce((m, r) => Math.max(m, r.orden ?? 0), 0);
  if (ultimo < 1e12) return periodo.fecha;
  const d = new Date(ultimo);
  const dos = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

// Mi parte de lo gastado en el periodo, por categoría y de mayor a menor. Lo pagado para otras personas no entra
export const gastoPorCategoria = (datos, periodo) => figurasDePeriodo(datos, periodo).categorias;

// ---------- Piezas ----------

// Se mantienen mientras navegas
let abierta = null; // la sección abierta: una a la vez
let ayuda = null; // el «¿Qué es?» abierto

const linea = (texto, monto, clase) => el('p', { class: clase ? `linea-plan ${clase}` : 'linea-plan' },
  el('span', {}, texto), monto !== undefined && el('span', { class: 'monto-linea' }, monto));

const nota = (texto) => el('p', { class: 'suave nota-seccion' }, texto);

const resta = (n) => (n > 0 ? `− ${clp(n)}` : clp(0));

const claseMonto = (n) => (n < 0 ? 'monto-linea cifra-libre negativa' : 'monto-linea cifra-libre');

function lapiz() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  Object.entries({ viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })
    .forEach(([k, v]) => svg.setAttribute(k, v));
  const trazo = document.createElementNS(ns, 'path');
  trazo.setAttribute('d', 'M4 20l4.5-1L19 8.5a2.1 2.1 0 0 0-3-3L5.5 16zM14 7.5l3 3');
  svg.append(trazo);
  return svg;
}

// El «¿Qué es?» de lo libre: la resta completa, del total de las cuentas a la cifra
const detalleLibre = (x) => [
  'Lo que puedes usar sin tocar el presupuesto ni el ahorro. No suma lo que todavía no recibes.',
  el('div', { class: 'cuenta-calculo' }, ...[
    linea('Total en cuentas', clp(x.total)),
    linea('Ahorro acumulado', resta(x.ahorro)),
    linea('Por pagar hasta el cierre', resta(x.gastosFuturos)),
    x.deudas > 0 && linea('Deudas por pagar', resta(x.deudas)),
    linea('Disponible', clp(x.disponible), 'resultado'),
    nota('Disponible: lo que queda en tus cuentas después de descontar el ahorro acumulado y lo que tienes por pagar.'),
    linea('Presupuesto restante', resta(x.presupuestoQueda)),
    linea('Falta del ahorro del mes', resta(x.porApartar)),
    linea('Libre', clp(x.libre), 'resultado'),
    x.porPagarPresupuesto > 0 && nota(
      `Lo por pagar incluye ${clp(x.porPagarPresupuesto)} de presupuesto, que ya no están en «Presupuesto restante».`),
    x.deudas > 0 && nota('Las deudas van compensadas por persona.'),
    ...(x.libreEstimado === x.libre ? [] : sumaEstimado(x)),
  ].filter(Boolean)),
];

const mas = (n) => `+ ${clp(n)}`;

// De lo libre de hoy al estimado: lo por recibir y, aparte, lo que deben o se paga por otras personas y vuelve
function sumaEstimado(x) {
  const vuelve = x.libreEstimado - x.libre - x.ingresosEsperados;
  return [
    x.ingresosEsperados > 0 && linea('Por recibir hasta el cierre', mas(x.ingresosEsperados)),
    vuelve > 0 && linea('Te deben o vuelve', mas(vuelve)),
    linea('Con lo que falta llegar (libre estimado)', clp(x.libreEstimado), 'resultado'),
  ];
}

const conSigno = (n) => (n < 0 ? `− ${clp(-n)}` : clp(n));

// Barras: la categoría con más gasto ocupa todo el ancho
function graficoGasto(filas) {
  const mayor = filas[0]?.monto ?? 0;
  return el('section', { class: 'tarjeta bloque-plata gasto-categorias' }, ...[
    el('h2', { class: 'titulo-grupo' }, 'Gasto por categoría'),
    filas.length === 0 && nota('Todavía no hay gastos en este periodo.'),
    ...filas.map((f) => el('div', { class: 'fila-barra' },
      linea(f.nombre, clp(f.monto)),
      el('progress', { max: String(mayor), value: String(f.monto), 'aria-hidden': 'true' }))),
    filas.length > 1 && linea('Total', clp(filas.reduce((t, f) => t + f.monto, 0)), 'total-cuentas'),
  ].filter(Boolean));
}

// ---------- Formularios ----------

// Una tabla «antes → después» que se actualiza mientras se escribe
function comparar(filas) {
  return filas.map(([texto, antes, despues]) => linea(texto,
    despues === null || despues === antes ? clp(antes) : `${clp(antes)} → ${clp(despues)}`));
}

async function guardarCambios(cambios, texto, deshacer, recargar) {
  try {
    await aplicarCambios(cambios);
  } catch (e) {
    mostrarAviso(`No se guardó: ${e.message}`);
    return;
  }
  await recargar();
  mostrarAviso(texto, async () => {
    try {
      await aplicarCambios(deshacer, { deshacer: true });
    } catch (e) {
      mostrarAviso(`No se pudo deshacer: ${e.message}`);
      return;
    }
    await recargar();
  });
}

// Si se cambia de pantalla (por ejemplo, con «atrás»), el formulario se cierra
function abrirAqui(opciones) {
  const cerrar = abrirFormulario(opciones);
  window.addEventListener('hashchange', cerrar, { once: true });
}

export function formAhorro(datos, hoyF, { retirar }, recargar) {
  const antes = cifrasPeriodo(datos, hoyF);
  const libres = sinApartar(datos);
  // Al apartar parte con lo que falta para la meta, si alcanza en la cuenta del ahorro
  const sugerido = retirar ? 0 : Math.min(antes.porApartar, Math.max(libres, 0));
  const f = { monto: sugerido > 0 ? conPuntos(String(sugerido)) : '' };
  const zona = el('div', { class: 'vista-previa', 'aria-live': 'polite' });

  const actualizar = () => {
    const monto = parseMonto(f.monto);
    const sirve = revisarAhorro(datos, f.monto, { retirar }, hoyF).length === 0;
    const despues = sirve ? cifrasPeriodo(conAhorro(datos, registroAhorro(monto, { retirar }, hoyF)), hoyF) : null;
    const fila = (texto, clave) => [texto, antes[clave], despues && despues[clave]];
    zona.replaceChildren(...comparar([
      fila('Ahorro acumulado', 'ahorro'), fila('Falta del ahorro del mes', 'porApartar'), fila('Libre', 'libre'),
    ]), ...(!retirar && despues ? [nota(fraseApartar(antes, despues))] : []));
  };
  actualizar();

  const titulo = retirar ? 'Retirar ahorro' : 'Apartar ahorro';
  const nombreAhorro = cuentaDeAhorro(datos).nombre;
  const explicacion = retirar ? `La plata sigue en ${nombreAhorro}, pero deja de estar apartada.`
    : `En ${nombreAhorro}, sin apartar: ${clp(Math.max(libres, 0))}`;
  const entrada = inputMiles(f, 'monto', actualizar);
  abrirAqui({
    titulo,
    aceptar: retirar ? 'Retirar' : 'Apartar',
    cuerpo: () => [campo('Monto', entrada), nota(explicacion), zona],
    revisar: () => revisarAhorro(datos, f.monto, { retirar }, hoyF),
    guardar: () => {
      const r = registroAhorro(parseMonto(f.monto), { retirar }, hoy());
      const cumple = !retirar && estadoMeta(datos, hoyF)?.cumplida === false &&
        estadoMeta(conAhorro(datos, r), hoyF).cumplida;
      guardarCambios({ guardar: [{ store: 'ahorro', obj: r }] },
        `${retirar ? 'Retiraste' : 'Apartaste'} ${clp(Math.abs(r.monto))}${cumple ? '. ¡Cumpliste tu meta!' : ''}`,
        { eliminar: [{ store: 'ahorro', id: r.id }] }, recargar);
    },
  });
}

function formPlan(datos, hoyF, recargar) {
  const antes = cifrasPeriodo(datos, hoyF);
  const { periodo } = antes;
  const f = {
    cierre: periodo.cierre_estimado,
    presupuesto: conPuntos(String(periodo.presupuesto)),
    meta: conPuntos(String(periodo.meta_ahorro)),
  };
  const zona = el('div', { class: 'vista-previa', 'aria-live': 'polite' });
  const zonaSugerencia = el('div', {});
  let meta; // el campo «Ahorro del mes»

  // La sugerencia depende de la fecha de cierre que se está escribiendo
  const sugerir = (sirve) => {
    const base = sirve ? conPeriodo(datos, periodoEditado(periodo, f)) : datos;
    const sugerencia = estadoMeta(base, hoyF)?.sugerencia ?? null;
    zonaSugerencia.replaceChildren(...(sugerencia === null ? [] : [el('div', { class: 'sugerencia' },
      el('span', {}, `Para llegar a tu meta en la fecha: ${clp(sugerencia)}`),
      parseMonto(f.meta) !== sugerencia && el('button', { type: 'button', class: 'boton secundario',
        onclick: () => {
          f.meta = conPuntos(String(sugerencia));
          meta.value = f.meta;
          actualizar();
        } }, 'Usar'))]));
  };

  const actualizar = () => {
    const sirve = revisarPlan(datos, f, hoyF).length === 0;
    sugerir(sirve);
    const despues = sirve ? cifrasPeriodo(conPeriodo(datos, periodoEditado(periodo, f)), hoyF) : null;
    const fila = (texto, clave) => [texto, antes[clave], despues && despues[clave]];
    const exceso = despues ? despues.traspasado + despues.gastado - despues.presupuesto : 0;
    zona.replaceChildren(...[
      exceso > 0 && el('p', { class: 'aviso-negativo' },
        `El presupuesto no cubre lo gastado y anotado en él: ${clp(exceso)} salen de lo libre.`),
      ...(sirve ? comparar([
        fila('Presupuesto restante', 'presupuestoQueda'), fila('Libre hoy', 'libre'),
        fila('Libre estimado', 'libreEstimado'),
      ]) : [nota('Corrige los datos para ver cómo queda.')]),
      sirve && nota('El estimado suma lo por recibir'),
    ].filter(Boolean));
  };
  const cambiarCierre = (e) => {
    f.cierre = e.target.value;
    actualizar();
  };
  const fecha = el('input', { type: 'date', value: f.cierre, oninput: cambiarCierre, onchange: cambiarCierre });
  const presupuesto = inputMiles(f, 'presupuesto', actualizar);
  meta = inputMiles(f, 'meta', actualizar);
  actualizar();
  abrirAqui({
    titulo: 'Editar plan',
    sinFoco: true, // si no, el iPhone abre el calendario de la fecha apenas aparece
    cuerpo: () => [
      campo('Próximo cierre', fecha),
      campo('Presupuesto', presupuesto),
      nota(`Ya usado: gastado ${clp(antes.gastado)} · anotado ${clp(antes.traspasado)}`),
      campo('Ahorro del mes', meta),
      nota(`Este mes llevas apartado: ${clp(Math.max(antes.ahorroNeto, 0))}`),
      zonaSugerencia,
      zona,
    ],
    revisar: () => revisarPlan(datos, f, hoyF),
    guardar: () => {
      const nuevo = periodoEditado(periodo, f);
      const igual = ['cierre_estimado', 'presupuesto', 'meta_ahorro'].every((k) => nuevo[k] === periodo[k]);
      if (igual) return;
      guardarCambios({ guardar: [{ store: 'periodos', obj: nuevo }] }, 'Plan actualizado',
        { guardar: [{ store: 'periodos', obj: periodo }] }, recargar);
    },
  });
}

function quitarMeta(anterior, recargar) {
  guardarCambios(cambiosMeta(null), 'Quitaste la meta', cambiosMeta(anterior), recargar);
}

function formMeta(datos, hoyF, recargar) {
  const anterior = leerMeta(datos);
  const f = { total: anterior ? conPuntos(String(anterior.total)) : '', fecha: anterior?.fecha ?? '' };
  const { meta: delMes } = cifrasPeriodo(datos, hoyF);
  const zona = el('div', { class: 'vista-previa', 'aria-live': 'polite' });

  const actualizar = () => {
    const sirve = revisarMeta(datos, f, hoyF).length === 0;
    const despues = sirve ? estadoMeta(conMeta(datos, metaEscrita(f)), hoyF) : null;
    zona.replaceChildren(...[
      despues && nota(`Llevas el ${despues.porcentaje} %.`),
      despues?.sugerencia != null && nota(`Para llegar en la fecha, la app sugiere ${clp(despues.sugerencia)} al mes.`),
      nota(`Este mes tu ahorro es de ${clp(delMes)}. La meta no lo cambia: se edita en «Editar plan».`),
    ].filter(Boolean));
  };

  const total = inputMiles(f, 'total', actualizar);
  const cambiarFecha = (e) => {
    f.fecha = e.target.value;
    actualizar();
  };
  const fecha = el('input', { type: 'date', value: f.fecha, oninput: cambiarFecha, onchange: cambiarFecha });
  actualizar();

  abrirAqui({
    titulo: anterior ? 'Editar meta de ahorro' : 'Agregar meta de ahorro',
    cuerpo: () => [
      campo('¿A cuánto quieres llegar?', total),
      campo('Fecha (opcional)', fecha),
      zona,
    ],
    revisar: () => revisarMeta(datos, f, hoyF),
    guardar: () => {
      const nueva = metaEscrita(f);
      if (anterior && nueva.total === anterior.total && nueva.fecha === anterior.fecha) return;
      guardarCambios(cambiosMeta(nueva), anterior ? 'Meta actualizada' : 'Meta agregada',
        cambiosMeta(anterior), recargar);
    },
    quitar: anterior ? { hacer: () => quitarMeta(anterior, recargar) } : undefined,
  });
}

// ---------- La compra de «Ver cuánto y por qué» ----------

// «antes → después»; si no cambia, solo el valor
const antesDespues = (antes, despues) => (antes === despues ? clp(antes) : `${clp(antes)} → ${clp(despues)}`);

// r: lo que devuelve consultarCompra
export function detalleDeCompra(r) {
  const pocoMargen = r.frases.includes(FRASES_COMPRA.pocoMargen);
  const dePresupuesto = r.categoria.tipo_default === 'cotidiano';
  // En una categoría de presupuesto, lo libre solo entra si la compra se pasa del presupuesto
  // o si una de las frases habla de lo libre; en una categoría libre, siempre
  const muestraLibre = !dePresupuesto || r.sinCubrir > 0 || pocoMargen || r.frases.includes(FRASES_COMPRA.apretado);
  // Con «no» porque la compra supera la plata disponible, lo libre y el presupuesto no explican el «no»
  const superaDisponible = r.respuesta === 'no' && r.monto > r.disponible;
  return el('section', { class: 'tarjeta bloque-plata compra-consultada' },
    el('h2', { class: 'titulo-grupo' }, 'Compra consultada'),
    linea(r.categoria.nombre, clp(r.monto)),
    cajaRespuesta(r),
    el('div', { class: 'cuenta-calculo' }, ...[
      // Si la categoría no es de presupuesto, esas líneas no dicen nada
      dePresupuesto && linea('Lo cubre el presupuesto', clp(r.cubre)),
      dePresupuesto && linea('No lo cubre el presupuesto', clp(r.sinCubrir)),
      dePresupuesto && linea('Presupuesto restante', antesDespues(r.presupuestoQueda, r.presupuestoDespues)),
      // Con «no», lo libre de después es hipotético
      muestraLibre && linea(r.respuesta === 'no' && r.sinCubrir > 0 ? 'Libre, si se hiciera' : 'Libre',
        antesDespues(r.libre, r.libreDespues)),
      superaDisponible && linea('Disponible, si se hiciera', antesDespues(r.disponible, r.disponibleDespues)),
      pocoMargen && linea('Lo libre más alto de este plan', clp(r.libreMaximo)),
      // L − e es entero: quedar bajo τ es lo mismo que quedar bajo su techo
      pocoMargen && linea(`Poco margen: menos del ${r.porcentaje} % de eso`, clp(Math.ceil(r.umbral))),
    ].filter(Boolean)),
    // El mismo botón de Inicio: Registrar parte con ese monto y esa categoría
    el('a', { class: 'boton ancho', href: `#/registrar/monto/${r.monto}/categoria/${r.categoria.id}` }, 'Registrarlo'));
}

// ---------- Pantalla ----------

export async function renderMiPlata(c) {
  abierta = null;
  ayuda = null;
  const compra = tomarCompraPorDetallar();
  let d = await cargarDatos();

  const recargar = async () => {
    d = await cargarDatos();
    dibujar();
  };

  const alternar = (clave) => {
    quitarAviso();
    abierta = abierta === clave ? null : clave;
    dibujar(`[data-seccion="${clave}"]`);
  };

  const flecha = (clave) => chevron(abierta === clave);

  const filaSeccion = (clave, ...hijos) => el('button', {
    type: 'button', class: 'fila-seccion', 'data-seccion': clave, 'aria-expanded': String(abierta === clave),
    onclick: () => alternar(clave),
  }, el('span', { class: 'texto-opcion' }, ...hijos), flecha(clave));

  const boton = (texto, alTocar, extra = {}) =>
    el('button', { type: 'button', class: 'boton secundario', onclick: alTocar, ...extra }, texto);

  // Una cifra clave, con su «¿Qué es?» plegado. seccion: la fila además se abre para sus acciones
  const cifra = (clave, nombre, monto, explicacion, seccion) => {
    const etiqueta = el(seccion ? 'button' : 'span', seccion
      ? { type: 'button', class: 'nombre-cifra', 'data-seccion': seccion, 'aria-expanded': String(abierta === seccion),
        onclick: () => alternar(seccion) }
      : { class: 'nombre-cifra' }, nombre);
    const valor = el(seccion ? 'button' : 'span', seccion
      ? { type: 'button', class: 'valor-cifra', 'aria-label': `${nombre}: ${clp(monto)}. Apartar o retirar`,
        onclick: () => alternar(seccion) }
      : { class: 'valor-cifra' },
    el('span', { class: claseMonto(monto) }, clp(monto)),
    seccion ? chevron(abierta === seccion) : el('span', { class: 'flecha', 'aria-hidden': 'true' }));
    return [
      el('div', { class: 'fila-cifra' }, etiqueta,
        el('button', { type: 'button', class: 'que-es', 'data-ayuda': clave, 'aria-label': `¿Qué es ${nombre}?`,
          'aria-expanded': String(ayuda === clave),
          onclick: () => {
            ayuda = ayuda === clave ? null : clave;
            dibujar(`[data-ayuda="${clave}"]`);
          } }, '?'),
        valor),
      ayuda === clave && el('div', { class: 'detalle-cuenta explicacion' },
        ...explicacion.map((parte) => (parte instanceof Node ? parte : nota(parte)))),
    ];
  };

  // «llevas X de Y»: X es lo apartado menos lo retirado en el periodo, nunca bajo 0. Con su «¿Qué es?» plegado
  const lineaDelMes = (x) => {
    const llevas = Math.max(x.ahorroNeto, 0);
    const texto = x.meta > 0 ? `llevas ${clp(llevas)} de ${clp(x.meta)}${x.porApartar === 0 ? ' ✓' : ''}`
      : llevas > 0 ? `llevas ${clp(llevas)}` : 'sin monto';
    return [
      el('div', { class: 'fila-cifra ahorro-del-mes' },
        el('span', { class: 'nombre-cifra' }, 'Ahorro del mes'),
        el('button', { type: 'button', class: 'que-es', 'data-ayuda': 'ahorro-mes', 'aria-label': '¿Qué es el ahorro del mes?',
          'aria-expanded': String(ayuda === 'ahorro-mes'),
          onclick: () => {
            ayuda = ayuda === 'ahorro-mes' ? null : 'ahorro-mes';
            dibujar('[data-ayuda="ahorro-mes"]');
          } }, '?'),
        el('span', { class: 'valor-cifra' }, texto)),
      ayuda === 'ahorro-mes' && el('div', { class: 'detalle-cuenta explicacion' },
        nota('Lo que quieres guardar este mes. «Llevas» es lo que apartaste menos lo que retiraste.'),
        nota('Lo que todavía falta para llegar se reserva: no cuenta como libre.'),
        el('div', { class: 'cuenta-calculo' },
          linea('Ahorro del mes', clp(x.meta)),
          linea('Apartado menos retirado', conSigno(x.ahorroNeto)),
          linea('Falta (reservado)', clp(x.porApartar), 'resultado'))),
    ];
  };

  // La barra y el porcentaje; avisa si la meta se cumplió o si su fecha llegó
  const avanceMeta = (meta) => {
    const aviso = (texto, cambiar, quitar, quitarlo) => el('div', { class: 'aviso-meta', role: 'status' },
      el('p', {}, texto),
      el('div', { class: 'botones-hoja' },
        boton(quitar, quitarlo), boton(cambiar, () => formMeta(d, hoy(), recargar))));
    return el('div', { class: 'avance-meta' }, ...[
      el('progress', { max: '100', value: String(Math.min(meta.porcentaje, 100)), 'aria-hidden': 'true' }),
      el('p', {}, `${meta.porcentaje} % de tu meta de ${clp(meta.total)}`),
      meta.cumplida && aviso('¡Meta cumplida!', 'Cambiar meta', 'Quitar meta',
        () => quitarMeta(leerMeta(d), recargar)),
      meta.fechaLlego && aviso('Llegó la fecha de tu meta y todavía no alcanzas el total.',
        'Cambiar fecha', 'Quitar fecha', () => guardarCambios(
          cambiosMeta({ total: meta.total, fecha: null }), 'Quitaste la fecha',
          cambiosMeta(leerMeta(d)), recargar)),
    ].filter(Boolean));
  };

  // El «¿Qué es?» del presupuesto: una resta que termina en la cifra. Si se pasó, queda en 0 y se avisa
  const detallePresupuesto = (x) => {
    const exceso = x.traspasado + x.gastado - x.presupuesto;
    return [
      'Para tus gastos sí o sí de este mes.',
      el('div', { class: 'cuenta-calculo' },
        linea('Presupuesto del mes', clp(x.presupuesto)),
        linea('Pagos que habías anotado (pagados o pendientes)', resta(x.traspasado)),
        linea('Otros gastos', resta(x.gastado)),
        linea('Queda', clp(x.presupuestoQueda), 'resultado')),
      ...(exceso > 0 ? [el('p', { class: 'aviso-negativo' },
        `Te pasaste por ${clp(exceso)}: esa parte sale de lo libre.`)] : []),
    ];
  };

  function dibujar(foco) {
    const hoyF = hoy();
    const x = cifrasPeriodo(d, hoyF);
    const { periodo } = x;
    const cuando = (fecha) => (fecha === hoyF ? 'hoy' : fechaCorta(fecha, hoyF));

    const meta = estadoMeta(d, hoyF);
    const cifras = el('section', { class: 'tarjeta bloque-plata' }, ...[
      cifra('libre', 'Libre', x.libre, detalleLibre(x)),
      x.libreEstimado !== x.libre && el('p', { class: 'linea-plan libre-estimado' },
        el('span', {}, 'Con lo que falta llegar'),
        el('span', { class: claseMonto(x.libreEstimado) }, clp(x.libreEstimado))),
      cifra('presupuesto', 'Presupuesto restante', x.presupuestoQueda, detallePresupuesto(x)),
      lineaDelMes(x),
      cifra('ahorro', 'Ahorro acumulado', x.ahorro, [
        `Lo que llevas guardado en total. Sigue en ${cuentaDeAhorro(d).nombre}, pero no cuenta como libre.`,
        el('div', { class: 'cuenta-calculo' },
          linea('Lo que ya tenías', clp(x.ahorro - x.ahorroNeto)),
          linea('Este periodo: apartado menos retirado', conSigno(x.ahorroNeto)),
          linea('Ahorro acumulado', clp(x.ahorro), 'resultado')),
      ], 'ahorro'),
      meta && avanceMeta(meta),
      abierta === 'ahorro' && el('div', { class: 'acciones-seccion' }, ...[
        meta?.sugerencia != null && nota(
          `Para llegar el ${fechaCorta(meta.fecha, hoyF)}, la app sugiere ${clp(meta.sugerencia)} al mes.`),
        el('div', { class: 'botones-hoja' },
          boton('Retirar', () => formAhorro(d, hoy(), { retirar: true }, recargar), { disabled: x.ahorro <= 0 }),
          boton('Apartar', () => formAhorro(d, hoy(), { retirar: false }, recargar))),
        // Con un aviso a la vista, la meta ya se cambia desde él
        !(meta?.cumplida || meta?.fechaLlego) && el('div', { class: 'pie-detalle' },
          boton(meta ? 'Editar meta de ahorro' : 'Agregar meta de ahorro',
            () => formMeta(d, hoy(), recargar), { 'data-meta': 'editar' })),
      ].filter(Boolean)),
    ].flat().filter(Boolean));

    const pasado = periodo.cierre_estimado < hoyF;
    const faltan = periodo.cierre_estimado === hoyF ? 'El cierre estimado es hoy'
      : pasado ? 'El cierre estimado ya pasó'
        : x.diasQueFaltan === 1 ? 'Queda 1 día' : `Quedan ${x.diasQueFaltan} días`;
    const momento = el('section', { class: 'tarjeta bloque-plata momento-plan' },
      el('p', { class: 'texto-opcion' }, el('span', {}, faltan),
        el('span', { class: 'suave' }, `Cierre estimado: ${fechaCorta(periodo.cierre_estimado, hoyF)}`)),
      el('button', { type: 'button', class: 'editar-plan', 'aria-label': 'Editar plan',
        onclick: () => formPlan(d, hoy(), recargar) }, lapiz()));

    const posicion = posicionCuenta(d);
    const deAhorro = cuentaDeAhorro(d);
    const bajoAhorro = -sinApartar(d);
    const cuentas = el('section', { class: 'tarjeta bloque-plata' }, ...[
      filaSeccion('cuentas', el('span', { class: 'linea-plan' },
        el('span', {}, 'Cuentas'), el('span', { class: 'monto-linea' }, clp(x.total)))),
      abierta === 'cuentas' && el('div', { class: 'acciones-seccion' },
        ...[...d.cuentas].sort((a, b) => posicion(a) - posicion(b))
          .map((cuenta) => [cuenta, saldoCuenta(d, cuenta.id)])
          .filter(([cuenta, saldo]) => cuenta.activa || saldo !== 0)
          .map(([cuenta, saldo]) => linea(cuenta.nombre, clp(saldo)))),
      // El aviso se ve aunque la tarjeta esté plegada
      bajoAhorro > 0 && el('p', { class: 'aviso-negativo', role: 'status' },
        `${deAhorro.nombre} tiene ${clp(bajoAhorro)} menos que tu ahorro acumulado. Corrígelo con un traspaso a ${deAhorro.nombre} o retirando ahorro.`),
    ].filter(Boolean));

    const grafico = graficoGasto(gastoPorCategoria(d, periodo));

    const cuadrado = d.config.find((x) => x.clave === 'ultimo_cuadre')?.valor;
    const actualizado = el('div', { class: 'pie-actualizacion suave' },
      el('p', {}, `Último cambio en los registros: ${cuando(ultimoCambio(d, periodo))}`),
      el('p', {}, `Último cuadre: ${cuadrado ? cuando(cuadrado) : 'todavía ninguno'}`));

    const consultada = compra && consultarCompra(d, compra, hoyF);
    c.replaceChildren(...[el('h1', { class: 'titulo-plata' }, 'Mi plata'), botonMontos(() => dibujar()), consultada && detalleDeCompra(consultada),
      cifras, momento, cuentas, grafico, actualizado].filter(Boolean));
    if (foco) c.querySelector(foco)?.focus({ preventScroll: true });
  }

  dibujar();
}
