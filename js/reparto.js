// Reparto de un gasto entre personas, estilo Tricount: quién pagó y para quién era.
// Funciones puras, sin pantalla ni base de datos.

import { miParte } from './calc.js';

export const YO = 'yo';

const suma = (xs) => xs.reduce((s, x) => s + x, 0);
const esEntero = (x, min) => Number.isSafeInteger(x) && x >= min;

// participantes: [{ quien, peso, monto }]  (peso y monto ya como números o null)
// modo: 'iguales' | 'proporciones' | 'montos'
// Devuelve la parte de cada participante (mismo orden), o null si falta algún dato.
//   - iguales / proporciones: se reparte según los pesos; el resto del redondeo queda en mi parte
//     (o en el primero de la lista si yo no participo).
//   - montos: cada persona tiene su monto; si yo participo, mi parte es el resto (puede salir negativa:
//     quien llama lo revisa). Si no participo, las partes deben sumar el total (también lo revisa quien llama).
export function calcularPartes(total, participantes, modo) {
  if (!esEntero(total, 1) || participantes.length === 0) return null;
  const iYo = participantes.findIndex((p) => p.quien === YO);

  if (modo === 'montos') {
    const partes = participantes.map((p, i) => (i === iYo ? 0 : p.monto));
    if (partes.some((x, i) => i !== iYo && !esEntero(x, 0))) return null;
    if (iYo >= 0) partes[iYo] = total - suma(partes);
    return partes;
  }

  const pesos = modo === 'iguales' ? participantes.map(() => 1) : participantes.map((p) => p.peso);
  if (pesos.some((w) => !esEntero(w, 1))) return null;
  const total_pesos = suma(pesos);
  const partes = pesos.map((w) => Math.floor((total * w) / total_pesos));
  partes[iYo >= 0 ? iYo : 0] += total - suma(partes);
  return partes;
}

// Lee un gasto guardado y lo devuelve como reparto: { pagador, para: [{ quien, monto }], modo }
export function repartoDesdeMovimiento(m) {
  const partes = new Map(); // quien → monto
  const sumar = (quien, monto) => partes.set(quien, (partes.get(quien) ?? 0) + monto);

  const mia = miParte(m);
  if (m.reembolsable && m.persona_reembolso_id) {
    // Formato antiguo "me lo devuelven": mi parte era de esa persona
    sumar(m.persona_reembolso_id, mia);
  } else if (mia > 0) {
    sumar(YO, mia);
  }
  for (const p of m.division ?? []) sumar(p.persona_id, p.monto);

  const para = [...partes].map(([quien, monto]) => ({ quien, monto }))
    .sort((a, b) => (a.quien === YO ? -1 : b.quien === YO ? 1 : 0));

  // Si las partes coinciden con partes iguales, se muestra así; si no, como montos
  const iguales = calcularPartes(m.monto, para, 'iguales');
  const modo = iguales && iguales.every((x, i) => x === para[i].monto) ? 'iguales' : 'montos';

  return { pagador: m.pagado_por_persona_id ?? YO, para, modo };
}

// Lo que debe cada quien según el reparto, para mostrar el resumen.
// Devuelve [{ quien, monto }]: positivo = me debe, negativo = le debo.
export function efectoReparto(pagador, para, partes) {
  if (pagador === YO) {
    return para.map((p, i) => ({ quien: p.quien, monto: partes[i] })).filter((x) => x.quien !== YO && x.monto > 0);
  }
  const i = para.findIndex((p) => p.quien === YO);
  return i >= 0 && partes[i] > 0 ? [{ quien: pagador, monto: -partes[i] }] : [];
}
