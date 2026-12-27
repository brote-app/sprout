import {
  el, clp, hoy, MESES, parseMonto, esMonto, errorDeMonto, campo, inputTexto, selector, mostrarErrores, confirmar, botonMontos,
} from '../ui.js';
import { cargarDatos, guardar } from '../db.js';
import { saldoPersona, diasHastaCumpleanos, MES_INICIO } from '../calc.js';
import { diasDelMes } from '../validar.js';
import { esEstudiante } from '../clases.js';
import { revisarAntesDeGuardar } from '../libro.js';
import { detallePlan, pantallaSaldar } from './saldar.js';
import { inputMiles } from './primer-uso.js';

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const textoCumple = ({ dia, mes }) => `${dia} ${MESES_CORTOS[mes - 1]}`;

// Hasta cuántos días antes se muestran los cumpleaños en la lista de Personas
const VENTANA_CUMPLES = 60;

const hoyEfectivo = () => (hoy() < `${MES_INICIO}-01` ? `${MES_INICIO}-01` : hoy());

export function textoDias(n) {
  if (n === 0) return 'hoy';
  if (n === 1) return 'mañana';
  return `en ${n} días`;
}

// Cumpleaños de los próximos "dias" días, del más cercano al más lejano
export function proximosCumpleanos(personas, fecha, dias) {
  return personas
    .filter((p) => p.cumpleanos)
    .map((p) => ({ persona: p, faltan: diasHastaCumpleanos(fecha, p.cumpleanos) }))
    .filter((x) => x.faltan <= dias)
    .sort((a, b) => a.faltan - b.faltan);
}

// ---------- Lista ----------

const filaPersona = (p) => el('a', { href: `#/personas/${p.id}`, class: 'fila-mov' },
  el('span', { class: 'texto-mov' },
    el('span', {}, p.nombre),
  ),
  p.saldo !== 0 && el('span', { class: p.saldo < 0 ? 'monto-mov negativo' : 'monto-mov positivo' }, clp(Math.abs(p.saldo))),
);

const grupoPersonas = (titulo, filas) => filas.length > 0 && [
  el('p', { class: 'titulo-bloque' }, titulo),
  el('div', { class: 'lista' }, filas.map(filaPersona)),
];

const tarjetaCumples = (cumples) => cumples.length > 0 && el('section', { class: 'tarjeta' },
  el('p', { class: 'etiqueta' }, 'Próximos cumpleaños'),
  cumples.map(({ persona, faltan }) => el('div', { class: 'fila-cumple' },
    el('span', { class: 'texto-mov' },
      el('span', {}, `${persona.nombre} · ${textoCumple(persona.cumpleanos)}`),
      el('span', { class: 'suave detalle' }, textoDias(faltan)),
    ),
  )),
);

function lista(c, d) {
  const visibles = d.personas.map((p) => ({ ...p, saldo: saldoPersona(d, p.id) }));

  const porNombre = (a, b) => a.nombre.localeCompare(b.nombre);
  const teDeben = visibles.filter((p) => p.saldo > 0).sort((a, b) => b.saldo - a.saldo || porNombre(a, b));
  const debes = visibles.filter((p) => p.saldo < 0).sort((a, b) => a.saldo - b.saldo || porNombre(a, b));
  const aMano = visibles.filter((p) => p.saldo === 0).sort(porNombre);
  const totalTeDeben = teDeben.reduce((s, p) => s + p.saldo, 0);
  const totalDebes = -debes.reduce((s, p) => s + p.saldo, 0);

  c.replaceChildren(...[
    el('h1', {}, 'Personas'),
    botonMontos(),
    (totalTeDeben > 0 || totalDebes > 0) && el('section', { class: 'tarjeta resumen-personas' },
      el('div', {}, el('p', { class: 'etiqueta' }, 'Te deben'), el('p', { class: 'numero-medio te-deben' }, clp(totalTeDeben))),
      el('div', {}, el('p', { class: 'etiqueta' }, 'Debes'), el('p', { class: 'numero-medio negativo' }, clp(totalDebes))),
    ),
    tarjetaCumples(proximosCumpleanos(d.personas, hoyEfectivo(), VENTANA_CUMPLES)),
    visibles.length === 0 && el('p', { class: 'suave' }, 'Nadie por ahora.'),
    grupoPersonas('Te deben', teDeben),
    grupoPersonas('Debes', debes),
    grupoPersonas('A mano', aMano),
    el('a', { href: '#/personas/nueva', class: 'boton secundario ancho-enlace' }, '+ Agregar persona'),
  ].flat().filter(Boolean));
}

// ---------- Detalle ----------

// Datos opcionales: solo se muestran los que existen
function datosOpcionales(d, persona) {
  const datos = [
    persona.cumpleanos && `Cumpleaños: ${textoCumple(persona.cumpleanos)} (${textoDias(diasHastaCumpleanos(hoyEfectivo(), persona.cumpleanos))})`,
    persona.valor_clase !== undefined && `Valor habitual de clase: ${clp(persona.valor_clase)}`,
  ].filter(Boolean);
  return (datos.length > 0 || persona.nota) && el('section', { class: 'tarjeta' },
    datos.map((t) => el('p', {}, t)),
    persona.nota && el('p', { class: 'nota-persona' }, persona.nota));
}

// ---------- Editar / nueva ----------

function formulario(c, d, id) {
  const persona = id ? d.personas.find((p) => p.id === id) : null;
  if (id && !persona) {
    c.replaceChildren(el('p', { class: 'error' }, 'Esa persona no existe.'));
    return;
  }

  // Todo como texto mientras se edita; se convierte al guardar
  const f = {
    nombre: persona?.nombre ?? '',
    guardada: persona ? persona.guardada : true,
    estudiante: persona ? esEstudiante(d, persona) : false,
    estudianteTocado: false, // sin tocar la casilla, la marca no se escribe
    deuda: !persona || persona.saldo_inicial === 0 ? 'nada' : persona.saldo_inicial > 0 ? 'me_debe' : 'le_debo',
    deudaMonto: persona && persona.saldo_inicial !== 0 ? String(Math.abs(persona.saldo_inicial)) : '',
    dia: persona?.cumpleanos ? String(persona.cumpleanos.dia) : '',
    mes: persona?.cumpleanos ? String(persona.cumpleanos.mes) : '',
    valorClase: persona?.valor_clase !== undefined ? String(persona.valor_clase) : '',
    nota: persona?.nota ?? '',
  };
  f.verMas = Boolean(persona?.cumpleanos || persona?.nota);
  let detallesMas = null;

  const zonaErrores = el('div', { class: 'errores', role: 'alert' });
  const volverA = id ? `#/personas/${id}` : '#/personas';

  function dibujar() {
    const nota = el('textarea', { rows: '3', placeholder: 'Ej. talla, gustos, ideas de regalo…',
      oninput: (e) => { f.nota = e.target.value; } });
    nota.value = f.nota;

    const guardadaCheck = el('input', { type: 'checkbox', checked: f.guardada,
      onchange: (e) => { f.guardada = e.target.checked; } });

    const estudianteCheck = el('input', { type: 'checkbox', checked: f.estudiante,
      onchange: (e) => { f.estudiante = e.target.checked; f.estudianteTocado = true; dibujar(); } });

    const boton = el('button', { type: 'button', class: 'boton ancho', onclick: () => guardarPersona(boton) },
      'Guardar');

    detallesMas = el('details', { class: 'tarjeta', open: f.verMas, ontoggle: (e) => { f.verMas = e.currentTarget.open; } },
      el('summary', {}, 'Más datos'),
      el('div', { class: 'grupo' },
        campo('Día de cumpleaños', inputTexto(f, 'dia', { inputmode: 'numeric', placeholder: '—' })),
        campo('Mes', selector(f, 'mes', [['', '—'], ...MESES.map((n, k) => [String(k + 1), n])])),
      ),
      campo('Nota', nota),
    );

    c.replaceChildren(...[
      el('a', { href: volverA, class: 'volver' }, '‹ Volver'),
      el('h1', {}, persona ? `Editar ${persona.nombre}` : 'Agregar persona'),
      el('div', { class: 'tarjeta' },
        campo('Nombre', inputTexto(f, 'nombre')),
        el('label', { class: 'check' }, guardadaCheck, 'Mostrar primero al registrar'),
        el('label', { class: 'check' }, estudianteCheck, 'Estudiante'),
        f.estudiante && campo('Valor habitual de clase (opcional)', inputMiles(f, 'valorClase')),
      ),
      el('div', { class: 'tarjeta' },
        campo('Saldo inicial', selector(f, 'deuda',
          [['nada', 'A mano'], ['me_debe', 'Me debe'], ['le_debo', 'Le debo']], dibujar)),
        f.deuda !== 'nada' && campo('Monto', inputMiles(f, 'deudaMonto')),
      ),
      detallesMas,
      zonaErrores,
      boton,
    ].filter(Boolean));
  }

  async function guardarPersona(boton) {
    const errores = [];
    const erroresMas = [];
    const nombre = f.nombre.trim();
    if (!nombre) errores.push('Falta el nombre');
    else if (d.personas.some((p) => p.id !== id && p.nombre.toLowerCase() === nombre.toLowerCase()))
      errores.push('Ya hay una persona con ese nombre');

    const obj = {
      id: persona?.id,
      nombre,
      guardada: f.guardada,
      saldo_inicial: 0,
    };
    if (f.estudianteTocado) obj.estudiante = f.estudiante;
    else if (persona?.estudiante !== undefined) obj.estudiante = persona.estudiante;

    if (f.deuda !== 'nada') {
      const m = parseMonto(f.deudaMonto);
      const fallaMonto = errorDeMonto(m, 1);
      if (fallaMonto) errores.push(fallaMonto);
      else obj.saldo_inicial = f.deuda === 'le_debo' ? -m : m;
    }

    if (Boolean(f.dia) !== Boolean(f.mes)) {
      erroresMas.push('Cumpleaños: falta el día o el mes');
    } else if (f.dia) {
      const dia = Number(f.dia);
      if (!Number.isInteger(dia) || dia < 1 || dia > diasDelMes(2024, Number(f.mes))) erroresMas.push('Ese día no existe en ese mes');
      else obj.cumpleanos = { dia, mes: Number(f.mes) };
    }

    // El regalo estimado ya no se edita: si una persona lo tiene guardado, se conserva
    if (persona?.regalo_estimado !== undefined) obj.regalo_estimado = persona.regalo_estimado;

    if (!f.estudiante) {
      // Sin la marca, el campo no se ve: se conserva lo que ya tenía
      if (persona?.valor_clase !== undefined) obj.valor_clase = persona.valor_clase;
    } else if (f.valorClase.trim() !== '') {
      const v = parseMonto(f.valorClase);
      if (!esMonto(v, 1)) errores.push('El valor de la clase tiene que ser mayor que 0');
      else obj.valor_clase = v;
    }

    if (f.nota.trim()) obj.nota = f.nota.trim();
    // Esta pantalla edita solo el neto: si no cambia, se conservan los montos separados de la partida
    if (persona && obj.saldo_inicial === persona.saldo_inicial) {
      for (const k of ['me_debe_inicial', 'le_debo_inicial', 'nota_saldo']) {
        if (persona[k] !== undefined) obj[k] = persona[k];
      }
    }

    if (errores.length + erroresMas.length > 0) {
      if (erroresMas.length > 0) detallesMas.open = true;
      mostrarErrores(zonaErrores, [...errores, ...erroresMas]);
      return;
    }
    boton.disabled = true;
    try {
      // Cambiar el saldo inicial puede chocar con un saldado o cambiar compensaciones
      if (persona) {
        const revision = revisarAntesDeGuardar(d, { guardar: [{ store: 'personas', obj }] });
        if (revision.errores.length > 0 ||
          (revision.aviso && !(await confirmar(revision.aviso, 'Guardar')))) {
          boton.disabled = false;
          if (revision.errores.length > 0) mostrarErrores(zonaErrores, revision.errores);
          return;
        }
      }
      const guardada = await guardar('personas', obj);
      location.hash = `#/personas/${guardada.id}`;
    } catch (e) {
      boton.disabled = false;
      mostrarErrores(zonaErrores, e.errores ?? [e.message]);
    }
  }

  dibujar();
}

// ---------- Pantalla ----------

// params: [] lista · ['nueva'] nueva persona · [id] detalle · [id, 'editar'] editar · [id, 'saldar'] saldar
export async function renderPersonas(c, params = []) {
  const d = await cargarDatos();
  if (params[0] === 'nueva') formulario(c, d, null);
  else if (params[0] && params[1] === 'editar') formulario(c, d, params[0]);
  else if (params[0] && params[1] === 'saldar') pantallaSaldar(c, d, params[0]);
  else if (params[0]) detallePlan(c, d, params[0], datosOpcionales);
  else lista(c, d);
}
