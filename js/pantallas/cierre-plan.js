import { chevron } from '../ui.js';
// Cierre de mes con un plan aprobado, en cuatro pasos: comparar saldos, resolver, resumen y plan, y confirmar.
// Lo que se ajusta o resuelve se guarda al momento; solo «Cerrar mes» cierra el periodo y aprueba el plan nuevo
import {
  el, clp, hoy, parseMonto, esMonto, campo, mostrarErrores, mostrarAviso, dejarAvisoPendiente, traducirError,
  preguntar, confirmar,
} from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';
import { cifrasPeriodo, periodoActual, saldoCuenta, faltaPlanificado, posicionCuenta } from '../calc.js';
import { inverso, quitarPorVenir } from '../porvenir.js';
import {
  resumenPeriodo, formaDelPlan, revisarPlanNuevo, planPrevisto, anotadosHasta, cambiosAlCerrar,
  ingresosSinLlegar, cambiarFechaEsperada, loPendiente, mesesCerrados, totalesDelPeriodo, cambiosAlReabrir,
} from '../cierre-plan.js';
import { inputMiles, conPuntos, abrirFormulario, fechaCorta } from './primer-uso.js';
import { formAhorro } from './mi-plata.js';
import { filtrarPorCuenta } from './movimientos.js';
import { mostrarSeccion } from './pendientes.js';
import { nombreDeMesCerrado } from '../componentes/antes-de-guardar.js';

const TITULOS = ['Comparar saldos', 'Resolver', 'Resumen y plan', 'Confirmar'];

// El cierre a medias. Se mantiene mientras navegas y, el mismo día, también si recargas o cierras la app
// (queda en el almacenamiento del navegador). Al día siguiente parte de nuevo: los saldos escritos ya no sirven
const CLAVE_CIERRE = 'sprout_cierre_en_curso';
const nuevoCierre = (periodoId) => ({
  periodoId, paso: 1,
  reales: {}, // cuenta → saldo real, como se escribió
  f: { cierre: null, presupuesto: null, meta: null }, // null: sin tocar, va la propuesta
  abiertos: {}, mantenidos: new Set(), coincide: false,
});

function leerCierre() {
  try {
    const guardado = JSON.parse(localStorage.getItem(CLAVE_CIERRE));
    if (guardado?.dia !== hoy() || !guardado.cierre) return null;
    return { ...nuevoCierre(guardado.cierre.periodoId), ...guardado.cierre, mantenidos: new Set(guardado.cierre.mantenidos),
      coincide: false };
  } catch {
    return null;
  }
}

let enCurso = leerCierre();

function guardarCierre() {
  try {
    if (enCurso) {
      localStorage.setItem(CLAVE_CIERRE, JSON.stringify({ dia: hoy(), cierre: { ...enCurso, mantenidos: [...enCurso.mantenidos] } }));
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

// El paso en que quedó (null si no hay un cierre empezado)
export const cierreEnCurso = () => enCurso?.paso ?? null;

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

// sub: lo que viene después de #/cierre. 'ingresos' es la pantalla de los ingresos sin llegar, parte del
// paso 2; 'mes' (con el id del periodo) es un mes cerrado
export async function renderCierrePlan(c, [sub, id] = []) {
  let d = await cargarDatos();
  // Si el periodo vigente ya es otro (por ejemplo, se restauró un respaldo), lo que había a medias no sirve
  if (enCurso && enCurso.periodoId !== periodoActual(d).id) {
    enCurso = null;
    guardarCierre();
  }
  // Fuera del paso 2 (o tras recargar la app), la de los ingresos vuelve a la del cierre
  const hayMes = () => sub === 'mes' && mesesCerrados(d).some((p) => p.id === id);
  if (sub && !hayMes() && !(sub === 'ingresos' && enCurso?.paso === 2)) {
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
    const pantalla = sub === 'mes' ? pantallaMes() : !enCurso ? entrada() : sub ? pantallaIngresos() : pantallaPaso();
    c.replaceChildren(...pantalla.flat().filter(Boolean));
    if (foco) c.querySelector(foco)?.focus({ preventScroll: true });
  }

  const irA = (paso) => {
    enCurso.paso = paso;
    enCurso.coincide = false;
    dibujar();
    window.scrollTo(0, 0);
  };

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
        irA(1);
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

  function pantallaPaso() {
    const pasos = [pasoSaldos, pasoResolver, pasoPlan, pasoConfirmar];
    return [
      el('p', { class: 'etiqueta' }, `Paso ${enCurso.paso} de 4`),
      el('h1', { class: 'titulo-plata' }, TITULOS[enCurso.paso - 1]),
      ...pasos[enCurso.paso - 1](),
      el('div', { class: 'salir-cierre' }, el('button', { type: 'button', class: 'enlace', onclick: () => {
        enCurso = null;
        guardarCierre();
        dibujar();
        mostrarAviso('Saliste del cierre. Lo que ajustaste o resolviste queda guardado.');
      } }, 'Salir del cierre')),
    ];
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

  // Con un monto mal escrito no se avanza. Uno en blanco no se compara: antes de seguir se pregunta,
  // mostrando lo que dice la app
  function continuarDesdeSaldos() {
    // parseMonto da null si está en blanco y NaN si no es un entero
    const malEscrita = cuentasVisibles(d).find((c) => {
      const real = parseMonto(enCurso.reales[c.id]);
      return Number.isNaN(real) || (real !== null && !esMonto(real, -Infinity));
    });
    if (malEscrita) {
      // El mensaje ya está bajo el campo: se lleva ahí la vista y el cursor
      const campoMalo = document.querySelector(`#app input[aria-label="Saldo real de ${malEscrita.nombre}"]`);
      campoMalo.focus({ preventScroll: true });
      campoMalo.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    // Con una diferencia sin resolver no se avanza: o se ajusta, o se vuelve a revisar los movimientos
    const diferencias = cuentasVisibles(d).map((c) => ({ cuenta: c, enLaApp: saldoCuenta(d, c.id),
      real: parseMonto(enCurso.reales[c.id]) })).filter((x) => x.real !== null && x.real !== x.enLaApp);
    if (diferencias.length > 0) {
      abrirFormulario({
        titulo: 'No cuadra',
        aceptar: 'Ajustar diferencias',
        cuerpo: () => [
          ...diferencias.map((x) => linea(x.cuenta.nombre, conSigno(x.real - x.enLaApp), 'aviso-negativo')),
          nota('Lo que escribiste no coincide con lo que dice la app. Revisa los movimientos, o ajusta si ya lo hiciste.'),
          nota('El ajuste deja el saldo de la app igual al real. No cuenta como gasto ni ingreso, pero sí cambia lo disponible y lo libre. Después de ajustar, vuelves a Continuar.'),
        ],
        revisar: () => [],
        guardar: () => guardar({ guardar: diferencias.map((x) => ({ store: 'movimientos', obj: {
          id: crypto.randomUUID(), fecha: hoy(), tipo: 'ajuste', monto: x.real - x.enLaApp,
          cuenta_id: x.cuenta.id, nota: 'Cuadre',
        } })) }, diferencias.length === 1 ? `Ajuste guardado en ${diferencias[0].cuenta.nombre}` : 'Ajustes guardados'),
      });
      return;
    }
    const enBlanco = cuentasVisibles(d).filter((c) => parseMonto(enCurso.reales[c.id]) === null);
    if (enBlanco.length === 0) {
      irA(2);
      return;
    }
    abrirFormulario({
      titulo: '¿Coinciden con tus saldos reales?',
      aceptar: 'Sí, coinciden',
      cuerpo: () => [
        nota('Dejaste en blanco:'),
        ...enBlanco.map((c) => linea(c.nombre, clp(saldoCuenta(d, c.id)))),
      ],
      revisar: () => [],
      guardar: () => irA(2),
    });
  }

  function pasoSaldos() {
    const bloque = (cuenta) => {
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
      const entradaReal = inputMiles(enCurso.reales, cuenta.id, comparar);
      entradaReal.setAttribute('aria-label', `Saldo real de ${cuenta.nombre}`);
      comparar();
      return tarjeta(
        titulo(cuenta.nombre),
        linea('En la app', clp(enLaApp)),
        el('label', { class: 'fila-saldo' }, el('span', {}, 'Real'), entradaReal),
        resultado);
    };
    return [
      ...cuentasVisibles(d).map(bloque),
      botones(el('span', {}), principal('Continuar', continuarDesdeSaldos)),
    ];
  }

  // ---------- Paso 2 ----------

  async function borrar(p) {
    let alcance = {};
    if (p.cada_mes) {
      const valor = await preguntar('Se repite cada mes. ¿Qué borras?', [
        { valor: 'esta', texto: 'Solo esta vez' },
        { valor: 'todas', texto: 'Esta y las siguientes' },
      ]);
      if (!valor) return;
      alcance = { soloEstaVez: valor === 'esta' };
    }
    await guardar(quitarPorVenir(p, alcance), `Quitado: ${p.nombre}`);
  }

  function mantener(p) {
    const f = { vence: p.vence ?? '' };
    const cambia = () => f.vence !== (p.vence ?? '');
    abrirFormulario({
      titulo: `Mantener «${p.nombre}»`,
      aceptar: 'Mantener',
      cuerpo: () => {
        const cambiar = (e) => { f.vence = e.target.value; };
        return [
          campo('Fecha en que lo esperas (opcional)',
            el('input', { type: 'date', value: f.vence, oninput: cambiar, onchange: cambiar })),
          nota(p.cada_mes ? 'Si cambias o borras la fecha, vale solo para esta vez: la repetición sigue.'
            : 'Puedes dejarla, cambiarla o borrarla.'),
        ];
      },
      revisar: () => (cambia() && f.vence && f.vence < hoy() ? ['La fecha nueva no puede ser anterior a hoy.'] : []),
      guardar: () => {
        enCurso.mantenidos.add(p.id);
        if (cambia()) guardar(cambiarFechaEsperada(d, p, f.vence), `Fecha cambiada: ${p.nombre}`);
        else dibujar();
      },
    });
  }

  // Todas las filas del paso 2 llevan a otra pantalla
  const fila = (href, texto, alTocar = () => {}) => el('a', { href, class: 'fila-seccion', onclick: alTocar },
    el('span', {}, texto), chevron());

  function pasoResolver() {
    const hoyF = hoy();
    const pendiente = loPendiente(d, hoyF);
    const sinLlegar = ingresosSinLlegar(d, hoyF);
    // Los ingresos se cuentan solo en «Ingresos sin llegar»
    const porPagar = pendiente.porVenir.filter((p) => p.tipo === 'gasto');
    // Lo mismo que cuenta la sección en Pendientes
    const porHacer = pendiente.porHacer.length + pendiente.notas.length +
      (cifrasPeriodo(d, hoyF).porApartar > 0 ? 1 : 0);
    const aPendientes = (seccion, texto) => fila('#/pendientes', texto, () => mostrarSeccion(seccion));
    return [
      tarjeta(
        fila('#/clases', 'Revisar clases'),
        aPendientes('personas', `Con personas (${pendiente.personas.length})`),
        aPendientes('porVenir', `Por pagar (${porPagar.length})`),
        aPendientes('porHacer', `Por hacer (${porHacer})`),
        fila('#/cierre/ingresos', `Ingresos sin llegar (${sinLlegar.length})`)),
      botones(boton('Atrás', () => irA(1)), principal('Continuar', () => irA(3))),
    ];
  }

  function pantallaIngresos() {
    const hoyF = hoy();
    const sinLlegar = ingresosSinLlegar(d, hoyF);
    const ingreso = (p) => {
      const fecha = !p.vence ? 'Sin fecha'
        : `${p.vence < hoyF ? 'Atrasado · ' : ''}${fechaCorta(p.vence, hoyF)}`;
      return el('li', { class: 'ingreso-sin-llegar' },
        linea(p.nombre, clp(faltaPlanificado(d, p))),
        nota([fecha, p.cada_mes && 'Cada mes', enCurso.mantenidos.has(p.id) && 'Se mantiene ✓']
          .filter(Boolean).join(' · ')),
        botones(
          boton('Borrar', () => borrar(p), { 'aria-label': `Borrar ${p.nombre}` }),
          boton('Mantener', () => mantener(p), { 'aria-label': `Mantener ${p.nombre}` })));
    };
    return [
      el('a', { href: '#/cierre', class: 'volver' }, '‹ Resolver'),
      el('h1', { class: 'titulo-plata' }, 'Ingresos sin llegar'),
      el('section', { class: 'tarjeta bloque-plata lista-ingresos' }, ...(sinLlegar.length === 0
        ? [nota('Ninguno.')]
        : [nota('Revisa cada uno: si ya llegó, regístralo desde Pendientes, en «Por venir».'),
          el('ul', { class: 'lista-pendientes' }, sinLlegar.map(ingreso))])),
    ];
  }

  // ---------- Paso 3 ----------

  function filas(lista) {
    return lista.length === 0 ? nota('Nada.')
      : el('div', { class: 'detalle-cuenta' }, lista.map((x) => linea(x.nombre, clp(x.monto))));
  }

  function mesPasado(hoyF) {
    const r = resumenPeriodo(d, hoyF);
    const x = cifrasPeriodo(d, hoyF);
    return tarjeta(
      titulo('Mes pasado'),
      lineasDeTotales(totalesDelPeriodo(d, x.periodo, r, hoyF)),
      linea('Ahorro del mes', `${clp(r.ahorro_mes)} de ${clp(x.meta)}`),
      x.porApartar > 0 && el('div', { class: 'aviso-apartar', role: 'status' },
        el('p', {}, `Te falta apartar ${clp(x.porApartar)}. Si cierras sin hacerlo, esa plata deja de estar reservada.`),
        botones(el('span', {}), boton('Apartar', () => formAhorro(d, hoy(), { retirar: false }, recargar)))),
      linea('Ahorro acumulado', clp(r.ahorro_acumulado)),
      lineasDeAjustes(r),
      plegable('resumen', 'Ver resto del resumen', () => el('div', {},
        nota(`Desde el ${fechaCorta(x.periodo.fecha, hoyF)} hasta hoy`),
        gastosDelResumen(r, x.presupuesto).filter(Boolean))),
    );
  }

  function mesNuevo(hoyF) {
    const anterior = resumenPeriodo(d, hoyF);
    const inicial = formaDelPlan(d, enCurso.f, hoyF);
    const escrito = { presupuesto: conPuntos(inicial.presupuesto), meta: conPuntos(inicial.meta) };
    const notaPresupuesto = el('div', { class: 'bajo-campo' });
    const zonaSugerencia = el('div', {});
    const zonaLibres = el('div', { class: 'vista-previa', 'aria-live': 'polite' });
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
      const cifra = (texto, clave) => linea(texto,
        previsto ? el('span', { class: claseLibre(previsto[clave]) }, clp(previsto[clave])) : '—');
      zonaLibres.replaceChildren(...[
        cifra('Libre al aprobar', 'libre'),
        previsto && previsto.libre < 0 && el('p', { class: 'aviso-negativo' },
          'Mientras sea negativo, lo que no cubra el presupuesto recibirá “no”.'),
        cifra('Libre estimado', 'libreEstimado'),
        nota('El estimado suma lo por recibir'),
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

    const continuar = () => {
      const forma = formaDelPlan(d, enCurso.f, hoy());
      const fallas = revisarPlanNuevo(forma, hoy());
      if (fallas.length > 0) {
        mostrarErrores(errores, fallas);
        return;
      }
      // Desde aquí el plan queda como se ve
      enCurso.f = { cierre: forma.cierre, presupuesto: forma.presupuesto, meta: forma.meta };
      irA(4);
    };

    return [
      tarjeta(
        titulo('Mes nuevo'),
        campo('Próximo cierre', fecha),
        campo('Presupuesto', campoPresupuesto),
        notaPresupuesto,
        campo('Ahorro del mes', campoMeta),
        el('div', { class: 'bajo-campo' }, nota(`Último ahorro neto: ${clp(anterior.ahorro_mes)}`)),
        zonaSugerencia,
        zonaLibres),
      errores,
      botones(boton('Atrás', () => irA(2)), principal('Continuar', continuar)),
    ];
  }

  function pasoPlan() {
    const hoyF = hoy();
    return [mesPasado(hoyF), ...mesNuevo(hoyF)];
  }

  // ---------- Paso 4 ----------

  async function cerrar(control) {
    control.disabled = true;
    const hoyF = hoy();
    const datos = await cargarDatos();
    // Si cambió el día, la fecha elegida puede haber dejado de servir
    if (revisarPlanNuevo(enCurso.f, hoyF).length > 0) {
      irA(3);
      mostrarAviso('Revisa el próximo cierre: tiene que ser posterior a hoy.');
      return;
    }
    const { cambios, inverso: volver } = cambiosAlCerrar(datos, enCurso.f, hoyF);
    try {
      await aplicarCambios(cambios);
    } catch (e) {
      control.disabled = false;
      mostrarAviso(`No se guardó: ${traducirError(e.errores?.[0] ?? e.message)}`);
      return;
    }
    const antes = enCurso;
    enCurso = null;
    guardarCierre();
    dejarAvisoPendiente(`Mes cerrado. Próximo cierre: ${fechaCorta(antes.f.cierre, hoyF)}`, async () => {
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

  function pasoConfirmar() {
    const hoyF = hoy();
    const pendiente = loPendiente(d, hoyF);
    const cuantos = pendiente.porVenir.length + pendiente.personas.length + pendiente.porHacer.length +
      pendiente.notas.length;
    const detalle = () => {
      if (cuantos === 0) return nota('Nada queda pendiente.');
      const filasPendientes = [
        ...pendiente.porVenir.map((p) => linea(`${p.tipo === 'gasto' ? 'Por pagar' : 'Por recibir'} · ${p.nombre}`,
          clp(faltaPlanificado(d, p)))),
        ...pendiente.personas.map((p) => linea(`${p.saldo > 0 ? 'Me debe' : 'Le debo'} · ${p.nombre}`,
          clp(Math.abs(p.saldo)))),
        ...pendiente.porHacer.map((p) => linea(`Por hacer · ${p.nombre}`,
          p.tipo === 'traspaso' ? clp(faltaPlanificado(d, p)) : undefined)),
        ...pendiente.notas.map((m) => linea(`Por hacer · ${m.pendiente}`)),
      ];
      return el('div', {}, el('div', { class: 'detalle-cuenta' }, filasPendientes),
        nota('Se puede cerrar igual: siguen pendientes en el mes nuevo.'));
    };

    const cerrarMes = principal('Cerrar mes', () => cerrar(cerrarMes), { disabled: !enCurso.coincide });
    return [
      tarjeta(plegable('quedan', `Queda pendiente (${cuantos})`, detalle, 'fila-seccion')),
      tarjeta(
        titulo('Saldos en la app'),
        cuentasVisibles(d).map((x) => linea(x.nombre, clp(saldoCuenta(d, x.id)))),
        el('p', {}, '¿Siguen coincidiendo?'),
        !enCurso.coincide && nota('Para poder cerrar, confirma con «Sí» que siguen coincidiendo.'),
        botones(
          boton('Revisar', () => {
            enCurso.reales = {}; // se escriben de nuevo: pudo moverse plata desde la primera comparación
            irA(1);
          }),
          boton(enCurso.coincide ? '✓ Sí' : 'Sí', () => {
            enCurso.coincide = true;
            dibujar('[data-coincide]');
          }, { 'data-coincide': '', 'aria-pressed': String(enCurso.coincide) }))),
      botones(boton('Atrás', () => irA(3)), cerrarMes),
    ];
  }

  dibujar();
}
