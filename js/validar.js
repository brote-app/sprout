// Cada validador recibe un valor y devuelve null si está bien,
// o un texto que explica el problema.

export function diasDelMes(anio, mes) {
  // Día 0 del mes siguiente = último día de este mes. UTC para evitar líos de zona horaria.
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

const texto = (v) => (typeof v === 'string' && v.trim() !== '' ? null : 'debe ser un texto no vacío');
const textoLibre = (v) => (typeof v === 'string' ? null : 'debe ser texto');
const bool = (v) => (typeof v === 'boolean' ? null : 'debe ser true o false');
const entero = (v) => (Number.isSafeInteger(v) ? null : 'debe ser un número entero');
const enteroPositivo = (v) => (Number.isSafeInteger(v) && v > 0 ? null : 'debe ser un entero mayor que 0');
const enteroNoNegativo = (v) => (Number.isSafeInteger(v) && v >= 0 ? null : 'debe ser un entero mayor o igual a 0');
const enteroNoCero = (v) => (Number.isSafeInteger(v) && v !== 0 ? null : 'debe ser un entero distinto de 0');
const id = texto; // referencia a otro registro; que exista se revisa en el paso 2c

const opcion = (...valores) => (v) =>
  valores.includes(v) ? null : `debe ser uno de: ${valores.join(', ')}`;

const rango = (min, max) => (v) =>
  Number.isSafeInteger(v) && v >= min && v <= max ? null : `debe ser un entero entre ${min} y ${max}`;

const color = (v) =>
  typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? null : 'debe ser un color #rrggbb';

const fecha = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'debe tener formato AAAA-MM-DD';
  const [a, m, d] = v.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > diasDelMes(a, m)) return 'no es una fecha real';
  return null;
};

const mes = (v) =>
  typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? null : 'debe tener formato AAAA-MM';

const cumpleanos = (v) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return 'debe ser {dia, mes}';
  if (Object.keys(v).some((k) => k !== 'dia' && k !== 'mes')) return 'solo puede tener dia y mes';
  if (rango(1, 12)(v.mes)) return 'el mes debe estar entre 1 y 12';
  // 2024 es bisiesto: así se permite el 29 de febrero
  if (rango(1, diasDelMes(2024, v.mes))(v.dia)) return 'el día no existe en ese mes';
  return null;
};


const division = (v) => {
  if (!Array.isArray(v) || v.length === 0) return 'debe ser una lista con al menos una persona';
  const vistas = new Set();
  for (const parte of v) {
    if (typeof parte !== 'object' || parte === null || Array.isArray(parte))
      return 'cada parte debe ser {persona_id, monto}';
    if (Object.keys(parte).some((k) => k !== 'persona_id' && k !== 'monto'))
      return 'cada parte solo puede tener persona_id y monto';
    if (texto(parte.persona_id)) return 'cada parte necesita persona_id';
    if (enteroPositivo(parte.monto)) return 'cada parte debe tener un monto entero mayor que 0';
    if (vistas.has(parte.persona_id)) return 'una persona aparece dos veces';
    vistas.add(parte.persona_id);
  }
  return null;
};


const objeto = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const listaConMontos = (v) => Array.isArray(v) && v.every((x) => objeto(x) &&
  Object.keys(x).every((k) => k === 'nombre' || k === 'monto' || k === 'id') &&
  (x.id === undefined || typeof x.id === 'string') &&
  typeof x.nombre === 'string' && Number.isSafeInteger(x.monto));

const MONTOS_DE_MOVIMIENTOS = ['gasto_presupuesto', 'gasto_libre'];
const LISTAS_RESUMEN = ['ajustes', 'categorias', 'anotados'];
const conCampos = (v, campos) => objeto(v) && Object.keys(v).length === campos.length && campos.every((k) => k in v);
const cifrasValidas = (v, montos) => montos.every((k) => Number.isSafeInteger(v[k])) &&
  LISTAS_RESUMEN.every((k) => listaConMontos(v[k]));

// El resumen que queda guardado en un periodo al cerrarlo. Si después se corrige, suma «corregido»
// (cuándo) y «original» (las cifras del cierre)
const resumenCierre = (v) => {
  const montos = [...MONTOS_DE_MOVIMIENTOS, 'ahorro_mes', 'ahorro_acumulado'];
  const corregido = objeto(v) && ('corregido' in v || 'original' in v);
  const campos = ['fecha', ...montos, ...LISTAS_RESUMEN, ...(corregido ? ['corregido', 'original'] : [])];
  if (!conCampos(v, campos)) return 'no tiene la forma de un resumen de cierre';
  if (fecha(v.fecha) || !cifrasValidas(v, montos)) return 'tiene un dato que no es válido';
  if (corregido && (fecha(v.corregido) || !conCampos(v.original, [...MONTOS_DE_MOVIMIENTOS, ...LISTAS_RESUMEN]) ||
    !cifrasValidas(v.original, MONTOS_DE_MOVIMIENTOS))) return 'tiene un dato que no es válido';
  return null;
};

// Marca un campo como opcional (puede no venir)
const opcional = (fn) => ({ fn, opcional: true });

const ausente = (v) => v === undefined || v === null;

// Stores cuyo identificador no es "id"
const SIN_ID = ['config', 'cierres'];

const ESQUEMAS = {
  config: {
    campos: {
      clave: opcion('billetera_id', 'cuenta_ingresos_id', 'url_respaldo', 'token_respaldo', 'personaje',
        'porcentaje_poco_margen', 'ultimo_cambio', 'ultimo_respaldo', 'meta_total', 'meta_total_fecha', 'ultimo_cuadre',
        'notas_ideas'),
      valor: textoLibre,
    },
    reglas: (c) => {
      if (c.clave === 'porcentaje_poco_margen' && !/^(100|[1-9]?[0-9])$/.test(c.valor))
        return ['valor: debe ser un entero entre 0 y 100'];
      if (['ultimo_cambio', 'meta_total_fecha', 'ultimo_cuadre'].includes(c.clave) && fecha(c.valor))
        return [`valor: ${fecha(c.valor)}`];
      if (c.clave === 'ultimo_respaldo') {
        const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d$/.exec(c.valor);
        if (!m || fecha(m[1])) return ['valor: debe tener formato AAAA-MM-DDTHH:MM'];
      }
      if (c.clave === 'notas_ideas' && (c.valor.trim() === '' || c.valor.length > 50000))
        return ['valor: el bloc de ideas va entre 1 y 50.000 caracteres'];
      if (c.clave === 'meta_total' && !(/^[1-9][0-9]*$/.test(c.valor) && Number.isSafeInteger(Number(c.valor))))
        return ['valor: debe ser un monto entero mayor que 0'];
      return [];
    },
  },

  cuentas: {
    campos: {
      nombre: texto,
      tipo: opcion('debito', 'efectivo'),
      saldo_inicial: entero,
      activa: bool,
    },
  },

  categorias: {
    campos: {
      nombre: texto,
      color: color,
      activa: bool,
      aplica_a: opcion('gasto', 'ingreso'),
      tipo_default: opcional(opcion('cotidiano', 'fuera')),
      reembolsable_default: opcional(bool),
      persona_reembolso_default: opcional(id),
      cuenta_id: opcional(id), // cuenta habitual
      a_la_vista: opcional(bool), // elegida en la partida para estar a la vista al registrar
      de_clases: opcional(bool), // la categoría de ingresos por clases
    },
    reglas: (c) => {
      const e = [];
      if (c.aplica_a === 'gasto') {
        if (ausente(c.tipo_default)) e.push('tipo_default: obligatorio en categorías de gasto');
        if (ausente(c.reembolsable_default)) e.push('reembolsable_default: obligatorio en categorías de gasto');
        if (c.reembolsable_default === true && ausente(c.persona_reembolso_default))
          e.push('persona_reembolso_default: obligatorio si es reembolsable');
        if (c.reembolsable_default === false && !ausente(c.persona_reembolso_default))
          e.push('persona_reembolso_default: solo va si es reembolsable');
      } else {
        for (const k of ['tipo_default', 'reembolsable_default', 'persona_reembolso_default', 'cuenta_id', 'a_la_vista']) {
          if (!ausente(c[k])) e.push(`${k}: solo aplica a categorías de gasto`);
        }
      }
      if (c.aplica_a !== 'ingreso' && !ausente(c.de_clases)) e.push('de_clases: solo aplica a categorías de ingreso');
      return e;
    },
  },

  personas: {
    campos: {
      nombre: texto,
      guardada: bool,
      saldo_inicial: entero,
      cumpleanos: opcional(cumpleanos),
      regalo_estimado: opcional(enteroNoNegativo),
      nota: opcional(textoLibre),
      // Deudas y cobros anotados en la partida, por separado. saldo_inicial es su neto
      me_debe_inicial: opcional(enteroPositivo),
      le_debo_inicial: opcional(enteroPositivo),
      nota_saldo: opcional(texto),
      valor_clase: opcional(enteroPositivo), // valor habitual de sus clases
      estudiante: opcional(bool), // si falta, se deduce (ver esEstudiante en clases.js)
    },
    reglas: (p) => {
      const separados = !ausente(p.me_debe_inicial) || !ausente(p.le_debo_inicial);
      if (!separados) return ausente(p.nota_saldo) ? [] : ['nota_saldo: va junto con una deuda o cobro'];
      return p.saldo_inicial === (p.me_debe_inicial ?? 0) - (p.le_debo_inicial ?? 0)
        ? [] : ['saldo_inicial: tiene que ser lo que te debe menos lo que debes'];
    },
  },

    movimientos: {
    campos: {
      fecha: fecha,
      tipo: opcion('gasto', 'ingreso', 'transferencia', 'ajuste', 'pago_persona', 'prestamo'), // prestamo: plata recibida que se debe devolver
      monto: entero, // solo un saldado sin plata puede ser 0 (ver reglas)
      cuenta_id: opcional(id),
      cuenta_destino_id: opcional(id),
      categoria_id: opcional(id),
      tipo_gasto: opcional(opcion('cotidiano', 'fuera')),
      planificado_id: opcional(id),
      reembolsable: opcional(bool),
      persona_reembolso_id: opcional(id),
      division: opcional(division),
      pagado_por_persona_id: opcional(id),
      persona_id: opcional(id),
      direccion: opcional(opcion('me_pago', 'le_pague')),
      nota: opcional(textoLibre),
      pendiente: opcional(texto),
      pendiente_hecho: opcional(bool),
      orden: opcional(enteroPositivo), // orden de registro: lo asigna db.js
    },
    reglas: (m) => {
      const e = [];

      // Campos que solo existen en ciertos tipos
      const soloEn = (campos, tipos) => {
        for (const k of campos) {
          if (!ausente(m[k]) && !tipos.includes(m.tipo)) e.push(`${k}: no aplica a ${m.tipo}`);
        }
      };
      const exige = (k, cuando) => {
        if (ausente(m[k])) e.push(`${k}: obligatorio ${cuando}`);
      };

      soloEn(['cuenta_destino_id'], ['transferencia']);
      soloEn(['categoria_id'], ['gasto', 'ingreso']);
      soloEn(['planificado_id'], ['gasto', 'ingreso', 'transferencia']);
      soloEn(['tipo_gasto', 'reembolsable', 'persona_reembolso_id', 'division', 'pagado_por_persona_id'], ['gasto']);
      soloEn(['persona_id'], ['pago_persona', 'prestamo']);
      soloEn(['direccion'], ['pago_persona']);

      // Un saldado en que ambas deudas son iguales no mueve plata: sin monto, cuenta ni dirección
      const soloCompensa = m.tipo === 'pago_persona' && m.monto === 0;
      if (m.monto === 0 && !soloCompensa) e.push('monto: debe ser un entero distinto de 0');

      // Signo del monto
      if (m.tipo !== 'ajuste' && m.monto < 0)
        e.push('monto: debe ser mayor que 0 (solo los ajustes llevan signo)');

      // Cuenta
      const pagoOtra = m.tipo === 'gasto' && !ausente(m.pagado_por_persona_id);
      if (pagoOtra) {
        if (!ausente(m.cuenta_id)) e.push('cuenta_id: no va si lo pagó otra persona');
      } else if (soloCompensa) {
        for (const k of ['cuenta_id', 'direccion']) {
          if (!ausente(m[k])) e.push(`${k}: no va si el saldado solo compensa`);
        }
      } else {
        exige('cuenta_id', `en ${m.tipo}`);
      }

      if (m.tipo === 'transferencia') {
        exige('cuenta_destino_id', 'en una transferencia');
        if (!ausente(m.cuenta_destino_id) && m.cuenta_destino_id === m.cuenta_id)
          e.push('cuenta_destino_id: debe ser distinta de la cuenta de origen');
      }

      if (m.tipo === 'gasto' || m.tipo === 'ingreso') exige('categoria_id', `en ${m.tipo}`);

      if (m.tipo === 'gasto') {
        exige('tipo_gasto', 'en un gasto');
        exige('reembolsable', 'en un gasto');
        if (m.reembolsable === true) exige('persona_reembolso_id', 'si es reembolsable');
        if (m.reembolsable === false && !ausente(m.persona_reembolso_id))
          e.push('persona_reembolso_id: solo va si es reembolsable');
        if (m.reembolsable === true && pagoOtra)
          e.push('reembolsable y pagado_por_persona_id son excluyentes');
        if (m.division) {
          const suma = m.division.reduce((s, p) => s + p.monto, 0);
          if (suma > m.monto) e.push('division: las partes de otras personas suman más que el monto');
        }
      }

      if (m.tipo === 'pago_persona') {
        exige('persona_id', 'en un pago con persona');
        if (!soloCompensa) exige('direccion', 'en un pago con persona');
      }
      if (m.tipo === 'prestamo') exige('persona_id', 'en un préstamo');

      if (!ausente(m.pendiente_hecho) && ausente(m.pendiente))
        e.push('pendiente_hecho: solo va si hay un pendiente');

      return e;
    },
  },

  parametros: {
    campos: {
      clave: opcion('monto_cotidiano_mensual', 'ahorro_mensual'),
      valor: enteroNoNegativo,
      desde: mes,
    },
  },

  ahorro: {
    campos: {
      fecha: fecha,
      monto: enteroNoCero,
      nota: opcional(textoLibre),
      mes: opcional(mes),
      inicial: opcional(bool), // lo que ya tenías guardado al empezar (cuenta dentro del mínimo)
      baja_minimo: opcional(enteroPositivo), // cuánto bajó el mínimo de ahorro con este retiro (confirmado)
      repone_minimo: opcional(enteroPositivo), // cuánto del mínimo bajado se recupera al devolver plata
      orden: opcional(enteroPositivo), // orden de registro: lo asigna db.js
    },
    reglas: (a) => [
      !ausente(a.baja_minimo) && !(a.monto < 0) && 'baja_minimo: solo va al sacar plata del ahorro',
      !ausente(a.repone_minimo) && !(a.monto > 0 && ausente(a.mes) && a.repone_minimo <= a.monto) &&
        'repone_minimo: solo va al guardar con "Mover ahorro", y no puede superar el monto',
    ].filter(Boolean),
  },

  fijos: {
    campos: {
      nombre: texto,
      tipo: opcion('gasto', 'ingreso'),
      categoria_id: id,
      cuenta_id: id,
      monto: enteroPositivo,
      frecuencia: opcion('mensual', 'anual'),
      mes_anual: opcional(rango(1, 12)),
      activo: bool,
    },
    reglas: (f) => {
      if (f.frecuencia === 'anual' && ausente(f.mes_anual)) return ['mes_anual: obligatorio si es anual'];
      if (f.frecuencia === 'mensual' && !ausente(f.mes_anual)) return ['mes_anual: solo va si es anual'];
      return [];
    },
  },

  planificados: {
    campos: {
      mes: mes,
      nombre: texto,
      tipo: opcion('gasto', 'ingreso', 'traspaso', 'tramite'), // los dos últimos son de «Por hacer»
      categoria_id: opcional(id), // solo gastos e ingresos
      cuenta_id: opcional(id), // un ingreso por venir puede no tenerla: se elige al recibirlo. En un traspaso, el origen
      cuenta_destino_id: opcional(id), // solo traspasos
      monto_estimado: enteroNoNegativo,
      // Los pagos no se guardan aquí: son los movimientos con planificado_id = este id.
      // Que el estado calce con la suma de los pagos se revisa en db.js.
      estado: opcion('pendiente', 'hecho', 'cancelado'),
      hecho_a_mano: opcional(bool), // marcado hecho antes de que los pagos completen el estimado
      fijo_id: opcional(id),
      persona_id: opcional(id), // regalos de cumpleaños: de quién es el regalo
      pasado_de: opcional(mes), // si se pasó de mes: el mes del que viene
      nota: opcional(textoLibre), // se propone como nota al registrar el pago
      vence: opcional(fecha),
      // La marca «presupuesto / libre» que tenía la categoría al anotar el gasto
      tipo_gasto: opcional(opcion('cotidiano', 'fuera')),
      // Ya no se usan (el presupuesto lo decide la marca); se admiten en datos guardados antes
      traspasado: opcional(enteroPositivo),
      traspaso_periodo_id: opcional(id),
      cada_mes: opcional(bool), // se repite cada mes a partir de «vence»
      dia_mensual: opcional(rango(1, 31)), // el día con que se repite (un 31 vuelve al 31 después de febrero)
      grupo_id: opcional(id), // cuando algo llega en partes: une lo recibido con el resto
      orden: opcional(enteroPositivo), // orden de registro: lo asigna db.js
    },
    reglas: (p) => {
      const e = [];
      if (p.tipo === 'gasto' && ausente(p.cuenta_id)) e.push('cuenta_id: obligatorio en un gasto');
      const conCategoria = p.tipo === 'gasto' || p.tipo === 'ingreso';
      if (conCategoria && ausente(p.categoria_id)) e.push(`categoria_id: obligatorio en un ${p.tipo}`);
      if (!conCategoria && !ausente(p.categoria_id)) e.push(`categoria_id: no va en un ${p.tipo}`);
      if (p.tipo === 'traspaso') {
        if (ausente(p.cuenta_id)) e.push('cuenta_id: obligatorio en un traspaso');
        if (ausente(p.cuenta_destino_id)) e.push('cuenta_destino_id: obligatorio en un traspaso');
        else if (p.cuenta_destino_id === p.cuenta_id) e.push('cuenta_destino_id: debe ser distinta de la cuenta de origen');
        if (p.monto_estimado === 0) e.push('monto_estimado: debe ser un entero mayor que 0');
      } else if (!ausente(p.cuenta_destino_id)) {
        e.push('cuenta_destino_id: solo aplica a traspasos');
      }
      if (p.tipo === 'tramite') {
        if (!ausente(p.cuenta_id)) e.push('cuenta_id: no va en un trámite');
        if (p.monto_estimado !== 0) e.push('monto_estimado: un trámite no lleva monto');
      }
      if (p.cada_mes === true && ausente(p.vence)) e.push('cada_mes: necesita una fecha');
      if (!ausente(p.dia_mensual) && p.cada_mes !== true) e.push('dia_mensual: solo va si se repite cada mes');
      if (ausente(p.traspasado) !== ausente(p.traspaso_periodo_id))
        e.push('traspasado: va junto con traspaso_periodo_id');
      if (!ausente(p.traspasado) && p.tipo !== 'gasto') e.push('traspasado: solo aplica a gastos');
      if (!ausente(p.tipo_gasto) && p.tipo !== 'gasto') e.push('tipo_gasto: solo aplica a gastos');
      if (!ausente(p.hecho_a_mano) && p.estado !== 'hecho') e.push('hecho_a_mano: solo va si está hecho');
      if (!ausente(p.pasado_de) && p.pasado_de >= p.mes) e.push('pasado_de: tiene que ser un mes anterior al del planificado');
      return e;
    },
  },

  clases: {
    campos: {
      persona_id: id,
      fecha: fecha,
      monto: enteroPositivo,
      ya_me_pago: opcional(bool), // se pagó al anotarla: no pasa por «Me debe»
      cuenta_id: opcional(id), // a qué cuenta entró, con «Ya me pagó»
      orden: opcional(enteroPositivo), // orden de registro: lo asigna db.js
    },
    reglas: (c) => {
      if (c.ya_me_pago === true) return ausente(c.cuenta_id) ? ['cuenta_id: obligatorio si ya te pagó'] : [];
      return ausente(c.cuenta_id) ? [] : ['cuenta_id: solo va si ya te pagó'];
    },
  },

  // Sistema anterior de clases: ya no se escriben; se admiten en datos y respaldos guardados antes
  tarifas_clase: {
    campos: {
      persona_id: id,
      valor: enteroPositivo,
      desde: mes, // vale desde ese mes hasta que haya otro precio más nuevo
    },
  },

  cobros_clase: {
    campos: {
      persona_id: id,
      mes: mes, // mes de las clases cobradas
      fecha: fecha, // cuándo se cobró
      cantidad: enteroPositivo,
      monto: enteroPositivo,
      orden: opcional(enteroPositivo), // orden de registro: lo asigna db.js
    },
  },

  // Un periodo va desde que se aprueba un plan hasta que se aprueba el siguiente
  periodos: {
    campos: {
      fecha: fecha, // cuándo se aprobó el plan
      orden: opcional(enteroPositivo), // orden de registro: lo asigna db.js
      cierre_estimado: fecha,
      presupuesto: enteroNoNegativo, // B
      meta_ahorro: enteroNoNegativo, // M0
      resumen: opcional(resumenCierre), // se escribe al cerrar el periodo
    },
    reglas: (p) => (p.cierre_estimado > p.fecha ? []
      : ['cierre_estimado: debe ser posterior a la fecha del plan']),
  },

  cierres: {
    campos: {
      mes: mes,
      fecha: fecha,
      gastado_cotidiano: entero,
      saldo_cotidiano: entero,
      extra_al_cierre: entero,
      objetivo_billetera: entero,
      transferencia_sugerida: entero,
      transferencia_hecha: bool,
      nota: opcional(textoLibre),
      desbloqueado: opcional(bool), // desbloqueado desde Ajustes: sus movimientos se pueden editar
    },
  },

  escenarios: {
    campos: {
      nombre: texto,
    },
  },

  items_escenario: {
    campos: {
      escenario_id: id,
      nombre: texto,
      fecha: fecha,
      monto: enteroPositivo,
      tipo: opcion('gasto', 'ingreso'),
      activo: bool,
    },
  },
};

export class ErrorValidacion extends Error {
  constructor(errores) {
    super(errores.join(' · '));
    this.name = 'ErrorValidacion';
    this.errores = errores;
  }
}

// Devuelve la lista de problemas del registro (vacía si está todo bien)
export function validar(store, obj) {
  const esquema = ESQUEMAS[store];
  if (!esquema) return [`${store}: todavía no tiene validación, no se puede guardar`];
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return ['el registro debe ser un objeto'];

  const errores = [];
  const conId = !SIN_ID.includes(store);

  // 1. Campos desconocidos
  for (const k of Object.keys(obj)) {
    if (k === 'id' && conId) continue;
    if (!(k in esquema.campos)) errores.push(`${k}: campo desconocido`);
  }
  if (conId && texto(obj.id)) errores.push('id: falta o no es válido');

  // 2. Cada campo
  for (const [k, regla] of Object.entries(esquema.campos)) {
    const { fn, opcional: esOpcional } = typeof regla === 'function' ? { fn: regla, opcional: false } : regla;
    if (ausente(obj[k])) {
      if (!esOpcional) errores.push(`${k}: obligatorio`);
      continue;
    }
    const problema = fn(obj[k]);
    if (problema) errores.push(`${k}: ${problema}`);
  }

  // 3. Reglas entre campos (solo si los campos ya están bien, para no duplicar mensajes)
  if (errores.length === 0 && esquema.reglas) errores.push(...esquema.reglas(obj));

  return errores;
}