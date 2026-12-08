// ═════════════════════════════════════════════════════════════
//  MIS CUENTAS · actualizar-precios (Supabase Edge Function)
// ═════════════════════════════════════════════════════════════
//  Consulta en Finnhub el precio (en dólares) de las acciones que tienes en cartera,
//  lo pasa a euros con el cambio oficial del BCE (frankfurter.dev) y lo guarda en
//  `cotizaciones`. Un trigger copia cada precio a `precios_historial` (gráficos).
//
//  La llaman:
//   · la tarea diaria de pg_cron (cabecera x-cron-secreto, guardado en el Vault) → todos los usuarios
//   · el botón «Actualizar precios» de la app (sesión del usuario) → solo ese usuario
//
//  Secretos (Supabase → Edge Functions → Secrets): FINNHUB_KEY. Nunca en el código.

import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (datos: unknown, status = 200) =>
  new Response(JSON.stringify(datos), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Usa POST' }, 405);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // ── ¿Quién llama?
  let soloUsuario: string | null = null;
  const secreto = req.headers.get('x-cron-secreto');
  if (secreto) {
    const { data: ok } = await admin.rpc('cron_precios_valido', { p_secreto: secreto });
    if (!ok) return json({ error: 'No autorizado' }, 401);
  } else {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) return json({ error: 'No autorizado' }, 401);
    soloUsuario = data.user.id;
  }

  const clave = Deno.env.get('FINNHUB_KEY');
  if (!clave) return json({ error: 'Falta el secreto FINNHUB_KEY en Supabase (Edge Functions → Secrets).' }, 500);

  // ── Acciones que sigues teniendo (compras − ventas > 0) y con ticker
  let q = admin.from('operaciones').select('user_id, empresa, ticker, tipo, acciones, fecha, id, moneda')
    .eq('clase', 'accion').order('fecha').order('id');
  if (soloUsuario) q = q.eq('user_id', soloUsuario);
  const { data: ops, error: e1 } = await q;
  if (e1) return json({ error: e1.message }, 500);

  const posiciones = new Map<string, { user_id: string; empresa: string; ticker: string | null; acciones: number; moneda: string }>();
  for (const o of ops ?? []) {
    const k = `${o.user_id}|${o.empresa.trim().toLowerCase()}`;
    const p = posiciones.get(k) ?? { user_id: o.user_id, empresa: o.empresa.trim().toLowerCase(), ticker: null, acciones: 0, moneda: 'USD' };
    if (o.ticker) p.ticker = o.ticker.trim().toUpperCase();
    if (o.moneda) p.moneda = o.moneda;
    p.acciones += (o.tipo === 'compra' ? 1 : -1) * Number(o.acciones);
    posiciones.set(k, p);
  }
  // el plan gratuito de Finnhub solo tiene acciones de EE. UU. (en dólares)
  const abiertas = [...posiciones.values()].filter((p) => p.acciones > 1e-7 && p.moneda === 'USD');
  const sinTicker = abiertas.filter((p) => !p.ticker).map((p) => p.empresa);
  const conTicker = abiertas.filter((p) => p.ticker);
  if (!conTicker.length) return json({ actualizados: [], sin_ticker: sinTicker, mensaje: 'No hay acciones con ticker.' });

  // ── Cambio dólar → euro (BCE)
  let usdEur: number;
  try {
    const r = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR');
    usdEur = Number((await r.json())?.rates?.EUR);
    if (!(usdEur > 0)) throw new Error('sin dato');
  } catch (e) {
    return json({ error: `No se pudo obtener el cambio USD→EUR: ${e}` }, 502);
  }

  // ── Un precio por ticker (aunque lo tengan varios usuarios)
  const precios = new Map<string, { usd: number; t: number } | null>();
  for (const ticker of new Set(conTicker.map((p) => p.ticker!))) {
    try {
      const r = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${clave}`);
      if (r.status === 429) { precios.set(ticker, null); continue; }
      const d = await r.json();
      const usd = Number(d?.c) || Number(d?.pc);
      precios.set(ticker, usd > 0 ? { usd, t: Number(d?.t) || Date.now() / 1000 } : null);
    } catch {
      precios.set(ticker, null);
    }
  }

  const actualizados: unknown[] = [];
  const errores: string[] = [];
  for (const p of conTicker) {
    const pr = precios.get(p.ticker!);
    if (!pr) { errores.push(`${p.ticker} (${p.empresa}): Finnhub no lo encuentra. ¿Es un ticker de EE. UU.?`); continue; }
    const eur = Math.round(pr.usd * usdEur * 10000) / 10000;
    const { error } = await admin.from('cotizaciones').upsert(
      { user_id: p.user_id, empresa: p.empresa, precio: eur, moneda: 'USD', precio_moneda: pr.usd, actualizado: new Date(pr.t * 1000).toISOString() },
      { onConflict: 'user_id,empresa' },
    );
    if (error) errores.push(`${p.ticker}: ${error.message}`);
    else actualizados.push({ empresa: p.empresa, ticker: p.ticker, usd: pr.usd, eur });
  }

  return json({ actualizados, errores, sin_ticker: sinTicker, tipo_cambio_usd_eur: usdEur });
});
