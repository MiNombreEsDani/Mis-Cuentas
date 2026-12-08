// ═════════════════════════════════════════════════════════════
//  MIS CUENTAS · cálculos de la cartera de acciones
//  (sin dependencias: se puede probar por separado)
// ═════════════════════════════════════════════════════════════
//
//  Cada operación: { id, empresa, ticker, tipo: 'compra'|'venta', fecha: 'AAAA-MM-DD',
//                    acciones, precio, importe }
//    compra → importe = dinero invertido (con comisiones)
//    venta  → importe = dinero recibido (ya sin comisiones)
//
//  Las ventas se casan con las compras por orden de antigüedad (FIFO: primero se
//  venden las acciones que compraste antes). Es el método que usa Hacienda en España.
//  El coste de cada acción vendida incluye la comisión que pagaste al comprarla.

const CASI_CERO = 1e-9;

export function diasEntre(desde, hasta) {
  return Math.round((Date.parse(hasta) - Date.parse(desde)) / 864e5);
}

const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

//  precios: { 'nvidia': { precio, actualizado } } → último precio conocido de cada compañía (opcional)
export function calcularCartera(ops, hoy = hoyISO(), precios = {}) {
  const empresas = new Map();
  const ventas = [];
  const ordenadas = [...ops].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : (a.id ?? Infinity) - (b.id ?? Infinity)));

  for (const o of ordenadas) {
    const clave = o.empresa.trim().toLowerCase();
    if (!empresas.has(clave)) empresas.set(clave, { clave, empresa: o.empresa.trim(), ticker: null, lotes: [], ops: [], ventas: [],
      aportado: 0, recibido: 0, comisiones: 0, resultado: 0, costeVendido: 0 });
    const e = empresas.get(clave);
    if (o.ticker) e.ticker = o.ticker;
    e.ops.push(o);
    const acciones = Number(o.acciones), precio = Number(o.precio), importe = Number(o.importe);

    if (o.tipo === 'compra') {
      e.lotes.push({ acciones, coste: importe, bruto: precio * acciones, fecha: o.fecha });
      e.aportado += importe;
      e.comisiones += importe - precio * acciones;
      continue;
    }

    // venta: consumir lotes de compra, del más antiguo al más nuevo
    let quedan = acciones, coste = 0, primeraCompra = null;
    while (quedan > CASI_CERO && e.lotes.length) {
      const l = e.lotes[0];
      const usa = Math.min(quedan, l.acciones);
      const parte = usa / l.acciones;
      coste += l.coste * parte;
      l.coste -= l.coste * parte; l.bruto -= l.bruto * parte; l.acciones -= usa;
      quedan -= usa;
      primeraCompra ??= l.fecha;
      if (l.acciones <= CASI_CERO) e.lotes.shift();
    }
    const v = {
      op: o, empresa: e.empresa, fecha: o.fecha, acciones, precio, recibido: importe, coste,
      comision: precio * acciones - importe,
      ganancia: importe - coste,
      rentabilidad: coste > 0 ? (importe - coste) / coste : NaN,
      dias: primeraCompra ? diasEntre(primeraCompra, o.fecha) : 0,
      faltan: quedan > CASI_CERO ? quedan : 0,       // > 0 = vendiste más acciones de las que tenías
    };
    e.ventas.push(v); ventas.push(v);
    e.recibido += importe; e.comisiones += v.comision; e.resultado += v.ganancia; e.costeVendido += coste;
  }

  // posición que sigue abierta en cada empresa (lo que queda sin vender)
  const lista = [...empresas.values()].map(e => {
    const acciones = e.lotes.reduce((s, l) => s + l.acciones, 0);
    const invertido = e.lotes.reduce((s, l) => s + l.coste, 0);      // con comisiones
    const real = e.lotes.reduce((s, l) => s + l.bruto, 0);           // precio × acciones (sin comisiones)
    const desde = e.lotes[0]?.fecha ?? null;
    const cot = precios[e.clave];
    const valor = cot ? acciones * Number(cot.precio) : invertido;  // sin precio actual: se valora a lo que te costó
    return { ...e, acciones, invertido, real, comisionesAbiertas: invertido - real,
      precioActual: cot ? Number(cot.precio) : null, precioFecha: cot?.actualizado ?? null,
      valor, latente: valor - invertido,
      precioMedio: acciones > CASI_CERO ? real / acciones : 0,
      abierta: acciones > 1e-7, desde, dias: desde ? diasEntre(desde, hoy) : 0 };
  }).sort((a, b) => b.invertido - a.invertido || a.empresa.localeCompare(b.empresa));

  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const costeVendido = sum(ventas, v => v.coste);
  const resultado = sum(ventas, v => v.ganancia);
  return {
    empresas: lista,
    abiertas: lista.filter(e => e.abierta),
    ventas: ventas.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0)),
    errores: ventas.filter(v => v.faltan > 0),
    total: {
      aportado: sum(lista, e => e.aportado),          // todo lo que has metido alguna vez
      invertido: sum(lista, e => e.invertido),        // lo que sigue dentro (coste de lo no vendido)
      real: sum(lista, e => e.real),
      valor: sum(lista, e => e.valor),                // lo que vale hoy lo que sigue dentro
      latente: sum(lista, e => e.latente),            // ganancia o pérdida aún sin vender
      sinPrecio: lista.filter(e => e.abierta && e.precioActual === null).length,
      recibido: sum(ventas, v => v.recibido),         // todo lo que has sacado vendiendo
      costeVendido, resultado,
      rentabilidad: costeVendido > 0 ? resultado / costeVendido : NaN,
      comisiones: sum(lista, e => e.comisiones),
      nVentas: ventas.length,
      nGanadoras: ventas.filter(v => v.ganancia >= 0).length,
    },
  };
}

// Tabla «Rentabilidades estimadas» del Excel: qué pasaría si el precio variase un X %
export const VARIACIONES = [-0.9, -0.75, -0.5, -0.25, -0.1, 0.1, 0.25, 0.5, 0.75, 0.9, 1, 1.25, 1.5, 2];

export function escenario(pos, variacion) {
  const valor = pos.real * (1 + variacion);
  return { precio: pos.precioMedio * (1 + variacion), valor, ganancia: valor - pos.invertido,
    rentabilidad: pos.invertido > 0 ? (valor - pos.invertido) / pos.invertido : NaN };
}

export function simularPrecio(pos, precio) {
  const valor = pos.acciones * precio;
  return { valor, ganancia: valor - pos.invertido, variacion: pos.precioMedio ? precio / pos.precioMedio - 1 : NaN,
    rentabilidad: pos.invertido > 0 ? (valor - pos.invertido) / pos.invertido : NaN };
}
