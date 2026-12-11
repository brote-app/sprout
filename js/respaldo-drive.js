// Respaldo automático en Google Drive.
// Después de cada cambio guardado, Sprout manda una copia a un script tuyo de Google Apps Script, que la deja
// en una carpeta de tu Drive. El script solo recibe: no lee ni borra nada de tu Drive.
// La dirección del script y el código viven solo en tu base (config), nunca en el código de la app.
import { obtener, aplicarCambios } from './db.js';
import { armarRespaldo, momento, fechaHora, SECRETAS } from './respaldo.js';

export const ESPERA_MS = 20000; // pausa entre el último cambio y el envío: junta varios cambios seguidos
export const REINTENTO_MS = 60000; // si no hubo conexión, cada cuánto se vuelve a probar mientras la app esté abierta
const ESPERA_ENVIO_MS = 30000; // lo máximo que se espera la respuesta de Google antes de dar el envío por perdido
const CLAVE_ESTADO = 'sprout_drive';

export const MOTIVOS = {
  sin_conexion: 'Todavía no está conectado a Drive.',
  vacia: 'Todavía no hay datos para respaldar (falta la partida).',
  codigo: 'El código no coincide con el del script: pega de nuevo el script que te dio Sprout.',
  red: 'No hubo conexión con Google. Se reintenta solo.',
  respuesta: 'Google respondió algo inesperado. Revisa que la implementación diga «Cualquier persona» y que la dirección termine en /exec.',
  rechazado: 'Google rechazó el envío.',
};

// ---------- Estado (en este navegador) ----------
// { pendiente: hay cambios sin enviar, ultimoOk: 'AAAA-MM-DDTHH:MM', error: motivo del último intento fallido }

export function leerEstado() {
  try {
    return JSON.parse(localStorage.getItem(CLAVE_ESTADO)) ?? {};
  } catch {
    return {};
  }
}

function anotarEstado(cambios) {
  try {
    localStorage.setItem(CLAVE_ESTADO, JSON.stringify({ ...leerEstado(), ...cambios }));
  } catch {
    // sin almacenamiento: el envío sigue, solo que sin recordar el estado
  }
}

export const olvidarEstado = () => {
  try {
    localStorage.removeItem(CLAVE_ESTADO);
  } catch {
    // nada que olvidar
  }
};

// ---------- Conexión ----------

const URL_VALIDA = /^https:\/\/script\.google\.com\/(a\/macros\/[^/]+\/|macros\/)s\/[\w-]+\/exec$/;
export const urlValida = (url) => URL_VALIDA.test(url.trim());

export function crearCodigo() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function leerConexion() {
  return {
    url: (await obtener('config', 'url_respaldo'))?.valor ?? '',
    codigo: (await obtener('config', 'token_respaldo'))?.valor ?? '',
  };
}

export const hayConexion = ({ url, codigo }) => Boolean(url && codigo);

// Con los datos ya cargados (para las pantallas)
export const conexionDe = (datos) => ({
  url: datos.config.find((c) => c.clave === 'url_respaldo')?.valor ?? '',
  codigo: datos.config.find((c) => c.clave === 'token_respaldo')?.valor ?? '',
});

export async function guardarConexion({ url, codigo }) {
  const guardar = [];
  if (url !== undefined) guardar.push({ store: 'config', obj: { clave: 'url_respaldo', valor: url.trim() } });
  if (codigo !== undefined) guardar.push({ store: 'config', obj: { clave: 'token_respaldo', valor: codigo } });
  await aplicarCambios({ guardar });
}

export async function quitarConexion() {
  await aplicarCambios({ eliminar: SECRETAS.map((id) => ({ store: 'config', id })) });
  olvidarEstado();
}

// ---------- Envío ----------

// Lo mismo que el respaldo en archivo, pero sin la dirección ni el código: el respaldo que queda en Drive
// no trae la llave de la propia carpeta
export async function armarEnvio() {
  const respaldo = await armarRespaldo();
  respaldo.datos.config = respaldo.datos.config.filter((c) => !SECRETAS.includes(c.clave));
  return respaldo;
}

// Una base sin cuentas o sin billetera es una base vacía o a medias: nunca se manda, para no pisar un buen respaldo
export const baseVacia = (datos) => datos.cuentas.length === 0 || !datos.config.some((c) => c.clave === 'billetera_id');

// Rechaza si la promesa no termina a tiempo y avisa con alVencer: un envío que no responde
// no puede dejar bloqueados a los siguientes
const conTope = (promesa, ms, alVencer) => new Promise((resolve, reject) => {
  const reloj = setTimeout(() => {
    alVencer?.();
    reject(new Error('tiempo agotado'));
  }, ms);
  promesa.then(resolve, reject).finally(() => clearTimeout(reloj));
});

// La petición y la lectura de la respuesta. No lanza errores: los cuenta como un resultado
async function pedirAGoogle(url, pedido, fetchFn, signal) {
  let respuesta;
  try {
    // Sin cabecera Content-Type: viaja como texto simple y el navegador no pide permiso previo a Google
    respuesta = await fetchFn(url, { method: 'POST', body: JSON.stringify(pedido), redirect: 'follow', cache: 'no-store', signal });
  } catch (e) {
    return { ok: false, motivo: 'red', detalle: String(e) };
  }
  let cuerpo;
  try {
    cuerpo = await respuesta.json();
  } catch (e) {
    return { ok: false, motivo: 'respuesta', detalle: `HTTP ${respuesta.status}` };
  }
  if (cuerpo?.ok === true) return { ok: true };
  const motivo = { codigo: 'codigo', vacio: 'vacia' }[cuerpo?.error] ?? 'rechazado';
  return { ok: false, motivo, detalle: String(cuerpo?.error ?? '') };
}

// Si Google no contesta en esperaMs, el envío se da por perdido con el motivo «red» (queda pendiente y se reintenta)
async function postear(url, pedido, fetchFn, esperaMs = ESPERA_ENVIO_MS) {
  const corte = new AbortController();
  try {
    return await conTope(pedirAGoogle(url, pedido, fetchFn, corte.signal), esperaMs, () => corte.abort());
  } catch (e) {
    return { ok: false, motivo: 'red', detalle: String(e) };
  }
}

// Solo comprueba que la dirección y el código sirven, sin enviar datos. Con "conexion" prueba una
// dirección que todavía no se guardó
export async function probarConexion({ conexion = null, fetchFn = (...a) => globalThis.fetch(...a), esperaMs } = {}) {
  const { url, codigo } = conexion ?? await leerConexion();
  if (!hayConexion({ url, codigo })) return { ok: false, motivo: 'sin_conexion' };
  return postear(url, { codigo, accion: 'probar' }, fetchFn, esperaMs);
}

// Manda el respaldo de ahora. Nunca manda una base vacía.
export async function enviar({ fetchFn = (...a) => globalThis.fetch(...a), esperaMs } = {}) {
  const { url, codigo } = await leerConexion();
  if (!hayConexion({ url, codigo })) return { ok: false, motivo: 'sin_conexion' };
  const respaldo = await armarEnvio();
  if (baseVacia(respaldo.datos)) return { ok: false, motivo: 'vacia' };
  return postear(url, { codigo, accion: 'guardar', respaldo }, fetchFn, esperaMs);
}

// ---------- Cuándo se envía ----------

let enviando = false;
let temporizador = null;
let reintento = null;
let versionCambios = 0; // cuenta los cambios: si cambia mientras se envía, todavía queda algo sin mandar
let restauradoEnVuelo = false; // se restauró mientras había un envío en curso: ese envío lleva los datos de antes

// Intenta enviar ahora. Con un envío en curso no hace nada (el cambio nuevo queda pendiente y se manda después)
export async function intentar(opciones) {
  if (enviando) return null;
  enviando = true;
  const versionAlEmpezar = versionCambios;
  try {
    const r = await enviar(opciones);
    if (r.motivo === 'sin_conexion') {
      restauradoEnVuelo = false; // no se mandó nada: no hay envío viejo que corregir
      return r;
    }
    if (r.ok && restauradoEnVuelo) {
      // Salió bien, pero con los datos de antes de restaurar: no cuenta como el respaldo de lo de ahora
      // (ni como último envío ni como último respaldo). El «finally» vuelve a enviar lo restaurado
      clearTimeout(reintento);
    } else if (r.ok) {
      const fecha = momento();
      clearTimeout(reintento);
      anotarEstado({ ultimoOk: fecha, error: null, ...(versionAlEmpezar === versionCambios ? { pendiente: false } : {}) });
      try {
        await aplicarCambios({ guardar: [{ store: 'config', obj: { clave: 'ultimo_respaldo', valor: fecha } }] });
      } catch (e) {
        console.warn('No se pudo anotar el último respaldo', e);
      }
    } else {
      anotarEstado({ error: r.motivo });
      if (r.motivo === 'red') programarReintento(opciones);
      else console.warn('Respaldo en Drive:', r.motivo, r.detalle);
    }
    return r;
  } finally {
    enviando = false;
    if (restauradoEnVuelo) {
      // Se restauró mientras este envío viajaba: lo que llegó a Drive son los datos de antes de restaurar.
      // Se vuelve a enviar lo de ahora, aunque este envío haya salido bien
      restauradoEnVuelo = false;
      anotarEstado({ pendiente: true });
      programar();
    } else if (versionAlEmpezar !== versionCambios && leerEstado().pendiente !== false) {
      // Si mientras tanto se restauró (sin envío en curso), ahí ya no hay nada pendiente y no entra aquí
      programar();
    }
  }
}

export function programar() {
  clearTimeout(temporizador);
  clearTimeout(reintento); // el envío nuevo ya lleva lo pendiente
  temporizador = setTimeout(() => intentar(), ESPERA_MS);
}

// Sin conexión no se espera a que vuelva la señal o se abra la app: mientras haya algo pendiente se vuelve a probar.
// Con la app en segundo plano no se insiste: al volver a verla se reintenta sola
function programarReintento(opciones) {
  clearTimeout(reintento);
  reintento = setTimeout(() => {
    if (leerEstado().pendiente && document.visibilityState !== 'hidden') intentar(opciones);
  }, opciones?.reintentoMs ?? REINTENTO_MS);
}

export const cancelarProgramado = () => {
  clearTimeout(temporizador);
  clearTimeout(reintento);
};

// Se reemplazaron todos los datos (restaurar): lo que estaba por enviarse ya no existe aquí. Drive se queda
// con la última copia que recibió hasta el próximo cambio. La excepción es un envío que ya va en camino: lleva
// los datos de antes, así que al terminar se manda de nuevo lo restaurado. Eso queda anotado como pendiente
// (no solo en memoria): si la página se recarga mientras el envío viaja, al abrir de nuevo se reenvía lo restaurado
export function descartarPendiente() {
  cancelarProgramado();
  if (enviando) {
    restauradoEnVuelo = true;
    anotarEstado({ pendiente: true, error: null });
  } else if (leerEstado().pendiente) {
    anotarEstado({ pendiente: false, error: null });
  }
}

// Cambiaron los datos: queda algo sin enviar y se manda en unos segundos
export function alCambiar() {
  versionCambios += 1;
  anotarEstado({ pendiente: true });
  programar();
}

// Se llama una vez al abrir la app
export function iniciarRespaldoAutomatico() {
  globalThis.addEventListener('sprout:cambio', alCambiar);
  // Al volver la señal o volver a la app, lo pendiente se reintenta
  globalThis.addEventListener('online', () => {
    if (leerEstado().pendiente) intentar();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && leerEstado().pendiente) intentar();
  });
  if (leerEstado().pendiente) intentar();
}

// ---------- Lo que se ve ----------

// El aviso de Inicio: solo cuando hay algo sin enviar y el último intento falló
export function avisoDeDrive(datos) {
  if (!hayConexion(conexionDe(datos))) return null;
  const e = leerEstado();
  return e.pendiente && e.error ? 'El respaldo en Drive no se pudo enviar' : null;
}

export function textoEstado() {
  const e = leerEstado();
  const ultimo = e.ultimoOk ? `Último envío a Drive: ${fechaHora(e.ultimoOk)}.` : 'Todavía no se ha enviado nada a Drive.';
  return e.pendiente && e.error ? `${ultimo} Pendiente: ${MOTIVOS[e.error] ?? e.error}` : ultimo;
}

// ---------- El script de Google ----------

// El texto que se pega en script.google.com, con el código de esta instalación ya puesto
export const textoScript = (codigo) => `// Sprout · receptor de respaldos
// Solo recibe lo que Sprout le envía y lo guarda en la carpeta "Sprout respaldos" de tu Drive.
// No lee ni borra nada más de tu Drive, y si el código no coincide, no guarda nada.
const CODIGO = '${codigo}';
const CARPETA = 'Sprout respaldos';

function doPost(e) {
  try {
    const pedido = JSON.parse(e.postData.contents);
    if (pedido.codigo !== CODIGO) return responder({ ok: false, error: 'codigo' });
    if (pedido.accion === 'probar') return responder({ ok: true });
    const r = pedido.respaldo;
    const datos = r && r.datos;
    // Nunca guarda una base vacía: no pisa un buen respaldo con uno en blanco
    if (!r || r.app !== 'sprout' || !datos || !Array.isArray(datos.cuentas) || datos.cuentas.length === 0) {
      return responder({ ok: false, error: 'vacio' });
    }
    const texto = JSON.stringify(r);
    const carpeta = carpetaDeRespaldos();
    const dia = /^\\d{4}-\\d{2}-\\d{2}/.test(r.fecha) ? r.fecha.slice(0, 10) : Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
    guardar(carpeta, 'sprout-ultimo.json', texto);
    guardar(carpeta, 'sprout-' + dia + '.json', texto);
    return responder({ ok: true, bytes: texto.length });
  } catch (err) {
    return responder({ ok: false, error: 'script: ' + err });
  }
}

function doGet() {
  return responder({ ok: true, sprout: 'listo para recibir respaldos' });
}

function carpetaDeRespaldos() {
  const existentes = DriveApp.getFoldersByName(CARPETA);
  return existentes.hasNext() ? existentes.next() : DriveApp.createFolder(CARPETA);
}

// Si el archivo ya existe lo actualiza (Drive guarda las versiones anteriores); si no, lo crea
function guardar(carpeta, nombre, texto) {
  const archivos = carpeta.getFilesByName(nombre);
  if (archivos.hasNext()) archivos.next().setContent(texto);
  else carpeta.createFile(nombre, texto, MimeType.PLAIN_TEXT);
}

function responder(objeto) {
  return ContentService.createTextOutput(JSON.stringify(objeto)).setMimeType(ContentService.MimeType.JSON);
}
`;
