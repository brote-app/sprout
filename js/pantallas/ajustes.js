import { chevron } from '../ui.js';
import {
  el, clp, hoy, parseMonto, esMonto, campo, inputTexto, selector, mostrarErrores, confirmar, dejarAvisoPendiente, mostrarAviso, traducirError,
} from '../ui.js';
import { cargarDatos, aplicarCambios, guardar, eliminar } from '../db.js';
import { saldoCuenta, MES_INICIO } from '../calc.js';
import { NOMBRE_TIPO_GASTO, MAS_USADAS } from '../componentes/categorias.js';
import { exportarConAviso, botonRestaurar, pantallaRestaurado, fechaHora } from '../respaldo.js';
import {
  conexionDe, hayConexion, crearCodigo, guardarConexion, quitarConexion, probarConexion, intentar, urlValida,
  textoEstado, textoScript, MOTIVOS,
} from '../respaldo-drive.js';
import { PERSONAJES, PERSONAJE_INICIAL, ALTERNA, dibujo } from '../personajes.js';
import { inputMiles } from './primer-uso.js';

// La categoría Regalos la usan los cumpleaños (se busca por nombre): no se renombra ni se desactiva
const PROTEGIDA = (cat) => cat.nombre === 'Regalos' && cat.aplica_a === 'gasto';

const hoyEfectivo = () => (hoy() < `${MES_INICIO}-01` ? `${MES_INICIO}-01` : hoy());
const config = (d, clave) => d.config.find((c) => c.clave === clave)?.valor;
const porcentajeGuardado = (d) => Number(config(d, 'porcentaje_poco_margen') ?? 20);

// Un entero de 0 a 100, con o sin «%»; null si no sirve
export function leerPorcentaje(texto) {
  const t = texto.trim().replace(/\s*%$/, '');
  return /^\d{1,3}$/.test(t) && Number(t) <= 100 ? Number(t) : null;
}

// ---------- Piezas comunes ----------

function encabezado(titulo, volverA = '#/ajustes', textoVolver = '‹ Volver') {
  return [el('a', { href: volverA, class: 'volver' }, textoVolver), el('h1', {}, titulo)];
}

function casilla(obj, clave, texto, attrs = {}) {
  return el('label', { class: 'check' },
    el('input', { type: 'checkbox', checked: obj[clave], ...attrs,
      onchange: (e) => { obj[clave] = e.target.checked; } }),
    texto);
}

function filaEnlace(href, titulo, detalle, derecha) {
  return el('a', { href, class: 'fila-mov' },
    el('span', { class: 'texto-mov' }, el('span', {}, titulo), detalle && el('span', { class: 'suave detalle' }, detalle)),
    derecha && el('span', { class: 'monto-mov' }, derecha === '›' ? chevron() : derecha));
}

// Botones Guardar / Eliminar al final de un formulario.
// alGuardar devuelve una lista de errores (o nada si guardó bien).
function botones(zona, alGuardar, alEliminar, volverA) {
  const ejecutar = async (boton, accion) => {
    boton.disabled = true;
    try {
      const errores = await accion();
      if (errores?.length) {
        mostrarErrores(zona, errores);
        boton.disabled = false;
        return;
      }
      location.hash = volverA;
    } catch (e) {
      boton.disabled = false;
      mostrarErrores(zona, e.errores ?? [e.message]);
    }
  };
  const bGuardar = el('button', { type: 'button', class: 'boton ancho',
    onclick: () => ejecutar(bGuardar, alGuardar) }, 'Guardar');
  const bEliminar = alEliminar && el('button', { type: 'button', class: 'boton secundario ancho peligro',
    onclick: async () => { if (await confirmar('¿Eliminar?', 'Eliminar')) ejecutar(bEliminar, alEliminar); } }, 'Eliminar');
  // Sin botón de eliminar no se devuelve nada en su lugar: replaceChildren escribiría «null»
  return [zona, bGuardar, bEliminar].filter(Boolean);
}

// Elimina algo sin uso y deja el aviso con «Deshacer», que lo devuelve tal como estaba
async function eliminarConDeshacer(store, obj) {
  await eliminar(store, obj.id);
  dejarAvisoPendiente(`Eliminado: ${obj.nombre}`, async () => {
    try {
      await aplicarCambios({ guardar: [{ store, obj }] }, { deshacer: true });
      window.dispatchEvent(new Event('hashchange'));
    } catch (e) {
      mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
    }
  });
}

// ---------- Uso (para saber si algo se puede eliminar) ----------

const cuentaEnUso = (d, id) =>
  d.movimientos.some((m) => m.cuenta_id === id || m.cuenta_destino_id === id) ||
  d.fijos.some((f) => f.cuenta_id === id) ||
  d.planificados.some((p) => p.cuenta_id === id || p.cuenta_destino_id === id) ||
  d.categorias.some((x) => x.cuenta_id === id) ||
  d.config.some((c) => c.valor === id);

const categoriaEnUso = (d, id) =>
  d.movimientos.some((m) => m.categoria_id === id) ||
  d.fijos.some((f) => f.categoria_id === id) ||
  d.planificados.some((p) => p.categoria_id === id);

// ---------- Menú ----------

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// La versión instalada: sale del nombre de la caché del modo sin señal (PREFIJO y VERSION de sw.js).
// Sin service worker (por ejemplo en tu computador) no hay versión que mostrar
const PREFIJO_CACHE = 'sprout-app-';
async function versionDeLaApp() {
  try {
    const nombres = (await caches.keys()).filter((n) => n.startsWith(PREFIJO_CACHE)).sort();
    return nombres.length > 0 ? nombres[nombres.length - 1].slice(PREFIJO_CACHE.length) : null;
  } catch {
    return null;
  }
}

function menu(c, d) {
  const activas = d.cuentas.filter((x) => x.activa);
  const billetera = d.cuentas.find((x) => x.id === config(d, 'billetera_id'));
  const actual = config(d, 'personaje') ?? PERSONAJE_INICIAL;
  const nombrePersonaje = actual === ALTERNA ? 'Se alterna sola' : PERSONAJES.find((p) => p.id === actual)?.nombre;

  const grupos = [
    ['Tus datos', [
      ['#/ajustes/cuentas', 'Cuentas', [plural(activas.length, 'cuenta', 'cuentas'), billetera && `billetera ${billetera.nombre}`].filter(Boolean).join(' · ')],
      ['#/ajustes/categorias', 'Categorías', plural(d.categorias.filter((x) => x.activa).length, 'categoría', 'categorías')],
    ]],
    // El presupuesto y el ahorro se editan en Mi plata; los meses cerrados se ven en Cierre de mes
    ['Avisos', [['#/ajustes/margen', 'Poco margen', `${porcentajeGuardado(d)} %`]]],
    ['Cuidar los datos', [
      ['#/ajustes/respaldo', 'Respaldo', 'Google Drive, exportar o restaurar tus datos'],
      ['#/ajustes/cuadre', 'Cuadre', 'Corregir un saldo'],
    ]],
    ['A tu gusto', [
      ['#/ajustes/personaje', 'Personaje', nombrePersonaje],
    ]],
  ];

  const version = el('p', { class: 'suave version-app' }, 'Versión…');
  c.replaceChildren(
    el('h1', {}, 'Ajustes'),
    ...grupos.flatMap(([titulo, filas]) => [
      el('p', { class: 'titulo-bloque' }, titulo),
      el('div', { class: 'lista' }, filas.map(([href, nombre, detalle]) => filaEnlace(href, nombre, detalle, '›'))),
    ]),
    version,
  );
  versionDeLaApp().then((v) => { version.textContent = v ? `Versión ${v}` : 'Versión: no disponible aquí'; });
}

// ---------- Cuentas ----------

function listaCuentas(c, d) {
  const conf = { billetera: config(d, 'billetera_id'), ingresos: config(d, 'cuenta_ingresos_id') };
  const activas = d.cuentas.filter((x) => x.activa).map((x) => [x.id, x.nombre]);
  const zona = el('div', { class: 'errores', role: 'alert' });

  const guardarConfig = async () => {
    if (conf.billetera === conf.ingresos) {
      mostrarErrores(zona, ['La billetera y la cuenta de ingresos tienen que ser distintas']);
      return;
    }
    try {
      await aplicarCambios({ guardar: [
        { store: 'config', obj: { clave: 'billetera_id', valor: conf.billetera } },
        { store: 'config', obj: { clave: 'cuenta_ingresos_id', valor: conf.ingresos } },
      ] });
      zona.replaceChildren(el('p', { class: 'suave' }, 'Guardado ✓'));
    } catch (e) {
      mostrarErrores(zona, e.errores ?? [e.message]);
    }
  };

  c.replaceChildren(
    ...encabezado('Cuentas'),
    el('div', { class: 'lista' }, d.cuentas.map((x) => filaEnlace(`#/ajustes/cuentas/${x.id}`, x.nombre,
      [x.tipo === 'efectivo' ? 'Efectivo' : 'Débito', !x.activa && 'desactivada'].filter(Boolean).join(' · '),
      clp(saldoCuenta(d, x.id))))),
    el('a', { href: '#/ajustes/cuentas/nueva', class: 'boton secundario ancho-enlace' }, '+ Agregar cuenta'),
    el('div', { class: 'tarjeta separada' },
      campo('Billetera (la del día a día)', selector(conf, 'billetera', activas, guardarConfig)),
      campo('Cuenta de ingresos', selector(conf, 'ingresos', activas, guardarConfig)),
      zona,
    ),
  );
}

function formCuenta(c, d, id) {
  const cuenta = id ? d.cuentas.find((x) => x.id === id) : null;
  const f = {
    nombre: cuenta?.nombre ?? '',
    tipo: cuenta?.tipo ?? 'debito',
    saldo: cuenta ? String(cuenta.saldo_inicial) : '',
    activa: cuenta?.activa ?? true,
  };
  const enConfig = cuenta && d.config.some((x) => x.valor === cuenta.id);
  const zona = el('div', { class: 'errores', role: 'alert' });

  const alGuardar = async () => {
    const e = [];
    const nombre = f.nombre.trim();
    if (!nombre) e.push('Falta el nombre');
    else if (d.cuentas.some((x) => x.id !== id && x.nombre.toLowerCase() === nombre.toLowerCase())) e.push('Ya hay una cuenta con ese nombre');
    const saldo = parseMonto(f.saldo);
    if (!esMonto(saldo, -Infinity)) e.push('Falta el saldo inicial (puede ser 0)');
    if (enConfig && !f.activa) e.push('Es la billetera o la cuenta de ingresos: cambia eso antes de desactivarla');
    if (e.length) return e;
    await guardar('cuentas', { id, nombre, tipo: f.tipo, saldo_inicial: saldo, activa: f.activa });
  };
  const alEliminar = cuenta && !cuentaEnUso(d, id) ? () => eliminarConDeshacer('cuentas', cuenta) : null;

  c.replaceChildren(
    ...encabezado(cuenta ? cuenta.nombre : 'Agregar cuenta', '#/ajustes/cuentas'),
    el('div', { class: 'tarjeta' },
      campo('Nombre', inputTexto(f, 'nombre')),
      campo('Tipo', selector(f, 'tipo', [['debito', 'Débito'], ['efectivo', 'Efectivo']])),
      campo('Saldo inicial', inputMiles(f, 'saldo')),
      el('p', { class: 'suave' }, 'Para corregir el saldo de hoy, usa Cuadre.'),
      cuenta && casilla(f, 'activa', 'Activa'),
      cuenta && !alEliminar && el('p', { class: 'suave' }, 'Ya tiene movimientos: puedes desactivarla.'),
    ),
    ...botones(zona, alGuardar, alEliminar, '#/ajustes/cuentas'),
  );
}

// ---------- Categorías ----------

function listaCategorias(c, d) {
  const grupos = [
    ['Gastos · Presupuesto', (x) => x.aplica_a === 'gasto' && x.tipo_default === 'cotidiano'],
    ['Gastos · Libre', (x) => x.aplica_a === 'gasto' && x.tipo_default === 'fuera'],
    ['Ingresos', (x) => x.aplica_a === 'ingreso'],
  ];
  const persona = (pid) => d.personas.find((p) => p.id === pid)?.nombre;
  const cuentaHabitual = (cat) => d.cuentas.find((x) => x.id === (cat.cuenta_id ?? config(d, 'billetera_id')))?.nombre;

  c.replaceChildren(
    ...encabezado('Categorías'),
    el('div', { class: 'lista' }, filaEnlace('#/ajustes/categorias/primeras', 'Las que se ven primero',
      nombresALaVista(d) || 'Las más usadas', '›')),
    ...grupos.map(([titulo, filtro]) => {
      const cats = d.categorias.filter(filtro);
      if (cats.length === 0) return null;
      return el('section', {},
        el('p', { class: 'titulo-grupo' }, titulo),
        el('div', { class: 'lista' }, cats.map((cat) => {
          const p = el('span', { class: 'punto' });
          p.style.backgroundColor = cat.color;
          const detalle = [
            cat.aplica_a === 'gasto' && cuentaHabitual(cat),
            cat.reembolsable_default && `para ${persona(cat.persona_reembolso_default)}`,
            !cat.activa && 'desactivada',
          ].filter(Boolean).join(' · ');
          return el('a', { href: `#/ajustes/categorias/${cat.id}`, class: 'fila-mov' }, p,
            el('span', { class: 'texto-mov' }, el('span', {}, cat.nombre), detalle && el('span', { class: 'suave detalle' }, detalle)),
            el('span', { class: 'monto-mov suave' }, chevron()));
        })));
    }).filter(Boolean),
    el('a', { href: '#/ajustes/categorias/nueva', class: 'boton secundario ancho-enlace' }, '+ Agregar categoría'),
  );
}

// Las elegidas para verse primero en Registrar e Inicio
const aLaVista = (d) => d.categorias.filter((x) => x.activa && x.aplica_a === 'gasto' && x.a_la_vista === true);
const nombresALaVista = (d) => aLaVista(d).map((x) => x.nombre).sort((a, b) => a.localeCompare(b, 'es')).join(', ');

function categoriasPrimeras(c, d) {
  const gastos = d.categorias.filter((x) => x.activa && x.aplica_a === 'gasto')
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const elegidas = new Set(aLaVista(d).map((x) => x.id));
  const zona = el('div', { class: 'errores', role: 'alert' });
  const cuenta = el('p', { class: 'suave', 'aria-live': 'polite' });
  const casillas = new Map();

  // Con el máximo elegido, las demás esperan a que se suelte una
  const actualizar = () => {
    cuenta.textContent = `${elegidas.size} de ${MAS_USADAS}`;
    for (const [id, casillaCat] of casillas) casillaCat.disabled = elegidas.size >= MAS_USADAS && !elegidas.has(id);
  };
  const filas = gastos.map((cat) => {
    const casillaCat = el('input', { type: 'checkbox', checked: elegidas.has(cat.id), onchange: (e) => {
      if (e.target.checked) elegidas.add(cat.id);
      else elegidas.delete(cat.id);
      actualizar();
    } });
    casillas.set(cat.id, casillaCat);
    return el('label', { class: 'check' }, casillaCat, cat.nombre);
  });
  actualizar();

  const alGuardar = async () => {
    const cambian = d.categorias.filter((x) => x.aplica_a === 'gasto' && (x.a_la_vista === true) !== elegidas.has(x.id));
    if (cambian.length === 0) return;
    await aplicarCambios({ guardar: cambian.map((x) => ({ store: 'categorias', obj: { ...x, a_la_vista: elegidas.has(x.id) } })) });
  };

  c.replaceChildren(
    ...encabezado('Las que se ven primero', '#/ajustes/categorias'),
    el('p', { class: 'suave' }, `Elige hasta ${MAS_USADAS} para Registrar e Inicio. Si eliges menos, se completan con las más usadas.`),
    el('div', { class: 'tarjeta' }, cuenta, ...filas),
    ...botones(zona, alGuardar, null, '#/ajustes/categorias'),
  );
}

function formCategoria(c, d, id) {
  const cat = id ? d.categorias.find((x) => x.id === id) : null;
  const protegida = cat && PROTEGIDA(cat);
  const deClases = cat?.de_clases === true; // se renombra, pero no se desactiva ni se elimina
  const f = {
    nombre: cat?.nombre ?? '',
    color: cat?.color ?? '#90a4ae',
    aplica_a: cat?.aplica_a ?? 'gasto',
    tipo: cat?.tipo_default ?? 'fuera', // una categoría nueva parte como Libre
    cuenta: cat?.cuenta_id ?? config(d, 'billetera_id') ?? '', // y con la billetera
    para: cat?.reembolsable_default ? cat.persona_reembolso_default : '',
    activa: cat?.activa ?? true,
  };
  const zona = el('div', { class: 'errores', role: 'alert' });
  const personas = d.personas.map((p) => [p.id, p.nombre]);

  const alGuardar = async () => {
    const e = [];
    const nombre = f.nombre.trim();
    if (!nombre) e.push('Falta el nombre');
    else if (d.categorias.some((x) => x.id !== id && x.aplica_a === f.aplica_a && x.nombre.toLowerCase() === nombre.toLowerCase()))
      e.push('Ya hay una categoría con ese nombre');
    if (e.length) return e;
    const obj = { id, nombre, color: f.color, activa: f.activa, aplica_a: f.aplica_a };
    if (f.aplica_a === 'gasto') {
      obj.tipo_default = f.tipo;
      obj.reembolsable_default = Boolean(f.para);
      if (f.para) obj.persona_reembolso_default = f.para;
      if (f.cuenta) obj.cuenta_id = f.cuenta;
      if (typeof cat?.a_la_vista === 'boolean') obj.a_la_vista = cat.a_la_vista;
    }
    if (deClases) obj.de_clases = true;
    await guardar('categorias', obj);
  };
  const alEliminar = cat && !protegida && !deClases && !categoriaEnUso(d, id) ? () => eliminarConDeshacer('categorias', cat) : null;

  function dibujar() {
    const color = el('input', { type: 'color', value: f.color, class: 'input-color',
      oninput: (e) => { f.color = e.target.value; } });
    c.replaceChildren(...[
      ...encabezado(cat ? cat.nombre : 'Agregar categoría', '#/ajustes/categorias'),
      el('div', { class: 'tarjeta' },
        campo('Nombre', inputTexto(f, 'nombre', { disabled: protegida })),
        protegida && el('p', { class: 'suave' }, 'La usan los regalos de cumpleaños.'),
        campo('Color', color),
        // Una categoría ya usada no cambia entre gasto e ingreso: rompería sus movimientos
        !cat && campo('Es de', selector(f, 'aplica_a', [['gasto', 'Gastos'], ['ingreso', 'Ingresos']], dibujar)),
        f.aplica_a === 'gasto' && campo('Va en', selector(f, 'tipo',
          Object.entries(NOMBRE_TIPO_GASTO).map(([k, v]) => [k, v]))),
        f.aplica_a === 'gasto' && el('p', { class: 'suave' }, `Presupuesto: sale del presupuesto del mes. Libre: sale de lo libre.${cat ? ' Los gastos que ya anotaste no cambian.' : ''}`),
        f.aplica_a === 'gasto' && campo('Cuenta habitual', selector(f, 'cuenta',
          d.cuentas.filter((x) => x.activa || x.id === f.cuenta).map((x) => [x.id, x.nombre]))),
                f.aplica_a === 'gasto' && campo('Para quién, por defecto',
          selector(f, 'para', [['', 'Yo'], ...personas])),
                cat && !protegida && !deClases && casilla(f, 'activa', 'Activa'),
        deClases && el('p', { class: 'suave' }, 'La usan los ingresos por clases: puedes renombrarla, no quitarla.'),
        cat && !protegida && !deClases && !alEliminar && el('p', { class: 'suave' }, 'Ya se usó: puedes desactivarla.'),
      ),
      ...botones(zona, alGuardar, alEliminar, '#/ajustes/categorias'),
    ].filter(Boolean));
  }
  dibujar();
}

// ---------- Poco margen ----------

function pocoMargen(c, d) {
  const f = { porcentaje: String(porcentajeGuardado(d)) };
  const zona = el('div', { class: 'errores', role: 'alert' });
  const alGuardar = async () => {
    const porcentaje = leerPorcentaje(f.porcentaje);
    if (porcentaje === null) return ['Escribe un número entero entre 0 y 100'];
    await aplicarCambios({ guardar: [
      { store: 'config', obj: { clave: 'porcentaje_poco_margen', valor: String(porcentaje) } },
    ] });
  };

  c.replaceChildren(...[
    ...encabezado('Poco margen'),
    el('div', { class: 'tarjeta' },
      campo('Porcentaje (%)', inputTexto(f, 'porcentaje', { inputmode: 'numeric' })),
      el('p', { class: 'suave' }, 'Se avisa cuando, después de una compra, quedaría poco dinero libre. ' +
        '«Poco» es menos de este porcentaje del monto libre más alto del plan actual. Con 0 %, no hay aviso.')),
    ...botones(zona, alGuardar, null, '#/ajustes'),
  ].filter(Boolean));
}

// ---------- Cuadre ----------

function cuadre(c, d) {
  const fecha = hoyEfectivo();
  const cuentas = d.cuentas.filter((x) => x.activa);
  const reales = Object.fromEntries(cuentas.map((x) => [x.id, '']));
  const zona = el('div', { class: 'errores', role: 'alert' });

  function diferencias() {
    return cuentas.map((x) => {
      const real = parseMonto(reales[x.id]);
      return { cuenta: x, calculado: saldoCuenta(d, x.id), real, dif: esMonto(real, -Infinity) ? real - saldoCuenta(d, x.id) : null };
    });
  }

  // Al escribir un saldo solo cambia el texto de su diferencia, en un lugar que ya existe: si la pantalla se
  // volviera a dibujar o se moviera al salir del campo, el primer toque en «Guardar cuadre» se perdería
  function textoDeDiferencia(dif) {
    if (dif === null) return { texto: '\u00a0', clase: 'suave' };
    return dif === 0 ? { texto: 'Cuadra ✓', clase: 'suave' }
      : { texto: `Diferencia: ${dif > 0 ? '+' : ''}${clp(dif)}`, clase: 'negativo' };
  }

  function dibujar() {
    const filas = diferencias().map(({ cuenta, calculado }) => {
      const resultado = el('p', { 'aria-live': 'polite', class: 'resultado-cuadre' });
      const pintar = () => {
        const { texto, clase } = textoDeDiferencia(diferencias().find((x) => x.cuenta.id === cuenta.id).dif);
        resultado.textContent = texto;
        resultado.className = `resultado-cuadre ${clase}`;
      };
      pintar();
      return el('div', { class: 'tarjeta' },
        el('p', { class: 'etiqueta' }, cuenta.nombre),
        el('p', {}, `En Sprout: ${clp(calculado)}`),
        campo('Saldo real', inputTexto(reales, cuenta.id, { inputmode: 'numeric', placeholder: 'Igual', onchange: pintar })),
        resultado);
    });

    const boton = el('button', { type: 'button', class: 'boton ancho boton-principal', onclick: async () => {
      const todas = diferencias();
      const malEscrita = todas.find((x) => x.dif === null && parseMonto(reales[x.cuenta.id]) !== null);
      if (malEscrita) {
        mostrarErrores(zona, [`Revisa el saldo real de ${malEscrita.cuenta.nombre}: va en pesos, sin decimales.`]);
        return;
      }
      const ajustes = todas.filter((x) => x.dif);
      const sinEscribir = todas.filter((x) => x.dif === null);
      // Sin nada que ajustar, en vez de pedir cada saldo se pregunta si lo que dice Sprout es lo real
      if (ajustes.length === 0 && sinEscribir.length > 0) {
        const coinciden = await confirmar(`Sprout dice: ${sinEscribir.map((x) => `${x.cuenta.nombre} ${clp(x.calculado)}`).join(', ')}. ` +
          '¿Coincide con tus saldos reales?', 'Sí, coincide');
        if (!coinciden) return;
      }
      boton.disabled = true;
      try {
        await aplicarCambios({ guardar: [
          ...ajustes.map(({ cuenta, dif }) => ({ store: 'movimientos', obj: {
            fecha, tipo: 'ajuste', monto: dif, cuenta_id: cuenta.id, nota: 'Cuadre',
          } })),
          { store: 'config', obj: { clave: 'ultimo_cuadre', valor: hoy() } },
        ] });
        resultado(await cargarDatos(), ajustes);
      } catch (e) {
        boton.disabled = false;
        mostrarErrores(zona, e.errores ?? [e.message]);
      }
    } }, 'Guardar cuadre');

    // El botón flota sobre la barra de abajo, para que el «+» no lo tape
    c.replaceChildren(el('div', { class: 'cuadre' },
      ...encabezado('Cuadre'),
      el('p', { class: 'suave' }, 'Escribe el saldo real donde no coincida. Si todo coincide, toca Guardar cuadre y lo confirmas.'),
      ...filas,
      el('div', { class: 'accion-principal' }, zona, boton),
    ));
  }
  // Tras guardar se queda aquí, diciendo cómo quedó cada cuenta
  function resultado(datos, ajustes) {
    const ajustado = new Map(ajustes.map((x) => [x.cuenta.id, x.dif]));
    c.replaceChildren(el('div', { class: 'cuadre' },
      ...encabezado('Cuadre guardado'),
      el('p', { class: 'suave' }, ajustes.length === 0 ? 'Todo coincide: no se ajustó nada.' : 'Esto quedó:'),
      ...cuentas.map((x) => el('div', { class: 'tarjeta' },
        el('p', { class: 'etiqueta' }, x.nombre),
        el('p', {}, `En Sprout: ${clp(saldoCuenta(datos, x.id))}`),
        el('p', { class: 'suave' }, ajustado.has(x.id) ? `Ajustado ${ajustado.get(x.id) > 0 ? '+' : ''}${clp(ajustado.get(x.id))}` : 'Cuadra ✓'))),
      el('div', { class: 'accion-principal' }, el('a', { class: 'boton ancho boton-principal', href: '#/inicio' }, 'Listo'))));
  }
  dibujar();
}

// ---------- Personaje ----------

// El dibujo viene de nuestros propios archivos (js/personajes/), nunca de lo que escribes
async function personaje(c, d) {
  const zona = el('div', { class: 'errores', role: 'alert' });
  const svgs = Object.fromEntries(await Promise.all(
    PERSONAJES.map(async (p) => [p.id, await dibujo(p.id, 3, 1)])));

  const elegir = async (valor) => {
    try {
      await aplicarCambios({ guardar: [{ store: 'config', obj: { clave: 'personaje', valor } }] });
      d.config = [...d.config.filter((x) => x.clave !== 'personaje'), { clave: 'personaje', valor }];
      dibujar();
    } catch (e) {
      mostrarErrores(zona, e.errores ?? [e.message]);
    }
  };

  function dibujar() {
    const actual = config(d, 'personaje') ?? PERSONAJE_INICIAL;
    c.replaceChildren(
      ...encabezado('Personaje'),
      el('p', { class: 'suave' }, 'La flor que se ve en Inicio.'),
      el('div', { class: 'grilla-personajes' }, PERSONAJES.map((p) => {
        const caja = el('div', { class: 'personaje-mini' });
        caja.innerHTML = svgs[p.id];
        return el('button', {
          type: 'button', 'aria-pressed': String(actual === p.id),
          class: actual === p.id ? 'opcion-personaje activa' : 'opcion-personaje',
          onclick: () => elegir(p.id),
        }, caja, el('span', { class: 'nombre-personaje' }, p.nombre), el('span', { class: 'suave detalle' }, p.rasgo));
      })),
      el('button', {
        type: 'button', 'aria-pressed': String(actual === ALTERNA),
        class: actual === ALTERNA ? 'opcion-personaje opcion-alterna activa' : 'opcion-personaje opcion-alterna',
        onclick: () => elegir(ALTERNA),
      }, el('span', { class: 'nombre-personaje' }, 'Se alterna sola'), el('span', { class: 'suave detalle' }, 'Una flor distinta con cada cierre')),
      zona,
    );
  }
  dibujar();
}

// ---------- Respaldo ----------

// Respaldo automático en Google Drive: conectar, ver cómo va, enviar ahora o desconectar
function seccionDrive(c, d) {
  const conexion = conexionDe(d);
  const rehacer = () => renderAjustes(c, ['respaldo']);
  const zona = el('div', { class: 'errores', role: 'status' });
  const titulo = el('h2', { class: 'titulo-grupo' }, 'Respaldo automático en Google Drive');
  const razon = (r) => `${MOTIVOS[r.motivo] ?? r.motivo}${r.detalle ? ` (${r.detalle})` : ''}`;

  const copiar = async (texto, caja) => {
    try {
      await navigator.clipboard.writeText(texto);
      zona.replaceChildren(el('p', { class: 'suave' }, 'Copiado.'));
    } catch {
      caja.focus();
      caja.select();
      zona.replaceChildren(el('p', { class: 'suave' }, 'No pude copiar solo: el texto quedó seleccionado, cópialo con el menú del teléfono.'));
    }
  };

  if (hayConexion(conexion)) {
    const estado = el('p', {}, textoEstado());
    const bEnviar = el('button', { type: 'button', class: 'boton ancho', onclick: async () => {
      bEnviar.disabled = true;
      zona.replaceChildren(el('p', { class: 'suave' }, 'Enviando…'));
      const r = await intentar();
      estado.textContent = textoEstado();
      if (r === null) zona.replaceChildren(el('p', { class: 'suave' }, 'Ya hay un envío en curso.'));
      else if (r.ok) zona.replaceChildren(el('p', { class: 'suave' }, 'Listo: quedó en tu Drive.'));
      else mostrarErrores(zona, [razon(r)]);
      bEnviar.disabled = false;
    } }, 'Enviar ahora');
    const bQuitar = el('button', { type: 'button', class: 'boton secundario ancho', onclick: async () => {
      if (!(await confirmar('¿Desconectar Drive? Lo que ya está en tu Drive se queda ahí, pero dejan de enviarse copias nuevas.', 'Desconectar'))) return;
      await quitarConexion();
      rehacer();
    } }, 'Desconectar Drive');
    return [
      el('div', { class: 'tarjeta' }, titulo, estado,
        el('p', { class: 'suave' }, 'Cada cambio que guardas se envía solo, unos segundos después. Queda en la carpeta «Sprout respaldos» de tu Drive: sprout-ultimo.json y un archivo por día.')),
      bEnviar, bQuitar, zona,
    ];
  }

  if (!conexion.codigo) {
    return [
      el('div', { class: 'tarjeta' }, titulo,
        el('p', {}, 'Todavía no está conectado. Cada cambio que guardes se enviaría solo a una carpeta de tu Google Drive.')),
      el('button', { type: 'button', class: 'boton ancho', onclick: async () => {
        await guardarConexion({ codigo: crearCodigo() });
        rehacer();
      } }, 'Crear código y script'),
      zona,
    ];
  }

  const script = textoScript(conexion.codigo);
  const caja = el('textarea', { class: 'caja-script', readonly: true, rows: 7, spellcheck: false, 'aria-label': 'Script para Google',
    onfocus: (e) => e.target.select() }, script);
  const f = { url: '' };
  const bProbar = el('button', { type: 'button', class: 'boton ancho', onclick: async () => {
    const url = f.url.trim();
    if (!urlValida(url)) {
      mostrarErrores(zona, ['La dirección tiene que empezar con https://script.google.com/ y terminar en /exec.']);
      return;
    }
    bProbar.disabled = true;
    zona.replaceChildren(el('p', { class: 'suave' }, 'Probando…'));
    const prueba = await probarConexion({ conexion: { url, codigo: conexion.codigo } });
    if (!prueba.ok) {
      mostrarErrores(zona, [razon(prueba)]);
      bProbar.disabled = false;
      return;
    }
    await guardarConexion({ url });
    const envio = await intentar(); // si ya hay datos, el primer respaldo sale ahora
    if (envio && !envio.ok && envio.motivo !== 'vacia') {
      mostrarErrores(zona, [`Quedó conectado, pero el primer envío falló: ${razon(envio)}`]);
      bProbar.disabled = false;
      return;
    }
    rehacer();
  } }, 'Guardar y probar');
  return [
    el('div', { class: 'tarjeta' }, titulo,
      el('p', {}, 'Hazlo una sola vez, en un computador y con tu cuenta de Google:'),
      el('ol', { class: 'pasos' },
        el('li', {}, 'Copia el script de abajo. Si estás en el celular, envíatelo por correo o mensaje y sigue desde el computador.'),
        el('li', {}, 'Entra a script.google.com y crea un proyecto nuevo. Borra lo que haya, pega el script y guarda.'),
        el('li', {}, 'Implementar › Nueva implementación › tipo «Aplicación web». En «Ejecutar como» deja tu cuenta y en «Quién tiene acceso» elige «Cualquier persona»: la dirección queda abierta, pero sin el código del script nadie puede guardar nada en tu carpeta, así que no lo compartas. Implementa y acepta los permisos de Drive (si Google dice que la app no está verificada: Configuración avanzada › Ir a tu proyecto).'),
        el('li', {}, 'Copia la URL de la aplicación web (termina en /exec) y pégala aquí abajo.')),
      caja),
    el('button', { type: 'button', class: 'boton secundario ancho', onclick: () => copiar(script, caja) }, 'Copiar script'),
    el('div', { class: 'tarjeta' },
      campo('URL de la aplicación web', inputTexto(f, 'url', { placeholder: 'https://script.google.com/macros/s/…/exec',
        inputmode: 'url', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: false }))),
    bProbar,
    zona,
  ];
}

function respaldo(c, d) {
  const textoUltimo = (m) => (m ? `Último respaldo: ${fechaHora(m)}` : 'Todavía no has exportado un respaldo.');
  const ultimo = el('p', {}, textoUltimo(config(d, 'ultimo_respaldo')));
  const zona = el('div', { class: 'errores', role: 'status' });
  const bExportar = el('button', { type: 'button', class: 'boton ancho', onclick: async () => {
    bExportar.disabled = true;
    const fecha = await exportarConAviso(zona);
    if (fecha) ultimo.textContent = textoUltimo(fecha);
    bExportar.disabled = false;
  } }, 'Exportar');

  c.replaceChildren(
    ...encabezado('Respaldo'),
    el('div', { class: 'seccion-drive' }, ...seccionDrive(c, d)),
    el('div', { class: 'tarjeta' },
      el('h2', { class: 'titulo-grupo' }, 'Copia en un archivo'),
      ultimo,
      el('p', { class: 'suave' }, 'El archivo guarda todos tus datos y ajustes, sin clave.')),
    bExportar,
    ...botonRestaurar('Restaurar', 'boton secundario ancho', zona, (fecha) => pantallaRestaurado(c, fecha)),
    zona,
  );
}

// ---------- Pantalla ----------

// params: [] menú · [sección] lista · [sección, id | 'nueva' | 'nuevo'] formulario
export async function renderAjustes(c, params = []) {
  const d = await cargarDatos();
  const [seccion, id] = params;
  const nuevo = id === 'nueva' || id === 'nuevo';
  const vistas = {
    cuentas: () => (id ? formCuenta(c, d, nuevo ? null : id) : listaCuentas(c, d)),
    categorias: () => (id === 'primeras' ? categoriasPrimeras(c, d) : id ? formCategoria(c, d, nuevo ? null : id) : listaCategorias(c, d)),
    margen: () => pocoMargen(c, d),
    cuadre: () => cuadre(c, d),
    personaje: () => personaje(c, d),
    respaldo: () => respaldo(c, d),
  };
  await (vistas[seccion] ?? (() => menu(c, d)))();
}
