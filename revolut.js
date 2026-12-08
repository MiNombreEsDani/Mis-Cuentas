// ═════════════════════════════════════════════════════════════
//  MIS CUENTAS · lector del extracto de Revolut (Account Statement en PDF)
// ═════════════════════════════════════════════════════════════
//  Recibe las líneas de texto del PDF y devuelve las operaciones de compra y venta,
//  las posiciones actuales (con su precio), los dividendos y el efectivo sin invertir.
//  Sin dependencias: se puede probar por separado.
//
//  Formato de una fila de operación (inglés, que es como lo genera Revolut):
//   07 Dec 2026 14:30:16 GMT WYNN Trade - Market 1.0062198 US$83.38 Buy US$84.98 US$0 US$1.08
//   fecha · ticker · tipo · cantidad · precio · lado · valor · tasas · comisión
//  En las compras, valor = cantidad × precio + tasas + comisión; en las ventas, − tasas − comisión.

const MESES = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  ene: 1, abr: 4, ago: 8, dic: 12 };
const DINERO = '((?:US\\$|\\$|€)-?[\\d.,]+)';
const RE_FILA = /^(\d{1,2}) ([A-Za-zé]{3,4})\.? (\d{4}) \d{2}:\d{2}(?::\d{2})? (?:GMT|UTC)\s+(.*)$/;
const RE_TRADE = new RegExp(`^(\\S+) Trade - [A-Za-z ]+? (-?[\\d.,]+) ${DINERO} (Buy|Sell) ${DINERO} ${DINERO} ${DINERO}$`);
const RE_SPLIT = /^(\S+) Stock split (-?[\d.,]+)/;
const RE_DIVIDENDO = new RegExp(`^(\\S+) Dividend ${DINERO}`);
const RE_POSICION = new RegExp(`^(\\S+) (.+?) ([A-Z]{2}[A-Z0-9]{9}\\d) (-?[\\d.,]+) ${DINERO} ${DINERO} [\\d.,]+%$`);
const RE_EFECTIVO = new RegExp(`^Cash value\\*? ${DINERO} ${DINERO}$`);
const RE_GENERADO = /Generated on the (\d{1,2}) ([A-Za-z]{3,4}) (\d{4})/;

export function aNumero(t) {
  t = String(t).replace(/US\$|\$|€/g, '').trim();
  return /,\d{1,2}$/.test(t) && !/\.\d+,/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : Number(t.replace(/,/g, ''));
}
const moneda = t => (/US\$|\$/.test(t) ? 'USD' : /€/.test(t) ? 'EUR' : null);
function fecha(d, m, a) {
  const mes = MESES[m.toLowerCase().replace('.', '')];
  return mes ? `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
}

export function leerExtractoRevolut(lineas) {
  const r = { generado: null, operaciones: [], posiciones: [], dividendos: [], efectivo: {}, avisos: [], empresas: {} };
  const splits = [];
  for (const linea of lineas.map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    let m;
    if (!r.generado && (m = linea.match(RE_GENERADO))) { r.generado = fecha(m[1], m[2], m[3]); continue; }
    if ((m = linea.match(RE_EFECTIVO))) { const mon = moneda(m[2]); if (mon) r.efectivo[mon] = aNumero(m[2]); continue; }
    if ((m = linea.match(RE_POSICION))) {
      r.posiciones.push({ ticker: m[1], empresa: m[2], isin: m[3], acciones: aNumero(m[4]), precio: aNumero(m[5]), moneda: moneda(m[5]) });
      r.empresas[m[1]] = m[2];
      continue;
    }
    if (!(m = linea.match(RE_FILA))) continue;
    const f = fecha(m[1], m[2], m[3]);
    const resto = m[4];
    if (!f) { r.avisos.push(`Fecha no reconocida: «${linea.slice(0, 40)}…»`); continue; }
    if (/^Cash (top-up|withdrawal)/i.test(resto) || /^Custody fee/i.test(resto)) continue;
    let t;
    if ((t = resto.match(RE_TRADE))) {
      const mon = moneda(t[3]);
      if (!mon) { r.avisos.push(`Moneda no reconocida en ${t[1]} (${f})`); continue; }
      r.operaciones.push({
        fecha: f, ticker: t[1], tipo: t[4] === 'Buy' ? 'compra' : 'venta', acciones: Math.abs(aNumero(t[2])), precio: aNumero(t[3]),
        importe: aNumero(t[5]), comision: Math.round((aNumero(t[6]) + aNumero(t[7])) * 100) / 100, moneda: mon, notas: null,
      });
    } else if ((t = resto.match(RE_SPLIT))) {
      splits.push({ fecha: f, ticker: t[1], cambio: aNumero(t[2]), orden: r.operaciones.length });
    } else if ((t = resto.match(RE_DIVIDENDO))) {
      r.dividendos.push({ fecha: f, ticker: t[1], importe: aNumero(t[2]), moneda: moneda(t[2]) });
    } else {
      r.avisos.push(`Operación no reconocida (${f}): «${resto.slice(0, 50)}»`);
    }
  }

  // Splits: se ajustan las operaciones anteriores (más o menos acciones, el mismo dinero)
  for (const s of splits) {
    const antes = r.operaciones.slice(0, s.orden).filter(o => o.ticker === s.ticker);
    const tenia = antes.reduce((q, o) => q + (o.tipo === 'compra' ? o.acciones : -o.acciones), 0);
    if (!(tenia > 0)) { r.avisos.push(`Split de ${s.ticker} el ${s.fecha} sin acciones anteriores: revísalo a mano.`); continue; }
    const factor = (tenia + s.cambio) / tenia;
    for (const o of antes) {
      o.acciones = Math.round(o.acciones * factor * 1e8) / 1e8;
      o.precio = Math.round((o.precio / factor) * 1e4) / 1e4;
      o.notas = `Ajustada por el ${factor < 1 ? 'contrasplit' : 'split'} del ${s.fecha.split('-').reverse().join('/')} (${factor < 1 ? `${Math.round(1 / factor)}:1` : `1:${Math.round(factor)}`}).`;
    }
  }

  // Comprobación: lo que sale de sumar compras y ventas debe coincidir con las posiciones del extracto
  const tengo = {};
  for (const o of r.operaciones) tengo[o.ticker] = (tengo[o.ticker] || 0) + (o.tipo === 'compra' ? o.acciones : -o.acciones);
  for (const p of r.posiciones) {
    if (Math.abs((tengo[p.ticker] || 0) - p.acciones) > 1e-6) r.avisos.push(`${p.ticker}: las operaciones suman ${+(tengo[p.ticker] || 0).toFixed(8)} acciones y el extracto dice ${p.acciones}.`);
  }
  for (const [tk, q] of Object.entries(tengo)) {
    if (q > 1e-6 && !r.posiciones.some(p => p.ticker === tk)) r.avisos.push(`${tk}: según las operaciones te quedan ${+q.toFixed(8)} acciones, pero no sale en las posiciones del extracto.`);
  }
  return r;
}
