// Lo que se pregunta antes de guardar un cambio: si un ajuste de cuadre ya lo
// compensaba y, si toca un mes cerrado, el aviso de que su resumen se recalcula
import { el, clp, preguntar, confirmar } from '../ui.js';
import { cuadresAfectados, descontarDeAjuste, saldoCuenta, resumenesCorregidos } from '../calc.js';
import { conCambios } from '../libro.js';
import { mesesCerrados, totalesDelPeriodo } from '../cierre-plan.js';
import { fechaCorta } from '../pantallas/primer-uso.js';
import { duplicadoDe, textoDeRepetido, cuentasQueBajan, textoDeSaldo } from '../revisiones.js';

const conSigno = (n) => (n > 0 ? `+ ${clp(n)}` : `− ${clp(-n)}`);

const PREGUNTAS = {
  agregar: (cuando, cuenta) => `Cuando cuadraste el ${cuando}, ¿esta plata ya se había movido en ${cuenta}?`,
  corregir: (cuando, cuenta) => `¿El ajuste del ${cuando} en ${cuenta} ya compensaba lo que estás corrigiendo?`,
  borrar: (cuando, cuenta) => `¿El ajuste del ${cuando} en ${cuenta} ya compensaba lo que estás borrando?`,
};

// Por cada cuenta pregunta por el ajuste más antiguo que pudo compensarlo; con «No», por el siguiente.
// Devuelve los cambios (con los ajustes que haya que modificar) o null si se canceló
async function preguntarPorCuadres(datos, cambios) {
  let final = cambios;
  const saldoCon = (c, id) => clp(saldoCuenta(conCambios(datos, c), id));
  for (const { cuenta, ajustes, accion } of cuadresAfectados(datos, cambios)) {
    for (const caso of ajustes) {
      const { ajuste, delta } = caso;
      const siEstaba = descontarDeAjuste(final, caso);
      const nuevo = ajuste.monto - delta;
      const efecto = nuevo === 0 ? `Se elimina el ajuste de ${conSigno(ajuste.monto)}`
        : `El ajuste pasa de ${conSigno(ajuste.monto)} a ${conSigno(nuevo)}`;
      const respuesta = await preguntar(PREGUNTAS[accion](fechaCorta(ajuste.fecha), cuenta.nombre), [
        { valor: 'si', texto: 'Sí', detalle: `${efecto} · ${cuenta.nombre} queda en ${saldoCon(siEstaba, cuenta.id)}` },
        { valor: 'no', texto: 'No', detalle: `El ajuste sigue igual · ${cuenta.nombre} queda en ${saldoCon(final, cuenta.id)}` },
      ], el('p', { class: 'suave nota-seccion' }, 'Si dudas, mira cuál de los dos saldos coincide con tu cuenta.'));
      if (respuesta === null) return null;
      if (respuesta === 'si') {
        final = siEstaba;
        break;
      }
    }
  }
  return final;
}

// El mes de un periodo cerrado, dicho como el rango que cubrió
export const nombreDeMesCerrado = (p) => `${fechaCorta(p.fecha)} – ${fechaCorta(p.resumen.fecha)}`;

// Los ingresos y saldos de un mes cerrado se calculan al mirarlo: no marcan «Corregido», pero se avisa que cambian
export function cambiosEnTotales(datos, despues) {
  return mesesCerrados(datos).flatMap((p) => {
    const [antes, luego] = [datos, despues].map((x) => totalesDelPeriodo(x, p, p.resumen, p.resumen.fecha));
    const que = [
      antes.ingresos !== luego.ingresos && 'los ingresos',
      Object.keys({ ...antes.saldos, ...luego.saldos }).some((id) => antes.saldos[id] !== luego.saldos[id]) && 'los saldos',
    ].filter(Boolean).join(' y ');
    return que ? [{ periodo: p, que }] : [];
  });
}

function avisoDeMesesCerrados(datos, cambios) {
  const despues = conCambios(datos, cambios);
  const corregidos = resumenesCorregidos(datos, despues, '');
  const deTotales = cambiosEnTotales(datos, despues).filter((x) => !corregidos.some((p) => p.id === x.periodo.id))
    .map((x) => `Cambian ${x.que} del mes cerrado ${nombreDeMesCerrado(x.periodo)}.`);
  const textos = corregidos.map((p) => (
    'corregido' in p.resumen
      ? `Cambia el resumen del mes cerrado ${nombreDeMesCerrado(p)}: quedará «Corregido».`
      : `El resumen del mes cerrado ${nombreDeMesCerrado(p)} vuelve a como estaba al cerrarlo.`));
  return [...textos, ...deTotales].join('\n') || null;
}

// «avisos»: lo que quien guarda ya iba a confirmar. Va todo en una sola confirmación.
// Devuelve los cambios que hay que aplicar, o null si se canceló
export async function confirmarCambios(datos, cambios, { aceptar = 'Guardar', avisos = [] } = {}) {
  const final = await preguntarPorCuadres(datos, cambios);
  if (!final) return null;
  const texto = [...avisos, avisoDeMesesCerrados(datos, final)].filter(Boolean).join('\n\n');
  if (texto && !(await confirmar(texto, aceptar))) return null;
  return final;
}

// Para un «Deshacer» escrito a mano: lo que devuelve los ajustes como estaban.
// Solo para cambios cuyos únicos movimientos modificados son esos ajustes
export function devolverAjustes(datos, final) {
  const ids = [...(final.guardar ?? []).filter((c) => c.store === 'movimientos' && c.obj.tipo === 'ajuste')
    .map((c) => c.obj.id), ...(final.eliminar ?? []).filter((c) => c.store === 'movimientos').map((c) => c.id)];
  return datos.movimientos.filter((m) => m.tipo === 'ajuste' && ids.includes(m.id))
    .map((obj) => ({ store: 'movimientos', obj }));
}

// Avisos antes de guardar un movimiento: ya hay uno idéntico (solo en uno nuevo), o una cuenta quedaría
// bajo cero o, la del ahorro, bajo el ahorro apartado. Un ajuste de cuadre no avisa: justo corrige el saldo.
// Devuelve true si se sigue (no había nada que decir, o se eligió guardar igual) y false si se vuelve a revisar
export async function avisarAntesDeGuardar(datos, cambios, { mov = null, hoyF, duplicados = true } = {}) {
  if (mov?.tipo === 'ajuste') return true;
  const repetido = duplicados && mov && duplicadoDe(datos, mov);
  const saldos = cuentasQueBajan(datos, cambios);
  if (!repetido && saldos.length === 0) return true;
  const lineas = [repetido && textoDeRepetido(datos, mov, hoyF), ...saldos.map(textoDeSaldo)].filter(Boolean);
  const soloRepetido = Boolean(repetido) && saldos.length === 0;
  const respuesta = await preguntar(
    soloRepetido ? `${lineas[0]} ¿Es otro?` : 'Revisa antes de guardar',
    [{ valor: 'si', texto: soloRepetido ? 'Sí, es otro' : 'Guardar igual' }],
    soloRepetido ? null : el('div', {}, lineas.map((l) => el('p', { class: 'suave nota-seccion' }, l))),
    soloRepetido ? 'Cancelar' : 'Revisar');
  return respuesta === 'si';
}
