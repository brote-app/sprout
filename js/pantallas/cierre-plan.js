import { chevron } from '../ui.js';
// Cierre de mes con un plan aprobado, en una sola pantalla («Empezar el mes»): cuánto se puede ahorrar y el plan,
// lo que viene por persona, los saldos y, plegados, el mes que termina y lo pendiente.
// Lo que se ajusta o resuelve se guarda al momento; solo el botón «Empezar el mes» cierra el periodo y aprueba el plan
import {
  el, clp, hoy, parseMonto, esMonto, campo, mostrarErrores, mostrarAviso, dejarAvisoPendiente, traducirError,
  confirmar,
} from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';
import { cifrasPeriodo, periodoActual, saldoCuenta, faltaPlanificado, posicionCuenta } from '../calc.js';
import { inverso } from '../porvenir.js';
import {
  resumenPeriodo, formaDelPlan, revisarPlanNuevo, planPrevisto, anotadosHasta, cambiosAlCerrar,
  loPendiente, mesesCerrados, totalesDelPeriodo, cambiosAlReabrir,
  puedeAhorrar, loQueViene,
} from '../cierre-plan.js';
import { inputMiles, conPuntos, abrirFormulario, fechaCorta } from './primer-uso.js';
import { formAhorro } from './mi-plata.js';
import { filtrarPorCuenta } from './movimientos.js';
import { mostrarSeccion } from './pendientes.js';
import { nombreDeMesCerrado } from '../componentes/antes-de-guardar.js';

// El cierre a medias. Se mantiene mientras navegas y, el mismo día, también si recargas o cierras la app
// (queda en el almacenamiento del navegador). Al día siguiente parte de nuevo: los saldos escritos ya no sirven
const CLAVE_CIERRE = 'sprout_cierre_en_curso';
const nuevoCierre = (periodoId) => ({
  periodoId,
  reales: {}, // cuenta → saldo real, como se escribió
  f: { cierre: null, presupuesto: null, meta: null }, // null: sin tocar, va la propuesta
  abiertos: {}, coincide: false,
});

function leerCierre() {
  try {
    const guardado = JSON.parse(localStorage.getItem(CLAVE_CIERRE));
    if (guardado?.dia !== hoy() || !guardado.cierre) return null;
    return { ...nuevoCierre(guardado.cierre.periodoId), ...guardado.cierre, coincide: false };
  } catch {
    return null;
  }
}

let enCurso = leerCierre();

function guardarCierre() {
  try {
    if (enCurso) {
      localStorage.setItem(CLAVE_CIERRE, JSON.stringify({ dia: hoy(), cierre: enCurso }));
    } else {
      localStorage.removeItem(CLAVE_CIERRE);
    }
  } catch {
    // sin almacenamiento disponible: el cierre sigue valiendo mientras la app esté abierta
  }
}

window.addEventListener('pagehide', guardarCierre);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') guardarCierre();
});

export const cierreEnCurso = () => enCurso !== null;

const linea = (texto, monto, clase) => el('p', { class: clase ? `linea-plan ${clase}` : 'linea-plan' },
  el('span', {}, texto), monto !== undefined && el('span', { class: 'monto-linea' }, monto));
const nota = (texto) => el('p', { class: 'suave nota-seccion' }, texto);
const tarjeta = (...hijos) => el('section', { class: 'tarjeta bloque-plata' }, ...hijos.flat().filter(Boolean));
const titulo = (texto) => el('h2', { class: 'titulo-grupo' }, texto);
const conSigno = (n) => (n > 0 ? `+ ${clp(n)}` : `− ${clp(-n)}`);
const claseLibre = (n) => (n < 0 ? 'monto-linea cifra-libre negativa' : 'monto-linea cifra-libre');

function cuentasVisibles(d) {
  const posicion = posicionCuenta(d);
  return [...d.cuentas].filter((c) => c.activa || saldoCuenta(d, c.id) !== 0)
    .sort((a, b) => posicion(a) - posicion(b));
}

// sub: lo que viene después de #/cierre. 'mes' (con el id del periodo) es un mes cerrado
export async function renderCierrePlan(c, [sub, id] = []) {
  let d = await cargarDatos();
  // Si el periodo vigente ya es otro (por ejemplo, se restauró un respaldo), lo que había a medias no sirve
  if (enCurso && enCurso.periodoId !== periodoActual(d).id) {
    enCurso = null;
    guardarCierre();
  }
  const hayMes = () => sub === 'mes' && mesesCerrados(d).some((p) => p.id === id);
  if (sub && !hayMes()) {
    location.replace('#/cierre');
    return;
  }
  if (enCurso) enCurso.coincide = false; // al volver a la pantalla, los saldos se confirman de nuevo

  const recargar = async () => {
    d = await cargarDatos();
    dibujar();
  };

  // foco: selector de lo que se tocó, para no perder el lugar al redibujar
  function dibujar(foco) {
    const pantalla = sub === 'mes' ? pantallaMes() : !enCurso ? entrada() : pantallaEmpezar();
    c.replaceChildren(...pantalla.flat().filter(Boolean));
    if (foco) c.querySelector(foco)?.focus({ preventScroll: true });
  }

  const botones = (...hijos) => el('div', { class: 'botones-hoja' }, ...hijos);
  const boton = (texto, alTocar, extra = {}) =>
    el('button', { type: 'button', class: 'boton secundario', onclick: alTocar, ...extra }, texto);
  const principal = (texto, alTocar, extra = {}) => boton(texto, alTocar, { class: 'boton', ...extra });

  // Una fila que se abre ahí mismo
  const abiertosDeMes = {}; // en un mes cerrado puede no haber un cierre en curso
  const plegable = (clave, texto, contenido, clase = 'fila-plegable sub') => {
    const abiertos = sub === 'mes' ? abiertosDeMes : enCurso.abiertos;
    const abierta = Boolean(abiertos[clave]);
    return [
      el('button', { type: 'button', class: clase, 'data-plegable': clave, 'aria-expanded': String(abierta),
        onclick: () => {
          abiertos[clave] = !abierta;
          dibujar(`[data-plegable="${clave}"]`);
        } }, el('span', {}, texto), chevron(abierta)),
      abierta && contenido(),
    ];
  };

  function entrada() {
    const x = cifrasPeriodo(d, hoy());
    const cerrados = mesesCerrados(d);
    return [
      el('h1', {}, 'Cierre de mes'),
      tarjeta(nota(`Cierre estimado: ${fechaCorta(x.periodo.cierre_estimado, hoy())}`)),
      principal('Empezar cierre', async () => {
        // Se puede empezar antes de la fecha estimada, pero que sea a propósito
        const faltan = x.periodo.cierre_estimado > hoy() ? x.diasQueFaltan : 0;
        if (faltan > 0 && !await confirmar(
          `${faltan === 1 ? 'Falta 1 día' : `Faltan ${faltan} días`} para el cierre estimado. ¿Cerrar igual?`, 'Cerrar igual')) return;
        enCurso = nuevoCierre(periodoActual(d).id);
        guardarCierre();
        dibujar();
        window.scrollTo(0, 0);
      }, { class: 'boton ancho' }),
      cerrados.length > 0 && el('div', { class: 'meses-cerrados' }, tarjeta(
        titulo('Meses cerrados'),
        cerrados.map((p) => fila(`#/cierre/mes/${p.id}`, conCorregido(p))))),
    ];
  }

  // ---------- Un mes cerrado ----------

  const conCorregido = (p) => [nombreDeMesCerrado(p), p.resumen.corregido && 'Corregido'].filter(Boolean).join(' · ');

  function pantallaMes() {
    const periodo = mesesCerrados(d).find((p) => p.id === id);
    const r = periodo.resumen;
    const totales = totalesDelPeriodo(d, periodo, r, r.fecha);
    const esElUltimo = mesesCerrados(d)[0].id === periodo.id;
    return [
      el('a', { href: '#/cierre', class: 'volver' }, '‹ Cierre de mes'),
      el('h1', { class: 'titulo-plata' }, conCorregido(periodo)),
      tarjeta(
        nota(`Del ${fechaCorta(periodo.fecha, r.fecha)} al ${fechaCorta(r.fecha, r.fecha)}`),
        lineasDeTotales(totales),
        gastosDelResumen(r, periodo.presupuesto),
        linea('Ahorro del mes', `${clp(r.ahorro_mes)} de ${clp(periodo.meta_ahorro)}`),
        linea('Ahorro acumulado', clp(r.ahorro_acumulado)),
        lineasDeAjustes(r)),
      esElUltimo && el('div', { class: 'salir-cierre' },
        el('button', { type: 'button', class: 'enlace', onclick: reabrir }, 'Reabrir este mes')),
    ];
  }

  async function reabrir() {
    const seguro = await confirmar('Reabrir deshace el cierre: este mes vuelve a ser el actual, con el plan que tenía, ' +
      'y se descarta el plan del mes nuevo (su presupuesto y su ahorro del mes). Lo que anotaste desde el cierre ' +
      'queda en este mes. Después puedes cerrarlo de nuevo.', 'Reabrir');
    if (!seguro) return;
    try {
      await aplicarCambios(cambiosAlReabrir(d));
    } catch (e) {
      mostrarAviso(`No se pudo reabrir: ${traducirError(e.errores?.[0] ?? e.message)}`);
      return;
    }
    enCurso = null;
    guardarCierre();
    mostrarAviso('Mes reabierto');
    location.hash = '#/cierre';
  }

  // Total gastado, ingresos y el saldo de cada cuenta al cierre
  const lineasDeTotales = (t) => [
    linea('Total gastado', clp(t.gastado)),
    linea('Ingresos', clp(t.ingresos)),
    ...cuentasVisibles(d).map((x) => linea(`Saldo · ${x.nombre}`, clp(t.saldos[x.id]))),
  ];

  // Lo que se ve igual al cerrar y al volver a un mes cerrado
  const lineasDeAjustes = (r) => r.ajustes.map((a) => linea(`Ajuste de cuadre · ${a.nombre}`, conSigno(a.monto)));

  function gastosDelResumen(r, presupuesto) {
    const exceso = r.gasto_presupuesto - presupuesto;
    return [
      linea('Gasto de presupuesto', `${clp(r.gasto_presupuesto)} de ${clp(presupuesto)}`),
      exceso > 0 && el('p', { class: 'aviso-negativo' }, `Te pasaste del presupuesto por ${clp(exceso)}.`),
      linea('Gasto libre', clp(r.gasto_libre)),
      plegable('categorias', 'Gasto por categoría', () => filas(r.categorias)),
      plegable('anotados', 'Pagos anotados', () => el('div', {},
        nota('Ya están sumados en los gastos de arriba.'), filas(r.anotados))),
    ].flat();
  }

  // ---------- Guardar con «Deshacer» ----------

  async function guardar(cambios, texto) {
    const deshacer = inverso(d, cambios);
    try {
      await aplicarCambios(cambios);
    } catch (e) {
      mostrarAviso(`No se guardó: ${traducirError(e.errores?.[0] ?? e.message)}`);
      return false;
    }
    await recargar();
    mostrarAviso(texto, async () => {
      try {
        await aplicarCambios(deshacer, { deshacer: true });
      } catch (e) {
        mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
        return;
      }
      await recargar();
    });
    return true;
  }

  // ---------- Paso 1 ----------

  function ajustar(cuenta, enLaApp, real) {
    const dif = real - enLaApp;
    abrirFormulario({
      titulo: `Ajustar ${cuenta.nombre}`,
      aceptar: 'Ajustar',
      cuerpo: () => [
        linea('En la app', clp(enLaApp)),
        linea('Real', clp(real)),
        linea('Ajuste', conSigno(dif), 'resultado'),
        nota('No es gasto ni ingreso. Hazlo si ya revisaste los movimientos y queda diferencia.'),
        nota('Si después aparece el movimiento que faltaba, regístralo con su fecha: la app te preguntará si este ajuste ya lo cubría.'),
      ],
      revisar: () => [],
      guardar: () => guardar({ guardar: [{ store: 'movimientos', obj: {
        id: crypto.randomUUID(), fecha: hoy(), tipo: 'ajuste', monto: dif, cuenta_id: cuenta.id, nota: 'Cuadre',
      } }] }, `Ajuste guardado en ${cuenta.nombre}`),
    });
  }

  // Las cuentas cuyo saldo real escrito no es el de la app
  const diferencias = () => cuentasVisibles(d).map((c) => ({ cuenta: c, enLaApp: saldoCuenta(d, c.id),
    real: parseMonto(enCurso.reales[c.id]) })).filter((x) => x.real !== null && x.real !== x.enLaApp);

  // El «Sí» de «¿Coinciden?». Con un monto mal escrito o una diferencia sin resolver no se confirma:
  // o se ajusta, o se vuelve a revisar los movimientos
  function confirmarSaldos() {
    // parseMonto da null si está en blanco y NaN si no es un entero
    const malEscrita = cuentasVisibles(d).find((c) => {
      const real = parseMonto(enCurso.reales[c.id]);
      return Number.isNaN(real) || (real !== null && !esMonto(real, -Infinity));
    });
    if (malEscrita) {
      // El mensaje ya está bajo el campo: se lleva ahí la vista y el cursor
      enCurso.abiertos.ajustar = true;
      dibujar();
      const campoMalo = c.querySelector(`input[aria-label="Saldo real de ${malEscrita.nombre}"]`);
      campoMalo.focus({ preventScroll: true });
      campoMalo.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const sinResolver = diferencias();
    if (sinResolver.length > 0) {
      abrirFormulario({
        titulo: 'No cuadra',
        aceptar: 'Ajustar diferencias',
        cuerpo: () => [
          ...sinResolver.map((x) => linea(x.cuenta.nombre, conSigno(x.real - x.enLaApp), 'aviso-negativo')),
          nota('Lo que escribiste no coincide con lo que dice la app. Revisa los movimientos, o ajusta si ya lo hiciste.'),
          nota('El ajuste deja el saldo de la app igual al real. No cuenta como gasto ni ingreso, pero sí cambia lo disponible y lo libre. Después de ajustar, confirma con «Sí».'),
        ],
        revisar: () => [],
        guardar: () => guardar({ guardar: sinResolver.map((x) => ({ store: 'movimientos', obj: {
          id: crypto.randomUUID(), fecha: hoy(), tipo: 'ajuste', monto: x.real - x.enLaApp,
          cuenta_id: x.cuenta.id, nota: 'Cuadre',
        } })) }, sinResolver.length === 1 ? `Ajuste guardado en ${sinResolver[0].cuenta.nombre}` : 'Ajustes guardados'),
      });
      return;
    }
    enCurso.coincide = true;
    dibujar('[data-coincide]');
  }

  // Para comparar cuenta por cuenta, con lo que dice el banco
  function compararCuenta(cuenta) {
    const enLaApp = saldoCuenta(d, cuenta.id);
    const resultado = el('div', { 'aria-live': 'polite' });
    const comparar = () => {
      const real = parseMonto(enCurso.reales[cuenta.id]);
      let contenido = [];
      if (real !== null && !esMonto(real, -Infinity)) {
        contenido = [el('p', { class: 'aviso-negativo' }, 'Revisa el monto: va en pesos, sin decimales.')];
      } else if (real === enLaApp) {
        contenido = [el('p', { class: 'coincide' }, '✓ Coincide')];
      } else if (real !== null) {
        contenido = [
          linea('Diferencia', conSigno(real - enLaApp), 'aviso-negativo'),
          el('a', { href: '#/movimientos', class: 'fila-seccion',
            onclick: () => filtrarPorCuenta(cuenta.id) },
          el('span', {}, 'Revisar movimientos'), chevron()),
          el('button', { type: 'button', class: 'fila-seccion', onclick: () => ajustar(cuenta, enLaApp, real) },
            el('span', {}, 'Ajustar diferencia'), chevron()),
        ];
      }
      resultado.replaceChildren(...contenido);
    };
    const escribir = () => {
      // Lo que se cambia después del «Sí» se confirma de nuevo
      if (enCurso.coincide) {
        enCurso.coincide = false;
        marcarCoincide();
      }
      comparar();
    };
    const entradaReal = inputMiles(enCurso.reales, cuenta.id, escribir);
    entradaReal.setAttribute('aria-label', `Saldo real de ${cuenta.nombre}`);
    comparar();
    return el('div', { class: 'comparar-cuenta' },
      el('h3', {}, cuenta.nombre),
      linea('En la app', clp(enLaApp)),
      el('label', { class: 'fila-saldo' }, el('span', {}, 'Real'), entradaReal),
      resultado);
  }

  // El «Sí» y el botón final, sin redibujar (para no cerrar el teclado mientras se escribe)
  function marcarCoincide() {
    const si = c.querySelector('[data-coincide]');
    si.textContent = enCurso.coincide ? '✓ Sí' : 'Sí';
    si.setAttribute('aria-pressed', String(enCurso.coincide));
    c.querySelector('[data-empezar]').disabled = !enCurso.coincide;
    c.querySelector('[data-falta-confirmar]').hidden = enCurso.coincide;
  }

  function tarjetaCuentas() {
    const cuentas = cuentasVisibles(d);
    const total = cuentas.reduce((s, x) => s + saldoCuenta(d, x.id), 0);
    return tarjeta(
      plegable('saldos', `Cuentas · ${clp(total)}`, () => el('div', { class: 'detalle-cuenta' },
        cuentas.map((x) => linea(x.nombre, clp(saldoCuenta(d, x.id))))), 'fila-seccion'),
      el('p', {}, '¿Coinciden con tus saldos reales?'),
      botones(
        boton('Ajustar', () => {
          enCurso.abiertos.ajustar = !enCurso.abiertos.ajustar;
          dibujar('[data-ajustar]');
        }, { 'data-ajustar': '', 'aria-expanded': String(Boolean(enCurso.abiertos.ajustar)) }),
        boton(enCurso.coincide ? '✓ Sí' : 'Sí', confirmarSaldos,
          { 'data-coincide': '', 'aria-pressed': String(enCurso.coincide) })),
      enCurso.abiertos.ajustar && cuentas.map(compararCuenta));
  }

  // Una fila que lleva a otra pantalla
  const fila = (href, texto, alTocar = () => {}) => el('a', { href, class: 'fila-seccion', onclick: alTocar },
    el('span', {}, texto), chevron());

  // ---------- Empezar el mes ----------

  function filas(lista) {
    return lista.length === 0 ? nota('Nada.')
      : el('div', { class: 'detalle-cuenta' }, lista.map((x) => linea(x.nombre, clp(x.monto))));
  }

  // Una cosa por venir: lleva a marcarla, y desde ahí se edita o se quita
  function filaQueViene(p, tipo, hoyF) {
    const fecha = !p.vence ? 'Sin fecha' : `${p.vence < hoyF ? 'Atrasado · ' : ''}${fechaCorta(p.vence, hoyF)}`;
    return el('li', {}, el('a', { href: `#/registrar/resolver/${p.id}`, class: 'fila-pendiente-nueva' },
      el('span', { class: 'texto-opcion' }, el('span', {}, p.nombre),
        el('span', { class: 'suave' }, [tipo, fecha, p.repetido && 'Varios meses'].filter(Boolean).join(' · '))),
      el('span', { class: 'monto-linea' }, clp(p.monto)),
      chevron()));
  }

  // Un grupo (lo tuyo o una persona): cerrado dice solo cuánto
  function grupo(clave, nombre, resumen, contenido) {
    const abierta = Boolean(enCurso.abiertos[clave]);
    return [
      el('button', { type: 'button', class: 'fila-plegable fila-viene', 'data-plegable': clave,
        'aria-expanded': String(abierta), onclick: () => {
          enCurso.abiertos[clave] = !abierta;
          dibujar(`[data-plegable="${clave}"]`);
        } },
      el('span', {}, nombre),
      el('span', { class: 'resumen-viene' }, resumen.map(([texto, monto]) => el('span', {},
        el('span', { class: 'suave' }, `${texto} `), el('span', { class: 'monto-linea' }, clp(monto))))),
      chevron(abierta)),
      abierta && contenido(),
    ];
  }

  function queViene(hoyF, hasta) {
    const viene = loQueViene(d, hoyF, hasta);
    const total = (xs) => xs.reduce((s, x) => s + x.monto, 0);
    const lista = (porPagar, porRecibir, antes) => el('ul', { class: 'lista-pendientes lista-viene' }, ...[
      antes,
      ...porPagar.map((p) => filaQueViene(p, 'Por pagar', hoyF)),
      ...porRecibir.map((p) => filaQueViene(p, 'Por recibir', hoyF)),
    ].filter(Boolean));

    const { porPagar, porRecibir } = viene.mio;
    const mio = (porPagar.length > 0 || porRecibir.length > 0) && grupo('viene-mio', 'Mío', [
      porPagar.length > 0 && ['por pagar', total(porPagar)],
      porRecibir.length > 0 && ['por recibir', total(porRecibir)],
    ].filter(Boolean), () => lista(porPagar, porRecibir));

    const personas = viene.personas.map((p) => {
      const soloRecibir = p.saldo === 0 && p.porPagar.length === 0;
      const resumen = p.total < 0 ? ['le debo', -p.total]
        : p.total === 0 ? ['a mano', 0] : [soloRecibir ? 'por recibir' : 'para pedirle', p.total];
      const saldo = p.saldo !== 0 && el('li', {}, el('a', { href: `#/personas/${p.id}`, class: 'fila-pendiente-nueva' },
        el('span', { class: 'texto-opcion' }, el('span', {}, p.saldo > 0 ? 'Ya te debe' : 'A su favor')),
        el('span', { class: 'monto-linea' }, clp(Math.abs(p.saldo))),
        chevron()));
      return grupo(`viene-${p.id}`, p.nombre, [resumen], () => lista(p.porPagar, p.porRecibir, saldo));
    });

    return [
      !mio && personas.length === 0 && nota('Nada anotado hasta el próximo cierre.'),
      mio,
      personas,
    ].flat(2).filter(Boolean);
  }

  // El mes que termina, plegado
  function mesPasado(hoyF) {
    const r = resumenPeriodo(d, hoyF);
    const x = cifrasPeriodo(d, hoyF);
    const totales = totalesDelPeriodo(d, x.periodo, r, hoyF);
    return tarjeta(plegable('resumen', 'Cómo te fue', () => el('div', {},
      nota(`Desde el ${fechaCorta(x.periodo.fecha, hoyF)} hasta hoy`),
      linea('Total gastado', clp(totales.gastado)),
      linea('Ingresos', clp(totales.ingresos)),
      linea('Ahorro del mes', `${clp(r.ahorro_mes)} de ${clp(x.meta)}`),
      linea('Ahorro acumulado', clp(r.ahorro_acumulado)),
      lineasDeAjustes(r),
      gastosDelResumen(r, x.presupuesto).filter(Boolean)), 'fila-seccion'));
  }

  // Lo que no es plata por venir: clases, traspasos, trámites y notas
  function quedoPendiente(hoyF) {
    const pendiente = loPendiente(d, hoyF);
    const cuantos = pendiente.porHacer.length + pendiente.notas.length;
    return tarjeta(plegable('quedan', `Quedó pendiente (${cuantos})`, () => el('div', {},
      cuantos === 0 ? nota('Nada por hacer.') : el('div', { class: 'detalle-cuenta' }, [
        ...pendiente.porHacer.map((p) => linea(p.nombre, p.tipo === 'traspaso' ? clp(faltaPlanificado(d, p)) : undefined)),
        ...pendiente.notas.map((m) => linea(m.pendiente)),
      ]),
      fila('#/pendientes', 'Ir a Por hacer', () => mostrarSeccion('porHacer')),
      fila('#/clases', 'Revisar clases'),
      nota('Se puede empezar igual: sigue pendiente en el mes nuevo.')), 'fila-seccion'));
  }

  function pantallaEmpezar() {
    const hoyF = hoy();
    const x = cifrasPeriodo(d, hoyF);
    const anterior = resumenPeriodo(d, hoyF);
    const inicial = formaDelPlan(d, enCurso.f, hoyF);
    const escrito = { presupuesto: conPuntos(inicial.presupuesto), meta: conPuntos(inicial.meta) };
    const zonaAhorro = el('div', { class: 'puede-ahorrar', 'aria-live': 'polite' });
    const notaPresupuesto = el('div', { class: 'bajo-campo' });
    const zonaSugerencia = el('div', {});
    const zonaViene = el('div', {});
    const zonaAlAprobar = el('div', { 'aria-live': 'polite' });
    const errores = el('div', { class: 'errores', role: 'alert' });
    let campoMeta;

    const actualizar = () => {
      errores.replaceChildren();
      const forma = formaDelPlan(d, enCurso.f, hoyF);
      // Sin tocar, el ahorro del mes sigue a la sugerencia, que depende de la fecha de cierre
      if (enCurso.f.meta === null) {
        escrito.meta = conPuntos(forma.meta);
        campoMeta.value = escrito.meta;
      }
      const previsto = planPrevisto(d, forma, hoyF);
      const incluye = forma.cierre > hoyF
        ? anotadosHasta(d, forma.cierre).filter((p) => p.enPresupuesto).reduce((s, p) => s + p.monto, 0) : 0;

      const puede = previsto ? puedeAhorrar(previsto) : null;
      zonaAhorro.replaceChildren(...[
        el('p', { class: 'etiqueta' }, 'Puedes ahorrar hasta'),
        el('p', { class: 'cifra-ahorrar' }, previsto ? clp(Math.max(puede, 0)) : '—'),
        previsto && puede < 0 && el('p', { class: 'aviso-negativo' },
          `Con este presupuesto faltan ${clp(-puede)}, aun contando lo que llega.`),
        linea('Libre estimado', previsto
          ? el('span', { class: claseLibre(previsto.libreEstimado) }, clp(previsto.libreEstimado)) : '—'),
        nota('Contando lo que falta llegar'),
      ].filter(Boolean));

      notaPresupuesto.replaceChildren(...[
        nota(incluye > 0 ? `Sí o sí. Incluye ${clp(incluye)} anotado` : 'Lo que gastarás sí o sí'),
        nota(`Gastado del presupuesto este mes: ${clp(anterior.gasto_presupuesto)}`),
        previsto && previsto.traspasado > previsto.presupuesto && el('p', { class: 'aviso-negativo' },
          `El presupuesto no cubre lo anotado: ${clp(previsto.traspasado - previsto.presupuesto)} salen de lo libre.`),
      ].filter(Boolean));
      zonaSugerencia.replaceChildren(...(forma.sugerencia === null ? [] : [el('div', { class: 'sugerencia' },
        el('span', {}, `Para llegar a tu meta en la fecha: ${clp(forma.sugerencia)}`),
        parseMonto(forma.meta) !== forma.sugerencia && el('button', { type: 'button', class: 'boton secundario',
          onclick: () => {
            enCurso.f.meta = null; // vuelve a la propuesta, que es la sugerencia
            actualizar();
          } }, 'Usar'))]));

      // Lo que viene se cuenta hasta la fecha elegida; con una que no sirve, hasta la del plan de ahora
      zonaViene.replaceChildren(...queViene(hoyF, forma.cierre > hoyF ? forma.cierre : x.horizonte));

      zonaAlAprobar.replaceChildren(...[
        linea('Libre al aprobar', previsto
          ? el('span', { class: claseLibre(previsto.libre) }, clp(previsto.libre)) : '—'),
        previsto && previsto.libre < 0 && el('p', { class: 'aviso-negativo' },
          'Mientras sea negativo, lo que no cubra el presupuesto recibirá “no”.'),
      ].filter(Boolean));
    };

    const cambiarCierre = (e) => {
      enCurso.f.cierre = e.target.value;
      actualizar();
    };
    const fecha = el('input', { type: 'date', value: inicial.cierre, oninput: cambiarCierre, onchange: cambiarCierre });
    const alEscribir = (clave) => () => {
      enCurso.f[clave] = escrito[clave];
      actualizar();
    };
    const campoPresupuesto = inputMiles(escrito, 'presupuesto', alEscribir('presupuesto'));
    campoMeta = inputMiles(escrito, 'meta', alEscribir('meta'));
    actualizar();

    const empezar = principal('Empezar el mes', () => cerrar(empezar, errores),
      { class: 'boton ancho', 'data-empezar': '', disabled: !enCurso.coincide });

    return [
      el('h1', { class: 'titulo-plata' }, 'Empezar el mes'),
      tarjeta(
        zonaAhorro,
        campo('Ahorro del mes', campoMeta),
        el('div', { class: 'bajo-campo' }, nota(`Último ahorro neto: ${clp(anterior.ahorro_mes)}`)),
        zonaSugerencia,
        campo('Presupuesto', campoPresupuesto),
        notaPresupuesto,
        campo('Próximo cierre', fecha)),
      x.porApartar > 0 && el('div', { class: 'tarjeta aviso-apartar', role: 'status' },
        el('p', {}, `Te falta apartar ${clp(x.porApartar)} del mes que termina. Si empiezas sin hacerlo, esa plata deja de estar reservada.`),
        botones(el('span', {}), boton('Apartar', () => formAhorro(d, hoy(), { retirar: false }, recargar)))),
      tarjeta(
        titulo('Lo que viene'),
        zonaViene,
        el('a', { href: '#/registrar/porvenir', class: 'enlace enlace-agregar', 'aria-label': 'Agregar a Por venir' }, '+ Agregar')),
      tarjetaCuentas(),
      mesPasado(hoyF),
      quedoPendiente(hoyF),
      zonaAlAprobar,
      errores,
      el('p', { class: 'suave nota-seccion', 'data-falta-confirmar': '', hidden: enCurso.coincide },
        'Para empezar, confirma los saldos con «Sí».'),
      empezar,
      el('div', { class: 'salir-cierre' }, el('button', { type: 'button', class: 'enlace', onclick: () => {
        enCurso = null;
        guardarCierre();
        dibujar();
        mostrarAviso('Saliste del cierre. Lo que ajustaste o resolviste queda guardado.');
      } }, 'Salir del cierre')),
    ];
  }

  // ---------- Cerrar ----------

  async function cerrar(control, errores) {
    control.disabled = true;
    const hoyF = hoy();
    const datos = await cargarDatos();
    const forma = formaDelPlan(datos, enCurso.f, hoyF);
    const fallas = revisarPlanNuevo(forma, hoyF);
    if (fallas.length > 0) {
      control.disabled = false;
      mostrarErrores(errores, fallas);
      return;
    }
    const { cambios, inverso: volver } = cambiosAlCerrar(datos, forma, hoyF);
    try {
      await aplicarCambios(cambios);
    } catch (e) {
      control.disabled = false;
      mostrarAviso(`No se guardó: ${traducirError(e.errores?.[0] ?? e.message)}`);
      return;
    }
    // Si se deshace, vuelve la pantalla con el plan tal como se veía
    const antes = { ...enCurso, f: { cierre: forma.cierre, presupuesto: forma.presupuesto, meta: forma.meta } };
    enCurso = null;
    guardarCierre();
    dejarAvisoPendiente(`Mes cerrado. Próximo cierre: ${fechaCorta(forma.cierre, hoyF)}`, async () => {
      try {
        await aplicarCambios(volver, { deshacer: true });
      } catch (e) {
        mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
        return;
      }
      enCurso = antes;
      location.hash = '#/cierre';
    });
    location.hash = '#/plan';
  }

  dibujar();
}
