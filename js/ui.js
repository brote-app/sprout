// Herramientas compartidas por todas las pantallas

// Crea un elemento HTML.
//   el('p', { class: 'suave' }, 'Hola')
//   el('button', { onclick: () => ... }, 'Guardar')
// Los textos se insertan siempre como texto, nunca como HTML:
// así nada de lo que escribas (una nota, un nombre) se puede interpretar como código.
export function el(tag, attrs = {}, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat(Infinity)) { // acepta listas anidadas
    if (h === undefined || h === null || h === false) continue;
    e.append(h instanceof Node ? h : String(h));
  }
  return e;
}

// Pesos chilenos: 280000 → "$280.000"; los negativos, con el menos delante: "−$295.000"
const formatoCLP = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
  maximumFractionDigits: 0,
});
// «Ocultar montos»: con el interruptor encendido, todo monto se ve como puntos. Queda guardado en el navegador.
// En las pruebas (tests.html) nunca se oculta
const CLAVE_MONTOS = 'sprout_ocultar_montos';
let montosOcultos = (() => {
  try {
    return !location.pathname.endsWith('/tests.html') && localStorage.getItem(CLAVE_MONTOS) === '1';
  } catch {
    return false;
  }
})();

// alCambiar: cómo volver a dibujar la pantalla. Sin él, se recarga la ruta (una pantalla que guarda estado
// que se pierde al recargar, como la compra de Mi plata, tiene que dibujarse a sí misma)
export function botonMontos(alCambiar = null) {
  return el('button', { type: 'button', class: 'enlace enlace-montos', onclick: () => {
    montosOcultos = !montosOcultos;
    try {
      if (montosOcultos) localStorage.setItem(CLAVE_MONTOS, '1');
      else localStorage.removeItem(CLAVE_MONTOS);
    } catch {
      // sin almacenamiento: vale mientras la app esté abierta
    }
    if (alCambiar) alCambiar();
    else window.dispatchEvent(new Event('hashchange'));
  } }, montosOcultos ? 'Mostrar montos' : 'Ocultar montos');
}

export function clp(n) {
  if (montosOcultos) return '$ •••';
  const texto = formatoCLP.format(Math.abs(n));
  return n < 0 && /[1-9]/.test(texto) ? `−${texto}` : texto; // el cero nunca lleva signo
}

// Fecha de hoy como texto AAAA-MM-DD, según la hora del celular (no UTC)
export function hoy() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

// ---------- Formularios ----------

// Lee un monto escrito por la persona: "150.000", "$ 150000" → 150000.
// El punto solo separa miles: "12.99" no es un monto (antes se leía como 1.299 sin avisar).
// Devuelve null si está vacío y NaN si no es un entero válido.
export function parseMonto(texto) {
  const limpio = String(texto ?? '').replace(/[\s$]/g, '');
  if (limpio === '') return null;
  if (/^-?\d+$/.test(limpio)) return Number(limpio);
  return /^-?\d{1,3}(\.\d{3})+$/.test(limpio) ? Number(limpio.replace(/\./g, '')) : NaN;
}

// true si v es un entero >= min (sirve para revisar lo que devuelve parseMonto)
export const esMonto = (v, min = 0) => v !== null && Number.isInteger(v) && v >= min;

// El monto más grande que se acepta al anotar (menos de mil millones de pesos)
export const MONTO_MAXIMO = 999_999_999;

export const TEXTO_MONTO_INVALIDO = 'No se entiende el monto. Va en pesos, solo con números y sin decimales: el punto separa miles (150.000).';

// Qué decirle a la persona de un monto leído con parseMonto, o null si sirve.
// min: el menor valor aceptado; faltante: el texto cuando está en blanco
export function errorDeMonto(monto, min = 1, faltante = 'Falta el monto') {
  if (monto === null) return faltante;
  if (!Number.isInteger(monto)) return TEXTO_MONTO_INVALIDO;
  if (monto > MONTO_MAXIMO) return `El monto es demasiado grande (máximo ${clp(MONTO_MAXIMO)}).`;
  if (monto < min) return min === 1 ? 'El monto tiene que ser mayor que 0.' : 'El monto no puede ser negativo.';
  return null;
}

// Campo con etiqueta arriba
export function campo(etiqueta, control) {
  return el('label', { class: 'campo' }, el('span', { class: 'etiqueta' }, etiqueta), control);
}

// Los controles escriben directo en obj[clave] mientras la persona escribe
export function inputTexto(obj, clave, attrs = {}) {
  return el('input', {
    type: 'text',
    value: obj[clave] ?? '',
    oninput: (e) => { obj[clave] = e.target.value; },
    ...attrs,
  });
}

// opciones: [[valor, texto], ...]. alCambiar: se llama después de actualizar obj[clave]
export function selector(obj, clave, opciones, alCambiar) {
  return el('select', {
    onchange: (e) => {
      obj[clave] = e.target.value;
      if (alCambiar) alCambiar();
    },
  }, opciones.map(([valor, texto]) =>
    el('option', { value: valor, selected: String(obj[clave]) === String(valor) }, texto)
  ));
}

// ---------- Errores en simple ----------

// Los errores de validación (db.js / validar.js) vienen con nombres internos:
//   "planificados «Claude»: estado: los pagos ya completan el estimado, tiene que quedar hecho"
// Aquí se pasan a una frase para la persona; el texto original queda en la consola.
const NOMBRE_STORE = {
  config: 'Ajuste', cuentas: 'Cuenta', categorias: 'Categoría', personas: 'Persona',
  movimientos: 'Movimiento', planificados: 'Planificado', fijos: 'Se repite', parametros: 'Presupuesto y ahorro',
  ahorro: 'Ahorro', cierres: 'Cierre', escenarios: 'Escenario', items_escenario: 'Ítem',
  clases: 'Clase', tarifas_clase: 'Precio de clase', cobros_clase: 'Cobro de clases', periodos: 'Periodo',
};

const NOMBRE_CAMPO = {
  fecha: 'la fecha', monto: 'el monto', tipo: 'el tipo', nota: 'la nota', nombre: 'el nombre', color: 'el color',
  mes: 'el mes', desde: 'el mes de inicio', valor: 'el valor', clave: 'el ajuste', activa: 'el estado activa', activo: 'el estado activo',
  cuenta_id: 'la cuenta', cuenta_destino_id: 'la cuenta de destino', categoria_id: 'la categoría',
  persona_id: 'la persona', planificado_id: 'el planificado', fijo_id: 'lo que se repite', persona_reembolso_id: 'la persona del reembolso',
  pagado_por_persona_id: 'quien pagó', tipo_gasto: 'el tipo de gasto', tipo_default: 'el tipo de gasto',
  reembolsable: 'el reembolso', reembolsable_default: 'el reembolso', persona_reembolso_default: 'la persona del reembolso',
  division: 'el reparto', direccion: 'la dirección del pago', pendiente: 'el pendiente', pendiente_hecho: 'el pendiente hecho',
  saldo_inicial: 'el saldo inicial', aplica_a: 'el tipo de categoría', guardada: 'el estado guardada',
  cumpleanos: 'el cumpleaños', regalo_estimado: 'el regalo estimado', monto_estimado: 'el monto estimado',
  inicial: 'el ahorro inicial', baja_minimo: 'la rebaja del mínimo', repone_minimo: 'la reposición del mínimo', estado: 'el estado', hecho_a_mano: 'el marcado a mano', pasado_de: 'el mes de origen',
  frecuencia: 'la frecuencia', mes_anual: 'el mes del año', cobro_id: 'el cobro', cantidad: 'la cantidad',
  orden: 'el orden de registro', vence: 'el vencimiento', traspasado: 'lo traspasado del presupuesto',
  traspaso_periodo_id: 'el periodo del traspaso', cierre_estimado: 'el cierre estimado',
  presupuesto: 'el presupuesto', meta_ahorro: 'el ahorro del mes', dia_mensual: 'el día en que se repite', grupo_id: 'la unión de sus partes', a_la_vista: 'la marca de a la vista', de_clases: 'la marca de ingresos por clases', me_debe_inicial: 'lo que te debía', le_debo_inicial: 'lo que debías', nota_saldo: 'la nota del saldo', cada_mes: 'la repetición mensual',
  valor_clase: 'el valor habitual de clase', ya_me_pago: 'la marca «Ya me pagó»',
  estudiante: 'la marca «Estudiante»', resumen: 'el resumen del cierre',
};

const RE_TECNICO = new RegExp(`^(${Object.keys(NOMBRE_STORE).join('|')})(?: «([^»]*)»)?: (.*)$`, 's');
const RE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

function fraseDeCampo(campo, mensaje) {
  if (mensaje === 'campo desconocido') return 'tiene un dato de una versión antigua de la app';
  const etiqueta = NOMBRE_CAMPO[campo];
  if (!etiqueta) return mensaje;
  if (mensaje.startsWith('obligatorio')) return `falta ${etiqueta}${mensaje.slice('obligatorio'.length)}`;
  if (mensaje.startsWith('apunta a un registro de')) return `${etiqueta} ya no existe (o se está eliminando)`;
  if (/^(debe|no es|no va|no aplica|solo)/.test(mensaje)) return `${etiqueta} ${mensaje}`;
  return mensaje;
}

export function traducirError(texto) {
  const m = RE_TECNICO.exec(String(texto));
  if (!m) return texto;
  const [, store, nombre, resto] = m;
  const i = resto.indexOf(': ');
  const hayCampo = i > 0 && /^[a-z_]+$/.test(resto.slice(0, i));
  const frase = hayCampo ? fraseDeCampo(resto.slice(0, i), resto.slice(i + 2)) : resto;
  const quien = nombre && !RE_ID.test(nombre) ? `${NOMBRE_STORE[store]} «${nombre}»` : NOMBRE_STORE[store];
  return `${quien}: ${frase}`;
}

// Muestra una lista de errores dentro de una zona
export function mostrarErrores(zona, errores) {
  if (errores.some((e) => RE_TECNICO.test(String(e)))) console.warn('Detalle técnico del error:', errores);
  const frases = [...new Set(errores.map(traducirError))];
  zona.replaceChildren(el('ul', {}, frases.map((e) => el('li', {}, e))));
  zona.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ---------- Aviso breve con "Deshacer" ----------

// Se muestra sobre la barra de abajo, de a uno por vez. Se va solo a los pocos segundos
// o al cambiar de pantalla. Sin alDeshacer, es solo un mensaje.
const SEGUNDOS_AVISO = 6;
let aviso = null;
let temporizadorAviso = null;
let avisoPendiente = null;

export function quitarAviso() {
  clearTimeout(temporizadorAviso);
  aviso?.remove();
  aviso = null;
}
window.addEventListener('hashchange', quitarAviso);

// arriba: para cuando sigues en el mismo formulario y abajo taparía sus botones
export function mostrarAviso(texto, alDeshacer, { arriba = false } = {}) {
  quitarAviso();
  aviso = el('div', { class: arriba ? 'aviso-deshacer arriba' : 'aviso-deshacer', role: 'status' },
    el('span', {}, texto),
    alDeshacer && el('button', {
      type: 'button',
      class: 'enlace',
      onclick: async () => { quitarAviso(); await alDeshacer(); },
    }, 'Deshacer'));
  document.body.append(aviso);
  temporizadorAviso = setTimeout(quitarAviso, SEGUNDOS_AVISO * 1000);
}

// Para avisar después de cambiar de pantalla (ej. al guardar en Registrar, el aviso sale en Inicio):
// la pantalla que guarda lo deja pendiente y app.js lo muestra cuando termina de dibujar la nueva
export function dejarAvisoPendiente(texto, alDeshacer) {
  avisoPendiente = { texto, alDeshacer };
}

export function mostrarAvisoPendiente(opciones) {
  if (!avisoPendiente) return;
  const { texto, alDeshacer } = avisoPendiente;
  avisoPendiente = null;
  mostrarAviso(texto, alDeshacer, opciones);
}

// ---------- Ruta anterior ----------

// app.js avisa cada vez que muestra una pantalla. Así una pantalla sabe de dónde llegaste
// y, al terminar, vuelve ahí (ej. editar un movimiento desde una Persona vuelve a esa Persona)
let rutaEnPantalla = null;
let rutaDeAntes = null;

export function registrarRuta(hash) {
  if (hash === rutaEnPantalla) return;
  rutaDeAntes = rutaEnPantalla;
  rutaEnPantalla = hash;
}

// La ruta anterior si empieza con alguno de los prefijos (#/personas sirve para #/personas/abc); si no, porDefecto
export function rutaDeVuelta(prefijos, porDefecto) {
  const p = rutaDeAntes;
  const sirve = p && prefijos.some((x) => p === x || p.startsWith(`${x}/`));
  return sirve ? p : porDefecto;
}

// ---------- Confirmar ----------

// Las preguntas abiertas, con la forma de cancelar cada una
const abiertas = new Set();

// Al cambiar de pantalla: una pregunta que quedó atrás no puede terminar guardando algo
export const cancelarPreguntas = () => [...abiertas].forEach((cancelar) => cancelar());

// Pregunta dentro de la app (en vez del cuadro del navegador). Devuelve true si se acepta.
// Para lo que no se puede deshacer; lo que sí se puede va con mostrarAviso y "Deshacer".
let contadorDialogos = 0;
// Un identificador nuevo para el título de un diálogo: así el lector de pantalla lo anuncia por su nombre
export const idDialogo = () => `titulo-dialogo-${++contadorDialogos}`;

// En rojo solo lo que borra o deshace algo
const PELIGROSAS = ['Descartar', 'Eliminar', 'Deshacer', 'Reabrir', 'Desconectar'];

export function confirmar(texto, aceptar = 'Aceptar') {
  return new Promise((resolve) => {
    const alSalir = () => cerrar(false);
    const cerrar = (valor) => {
      abiertas.delete(alSalir);
      dialogo.close();
      dialogo.remove();
      resolve(valor);
    };
    abiertas.add(alSalir);
    const idTexto = idDialogo();
    const dialogo = el('dialog', { class: 'dialogo-confirmar', 'aria-labelledby': idTexto },
      el('p', { id: idTexto }, texto),
      el('div', { class: 'botones-acciones' },
        el('button', { type: 'button', class: 'boton secundario', onclick: () => cerrar(false) }, 'Cancelar'),
        el('button', { type: 'button', class: PELIGROSAS.includes(aceptar) ? 'boton secundario peligro' : 'boton',
          onclick: () => cerrar(true) }, aceptar)));
    // Escape o el botón "atrás" del celular: cuenta como Cancelar
    dialogo.addEventListener('cancel', (e) => {
      e.preventDefault();
      cerrar(false);
    });
    document.body.append(dialogo);
    dialogo.showModal();
  });
}

// Una pregunta con las respuestas a la vista. opciones: [{ valor, texto, detalle }]; extra: algo bajo el título.
// Devuelve el valor elegido, o null si se cancela. cancelar: lo que dice el enlace de abajo
export function preguntar(titulo, opciones, extra, cancelar = 'Cancelar') {
  return new Promise((resolve) => {
    const alSalir = () => cerrar(null);
    const cerrar = (valor) => {
      abiertas.delete(alSalir);
      dialogo.close();
      dialogo.remove();
      resolve(valor);
    };
    abiertas.add(alSalir);
    const idTitulo = idDialogo();
    const dialogo = el('dialog', { class: 'dialogo-confirmar dialogo-opciones', 'aria-labelledby': idTitulo },
      el('h2', { id: idTitulo }, titulo),
      el('div', { class: 'lista-opciones' }, opciones.map((o) => el('button', {
        type: 'button', class: 'opcion-dialogo', onclick: () => cerrar(o.valor),
      }, el('span', {}, o.texto), o.detalle && el('span', { class: 'suave' }, o.detalle)))),
      extra,
      el('div', { class: 'botones-acciones' },
        el('button', { type: 'button', class: 'boton secundario', onclick: () => cerrar(null) }, cancelar)));
    dialogo.addEventListener('cancel', (e) => {
      e.preventDefault();
      cerrar(null);
    });
    document.body.append(dialogo);
    dialogo.showModal();
  });
}

// Flecha de las filas que se abren y cierran: cerrada apunta a la derecha, abierta hacia abajo.
// Se dibuja con CSS, así se ve igual en todos los teléfonos (los triángulos de texto cambian según el sistema)
export function chevron(abierto = false, desplegable = false) {
  // desplegable: apunta hacia abajo cerrada y hacia arriba abierta (menús y filtros), no a la derecha
  return el('span', { class: ['chevron', desplegable && 'desplegable', abierto && 'abierto'].filter(Boolean).join(' '), 'aria-hidden': 'true' });
}
