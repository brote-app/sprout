// Service worker: deja abrir Sprout sin señal.
// Cada versión tiene su propia caché completa (todo o nada) y se usa primero la copia de esa versión.
// Solo toca los archivos de la propia app (GET del mismo origen): el envío del respaldo a Google pasa de largo.
// Si agregas un archivo nuevo a la app, súmalo a la lista ARCHIVOS: lo que no está en la lista solo
// funciona con señal. En cada publicación, sube VERSION.
const VERSION = '2026-12-27-12';
const PREFIJO = 'sprout-app-';
const CACHE = `${PREFIJO}${VERSION}`;
const ESPERA_INSTALAR_MS = 30000;
// En tu computador (localhost) no se guarda ni se sirve nada desde la caché: así las pruebas y los cambios
// siempre ven el código actual. El modo sin señal se prueba en la dirección publicada
const EN_DESARROLLO = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);

const ARCHIVOS = [
  './',
  'css/nubes.svg',
  'css/styles.css',
  'fuentes/mulish-latin-wght-normal.woff2',
  'fuentes/quicksand-latin-wght-normal.woff2',
  'iconos/icono-180.png',
  'iconos/icono-192.png',
  'iconos/icono-512.png',
  'iconos/icono.svg',
  'index.html',
  'js/app.js',
  'js/borrador-registrar.js',
  'js/calc.js',
  'js/cierre-plan.js',
  'js/clases.js',
  'js/componentes/antes-de-guardar.js',
  'js/componentes/categorias.js',
  'js/db.js',
  'js/deposito.js',
  'js/gestos.js',
  'js/historial.js',
  'js/libro.js',
  'js/pantallas/ajustes.js',
  'js/pantallas/cierre-plan.js',
  'js/pantallas/clases.js',
  'js/pantallas/ideas.js',
  'js/pantallas/inicio.js',
  'js/pantallas/mi-plata.js',
  'js/pantallas/movimientos.js',
  'js/pantallas/pendientes.js',
  'js/pantallas/personas.js',
  'js/pantallas/primer-uso.js',
  'js/pantallas/registrar.js',
  'js/pantallas/saldar.js',
  'js/personajes.js',
  'js/personajes/girasol.js',
  'js/personajes/hibisco.js',
  'js/personajes/margarita.js',
  'js/personajes/tulipan.js',
  'js/planificados.js',
  'js/porvenir.js',
  'js/reparto.js',
  'js/respaldo-drive.js',
  'js/respaldo.js',
  'js/revisiones.js',
  'js/ui.js',
  'js/validar.js',
  'manifest.webmanifest',
];

// Rechaza si tarda demasiado: una instalación que se traba no puede quedar a medias
const conTope = (promesa, ms) => Promise.race([
  promesa,
  new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('la instalación tardó')), ms)),
]);

self.addEventListener('install', (e) => {
  if (EN_DESARROLLO) return;
  // Todo o nada: si falta un archivo o la red se corta, esta versión no se instala y sigue la anterior.
  // cache: 'reload' evita que el caché HTTP entregue un archivo de una versión anterior
  e.waitUntil(conTope(
    caches.open(CACHE).then((cache) => cache.addAll(ARCHIVOS.map((a) => new Request(a, { cache: 'reload' })))),
    ESPERA_INSTALAR_MS,
  ).catch(async (error) => {
    await caches.delete(CACHE);
    throw error;
  }));
});

// Sin skipWaiting ni clients.claim: una versión nueva espera a que cierres la app, así una sesión abierta
// nunca mezcla módulos viejos con nuevos. Al activarse, borra solo las cachés viejas de Sprout
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((nombres) =>
    Promise.all(nombres.filter((n) => n.startsWith(PREFIJO) && n !== CACHE).map((n) => caches.delete(n)))));
});

// Primero la copia de esta versión; la red solo si el archivo no está en la lista
async function cachePrimero(request) {
  const cache = await caches.open(CACHE);
  const guardada = await cache.match(request, { ignoreSearch: true });
  if (guardada) return guardada;
  try {
    return await fetch(request);
  } catch {
    // Una dirección de la app que nunca se guardó: se abre la página principal
    if (request.mode === 'navigate') return (await cache.match('index.html')) ?? Response.error();
    return Response.error();
  }
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (EN_DESARROLLO || request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  e.respondWith(cachePrimero(request));
});
