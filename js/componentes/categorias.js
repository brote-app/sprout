import { chevron } from '../ui.js';
// Elegir la categoría de un gasto o ingreso, igual en Registrar e Inicio:
// con una categoría elegida, un campo de una línea (un toque la cambia).
// Sin elegir: las que eliges en Ajustes (y, si faltan, las más usadas) como botones y "Ver todas" abre la grilla completa (en gastos, por tipo).
// Con completarConElegidas, las marcadas «a la vista» van primero y las más usadas llenan los espacios que queden.
// Sin historial (y sin elegidas que mostrar): la grilla completa.
// Con siempreALaVista (Registrar → Gasto), las seis no se pliegan al elegir y van en cuadrícula;
// el enlace «Ver todas» lo pone quien llama.

import { el } from '../ui.js';

// Nombres que se muestran para tipo_gasto (internamente siguen siendo cotidiano / fuera)
export const NOMBRE_TIPO_GASTO = { cotidiano: 'Presupuesto', fuera: 'Libre' };

// Cuántas categorías se muestran de entrada (las más usadas); el resto, con "Ver todas"
export const MAS_USADAS = 6;

function punto(color) {
  const p = el('span', { class: 'punto' });
  p.style.backgroundColor = color;
  return p;
}

const nombreDe = (cat) => (cat.activa ? cat.nombre : `${cat.nombre} (archivada)`);

// Las categorías con más movimientos de este tipo. Si no hay con qué ordenar, devuelve null: se muestran todas.
// Orden: primero las elegidas en Ajustes (si conElegidas); después, las de más usos y, si empatan, por nombre
export function masUsadas(movimientos, aplicaA, categorias, conElegidas = false) {
  const veces = new Map();
  for (const m of movimientos) {
    if (m.tipo === aplicaA && m.categoria_id) veces.set(m.categoria_id, (veces.get(m.categoria_id) ?? 0) + 1);
  }
  const elegida = (c) => Number(conElegidas && c.a_la_vista === true);
  if (veces.size === 0 && !categorias.some(elegida)) return null;
  return [...categorias]
    .sort((a, b) => elegida(b) - elegida(a)
      || (veces.get(b.id) ?? 0) - (veces.get(a.id) ?? 0)
      || a.nombre.localeCompare(b.nombre, 'es'))
    .slice(0, MAS_USADAS);
}

// categorias: las activas de ese tipo. elegida: la categoría elegida (o undefined).
// abierto / verTodas: lo guarda quien llama, y avisa con alAbrir, alElegir y alVerTodas.
// plegable: sin historial ni elegida, parte cerrado en "Elegir…" en vez de mostrar la grilla.
export function selectorCategoria({
  categorias, elegida, aplicaA, movimientos, abierto, verTodas,
  plegable = false, completarConElegidas = false, siempreALaVista = false, nombresGrupo = NOMBRE_TIPO_GASTO, alAbrir, alElegir, alVerTodas,
}) {
  const desplegable = (contenido) => el('button', {
    type: 'button',
    class: 'campo-desplegable',
    'aria-expanded': 'false',
    onclick: alAbrir,
  }, contenido, chevron(false, true));

  if (elegida && !abierto && !siempreALaVista) {
    return desplegable(el('span', { class: 'con-punto' }, punto(elegida.color), nombreDe(elegida)));
  }

  const frecuentes = masUsadas(movimientos, aplicaA, categorias, completarConElegidas);

  if (plegable && !elegida && !abierto && !frecuentes) {
    return desplegable(el('span', { class: 'suave' }, 'Elegir…'));
  }

  if (frecuentes && !verTodas) {
    // Una elegida desde «Ver todas» entra a la vista. En la cuadrícula toma el último lugar,
    // para que las otras no se muevan
    // Siempre en orden alfabético, para que cada una quede en el mismo lugar
    const alfabetico = (cats) => [...cats].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const resto = alfabetico(frecuentes.slice(0, MAS_USADAS - 1));
    const conElegida = siempreALaVista ? [...resto, elegida] : [elegida, ...resto];
    const lista = elegida && !frecuentes.includes(elegida) ? conElegida : alfabetico(frecuentes);
    return el('div', { class: siempreALaVista ? 'chips chips-categorias en-cuadricula' : 'chips chips-categorias' }, [
      ...lista.map((cat) => el('button', {
        type: 'button',
        class: cat.id === elegida?.id ? 'chip activo' : 'chip',
        'aria-pressed': String(cat.id === elegida?.id),
        onclick: () => alElegir(cat),
      }, punto(cat.color), nombreDe(cat))),
      !siempreALaVista && categorias.length > MAS_USADAS && el('button', {
        type: 'button', class: 'chip chip-mas',
        onclick: () => alVerTodas(true),
      }, 'Ver todas'),
    ]);
  }

  const grupos = aplicaA === 'gasto'
    ? [['cotidiano', nombresGrupo.cotidiano], ['fuera', nombresGrupo.fuera]]
    : [[null, null]];

  return el('div', { class: 'panel-categorias' }, [
    ...grupos.flatMap(([tipo, titulo]) => {
      const delGrupo = tipo ? categorias.filter((c) => c.tipo_default === tipo) : categorias;
      if (delGrupo.length === 0) return [];
      return [
        titulo && el('p', { class: 'titulo-grupo' }, titulo),
        el('div', { class: 'grilla-categorias' }, delGrupo.map((cat) =>
          el('button', {
            type: 'button',
            class: cat.id === elegida?.id ? 'categoria activa' : 'categoria',
            onclick: () => alElegir(cat),
          }, punto(cat.color), el('span', {}, cat.nombre))
        )),
      ];
    }),
    frecuentes && !siempreALaVista && el('button', {
      type: 'button', class: 'enlace',
      onclick: () => alVerTodas(false),
    }, 'Ver menos'),
  ]);
}
