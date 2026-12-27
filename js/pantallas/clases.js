import { chevron } from '../ui.js';
// Clases: lo del periodo por persona, con su estado de pago, y el formulario para anotar o corregir.
import { el, clp, hoy, MESES, parseMonto, esMonto, campo, inputTexto, selector, mostrarErrores,
  mostrarAviso, dejarAvisoPendiente, traducirError, errorDeMonto } from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';
import { mesDe } from '../calc.js';
import * as cl from '../clases.js';
import { revisarAntesDeGuardar, avisoDeCompensacion } from '../libro.js';
import { inverso } from '../porvenir.js';
import { fechaCorta, inputMiles } from './primer-uso.js';
import { confirmarCambios, devolverAjustes } from '../componentes/antes-de-guardar.js';

const NUEVA = '__nueva__';
const plural = (n) => `${n} ${n === 1 ? 'clase' : 'clases'}`;
const nombreMes = (mes) => `${MESES[Number(mes.slice(5)) - 1]} ${mes.slice(0, 4)}`;

// Se mantiene mientras navegas
const abiertas = new Set(); // personas con el detalle desplegado
let verMeses = false;

const TEXTO_ESTADO = { pendiente: 'Pendiente', parcial: 'Parcial', pagada: 'Pagada', sin_calzar: 'No se puede calcular' };

function filaClase(x, titulo, hoyF) {
  const estado = x.estado === 'pagada' && x.compensacion ? 'Pagada · compensación' : TEXTO_ESTADO[x.estado];
  return el('a', { href: `#/clases/editar/${x.clase.id}`, class: 'fila-mov' },
    el('span', { class: 'texto-mov' },
      el('span', {}, titulo ?? fechaCorta(x.clase.fecha, hoyF)),
      el('span', { class: 'suave detalle' }, x.estado === 'parcial' ? `${estado} · faltan ${clp(x.falta)}` : estado)),
    el('span', { class: 'monto-mov' }, clp(x.clase.monto)));
}

function lista(c, d) {
  const hoyF = hoy();
  const vista = cl.vistaClases(d);

  const dibujar = () => {
    const grupos = vista.grupos.map((g) => {
      const abierta = abiertas.has(g.personaId);
      return el('li', {},
        el('button', { type: 'button', class: 'fila-mov fila-clase', 'aria-expanded': String(abierta),
          onclick: () => {
            if (abierta) abiertas.delete(g.personaId);
            else abiertas.add(g.personaId);
            dibujar();
          } },
        el('span', { class: 'texto-mov' }, el('span', {}, g.nombre),
          el('span', { class: 'suave detalle' }, `${plural(g.cantidad)} · ${clp(g.total)}`)),
        chevron(abierta)),
        abierta && el('div', { class: 'lista panel-estudiante' }, g.filas.map((x) => filaClase(x, null, hoyF))));
    });

    const mesActual = mesDe(hoyF);
    const meses = cl.historialMeses(d, mesActual);
    const promedio = cl.promedioAnteriores(meses, mesActual);
    const maximo = Math.max(...meses.map((h) => h.total), 1);
    const mesAMes = meses.length > 0 && el('details', { class: 'tarjeta', open: verMeses,
      ontoggle: (e) => { verMeses = e.currentTarget.open; } },
    el('summary', {}, 'Mes a mes'),
    promedio !== null && el('p', { class: 'suave' }, `Promedio de los meses anteriores: ${clp(promedio)}`),
    [...meses].reverse().slice(0, 12).map((h) => {
      const relleno = el('div', { class: 'relleno' });
      relleno.style.width = `${Math.round((h.total / maximo) * 100)}%`;
      return el('div', { class: 'fila-mes-clases' },
        el('span', {}, nombreMes(h.mes)),
        el('div', { class: 'barra-progreso' }, relleno),
        el('span', { class: 'suave detalle' }, `${plural(h.cantidad)} · ${clp(h.total)}`));
    }));

    c.replaceChildren(...[
      el('div', { class: 'fila-titulo cabecera-clases' }, el('h1', {}, 'Clases'),
        el('a', { href: '#/clases/anotar', class: 'boton' }, '+ Anotar clase')),
      el('section', { class: 'tarjeta' },
        el('p', { class: 'etiqueta' }, 'Este periodo'),
        vista.cantidad === 0 ? el('p', { class: 'suave' }, 'Sin clases en este periodo.')
          : el('p', { class: 'numero-medio' }, `${plural(vista.cantidad)} · ${clp(vista.total)}`),
        grupos.length > 0 && el('ul', { class: 'lista' }, grupos)),
      vista.antes.length > 0 && el('section', { class: 'tarjeta' },
        el('p', { class: 'etiqueta' }, 'Pendientes de antes'),
        el('div', { class: 'lista' }, vista.antes.map((x) =>
          filaClase(x, `${x.nombre} · ${fechaCorta(x.clase.fecha, hoyF)}`, hoyF)))),
      mesAMes,
    ].filter(Boolean));
  };
  dibujar();
}

// ---------- Anotar y corregir ----------

function formulario(c, d, original) {
  const habitualDe = (id) => d.personas.find((p) => p.id === id)?.valor_clase;
  const f = {
    persona: original?.persona_id ?? '',
    nombre: '',
    fecha: original?.fecha ?? hoy(),
    monto: original ? String(original.monto) : '',
    montoPropuesto: '', // el que puso el valor habitual, para no pisar lo que se escribió
    yaMePago: Boolean(original?.ya_me_pago),
    cuenta: original?.cuenta_id ?? cl.cuentaDePagoDeEstudiantes(d),
  };
  const zona = el('div', { class: 'errores', role: 'alert' });
  let ocupado = false;

  const alElegirPersona = () => {
    if (!original && (f.monto === '' || f.monto === f.montoPropuesto)) {
      f.monto = String(habitualDe(f.persona) ?? '');
      f.montoPropuesto = f.monto;
    }
    dibujar();
  };

  // Hace una acción sin que se pueda repetir mientras corre
  async function hacer(accion) {
    if (ocupado) return;
    ocupado = true;
    try {
      await accion();
    } catch (e) {
      mostrarErrores(zona, e.errores ?? [e.message]);
    } finally {
      ocupado = false;
    }
  }

  const guardarClase = () => hacer(async () => {
    const monto = parseMonto(f.monto);
    const nombre = f.nombre.trim();
    const errores = [
      !f.persona && 'Falta la persona',
      f.persona === NUEVA && !nombre && 'Falta el nombre',
      f.persona === NUEVA && d.personas.some((p) => p.nombre.toLowerCase() === nombre.toLowerCase()) &&
        'Ya hay una persona con ese nombre. Si toma clases, activa «Estudiante» en su ficha (Más → Personas).',
      !f.fecha && 'Falta la fecha',
      f.fecha && cl.errorFechaClase(d, f.fecha),
      errorDeMonto(monto, 1, 'Falta el monto (mayor que 0)'),
      f.yaMePago && !f.cuenta && 'Falta la cuenta',
    ].filter(Boolean);
    if (errores.length > 0) return mostrarErrores(zona, errores);

    const datos = await cargarDatos();
    const nueva = f.persona === NUEVA
      ? { id: crypto.randomUUID(), nombre, guardada: true, saldo_inicial: 0, estudiante: true } : null;
    const personaId = nueva?.id ?? f.persona;
    const clase = { id: original?.id ?? crypto.randomUUID(), persona_id: personaId, fecha: f.fecha, monto,
      ...(f.yaMePago && { ya_me_pago: true, cuenta_id: f.cuenta }),
      ...(original?.orden !== undefined && { orden: original.orden }) };

    let guardar;
    if (original) {
      guardar = [...(nueva ? [{ store: 'personas', obj: nueva }] : []), { store: 'clases', obj: clase }];
    } else {
      guardar = cl.cambiosAlAnotar(nueva ? { ...datos, personas: [...datos.personas, nueva] } : datos, clase);
      if (nueva && !guardar.some((x) => x.store === 'personas')) guardar.unshift({ store: 'personas', obj: nueva });
    }

    const avisos = [];
    if (original) {
      const revision = revisarAntesDeGuardar(datos, { guardar });
      if (revision.errores.length > 0) return mostrarErrores(zona, revision.errores);
      avisos.push(revision.aviso);
    }
    const final = await confirmarCambios(datos, { guardar }, { avisos });
    if (!final) return;
    const frase = !original && avisoDeCompensacion(datos, final, clase.id, hoy());
    await aplicarCambios(final);

    if (original) {
      const volver = inverso(datos, final);
      dejarAvisoPendiente('Cambios guardados', async () => {
        try {
          await aplicarCambios(volver, { deshacer: true });
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch (e) {
          mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
        }
      });
    } else {
      const quien = nombre || d.personas.find((p) => p.id === personaId).nombre;
      // Deshacer: se borra la clase y la persona vuelve a como estaba (o se borra, si era nueva)
      const previa = datos.personas.find((p) => p.id === personaId);
      dejarAvisoPendiente([`Clase anotada: ${quien}`, frase].filter(Boolean).join('. '), async () => {
        try {
          const tocoPersona = guardar.some((x) => x.store === 'personas');
          await aplicarCambios({
            guardar: [...(tocoPersona && previa ? [{ store: 'personas', obj: previa }] : []),
              ...devolverAjustes(datos, final)],
            eliminar: [{ store: 'clases', id: clase.id }, ...(nueva ? [{ store: 'personas', id: nueva.id }] : [])],
          }, { deshacer: true });
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch (e) {
          mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
        }
      });
    }
    abiertas.add(personaId);
    location.hash = '#/clases';
  });

  const eliminarClase = () => hacer(async () => {
    const datos = await cargarDatos();
    const cambios = { eliminar: [{ store: 'clases', id: original.id }] };
    const revision = revisarAntesDeGuardar(datos, cambios);
    if (revision.errores.length > 0) return mostrarErrores(zona, revision.errores);
    const cuenta = d.cuentas.find((x) => x.id === original.cuenta_id)?.nombre;
    const avisos = [
      '¿Eliminar esta clase?',
      original.ya_me_pago && `Al eliminarla también se quita su ingreso de ${clp(original.monto)} en ${cuenta}.`,
      revision.aviso,
    ].filter(Boolean);
    const final = await confirmarCambios(datos, cambios, { aceptar: 'Eliminar', avisos });
    if (!final) return;
    await aplicarCambios(final);
    dejarAvisoPendiente('Clase eliminada', async () => {
      try {
        await aplicarCambios({ guardar: [{ store: 'clases', obj: original }, ...devolverAjustes(datos, final)] },
          { deshacer: true });
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } catch (e) {
        mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
      }
    });
    location.hash = '#/clases';
  });

  function dibujar() {
    // Solo estudiantes. Al corregir, se mantiene la persona de la clase aunque ya no tenga la marca
    const personas = d.personas.filter((p) => cl.esEstudiante(d, p) || p.id === original?.persona_id)
      .map((p) => [p.id, p.nombre]);
    const cuentas = d.cuentas.filter((x) => x.activa || x.id === original?.cuenta_id).map((x) => [x.id, x.nombre]);
    const fecha = el('input', { type: 'date', value: f.fecha, min: cl.fechaPartida(d),
      oninput: (e) => { f.fecha = e.target.value; }, onchange: dibujar });
    const casilla = el('input', { type: 'checkbox', checked: f.yaMePago,
      onchange: (e) => { f.yaMePago = e.target.checked; dibujar(); } });

    c.replaceChildren(...[
      el('a', { href: '#/clases', class: 'volver' }, '‹ Clases'),
      el('h1', {}, original ? 'Corregir clase' : 'Anotar clase'),
      el('div', { class: 'tarjeta' },
        campo('Persona', selector(f, 'persona', [['', 'Elegir'], ...personas, [NUEVA, '+ Agregar estudiante…']], alElegirPersona)),
        f.persona === NUEVA && campo('Nombre', inputTexto(f, 'nombre', { autocomplete: 'off' })),
        campo('Fecha', fecha),
        f.fecha > hoy() && el('p', { class: 'suave nota-seccion' }, 'Queda agendada: cuenta como por cobrar desde ahora.'),
        campo('Monto', inputMiles(f, 'monto')),
        el('label', { class: 'check' }, casilla, 'Ya me pagó'),
        f.yaMePago && campo('Cuenta', selector(f, 'cuenta', [['', 'Elegir'], ...cuentas]))),
      zona,
      el('button', { type: 'button', class: 'boton ancho', onclick: guardarClase }, original ? 'Guardar cambios' : 'Guardar'),
      original && el('div', { class: 'zona-aparte' },
        el('button', { type: 'button', class: 'boton secundario ancho peligro', onclick: eliminarClase }, 'Eliminar clase')),
    ].filter(Boolean));
  }
  dibujar();
}

// params: [] la lista · ['anotar'] clase nueva · ['editar', id]
export async function renderClases(c, params = []) {
  const d = await cargarDatos();
  if (params[0] === 'anotar') return formulario(c, d, null);
  if (params[0] === 'editar') {
    const clase = d.clases.find((x) => x.id === params[1]);
    if (!clase) {
      c.replaceChildren(el('p', { class: 'suave' }, 'Esa clase ya no está.'),
        el('a', { href: '#/clases', class: 'enlace enlace-agregar' }, '‹ Clases'));
      return;
    }
    return formulario(c, d, clase);
  }
  lista(c, d);
}
