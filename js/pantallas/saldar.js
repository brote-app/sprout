// Con un plan aprobado: el detalle de una persona (lo que está abierto y sus saldados) y la pantalla Saldar.
import { el, clp, hoy, parseMonto, esMonto, campo, selector, mostrarErrores, mostrarAviso,
  dejarAvisoPendiente, traducirError, errorDeMonto } from '../ui.js';
import { cargarDatos, aplicarCambios } from '../db.js';
import { fechaPartida, esEstudiante, cuentaDePagoDeEstudiantes } from '../clases.js';
import * as libros from '../libro.js';
import { paraPedirle } from '../deposito.js';
import { fechaCorta, inputMiles } from './primer-uso.js';
import { confirmarCambios, devolverAjustes, avisarAntesDeGuardar } from '../componentes/antes-de-guardar.js';

const redibujarPantalla = () => window.dispatchEvent(new Event('hashchange'));
const nombreCuenta = (d, id) => d.cuentas.find((x) => x.id === id)?.nombre ?? '';

// Se mantiene mientras navegas
const plegados = new Map(); // `${personaId}|detalle` o `|saldados` → abierto

const noExiste = (c) => c.replaceChildren(el('p', { class: 'error' }, 'Esa persona no existe.'));

function textoNeto(neto) {
  if (neto > 0) return `Me debe ${clp(neto)}`;
  return neto < 0 ? `Le debo ${clp(-neto)}` : 'A mano';
}

// Qué pasó en un saldado, en una línea
function textoSaldado(m) {
  if (m.monto === 0) return 'Compensación sin transferencia';
  return `${m.direccion === 'me_pago' ? 'Me pagó' : 'Le pagué'} ${clp(m.monto)}`;
}

function plegable(clave, porDefecto, titulo, contenido) {
  return el('details', { class: 'tarjeta', open: plegados.get(clave) ?? porDefecto,
    ontoggle: (e) => { plegados.set(clave, e.currentTarget.open); } },
  el('summary', {}, titulo), ...contenido);
}

// ---------- Lo que hay que pedirle ----------

function tarjetaParaPedirle(d, persona, hoyF) {
  const r = paraPedirle(d, persona.id, hoyF);
  if (!r) return null;
  const fila = (nombre, monto, detalle) => el('div', { class: 'fila-mov' },
    el('span', { class: 'texto-mov' }, el('span', {}, nombre), detalle && el('span', { class: 'suave detalle' }, detalle)),
    el('span', { class: 'monto-mov' }, monto));
  const bloque = (titulo, filas) => filas.length > 0 && [el('p', { class: 'titulo-bloque' }, titulo),
    el('div', { class: 'lista' }, filas.map((x) => fila(x.nombre, clp(x.monto),
      [x.vence && fechaCorta(x.vence, hoyF), x.repetido && 'incluye varios meses'].filter(Boolean).join(' · '))))];
  return el('section', { class: 'tarjeta' },
    el('p', { class: 'suave' }, `Para pedirle · hasta el ${fechaCorta(r.hasta, hoyF)}`),
    el('p', { class: 'numero-medio' }, clp(Math.max(r.total, 0))),
    r.total <= 0 && el('p', { class: 'suave' }, 'Con su saldo a favor alcanza.'),
    r.saldo !== 0 && el('div', { class: 'lista' },
      fila(r.saldo > 0 ? 'Ya te debe' : 'Su saldo a favor', `${r.saldo < 0 ? '−' : ''}${clp(Math.abs(r.saldo))}`)),
    bloque(`Vas a pagar por ${persona.nombre}`, r.porPagar),
    bloque('Por recibir', r.porRecibir));
}

// ---------- Detalle ----------

export function detallePlan(c, d, id, datosOpcionales) {
  const persona = d.personas.find((p) => p.id === id);
  if (!persona) return noExiste(c);
  const hoyF = hoy();
  const libro = libros.libroSiCalza(libros.eventosDePersona(d, id, fechaPartida(d)));
  const zona = el('div', { class: 'errores', role: 'alert' });

  // Una deuda abierta: de dónde viene, cuándo y cuánto falta
  function filaDeuda(deuda) {
    const monto = el('span', { class: 'monto-mov' }, clp(deuda.pendiente));
    const parte = deuda.pendiente < deuda.monto && `de ${clp(deuda.monto)}`;
    const texto = (titulo, detalle) => el('span', { class: 'texto-mov' }, el('span', {}, titulo),
      detalle && el('span', { class: 'suave detalle' }, detalle));
    if (deuda.inicial) {
      return el('div', { class: 'fila-mov' },
        texto('Saldo de la partida', [persona.nota_saldo, parte].filter(Boolean).join(' · ')), monto);
    }
    if (deuda.clase) {
      return el('a', { href: `#/clases/editar/${deuda.id}`, class: 'fila-mov' },
        texto(`Clase · ${fechaCorta(deuda.fecha, hoyF)}`, parte), monto);
    }
    const m = d.movimientos.find((x) => x.id === deuda.id);
    const categoria = d.categorias.find((x) => x.id === m?.categoria_id)?.nombre ??
      (m?.tipo === 'prestamo' ? 'Me pasó plata' : 'Movimiento');
    return el('a', { href: `#/editar/${deuda.id}`, class: 'fila-mov' },
      texto(`${categoria} · ${fechaCorta(deuda.fecha, hoyF)}`, [m?.nota, parte].filter(Boolean).join(' · ')), monto);
  }

  const abiertas = !libro ? [] : [...libro.deudas.values()].filter((x) => x.pendiente > 0).sort(libros.porAntiguedad);
  const lado = (sentido, titulo) => {
    const filas = abiertas.filter((x) => x.sentido === sentido);
    return filas.length > 0 && [el('p', { class: 'titulo-bloque' }, titulo),
      el('div', { class: 'lista' }, filas.map(filaDeuda))];
  };

  // Del último al primero. Solo el último se puede deshacer
  const saldados = d.movimientos.filter((m) => m.tipo === 'pago_persona' && m.persona_id === id)
    .sort(libros.porRegistro).reverse();
  const compensado = (saldadoId) => (libro?.aplicaciones ?? [])
    .filter((a) => a.origen.id === saldadoId && a.via === 'compensacion')
    .reduce((s, a) => s + a.monto, 0) / 2;

  async function deshacer(m) {
    try {
      const datos = await cargarDatos();
      const cambios = { eliminar: [{ store: 'movimientos', id: m.id }] };
      const revision = libros.revisarAntesDeGuardar(datos, cambios);
      if (revision.errores.length > 0) return mostrarErrores(zona, revision.errores);
      const y = compensado(m.id);
      const texto = [
        `¿Deshacer el saldado del ${fechaCorta(m.fecha, hoyF)}?`,
        m.monto > 0 && `Se quita «${textoSaldado(m)}» de ${nombreCuenta(datos, m.cuenta_id)}.`,
        y > 0 && `Se quita la compensación de ${clp(y)}.`,
        revision.aviso,
      ].filter(Boolean).join('\n\n');
      const final = await confirmarCambios(datos, cambios, { aceptar: 'Deshacer', avisos: [texto] });
      if (!final) return;
      await aplicarCambios(final, { deshacer: true });
      mostrarAviso('Saldado deshecho');
      redibujarPantalla();
    } catch (e) {
      mostrarErrores(zona, e.errores ?? [e.message]);
    }
  }

  const filaSaldado = (m, i) => {
    const y = compensado(m.id);
    return el('div', { class: 'fila-mov' },
      el('span', { class: 'texto-mov' },
        el('span', {}, textoSaldado(m)),
        el('span', { class: 'suave detalle' }, [fechaCorta(m.fecha, hoyF), m.monto > 0 && nombreCuenta(d, m.cuenta_id),
          y > 0 && `se compensaron ${clp(y)}`].filter(Boolean).join(' · '))),
      i === 0 && el('button', { type: 'button', class: 'enlace', onclick: () => deshacer(m) }, 'Deshacer'));
  };

  c.replaceChildren(...[
    el('div', { class: 'fila-titulo' },
      el('a', { href: '#/personas', class: 'volver' }, '‹ Personas'),
      el('a', { href: `#/personas/${id}/editar`, class: 'volver' }, 'Editar')),
    el('h1', {}, persona.nombre),
    !libro && el('p', { class: 'aviso' },
      'Hay un saldado que no calza con lo anotado, así que no se puede mostrar el detalle. ' +
      'Deshaz el último saldado.'),
    libro && el('section', { class: 'tarjeta' },
      el('p', { class: libro.neto < 0 ? 'numero-medio negativo' : 'numero-medio' }, textoNeto(libro.neto)),
      el('div', { class: 'acciones-persona' },
        el('a', { href: `#/registrar/para/${id}`, class: 'boton secundario' }, 'Pagué algo'),
        el('a', { href: `#/registrar/de/${id}`, class: libro.neto > 0 ? 'boton' : 'boton secundario' }, 'Me pasó plata')),
      // Con deuda a favor de la otra persona, o si las dos se anulan
      abiertas.length > 0 && libro.neto <= 0 && el('a', { href: `#/personas/${id}/saldar`, class: 'boton ancho-enlace' },
        libro.neto < 0 ? 'Le pagué' : 'Saldar')),
    zona,
    tarjetaParaPedirle(d, persona, hoyF),
    abiertas.length > 0 && plegable(`${id}|detalle`, true, 'Detalle',
      [lado('me_debe', 'Me debe'), lado('le_debo', 'Le debo')].flat().filter(Boolean)),
    saldados.length > 0 && plegable(`${id}|saldados`, false, 'Saldados',
      [el('div', { class: 'lista' }, saldados.map(filaSaldado))]),
    datosOpcionales(d, persona),
  ].filter(Boolean));
}

// ---------- Saldar ----------

export function pantallaSaldar(c, d, id) {
  const persona = d.personas.find((p) => p.id === id);
  if (!persona) return noExiste(c);
  const partida = fechaPartida(d);
  const volver = `#/personas/${id}`;
  if (partida === null) {
    location.hash = volver;
    return;
  }
  const hoyF = hoy();
  const eventos = libros.eventosDePersona(d, id, partida);
  if (!libros.libroSiCalza(eventos)) {
    location.replace(volver);
    return;
  }
  const previo = libros.ultimoSaldado(eventos);
  // sentido: para saber si la cuenta elegida sigue siendo de un cobro o de un pago
  const f = { fecha: hoyF, monto: null, cuenta: '', sentido: null };
  const zona = el('div', { class: 'errores', role: 'alert' });
  let ocupado = false;

  async function confirmarSaldado(p) {
    if (ocupado) return;
    const monto = p.monto === 0 ? 0 : parseMonto(f.monto);
    const errores = [
      p.monto > 0 && errorDeMonto(monto, 1, 'Falta el monto (mayor que 0)'),
      p.monto > 0 && esMonto(monto, 1) && monto > p.monto && `No puede ser más que lo pendiente (${clp(p.monto)})`,
      p.monto > 0 && !f.cuenta && 'Falta la cuenta',
    ].filter(Boolean);
    if (errores.length > 0) return mostrarErrores(zona, errores);

    ocupado = true;
    try {
      const datos = await cargarDatos();
      const mov = { id: crypto.randomUUID(), tipo: 'pago_persona', persona_id: id, monto, fecha: f.fecha,
        ...(monto > 0 && { direccion: p.direccion, cuenta_id: f.cuenta }) };
      const cambios = { guardar: [{ store: 'movimientos', obj: mov }] };
      const revision = libros.revisarAntesDeGuardar(datos, cambios);
      if (revision.errores.length > 0) return mostrarErrores(zona, revision.errores);
      if (!(await avisarAntesDeGuardar(datos, cambios, { mov, hoyF }))) return;
      const final = await confirmarCambios(datos, cambios, { aceptar: 'Confirmar', avisos: [revision.aviso] });
      if (!final) return;
      await aplicarCambios(final);
      dejarAvisoPendiente(`Saldado con ${persona.nombre}`, async () => {
        try {
          await aplicarCambios({ guardar: devolverAjustes(datos, final),
            eliminar: [{ store: 'movimientos', id: mov.id }] }, { deshacer: true });
          redibujarPantalla();
        } catch (e) {
          mostrarAviso(`No se pudo deshacer: ${traducirError(e.errores?.[0] ?? e.message)}`);
        }
      });
      location.hash = volver;
    } catch (e) {
      mostrarErrores(zona, e.errores ?? [e.message]);
    } finally {
      ocupado = false;
    }
  }

  // El motivo por el que no se puede saldar en esa fecha, en palabras (null: se puede)
  function textoErrorFecha(fecha) {
    if (!fecha) return 'Falta la fecha';
    const codigo = libros.errorFechaSaldado(eventos, fecha, { partida, hoy: hoyF });
    if (codigo === 'futura') return 'La fecha no puede ser futura';
    if (codigo === 'antes_de_la_partida') {
      return `La fecha no puede ser anterior a tu partida (${fechaCorta(partida, hoyF)})`;
    }
    if (codigo === 'antes_del_saldado_previo') {
      return `La fecha no puede ser anterior al último saldado con ${persona.nombre} (${fechaCorta(previo.fecha, hoyF)})`;
    }
    return null;
  }

  function dibujar() {
    const errorFecha = textoErrorFecha(f.fecha);
    const p = errorFecha ? null : libros.propuestaSaldado(eventos, f.fecha);
    const hayAlgo = Boolean(p) && (p.monto > 0 || p.compensan > 0);
    if (p && f.monto === null) f.monto = String(p.monto);
    // La cuenta se propone de nuevo solo si cambia entre cobrar y pagar
    if (p && p.monto > 0 && p.direccion !== f.sentido) {
      f.sentido = p.direccion;
      f.cuenta = p.direccion === 'me_pago' && esEstudiante(d, persona) ? cuentaDePagoDeEstudiantes(d) : '';
    }
    const cifra = (texto, valor) => [el('dt', {}, texto), el('dd', {}, p ? clp(valor) : '—')];
    const cuentas = d.cuentas.filter((x) => x.activa).map((x) => [x.id, x.nombre]);
    const desde = previo && previo.fecha > partida ? previo.fecha : partida;
    const fecha = el('input', { type: 'date', value: f.fecha, min: desde, max: hoyF,
      onchange: (e) => { f.fecha = e.target.value; f.monto = null; zona.replaceChildren(); dibujar(); } });

    c.replaceChildren(...[
      el('a', { href: volver, class: 'volver' }, `‹ ${persona.nombre}`),
      el('h1', {}, `Saldar con ${persona.nombre}`),
      el('section', { class: 'tarjeta' }, el('dl', { class: 'desglose' },
        ...cifra('Me debe', p?.meDebe), ...cifra('Le debo', p?.leDebo), ...cifra('Se compensan', p?.compensan))),
      el('div', { class: 'tarjeta' },
        hayAlgo && p.monto > 0 && [
          campo(p.direccion === 'me_pago' ? 'Cobrar' : 'Pagar', inputMiles(f, 'monto')),
          campo('Cuenta', selector(f, 'cuenta', [['', 'Elegir'], ...cuentas])),
        ],
        campo('Fecha', fecha),
        errorFecha && el('p', { class: 'error' }, errorFecha),
        p && !hayAlgo && el('p', { class: 'suave' }, 'No hay nada que saldar hasta esa fecha.')),
      zona,
      el('button', { type: 'button', class: 'boton ancho', disabled: !hayAlgo,
        onclick: () => confirmarSaldado(p) }, 'Confirmar'),
      el('a', { href: volver, class: 'enlace enlace-agregar' }, 'Cancelar'),
    ].flat(Infinity).filter(Boolean));
  }
  dibujar();
}
