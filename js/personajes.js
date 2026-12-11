// Los personajes de Sprout: cuatro flores que indican cómo va el mes.
// En Inicio, la etapa depende de cuánto va del periodo (crece) y el estado, de cuánto margen libre queda.

export const PERSONAJES = [
  { id: 'margarita', nombre: 'Margarita', rasgo: 'soñadora y cariñosa' },
  { id: 'girasol', nombre: 'Girasol', rasgo: 'enérgica, la deportista' },
  { id: 'tulipan', nombre: 'Tulipán', rasgo: 'tímida y zen' },
  { id: 'hibisco', nombre: 'Hibisco', rasgo: 'dramática y bailarina' },
];

export const ESTADOS = ['floreciendo', 'bien', 'ojo', 'marchita'];

// Una frase corta por estado, en el mismo orden que ESTADOS
export const FRASES = {
  margarita: ['Hoy florezco', 'Vamos a buen ritmo', 'Se me caen unos pétalos', 'Me quiere… poquito'],
  girasol: ['¡Hoy soy campeona!', 'Paso firme, buen ritmo', 'Me estoy cansando', 'Necesito descansar'],
  tulipan: ['Respiro y florezco', 'Despacito y bien', 'Mejor me escondo un poquito', 'Necesito un abrazo'],
  hibisco: ['Bailo de la emoción', 'El show va perfecto', '¡Ay, no!', 'Me desmayo…'],
};

// Umbrales del ritmo (gastado ÷ lo que deberías llevar gastado a esta altura del mes)
export const UMBRAL_FLORECIENDO = 0.85; // bajo esto: floreciendo
export const UMBRAL_BIEN = 1.0; // hasta aquí: bien
export const UMBRAL_OJO = 1.1; // hasta aquí: ojo; más: marchita

// Los primeros días el ritmo esperado es muy chico (el día 1 es 1/31 del presupuesto) y casi cualquier compra
// normal lo pasaría. Hasta este día, el ritmo se mide como si fuera ese día.
export const DIA_RITMO_MINIMO = 7;

export const PERSONAJE_INICIAL = 'margarita';
export const ALTERNA = 'alterna';

// Etapas del mes: brote (1 a 7), florcita (8 a 15), flor (16 a 23), grande (24 al final)
export function etapaDelDia(dia) {
  if (dia <= 7) return 0;
  if (dia <= 15) return 1;
  if (dia <= 23) return 2;
  return 3;
}

// diasDelMes: cuántos días tiene el mes; dia: el día de hoy (1 a diasDelMes)
// Hasta el día DIA_RITMO_MINIMO, el ritmo se mide como si fuera ese día
export function estadoDelRitmo(gastado, presupuesto, dia, diasDelMes) {
  const ritmo = (presupuesto * Math.max(dia, DIA_RITMO_MINIMO)) / diasDelMes;
  if (!(ritmo > 0)) return gastado > 0 ? 3 : 1;
  const razon = gastado / ritmo;
  if (razon < UMBRAL_FLORECIENDO) return 0;
  if (razon <= UMBRAL_BIEN) return 1;
  if (razon <= UMBRAL_OJO) return 2;
  return 3;
}

// Qué personaje toca: el elegido, o (si se alterna sola) uno distinto con cada cierre.
// cierres: cuántos meses se han cerrado. Se parte en el primero de la lista y se sigue su orden
export function personajeDelPeriodo(valorConfig, cierres) {
  const valor = valorConfig ?? PERSONAJE_INICIAL;
  if (valor !== ALTERNA) {
    return PERSONAJES.some((p) => p.id === valor) ? valor : PERSONAJE_INICIAL;
  }
  return PERSONAJES[cierres % PERSONAJES.length].id;
}

// ---------- La flor de Inicio ----------

// El periodo, desde la aprobación del plan hasta el cierre estimado, se divide en cuatro etapas.
// Si el cierre se atrasa, la flor se mantiene grande
export function etapaDelPeriodo(diasDelPeriodo, diasTranscurridos) {
  if (diasDelPeriodo < 1) return 3;
  return Math.min(3, Math.max(0, Math.floor((4 * diasTranscurridos) / diasDelPeriodo)));
}

// estado: posición en ESTADOS. nombre: lo que se lee junto a la flor
const CON_MARGEN = { estado: 0, nombre: 'Con margen' };
const POCO_MARGEN = { estado: 2, nombre: 'Poco margen' };
const MES_APRETADO = { estado: 3, nombre: 'Mes apretado' };
// Cara neutra y sin nombre: no se sabe si es «Con margen» o «Poco margen»
const SIN_VERIFICAR = { estado: 1, nombre: null };

// libre (L), libreMaximo (L_max), porcentaje (100·p). historialCompleto: si L_max se pudo calcular.
// Con L < 0, L = 0 o p = 0 el estado se sabe sin L_max
export function estadoDeLaFlor({ libre, libreMaximo, historialCompleto, porcentaje }) {
  if (libre < 0) return MES_APRETADO;
  if (libre === 0) return POCO_MARGEN;
  if (porcentaje === 0) return CON_MARGEN;
  if (!historialCompleto) return SIN_VERIFICAR;
  // L < τ, multiplicado por 100 para comparar solo con enteros (si L_max ≤ 0, L > 0 nunca es menor)
  return libre * 100 < porcentaje * libreMaximo ? POCO_MARGEN : CON_MARGEN;
}

// Los dibujos de cada flor se cargan solo cuando se necesitan
const cache = {};

export async function dibujo(id, etapa, estado) {
  if (!cache[id]) cache[id] = (await import(`./personajes/${id}.js`)).default;
  return cache[id][etapa][estado];
}

export const frase = (id, estado) => FRASES[id][estado];

// Cada dibujo mide 200 × 260. En las primeras etapas la planta todavía no llega arriba, así que queda cielo vacío.
// Para que Inicio no gaste ese espacio se recorta desde arriba (en unidades del dibujo), según la etapa:
// brote, florcita, flor, grande. Medido en los 64 dibujos, dejando unas 24 unidades de aire sobre lo más alto.
export const RECORTE_ARRIBA = [129, 83, 25, 0];

export function recortarArriba(svg, etapa) {
  const arriba = RECORTE_ARRIBA[etapa] ?? 0;
  if (!arriba) return svg;
  return svg.replace('viewBox="0 0 200 260"', `viewBox="0 ${arriba} 200 ${260 - arriba}"`);
}

// A cuántos días del mes equivale lo gastado, al ritmo del presupuesto (gastar la mitad = medio mes).
// Sin presupuesto no hay con qué medirlo: devuelve null
export function diasGastados(gastado, presupuesto, diasDelMes) {
  if (!(presupuesto > 0)) return null;
  return Math.round((gastado / presupuesto) * diasDelMes);
}

// Línea chica bajo la frase: solo en Ojo y Marchita (en los otros dos no hay nada que explicar).
// Ojo y Marchita significan que vas por sobre el ritmo, así que los días gastados siempre pasan al día de hoy
export function explicacion(estado, gastado, presupuesto, dia, diasDelMes) {
  if (estado < 2) return null;
  const dias = diasGastados(gastado, presupuesto, diasDelMes);
  if (dias === null) return null;
  return `Llevas gastado lo de ${Math.max(dias, dia + 1)} días y vas en el día ${dia}`;
}
