// ═════════════════════════════════════════════════════════════
//  MIS CUENTAS · app principal
// ═════════════════════════════════════════════════════════════
// La librería de Supabase va incluida en el repositorio (vendor/), con versión fija
const { createClient } = window.supabase;
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { calcularCartera, VARIACIONES, escenario, simularPrecio } from './cartera.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const VICIOS = ['tabaco', 'fiesta', 'poker'];

const hoy = new Date();
const state = {
  user: null,
  perfil: null,
  categorias: [],
  movimientos: [],
  cuentas: [],
  inversiones: [],
  operaciones: [],
  cotizaciones: [],
  historial: [],
  cartera: null,
  fondo: null,
  subCartera: 'acciones',
  reglas: [],
  vista: 'resumen',
  mes: claveMes(hoy),
  anio: hoy.getFullYear(),
  trim: { anio: hoy.getFullYear(), q: Math.floor(hoy.getMonth() / 3) },
  filtro: 'todos',
  busqueda: '',
};

// ─────────────────────────── utilidades ───────────────────────────
const fmtEur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
function eur(n) { return fmtEur.format(Number(n) || 0); }
function pct(n) { return isFinite(n) ? `${Math.round(n * 100)}%` : '—'; }
function pad(n) { return String(n).padStart(2, '0'); }
function claveMes(d) { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
function nombreMes(clave) { const [a, m] = clave.split('-'); return `${MESES[+m - 1]} ${a}`; }
function sumarMes(clave, n) { const [a, m] = clave.split('-').map(Number); return claveMes(new Date(a, m - 1 + n, 1)); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function clamp(x, a = 0, b = 1) { return Math.max(a, Math.min(b, x)); }
function fechaLarga(d) { return new Date(d).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }); }
function aLocalInput(d) { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function cat(id) { return state.categorias.find(c => c.id === id); }
const fmtAcc = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 6 });
const fmtPrecio = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 4 });
function pct1(n) { return isFinite(n) ? `${(n * 100).toLocaleString('es-ES', { maximumFractionDigits: 1 })}%` : '—'; }
function conSigno(n, f = eur) { return `${n > 0.004 ? '+' : n < -0.004 ? '−' : ''}${f(Math.abs(n))}`; }
function clase(n) { return n < -0.004 ? 'neg' : n > 0.004 ? 'pos' : ''; }
function num(x) { return parseFloat(String(x ?? '').replace(',', '.')); }
function fechaCorta(iso) { return new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }); }
function hoyISO() { return `${hoy.getFullYear()}-${pad(hoy.getMonth() + 1)}-${pad(hoy.getDate())}`; }
function tiempo(dias) {
  if (dias < 60) return `${dias} día${dias === 1 ? '' : 's'}`;
  if (dias < 730) return `${dias} días (${(dias / 30.44).toLocaleString('es-ES', { maximumFractionDigits: 1 })} meses)`;
  return `${dias} días (${(dias / 365.25).toLocaleString('es-ES', { maximumFractionDigits: 1 })} años)`;
}

function toast(msg, error = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast' + (error ? ' error' : ''); t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 3000);
}
function fallo(error) { if (error) { console.error(error); toast(error.message || 'Error', true); return true; } return false; }

// ─────────────────────────── cálculos ───────────────────────────
function movsDe(filtro) { return state.movimientos.filter(filtro); }
const delMes = clave => m => claveMes(m.fecha) === clave;
const delAnio = anio => m => new Date(m.fecha).getFullYear() === anio;
const entreMeses = (desde, hasta) => m => { const k = claveMes(m.fecha); return k >= desde && k <= hasta; };

function resumen(movs) {
  let ingresos = 0, gastosBrutos = 0, compensaciones = 0;
  const porGasto = new Map(), porIngreso = new Map();
  for (const m of movs) {
    const imp = Number(m.importe);
    if (m.tipo === 'ingreso') { ingresos += imp; porIngreso.set(m.categoria_id, (porIngreso.get(m.categoria_id) || 0) + imp); }
    else if (m.tipo === 'gasto') { gastosBrutos += imp; porGasto.set(m.categoria_id, (porGasto.get(m.categoria_id) || 0) + imp); }
    else if (m.tipo === 'compensacion') { compensaciones += imp; porGasto.set(m.categoria_id, (porGasto.get(m.categoria_id) || 0) - imp); }
  }
  const gastos = gastosBrutos - compensaciones;
  const balance = ingresos - gastos;
  return { ingresos, gastos, gastosBrutos, compensaciones, balance, tasa: ingresos > 0 ? balance / ingresos : NaN, porGasto, porIngreso };
}

function lista(mapa, tipo) {
  return [...mapa.entries()]
    .map(([id, total]) => ({ c: cat(id) || { nombre: 'Sin categoría', icono: '❔', color: '#b0b7bd', tipo }, total }))
    .filter(x => Math.abs(x.total) > 0.004)
    .sort((a, b) => b.total - a.total);
}

function preciosActuales() {
  return Object.fromEntries(state.cotizaciones.map(c => [c.empresa, { precio: c.precio, actualizado: c.actualizado }]));
}

function patrimonio() {
  const liquidez = state.cuentas.reduce((s, c) => s + Number(c.saldo), 0);
  // inversiones = fondos/otros que apuntas a mano + acciones de la pestaña Cartera
  const t = state.cartera?.total || { valor: 0, invertido: 0 };
  const f = state.fondo?.total || { valor: 0, invertido: 0 };
  const invertido = state.inversiones.reduce((s, i) => s + Number(i.valor_actual), 0) + t.valor + f.valor;
  const aportado = state.inversiones.reduce((s, i) => s + Number(i.aportado), 0) + t.invertido + f.invertido;
  return { liquidez, invertido, aportado, total: liquidez + invertido, plusvalia: invertido - aportado };
}

function diagnostico() {
  const actual = claveMes(hoy);
  // últimos 3 meses CON movimientos (dentro del último año), para no penalizar meses vacíos
  const conDatos = new Set(state.movimientos.map(m => claveMes(m.fecha)));
  const ventana = [];
  for (let i = 0; i < 12 && ventana.length < 3; i++) { const k = sumarMes(actual, -i); if (conDatos.has(k)) ventana.push(k); }
  const nMeses = Math.max(1, ventana.length);
  const r3 = resumen(movsDe(m => ventana.includes(claveMes(m.fecha))));
  const r12 = resumen(movsDe(entreMeses(sumarMes(actual, -11), actual)));
  const rMes = resumen(movsDe(delMes(actual)));
  const p = patrimonio();

  const partes = [];
  const consejos = [];

  // 1. Tasa de ahorro (30)
  const tasa = r3.ingresos > 0 ? r3.balance / r3.ingresos : (r3.gastos > 0 ? -1 : 0);
  partes.push({ nombre: 'Ahorro', max: 30, pts: clamp(tasa / 0.20) * 30,
    detalle: r3.ingresos > 0 ? `Ahorras el ${pct(tasa)} de lo que ingresas (últimos ${nMeses} meses con datos). Objetivo: 20%.` : 'No hay ingresos en los últimos 3 meses.' });
  if (tasa < 0.2) consejos.push(tasa < 0
    ? `Estás gastando más de lo que ingresas: ${eur(-r3.balance)} de déficit en tus últimos ${nMeses} meses. Prioriza recortar en tu categoría de mayor gasto.`
    : `Intenta apartar al menos el 20% de cada ingreso nada más recibirlo (ahora estás en ${pct(tasa)}).`);

  // 2. Colchón de emergencia (25)
  const gastoMedio = r3.gastos / nMeses;
  const mesesColchon = gastoMedio > 0 ? p.liquidez / gastoMedio : (p.liquidez > 0 ? 12 : 0);
  partes.push({ nombre: 'Colchón de emergencia', max: 25, pts: clamp(mesesColchon / 6) * 25,
    detalle: `Tu liquidez (${eur(p.liquidez)}) cubre ${mesesColchon.toFixed(1)} meses de gastos. Objetivo: 6 meses.` });
  if (mesesColchon < 6) consejos.push(`Para tener 6 meses de colchón te faltan ${eur(Math.max(0, gastoMedio * 6 - p.liquidez))}.`);

  // 3. Inversión (15)
  const ratioInv = p.total > 0 ? p.invertido / p.total : 0;
  partes.push({ nombre: 'Inversión', max: 15, pts: clamp(ratioInv / 0.25) * 15,
    detalle: `El ${pct(ratioInv)} de tu patrimonio está invertido. Objetivo: 25% o más.` });
  if (ratioInv < 0.25 && mesesColchon >= 3) consejos.push('Ya tienes algo de colchón: plantéate invertir una parte fija cada mes para que tu dinero supere la inflación.');

  // 4. Presupuestos (15)
  const conPres = state.categorias.filter(c => c.tipo === 'gasto' && Number(c.presupuesto) > 0);
  let ptsPres, detPres;
  if (!conPres.length) {
    ptsPres = 7.5; detPres = 'Aún no has puesto presupuestos a tus categorías.';
    consejos.push('Define un presupuesto mensual por categoría en Ajustes → Categorías para que pueda avisarte.');
  } else {
    const dentro = conPres.filter(c => (rMes.porGasto.get(c.id) || 0) <= Number(c.presupuesto));
    ptsPres = dentro.length / conPres.length * 15;
    detPres = `Este mes vas dentro del presupuesto en ${dentro.length} de ${conPres.length} categorías.`;
    conPres.filter(c => !dentro.includes(c)).forEach(c =>
      consejos.push(`${c.icono} ${c.nombre}: llevas ${eur(rMes.porGasto.get(c.id))} este mes y tu presupuesto es ${eur(c.presupuesto)}.`));
  }
  partes.push({ nombre: 'Presupuestos', max: 15, pts: ptsPres, detalle: detPres });

  // 5. Independencia (15): ingresos que generas tú vs paguitas/ayudas
  let generado = 0;
  for (const [id, t] of r12.porIngreso) if (!cat(id) || cat(id).generado) generado += t;
  const ratioGen = r12.ingresos > 0 ? generado / r12.ingresos : 0;
  partes.push({ nombre: 'Ingresos propios', max: 15, pts: ratioGen * 15,
    detalle: r12.ingresos > 0 ? `Generas tú el ${pct(ratioGen)} de tus ingresos (último año).` : 'Sin ingresos en el último año.' });

  // Avisos extra
  const totVicios = lista(r3.porGasto, 'gasto').filter(x => VICIOS.includes(x.c.nombre?.toLowerCase())).reduce((s, x) => s + x.total, 0);
  if (r3.gastos > 0 && totVicios / r3.gastos > 0.3)
    consejos.push(`Tabaco, fiesta y poker suponen el ${pct(totVicios / r3.gastos)} de tus gastos recientes (${eur(totVicios)}).`);
  const pokerG = state.categorias.find(c => c.tipo === 'gasto' && c.nombre.toLowerCase() === 'poker');
  const pokerI = state.categorias.find(c => c.tipo === 'ingreso' && c.nombre.toLowerCase() === 'poker');
  if (pokerG) {
    const neto = (pokerI ? r12.porIngreso.get(pokerI.id) || 0 : 0) - (r12.porGasto.get(pokerG.id) || 0);
    if (neto < 0) consejos.push(`En el poker vas perdiendo ${eur(-neto)} en el último año.`);
  }

  const total = Math.round(partes.reduce((s, x) => s + x.pts, 0));
  const nivel = total >= 80 ? ['Excelente', 'bien'] : total >= 60 ? ['Buena', 'bien'] : total >= 40 ? ['Mejorable', 'medio'] : ['Delicada', 'mal'];
  return { total, nivel, partes, consejos };
}

// ─────────────────────────── datos ───────────────────────────
async function cargarTodo() {
  const [perfil, categorias, cuentas, inversiones, reglas, operaciones, cotizaciones, historial] = await Promise.all([
    sb.from('perfil').select('*').maybeSingle(),
    sb.from('categorias').select('*').order('tipo').order('orden').order('nombre'),
    sb.from('cuentas').select('*').order('id'),
    sb.from('inversiones').select('*').order('id'),
    sb.from('reglas').select('*').order('patron'),
    sb.from('operaciones').select('*').order('fecha').order('id'),
    sb.from('cotizaciones').select('*'),
    sb.from('precios_historial').select('empresa, fecha, precio').order('fecha'),
  ]);
  for (const r of [perfil, categorias, cuentas, inversiones, reglas, operaciones, cotizaciones, historial]) if (fallo(r.error)) return;
  state.operaciones = operaciones.data; state.cotizaciones = cotizaciones.data; state.historial = historial.data;
  const precios = preciosActuales();
  const acciones = state.operaciones.filter(o => !esOpFondo(o));
  state.cartera = calcularCartera(acciones.map(enEUR), hoyISO(), precios);
  state.fondo = calcularCartera(state.operaciones.filter(esOpFondo).map(enEUR), hoyISO(), precios);
  // lo mismo en la moneda de cada compañía (para enseñar el precio medio en dólares)
  const enMoneda = calcularCartera(acciones, hoyISO());
  for (const p of state.cartera.abiertas) {
    p.esFondo = false;
    p.moneda = p.ops.at(-1)?._orig?.moneda || 'EUR';
    p.precioMedioMoneda = enMoneda.abiertas.find(x => x.clave === p.clave)?.precioMedio ?? p.precioMedio;
    const cot = state.cotizaciones.find(c => c.empresa === p.clave);
    p.precioActualMoneda = cot?.precio_moneda != null && cot.moneda === p.moneda ? Number(cot.precio_moneda) : null;
    p.fxActual = cot?.precio_moneda ? Number(cot.precio) / Number(cot.precio_moneda) : Number(p.ops.at(-1)?._orig?.tipo_cambio) || 1;
  }
  state.fondo.abiertas.forEach(p => { p.esFondo = true; p.moneda = 'EUR'; });
  state.perfil = perfil.data; state.categorias = categorias.data; state.cuentas = cuentas.data;
  state.inversiones = inversiones.data; state.reglas = reglas.data;
  // movimientos (paginado de 1000 en 1000)
  const todos = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb.from('movimientos').select('*').order('fecha', { ascending: false }).range(desde, desde + 999);
    if (fallo(error)) return;
    todos.push(...data);
    if (data.length < 1000) break;
  }
  state.movimientos = todos;
}

async function recargar() { await cargarTodo(); pintar(); }

// ─────────────────────────── navegación ───────────────────────────
function irA(vista) {
  state.vista = vista;
  $$('[data-vista]').forEach(b => b.classList.toggle('activo', b.dataset.vista === vista));
  $('#fab').hidden = !['resumen', 'movimientos'].includes(vista);
  pintar();
  window.scrollTo(0, 0);
}

function pintar() {
  const v = $('#vista');
  const vistas = { resumen: vResumen, movimientos: vMovimientos, informe: vInforme, patrimonio: vPatrimonio, cartera: vCartera, salud: vSalud, ajustes: vAjustes };
  v.innerHTML = vistas[state.vista]();
  if (state.vista === 'ajustes') cargarNotificaciones();
}

function selectorMes() {
  return `<div class="selector">
    <button class="btn-icono" data-accion="mes" data-n="-1" aria-label="Mes anterior">‹</button>
    <strong>${nombreMes(state.mes)}</strong>
    <button class="btn-icono" data-accion="mes" data-n="1" aria-label="Mes siguiente">›</button>
  </div>`;
}

// ─────────────────────────── vista: resumen ───────────────────────────
function barras(items, total, conPresupuesto = false) {
  if (!items.length) return '<p class="vacio">Sin datos este periodo.</p>';
  // los porcentajes se calculan sobre las categorías en positivo (una categoría
  // puede quedar en negativo si te han compensado más de lo que gastaste ese mes)
  total = items.reduce((s, i) => s + Math.max(0, i.total), 0);
  const max = Math.max(1, ...items.map(i => i.total), ...items.map(i => conPresupuesto ? Number(i.c.presupuesto) || 0 : 0));
  return `<ul class="barras">${items.map(({ c, total: t }) => {
    const pres = conPresupuesto ? Number(c.presupuesto) || 0 : 0;
    const pasado = pres && t > pres;
    return `<li>
      <div class="barra-cab"><span>${esc(c.icono)} ${esc(c.nombre)}</span>
        <span><b>${eur(t)}</b> <small>${t < 0 ? 'compensado' : total > 0 ? pct(t / total) : ''}${pres ? ` · de ${eur(pres)}` : ''}</small></span></div>
      <div class="barra"><i style="width:${clamp(t / max) * 100}%;background:${pasado ? 'var(--rojo)' : esc(c.color)}"></i>
        ${pres ? `<em style="left:${clamp(pres / max) * 100}%"></em>` : ''}</div>
    </li>`; }).join('')}</ul>`;
}

function filaMov(m) {
  const c = cat(m.categoria_id);
  const signo = m.tipo === 'gasto' ? '−' : m.tipo === 'traspaso' ? '⇄ ' : '+';
  const clase = m.tipo === 'gasto' ? 'neg' : m.tipo === 'ingreso' ? 'pos' : 'comp';
  const sub = m.tipo === 'compensacion' ? `Compensa ${c ? esc(c.nombre) : '—'}`
    : m.tipo === 'traspaso' ? 'Traspaso entre tus cuentas · no cuenta como gasto' : (c ? esc(c.nombre) : 'Sin categoría');
  return `<li class="mov" data-accion="editar-mov" data-id="${m.id}">
    <span class="mov-ico" style="background:${c ? esc(c.color) : '#b0b7bd'}22">${c ? esc(c.icono) : '❔'}</span>
    <span class="mov-txt"><b>${esc(m.concepto || '(sin concepto)')}</b>
      <small>${sub}${m.revisar ? ' · <span class="chip-rev">Revisar</span>' : ''}${m.origen === 'notificacion' ? ' · 🔔' : ''}</small></span>
    <span class="mov-imp ${clase}">${signo}${eur(m.importe)}</span>
  </li>`;
}

function vResumen() {
  const movs = movsDe(delMes(state.mes));
  const r = resumen(movs);
  const pendientes = state.movimientos.filter(m => m.revisar).length;
  const mensaje = !r.ingresos && !r.gastos ? '' : r.balance < 0
    ? (r.ingresos > 0 ? `Vives un <b>${pct(-r.balance / r.ingresos)}</b> por encima de tus posibilidades este mes.` : `Este mes llevas <b>${eur(r.gastos)}</b> gastados sin ingresos.`)
    : `Has ahorrado un <b>${pct(r.tasa)}</b> de tus ingresos este mes.`;
  return `
    ${selectorMes()}
    ${pendientes ? `<button class="aviso" data-accion="ver-revisar">🔔 Tienes <b>${pendientes}</b> movimiento${pendientes > 1 ? 's' : ''} por revisar →</button>` : ''}
    <div class="kpis">
      <div class="kpi"><small>Ingresos</small><b class="pos">${eur(r.ingresos)}</b></div>
      <div class="kpi"><small>Gastos</small><b class="neg">${eur(r.gastos)}</b>${r.compensaciones ? `<small class="nota">ya restados ${eur(r.compensaciones)} de compensaciones</small>` : ''}</div>
      <div class="kpi"><small>Balance</small><b class="${r.balance < 0 ? 'neg' : 'pos'}">${eur(r.balance)}</b></div>
    </div>
    ${mensaje ? `<p class="frase ${r.balance < 0 ? 'mal' : 'bien'}">${mensaje}</p>` : ''}
    <section class="tarjeta"><h2>Distribución de gastos</h2>${barras(lista(r.porGasto, 'gasto'), r.gastos, true)}</section>
    <section class="tarjeta"><h2>Distribución de ingresos</h2>${barras(lista(r.porIngreso, 'ingreso'), r.ingresos)}</section>
    <section class="tarjeta"><h2>Últimos movimientos</h2>
      ${movs.length ? `<ul class="movs">${movs.slice(0, 6).map(filaMov).join('')}</ul>
      <button class="btn btn-sec ancho" data-accion="ir" data-vista="movimientos">Ver todos</button>` : '<p class="vacio">No hay movimientos este mes.</p>'}
    </section>`;
}

// ─────────────────────────── vista: movimientos ───────────────────────────
function vMovimientos() {
  const q = state.busqueda.toLowerCase();
  let movs = state.filtro === 'revisar' ? state.movimientos.filter(m => m.revisar) : movsDe(delMes(state.mes));
  if (state.filtro === 'gastos') movs = movs.filter(m => m.tipo === 'gasto');
  if (state.filtro === 'ingresos') movs = movs.filter(m => m.tipo === 'ingreso' || m.tipo === 'compensacion');
  if (q) movs = movs.filter(m => (m.concepto + ' ' + (m.descripcion || '') + ' ' + (cat(m.categoria_id)?.nombre || '')).toLowerCase().includes(q));

  const grupos = new Map();
  for (const m of movs) { const k = new Date(m.fecha).toDateString(); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(m); }
  const chips = [['todos', 'Todos'], ['gastos', 'Gastos'], ['ingresos', 'Ingresos'], ['revisar', 'Por revisar']];
  return `
    ${state.filtro === 'revisar' ? '<h2 class="titulo">Por revisar</h2>' : selectorMes()}
    <div class="chips">${chips.map(([k, t]) => `<button class="chip ${state.filtro === k ? 'activo' : ''}" data-accion="filtro" data-f="${k}">${t}</button>`).join('')}</div>
    <input type="search" class="buscar" id="buscar" placeholder="Buscar concepto o categoría…" value="${esc(state.busqueda)}">
    ${movs.length ? [...grupos.values()].map(g => `
      <h3 class="dia">${fechaLarga(g[0].fecha)}</h3>
      <ul class="movs tarjeta">${g.map(filaMov).join('')}</ul>`).join('')
      : `<p class="vacio">${state.filtro === 'revisar' ? '¡Todo revisado! 🎉' : 'No hay movimientos.'}</p>`}`;
}

// ─────────────────────────── vista: informe trimestral ───────────────────────────
function vInforme() {
  const { anio, q } = state.trim;
  const enTrim = (a, t) => m => { const d = new Date(m.fecha); return d.getFullYear() === a && Math.floor(d.getMonth() / 3) === t; };
  const movs = movsDe(enTrim(anio, q));
  const r = resumen(movs);
  const tAnt = anio * 4 + q - 1;
  const rAnt = resumen(movsDe(enTrim(Math.floor(tAnt / 4), tAnt % 4)));
  const dif = (a, b) => b > 0 ? `<small class="nota">${a >= b ? '▲' : '▼'} ${pct(Math.abs(a - b) / b)} vs trimestre anterior</small>` : '';

  // detalle de una categoría: sus movimientos agrupados por concepto, de mayor a menor
  const detalle = (c, esGasto) => {
    const g = new Map();
    for (const m of movs) {
      if ((m.categoria_id ?? null) !== (c.id ?? null) || m.tipo === 'traspaso') continue;
      if (esGasto ? m.tipo === 'ingreso' : m.tipo !== 'ingreso') continue;
      const comp = m.tipo === 'compensacion';
      const nombre = comp ? '↩ Compensaciones recibidas' : (m.concepto || '(sin concepto)').trim();
      const k = nombre.toLowerCase();
      const e = g.get(k) || { nombre, total: 0, n: 0 };
      e.total += comp ? -Number(m.importe) : Number(m.importe); e.n++;
      g.set(k, e);
    }
    return [...g.values()].sort((a, b) => b.total - a.total).map(e =>
      `<li><span>${esc(e.nombre)}${e.n > 1 ? ` <small>×${e.n}</small>` : ''}</span><b>${eur(e.total)}</b></li>`).join('');
  };

  const ranking = (items, esGasto) => {
    if (!items.length) return '<p class="vacio">Sin datos este trimestre.</p>';
    const total = items.reduce((s, i) => s + Math.max(0, i.total), 0);
    const max = Math.max(1, items[0].total);
    return `<ol class="ranking">${items.map(({ c, total: t }, i) => `<li><details>
      <summary>
        <span class="pos-n">${i + 1}</span>
        <span class="rk-txt"><span class="barra-cab"><span>${esc(c.icono)} ${esc(c.nombre)}</span>
          <span><b>${eur(t)}</b> <small>${t < 0 ? 'compensado' : total > 0 ? pct(t / total) : ''}</small></span></span>
          <span class="barra"><i style="width:${clamp(t / max) * 100}%;background:${esc(c.color)}"></i></span></span>
      </summary>
      <ul class="filas peq detalle">${detalle(c, esGasto)}</ul>
    </details></li>`).join('')}</ol>`;
  };

  return `
    <div class="selector">
      <button class="btn-icono" data-accion="trim" data-n="-1" aria-label="Trimestre anterior">‹</button>
      <strong>${q + 1}.º trimestre ${anio}<small class="rango">${MESES[q * 3]} – ${MESES[q * 3 + 2]}</small></strong>
      <button class="btn-icono" data-accion="trim" data-n="1" aria-label="Trimestre siguiente">›</button>
    </div>
    <div class="kpis">
      <div class="kpi"><small>Ingresos</small><b class="pos">${eur(r.ingresos)}</b>${dif(r.ingresos, rAnt.ingresos)}</div>
      <div class="kpi"><small>Gastos</small><b class="neg">${eur(r.gastos)}</b>${dif(r.gastos, rAnt.gastos)}</div>
      <div class="kpi"><small>Balance</small><b class="${r.balance < 0 ? 'neg' : 'pos'}">${eur(r.balance)}</b></div>
    </div>
    <section class="tarjeta"><h2>Gastos por concepto, de mayor a menor</h2>${ranking(lista(r.porGasto, 'gasto'), true)}</section>
    <section class="tarjeta"><h2>Ingresos por concepto, de mayor a menor</h2>${ranking(lista(r.porIngreso, 'ingreso'), false)}</section>
    <p class="ayuda centro">Toca un concepto para ver el detalle de sus movimientos.</p>`;
}

// ─────────────────────────── vista: patrimonio ───────────────────────────
const ICONO_ENTIDAD = { sabadell: '🏦', revolut: '💳', efectivo: '💵', myinvestor: '📊' };
function hace(fecha) {
  const d = Math.floor((Date.now() - new Date(fecha)) / 864e5);
  return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`;
}

// Recuento del dinero agrupado por sitio (Sabadell, Revolut, Efectivo…)
function dondeEstaTuDinero(p) {
  const grupos = new Map();
  const grupo = nombre => {
    const k = nombre.trim().toLowerCase();
    if (!grupos.has(k)) grupos.set(k, { nombre: nombre.trim(), icono: ICONO_ENTIDAD[k] || '🏛️', filas: [], total: 0 });
    return grupos.get(k);
  };
  for (const c of state.cuentas) {
    const g = grupo(c.entidad || 'Otros');
    g.filas.push({ accion: 'editar-cuenta', id: c.id, nombre: c.nombre, valor: Number(c.saldo),
      sub: `${{ corriente: 'Efectivo / cuenta', ahorro: 'Ahorro', efectivo: 'En mano' }[c.tipo] || ''} · revisado ${hace(c.actualizado)}`
        + (cuentaRevolut()?.id === c.id ? ' · baja al comprar acciones' : cuentaSabadell()?.id === c.id ? ' · baja al aportar al fondo' : '') });
  }
  const t = state.cartera.total;
  if (state.cartera.empresas.length) {
    const g = grupo('Revolut');
    g.filas.push({ accion: 'ir', vista: 'cartera', nombre: 'Inversiones (acciones)', valor: t.valor, latente: t.latente,
      sub: `${state.cartera.abiertas.length} empresa${state.cartera.abiertas.length === 1 ? '' : 's'} · ${t.sinPrecio ? 'parte a precio de compra' : 'a precio actual'} · ver Cartera →` });
  }
  const tf = state.fondo.total;
  if (state.fondo.empresas.length) {
    const g = grupo('MyInvestor');
    g.filas.push({ accion: 'ver-fondo', nombre: 'Fondo indexado MSCI World', valor: tf.valor, latente: tf.latente,
      sub: `aportado ${eur(tf.invertido)} · ${tf.sinPrecio ? 'a lo aportado (falta el valor liquidativo)' : 'a valor liquidativo actual'} · ver Cartera →` });
  }
  for (const i of state.inversiones) {
    const g = grupo('Otras inversiones');
    g.filas.push({ accion: 'editar-inv', id: i.id, nombre: i.nombre, valor: Number(i.valor_actual), latente: i.valor_actual - i.aportado,
      sub: `${esc(i.tipo)} · aportado ${eur(i.aportado)}` });
  }
  for (const g of grupos.values()) g.total = g.filas.reduce((s, f) => s + f.valor, 0);
  const lista = [...grupos.values()].sort((a, b) => b.total - a.total);
  const total = lista.reduce((s, g) => s + Math.max(0, g.total), 0);
  const colores = ['var(--verde)', 'var(--azul)', 'var(--naranja)', '#9b59d0', '#7f8c8d'];

  return `<section class="tarjeta">
    <div class="tarjeta-cab"><h2>¿Dónde está tu dinero?</h2></div>
    ${total > 0 ? `<div class="reparto">${lista.filter(g => g.total > 0).map((g, i) =>
      `<i style="width:${g.total / total * 100}%;background:${colores[i % colores.length]}" title="${esc(g.nombre)}"></i>`).join('')}</div>` : ''}
    ${lista.length ? lista.map((g, i) => `
      <div class="sitio">
        <div class="sitio-cab"><span><i class="punto" style="background:${colores[i % colores.length]}"></i>${g.icono} <b>${esc(g.nombre)}</b></span>
          <span><b>${eur(g.total)}</b> <small>${total > 0 ? pct(Math.max(0, g.total) / total) : ''}</small></span></div>
        <ul class="filas peq">${g.filas.map(f => `
          <li data-accion="${f.accion}" ${f.id ? `data-id="${f.id}"` : ''} ${f.vista ? `data-vista="${f.vista}"` : ''}>
            <span>${esc(f.nombre)}<small>${f.sub}</small></span>
            <span class="der"><b>${eur(f.valor)}</b>${f.latente !== undefined && Math.abs(f.latente) > 0.004 ? `<small class="${clase(f.latente)}">${conSigno(f.latente)}</small>` : ''}</span>
          </li>`).join('')}</ul>
      </div>`).join('') : '<p class="vacio">Añade tus cuentas para saber dónde está tu dinero.</p>'}
    <div class="fila-botones">
      <button class="btn btn-sec peq" data-accion="nueva-cuenta">+ Cuenta o efectivo</button>
      <button class="btn btn-sec peq" data-accion="nueva-inv">+ Otra inversión</button>
    </div>
    <p class="ayuda">Toca una cuenta para corregir su saldo. Las compras de acciones salen del efectivo de Revolut y las aportaciones al fondo, del Sabadell (las ventas y reembolsos vuelven a esas cuentas). El valor de las acciones y del fondo se calcula solo desde la pestaña Cartera.</p>
  </section>`;
}
function vPatrimonio() {
  const p = patrimonio();
  const rAnio = resumen(movsDe(delAnio(hoy.getFullYear())));
  const inflacion = Number(state.perfil?.inflacion ?? 3) / 100;
  const objetivo = p.total * inflacion;
  const generado = rAnio.balance + p.plusvalia;
  return `
    <div class="kpis dos">
      <div class="kpi grande"><small>Patrimonio total</small><b>${eur(p.total)}</b></div>
      <div class="kpi"><small>Liquidez</small><b>${eur(p.liquidez)}</b></div>
      <div class="kpi"><small>Inversiones</small><b>${eur(p.invertido)}</b>
        ${p.aportado ? `<small class="${p.plusvalia < 0 ? 'neg' : 'pos'}">${p.plusvalia >= 0 ? '+' : ''}${eur(p.plusvalia)} (${pct(p.plusvalia / p.aportado)})</small>` : ''}</div>
    </div>

    ${dondeEstaTuDinero(p)}

    <section class="tarjeta">
      <h2>Objetivos ${hoy.getFullYear()}</h2>
      <div class="objetivo">
        <div class="barra-cab"><span>Superar la inflación (${pct(inflacion)})</span><span><b>${eur(generado)}</b> de ${eur(objetivo)}</span></div>
        <div class="barra"><i style="width:${objetivo > 0 ? clamp(generado / objetivo) * 100 : 0}%;background:${generado >= objetivo ? 'var(--verde)' : 'var(--naranja)'}"></i></div>
        <p class="ayuda">${generado >= objetivo ? '✅ Este año tu dinero crece más rápido que la inflación.' : `Necesitas generar ${eur(objetivo - generado)} más este año (ahorro + plusvalías) para no perder poder adquisitivo.`}</p>
      </div>
      <div class="objetivo">
        <div class="barra-cab"><span>Balance neto ≥ 0 (ingresos − gastos)</span><b class="${rAnio.balance < 0 ? 'neg' : 'pos'}">${eur(rAnio.balance)}</b></div>
        <p class="ayuda">${rAnio.balance < 0 ? `Faltan por generar ${eur(-rAnio.balance)}.` : `Se tienen ${eur(rAnio.balance)} de más. 👍`}</p>
      </div>
    </section>`;
}

// ─────────────────────────── gráficos de líneas (SVG, sin librerías) ───────────────────────────
// series: [{ nombre, color, puntos: [[fechaISO, valor], …], discontinua }]
const GRAFICOS = new Map();   // id → datos, para el tooltip al pasar el dedo/ratón
function graficoLineas(id, series, { formato = eur, vacio = 'Aún no hay datos suficientes.' } = {}) {
  series = series.filter(s => s.puntos.length);
  const fechas = [...new Set(series.flatMap(s => s.puntos.map(p => p[0])))].sort();
  if (fechas.length < 2) return `<p class="vacio grafico-vacio">${vacio}</p>`;
  const W = 360, H = 170, L = 4, R = 4, T = 10, B = 20;
  const t0 = Date.parse(fechas[0]), t1 = Date.parse(fechas.at(-1));
  const vals = series.flatMap(s => s.puntos.map(p => p[1]));
  let y0 = Math.min(...vals), y1 = Math.max(...vals);
  const margen = (y1 - y0) * 0.12 || Math.abs(y1) * 0.05 || 1;
  y0 -= margen; y1 += margen;
  const X = f => L + (Date.parse(f) - t0) / (t1 - t0 || 1) * (W - L - R);
  const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const rejilla = [0.25, 0.5, 0.75].map(k => { const v = y0 + (y1 - y0) * k; return `
    <line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="g-rejilla"/>
    <text x="${L}" y="${Y(v) - 3}" class="g-eje">${formato(v)}</text>`; }).join('');
  const lineas = series.map(s => `<path d="${s.puntos.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('')}"
      fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" ${s.discontinua ? 'stroke-dasharray="5 4"' : ''}/>`).join('');
  const ultimo = series.map(s => { const p = s.puntos.at(-1); return s.puntos.length > 1 && !s.discontinua
    ? `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4" fill="${s.color}" stroke="var(--tarjeta)" stroke-width="2"/>` : ''; }).join('');
  GRAFICOS.set(id, { series, fechas, X, Y, W, formato });
  return `<figure class="glinea" data-grafico="${id}">
    <div class="g-leyenda">${series.map(s => `<span><i style="background:${s.color}" class="${s.discontinua ? 'disc' : ''}"></i>${esc(s.nombre)} <b>${formato(s.puntos.at(-1)[1])}</b></span>`).join('')}</div>
    <div class="g-lienzo">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.nombre).join(' y '))} desde ${fechaCorta(fechas[0])}">
        ${rejilla}${lineas}${ultimo}
        <line class="g-cursor" x1="0" x2="0" y1="${T}" y2="${H - B}" hidden/>
        <text x="${L}" y="${H - 6}" class="g-eje">${fechaCorta(fechas[0])}</text>
        <text x="${W - R}" y="${H - 6}" class="g-eje" text-anchor="end">${fechaCorta(fechas.at(-1))}</text>
      </svg>
      <div class="g-tip" hidden></div>
    </div>
  </figure>`;
}

// tooltip: valor de cada serie en la fecha más cercana al dedo/ratón
document.addEventListener('pointermove', e => {
  const fig = e.target.closest?.('.glinea');
  document.querySelectorAll('.glinea .g-tip:not([hidden])').forEach(t => { if (!fig || !fig.contains(t)) { t.hidden = true; t.parentElement.querySelector('.g-cursor').setAttribute('hidden', ''); } });
  if (!fig) return;
  const g = GRAFICOS.get(fig.dataset.grafico); if (!g) return;
  const svg = fig.querySelector('svg'), caja = svg.getBoundingClientRect();
  const x = (e.clientX - caja.left) / caja.width * g.W;
  const f = g.fechas.reduce((a, b) => Math.abs(g.X(b) - x) < Math.abs(g.X(a) - x) ? b : a);
  const cursor = svg.querySelector('.g-cursor');
  cursor.setAttribute('x1', g.X(f)); cursor.setAttribute('x2', g.X(f)); cursor.removeAttribute('hidden');
  const tip = fig.querySelector('.g-tip');
  const filas = g.series.map(s => { const p = [...s.puntos].reverse().find(q => q[0] <= f); return p ? `<span><i style="background:${s.color}"></i>${esc(s.nombre)}: <b>${g.formato(p[1])}</b></span>` : ''; }).join('');
  tip.innerHTML = `<b>${fechaCorta(f)}</b>${filas}`;
  tip.hidden = false;
  const px = g.X(f) / g.W * caja.width;
  tip.style.left = `${Math.min(Math.max(px, 70), caja.width - 70)}px`;
});

// Historial de precios de una compañía/fondo: [[fecha, precio], …]
function historialDe(clave) {
  return state.historial.filter(h => h.empresa === clave).map(h => [h.fecha, Number(h.precio)]);
}

// Evolución de lo que vale una cartera frente a lo que te costó, día a día
function evolucion(ops) {
  const claves = new Set(ops.map(o => o.empresa.trim().toLowerCase()));
  const hist = state.historial.filter(h => claves.has(h.empresa));
  // desde el primer día con precio guardado (antes no hay datos con los que dibujar)
  const desde = hist[0]?.fecha;
  if (!desde) return { valor: [], invertido: [] };
  const fechas = [...new Set([...hist.map(h => h.fecha), ...ops.map(o => o.fecha)])].filter(f => f >= desde).sort();
  const valor = [], invertido = [];
  for (const d of fechas) {
    const precios = {};
    for (const h of hist) if (h.fecha <= d) precios[h.empresa] = { precio: h.precio, actualizado: h.fecha };   // el último conocido
    const c = calcularCartera(ops.filter(o => o.fecha <= d), d, precios);
    valor.push([d, c.total.valor]); invertido.push([d, c.total.invertido]);
  }
  return { valor, invertido };
}

// ─────────────────────────── importar el extracto de Revolut (PDF) ───────────────────────────
const NOMBRES_CONOCIDOS = { TTWO: 'Take-Two Interactive' };   // empresas que ya no salen en las posiciones del extracto

async function lineasDePDF(archivo) {
  const pdfjs = await import('./vendor/pdfjs-4.10.38/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs-4.10.38/pdf.worker.min.mjs', location.href).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await archivo.arrayBuffer()) }).promise;
  const lineas = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const tc = await (await doc.getPage(n)).getTextContent();
    const filas = new Map();                                  // agrupa los trozos de texto por altura (= una fila)
    for (const it of tc.items) {
      if (!it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      const k = [...filas.keys()].find(k => Math.abs(k - y) <= 2) ?? y;
      if (!filas.has(k)) filas.set(k, []);
      filas.get(k).push({ x: it.transform[4], s: it.str.trim() });
    }
    for (const y of [...filas.keys()].sort((a, b) => b - a)) lineas.push(filas.get(y).sort((a, b) => a.x - b.x).map(i => i.s).join(' '));
  }
  return lineas;
}

async function importarRevolut(archivo) {
  toast('Leyendo el extracto…');
  let r;
  try {
    const { leerExtractoRevolut } = await import('./revolut.js');
    r = leerExtractoRevolut(await lineasDePDF(archivo));
  } catch (e) {
    console.error(e); toast('No he podido leer el PDF. ¿Es el extracto de cuenta de inversión de Revolut?', true); return;
  }
  if (!r.operaciones.length) { toast('No he encontrado compras ni ventas en ese PDF.', true); return; }

  // nombre de cada empresa: el que ya usas en la app; si no, el del extracto
  const acciones = state.operaciones.filter(o => !esOpFondo(o));
  const nombreDe = tk => acciones.find(o => (o.ticker || '').toUpperCase() === tk)?.empresa.trim() || r.empresas[tk] || NOMBRES_CONOCIDOS[tk] || tk;
  const clave = o => `${(o.ticker || '').toUpperCase()}|${o.fecha}|${o.tipo}|${Number(o.acciones).toFixed(6)}`;
  const yaEstan = new Set(acciones.map(clave));
  const filas = r.operaciones.map(o => ({ ...o, empresa: nombreDe(o.ticker), repetida: yaEstan.has(clave(o)) }))
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  const nuevas = filas.filter(f => !f.repetida);
  const div = r.dividendos.reduce((m, d) => ({ ...m, [d.moneda]: (m[d.moneda] || 0) + d.importe }), {});
  const fmtTotales = obj => Object.entries(obj).map(([m, v]) => fmtMon(v, m)).join(' + ');

  abrirFormulario({
    titulo: 'Importar extracto de Revolut',
    campos: [
      { type: 'info', label: `Extracto del <b>${r.generado ? fechaCorta(r.generado) : '—'}</b>: ${filas.length} operaciones, <b>${nuevas.length} nuevas</b>${filas.length - nuevas.length ? ` y ${filas.length - nuevas.length} que ya tenías (no se repiten)` : ''}.` },
      { type: 'info', label: `<div class="tabla-import"><table><thead><tr><th>Fecha</th><th>Empresa</th><th>Acciones</th><th>Precio · comisión</th></tr></thead><tbody>
        ${filas.map(f => `<tr class="${f.repetida ? 'repetida' : ''}"><td>${f.tipo === 'compra' ? '🟢' : '🔴'} ${f.fecha.split('-').reverse().join('/')}</td>
          <td>${esc(f.empresa)}${f.notas ? ' ✂️' : ''}<br><small>${esc(f.ticker)}${f.repetida ? ' · ya la tienes' : ''}</small></td>
          <td>${fmtAcc.format(f.acciones)}</td><td>${fmtMon(f.precio, f.moneda)}<br><small>${fmtMon(f.comision, f.moneda)}</small></td></tr>`).join('')}
      </tbody></table></div>` },
      ...(filas.some(f => f.notas) ? [{ type: 'info', label: `✂️ ${esc(filas.find(f => f.notas).notas)} Las acciones y el precio ya están ajustados; el dinero invertido es el mismo.` }] : []),
      { type: 'info', label: 'Se guardan <b>sin descontar</b> del efectivo de Revolut (ya estaban pagadas). Las de dólares se pasan a euros con el cambio del BCE de cada día.' },
      { name: 'precios', label: `Poner también como precio actual el del extracto (${r.posiciones.length} empresas)`, type: 'checkbox', value: true },
      ...(Object.keys(div).length ? [{ type: 'info', label: `💰 Dividendos cobrados: ${fmtTotales(div)} (${r.dividendos.length}). No se importan.` }] : []),
      ...(Object.keys(r.efectivo).length ? [{ type: 'info', label: `💵 Sin invertir en tu cuenta de inversión de Revolut: <b>${fmtTotales(r.efectivo)}</b>.` }] : []),
      ...(r.avisos.length ? [{ type: 'info', label: `⚠️ ${r.avisos.map(esc).join('<br>⚠️ ')}` }] : []),
    ],
    onGuardar: async d => {
      if (!nuevas.length && !d.precios) { toast('No hay nada nuevo que importar'); return; }
      // tipo de cambio del BCE de cada fecha (y de la fecha del extracto, para los precios)
      const fechasUSD = [...new Set([...nuevas.filter(f => f.moneda === 'USD').map(f => f.fecha),
        ...(d.precios && r.posiciones.some(p => p.moneda === 'USD') ? [r.generado] : [])])];
      const fx = {};
      for (const f of fechasUSD) {
        fx[f] = await cambioEURporUSD(f);
        if (!fx[f]) { toast(`No he podido obtener el cambio del dólar del ${fechaCorta(f)}. Prueba otra vez en un rato.`, true); return false; }
      }
      if (nuevas.length) {
        const { error } = await sb.from('operaciones').insert(nuevas.map(f => ({
          clase: 'accion', empresa: f.empresa, ticker: f.ticker, tipo: f.tipo, fecha: f.fecha,
          acciones: f.acciones, precio: f.precio, comision: f.comision, importe: f.importe,
          moneda: f.moneda, tipo_cambio: f.moneda === 'USD' ? fx[f.fecha] : 1, cuenta_id: null,
          notas: f.notas || 'Importada del extracto de Revolut.',
        })));
        if (fallo(error)) return false;
      }
      if (d.precios && r.generado) {
        const cuando = `${r.generado}T21:00:00Z`;
        const filasPrecio = r.posiciones.map(p => ({ user_id: state.user.id, empresa: nombreDe(p.ticker).toLowerCase(),
          precio: Math.round(p.precio * (p.moneda === 'USD' ? fx[r.generado] : 1) * 10000) / 10000,
          moneda: p.moneda, precio_moneda: p.precio, actualizado: cuando }))
          .filter(c => { const ya = state.cotizaciones.find(x => x.empresa === c.empresa); return !ya || ya.actualizado < cuando; });
        if (filasPrecio.length) { const { error } = await sb.from('cotizaciones').upsert(filasPrecio, { onConflict: 'user_id,empresa' }); if (fallo(error)) return false; }
      }
      toast(`${nuevas.length} operaciones importadas`);
    },
  });
}

document.addEventListener('change', e => {
  if (e.target.id !== 'archivo-revolut' || !e.target.files?.[0]) return;
  const archivo = e.target.files[0];
  e.target.value = '';
  importarRevolut(archivo);
});

// ─────────────────────────── vista: cartera (acciones y fondo) ───────────────────────────
// Todas las posiciones abiertas (acciones + fondo), para localizarlas por índice desde los botones
function posicionesAbiertas() { return [...state.cartera.abiertas, ...state.fondo.abiertas]; }

function vCartera() {
  const sub = state.subCartera;
  const chips = `<div class="chips segmentos">
      <button class="chip ${sub === 'acciones' ? 'activo' : ''}" data-accion="sub-cartera" data-s="acciones">📈 Acciones · Revolut</button>
      <button class="chip ${sub === 'fondo' ? 'activo' : ''}" data-accion="sub-cartera" data-s="fondo">🌍 Fondo · MyInvestor</button>
    </div>`;
  return chips + (sub === 'fondo' ? vInversion(state.fondo, true) : vInversion(state.cartera, false));
}

function vInversion(c, esFondo) {
  const t = c.total;
  const V = vocab(esFondo);
  const pre = esFondo ? 'fondo' : 'accion';
  const botones = `<div class="fila-botones cartera-botones">
      <button class="btn btn-primario" data-accion="nueva-compra" data-clase="${pre}">+ ${V.Compra}</button>
      <button class="btn btn-sec" data-accion="nueva-venta" data-clase="${pre}" ${c.abiertas.length ? '' : 'disabled'}>− ${V.Venta}</button>
    </div>${esFondo ? '' : `
    <button class="btn btn-sec ancho peq" data-accion="importar-revolut">📄 Importar extracto de Revolut (PDF)</button>
    <input type="file" id="archivo-revolut" accept="application/pdf,.pdf" hidden>`}`;
  if (!c.empresas.length) return esFondo ? `
    <section class="tarjeta centro">
      <h2>🌍 ${FONDO.nombre}</h2>
      <p class="ayuda">ISIN ${FONDO.isin} · fondo indexado al MSCI World · en MyInvestor</p>
      <p class="ayuda">🔁 Cada mes se apunta sola tu aportación mensual (${eur(state.perfil?.aportacion_fondo ?? 50)} el día ${state.perfil?.dia_aportacion ?? 25}); puedes cambiarla abajo.</p>
      ${tarjetaAportacionMensual()}
      <p class="ayuda">Apunta cada aportación con el dinero y el valor liquidativo del día. El dinero sale del Sabadell y la app calcula
        tus participaciones, tu valor liquidativo medio y cuánto vas ganando.</p>
      ${botones}
    </section>` : `
    <section class="tarjeta centro">
      <h2>Tu cartera de acciones</h2>
      <p class="ayuda">Apunta cada compra (dinero invertido, número de acciones y precio) y, cuando vendas, el precio de venta.
        El dinero sale del efectivo de Revolut y la app calcula tus comisiones, tu precio medio y cuánto has ganado o perdido.</p>
      ${botones}
    </section>`;

  const ganTotal = t.latente + t.resultado;
  const frase = esFondo
    ? `Has aportado <b>${eur(t.aportado)}</b> y hoy vale <b>${eur(t.valor + 0)}</b>${t.recibido ? ` (más ${eur(t.recibido)} que ya reembolsaste)` : ''}:
       ${ganTotal >= 0 ? 'vas ganando' : 'vas perdiendo'} <b class="${clase(ganTotal)}">${eur(Math.abs(ganTotal))}</b>
       (${conSigno(t.aportado ? ganTotal / t.aportado : NaN, pct1)}).`
    : t.nVentas
      ? `${t.resultado >= 0 ? 'Con tus ventas has ganado' : 'Con tus ventas has perdido'} <b>${eur(Math.abs(t.resultado))}</b>
         (${conSigno(t.rentabilidad, pct1)} sobre lo que te costaron). ${t.nGanadoras} de ${t.nVentas} venta${t.nVentas > 1 ? 's' : ''} con beneficio.`
      : 'Todavía no has vendido nada: el resultado aparecerá cuando registres tu primera venta.';

  const kpis = esFondo ? `
      <div class="kpi"><small>Valor ahora</small><b>${eur(t.valor)}</b><small class="nota">${t.sinPrecio ? 'sin valor liquidativo actual' : 'a valor liquidativo actual'}</small></div>
      <div class="kpi"><small>Aportado</small><b>${eur(t.invertido)}</b><small class="nota">${c.abiertas[0] ? fmtAcc.format(c.abiertas[0].acciones) + ' particip.' : ''}</small></div>
      <div class="kpi"><small>Ganancia</small><b class="${clase(ganTotal)}">${conSigno(ganTotal)}</b><small class="nota ${clase(ganTotal)}">${conSigno(t.aportado ? ganTotal / t.aportado : NaN, pct1)}</small></div>` : `
      <div class="kpi"><small>Valor ahora</small><b>${eur(t.valor)}</b><small class="nota">invertido ${eur(t.invertido)}${Math.abs(t.latente) > 0.004 ? ` · <span class="${clase(t.latente)}">${conSigno(t.latente)}</span>` : ''}</small></div>
      <div class="kpi"><small>Resultado ventas</small><b class="${clase(t.resultado)}">${conSigno(t.resultado)}</b>${t.nVentas ? `<small class="nota ${clase(t.resultado)}">${conSigno(t.rentabilidad, pct1)}</small>` : ''}</div>
      <div class="kpi"><small>Comisiones</small><b class="neg">${eur(t.comisiones)}</b><small class="nota">${t.aportado ? pct1(t.comisiones / t.aportado) + ' de lo aportado' : ''}</small></div>`;

  return `
    ${c.errores.length ? `<p class="frase mal">⚠️ Hay ${esFondo ? 'reembolsos' : 'ventas'} con más ${V.unidad} de las que tenías en esa fecha (${c.errores.map(v => esc(v.empresa)).join(', ')}). Revisa esas operaciones.</p>` : ''}
    <div class="kpis">${kpis}</div>
    <p class="frase ${(esFondo ? ganTotal : t.resultado) < 0 ? 'mal' : 'bien'}">${frase}</p>
    ${t.sinPrecio ? `<p class="ayuda centro">${esFondo ? 'Falta el valor liquidativo de hoy' : t.sinPrecio === 1 ? 'Una empresa no tiene precio actual' : `${t.sinPrecio} empresas no tienen precio actual`}: se cuenta a lo que te costó. Ábrelo y toca «Actualizar precio».</p>` : ''}
    ${botones}
    ${!esFondo && c.abiertas.length ? `<button class="btn btn-sec ancho peq" data-accion="actualizar-precios">↻ Actualizar precios (Finnhub)</button>
      <p class="ayuda centro">Se actualizan solos cada día laborable al cierre de la bolsa de EE. UU. ${c.abiertas.some(p => !p.ticker) ? '⚠️ Pon el ticker (p. ej. NVDA) en las compras para que Finnhub las encuentre.' : ''}</p>` : ''}

    <section class="tarjeta">
      <h2>Evolución</h2>
      ${(() => { const ev = evolucion(state.operaciones.filter(o => esFondo ? esOpFondo(o) : !esOpFondo(o)).map(enEUR));
        return graficoLineas(`evo-${pre}`, [
          { nombre: 'Lo que vale', color: 'var(--azul)', puntos: ev.valor },
          { nombre: esFondo ? 'Lo aportado' : 'Lo invertido', color: 'var(--suave)', puntos: ev.invertido, discontinua: true },
        ], { vacio: esFondo ? 'El gráfico aparecerá cuando tengas valores liquidativos de al menos dos días distintos (cada vez que actualices el precio se guarda uno).' : 'El gráfico aparecerá cuando haya precios de al menos dos días distintos (Finnhub guarda uno cada día laborable).' }); })()}
    </section>

    <section class="tarjeta">
      <h2>${esFondo ? 'Tu fondo' : 'Posiciones abiertas'}</h2>
      ${c.abiertas.length ? c.abiertas.map(p => posicionHTML(p, esFondo)).join('') : `<p class="vacio">${esFondo ? 'Lo has reembolsado todo.' : 'Lo has vendido todo.'}</p>`}
    </section>

    ${!esFondo || c.ventas.length ? `<section class="tarjeta">
      <h2>${esFondo ? 'Reembolsos' : 'Ventas realizadas'}</h2>
      ${c.ventas.length ? `<ul class="filas">${c.ventas.map(v => `
        <li data-accion="editar-op" data-id="${v.op.id}">
          <span><b>${esc(v.empresa)}</b><small>${fechaCorta(v.fecha)} · ${fmtAcc.format(v.acciones)} ${esFondo ? 'part.' : 'acc.'} a ${fmtMon(v.op._orig?.precio ?? v.precio, v.op._orig?.moneda || 'EUR')} · ${tiempo(v.dias)}</small>
            <small>Te costaron ${eur(v.coste)} · recibiste ${eur(v.recibido)}</small></span>
          <span class="der"><b class="${clase(v.ganancia)}">${conSigno(v.ganancia)}</b><small class="${clase(v.ganancia)}">${conSigno(v.rentabilidad, pct1)}</small></span>
        </li>`).join('')}</ul>` : '<p class="vacio">Aún no has vendido ninguna acción.</p>'}
    </section>` : ''}

    ${esFondo ? `${tarjetaAportacionMensual()}
      <p class="ayuda centro">Un fondo se puede traspasar a otro sin pagar impuestos; solo tributas al reembolsar.</p>` : `<section class="tarjeta">
      <h2>Total por empresa</h2>
      <ul class="filas">${c.empresas.map(e => `
        <li><span><b>${esc(e.empresa)}</b><small>Aportado ${eur(e.aportado)} · recuperado ${eur(e.recibido)}${e.abierta ? ` · dentro ${eur(e.invertido)}` : ' · cerrada'}</small></span>
          <span class="der">${e.ventas.length ? `<b class="${clase(e.resultado)}">${conSigno(e.resultado)}</b><small>${conSigno(e.costeVendido ? e.resultado / e.costeVendido : NaN, pct1)}</small>` : '<small>sin ventas</small>'}</span></li>`).join('')}
        <li class="fila-total"><span><b>Total</b><small>Aportado ${eur(t.aportado)} · recuperado ${eur(t.recibido)} · dentro ${eur(t.invertido)}</small></span>
          <span class="der"><b class="${clase(t.resultado)}">${conSigno(t.resultado)}</b><small>${t.nVentas ? conSigno(t.rentabilidad, pct1) : ''}</small></span></li>
      </ul>
      <p class="ayuda">El resultado solo cuenta lo que ya has vendido. Las ventas se casan con tus compras más antiguas primero (FIFO, como hace Hacienda) y el coste incluye las comisiones.</p>
    </section>`}`;
}

// Aportación mensual fija al fondo (la apunta sola la base de datos cada mes)
function tarjetaAportacionMensual() {
  const p = state.perfil || {};
  const importe = Number(p.aportacion_fondo ?? 50), dia = p.dia_aportacion ?? 25;
  return `<section class="tarjeta aporte-mensual">
    <div class="tarjeta-cab"><h2>🔁 Aportación mensual</h2>
      <button class="btn btn-sec peq" data-accion="editar-aportacion">Editar</button></div>
    ${importe > 0
      ? `<p><b>${eur(importe)}</b> al mes, el día <b>${dia}</b>, desde el Sabadell.</p>
         <p class="ayuda">Se apunta sola ese día con el último valor liquidativo que tengas puesto (luego puedes corregirlo con el de MyInvestor).
           Si ese mes ya has apuntado una aportación a mano, no se duplica.</p>`
      : '<p class="ayuda">Desactivada. Pulsa «Editar» para poner una cantidad.</p>'}
  </section>`;
}

function formAportacionMensual() {
  const p = state.perfil || {};
  abrirFormulario({
    titulo: 'Aportación mensual al fondo',
    campos: [
      { name: 'aportacion_fondo', label: 'Cantidad al mes (€) · 0 para desactivarla', type: 'number', step: '0.01', value: p.aportacion_fondo ?? 50, required: true },
      { name: 'dia_aportacion', label: 'Día del mes (1-28)', type: 'number', step: '1', value: p.dia_aportacion ?? 25, required: true },
      { type: 'info', label: 'El dinero se descuenta del Sabadell. Los cambios valen a partir de la próxima aportación.' },
    ],
    onGuardar: async d => {
      const importe = num(d.aportacion_fondo), dia = Math.round(num(d.dia_aportacion));
      if (!(importe >= 0)) { toast('Escribe una cantidad válida', true); return false; }
      if (!(dia >= 1 && dia <= 28)) { toast('El día tiene que estar entre 1 y 28', true); return false; }
      const { error } = await sb.from('perfil').update({ aportacion_fondo: importe, dia_aportacion: dia }).eq('user_id', state.user.id);
      if (fallo(error)) return false;
      toast('Aportación mensual guardada');
    },
  });
}

function posicionHTML(p, esFondo = false) {
  const i = posicionesAbiertas().indexOf(p);
  const V = vocab(esFondo);
  // fondo: variación del valor liquidativo de cada aportación respecto a la anterior
  const compras = p.ops.filter(o => o.tipo === 'compra');
  const varVL = o => { const k = compras.indexOf(o); return k > 0 ? Number(o.precio) / Number(compras[k - 1].precio) - 1 : null; };
  return `<details class="posicion" ${esFondo ? 'open' : ''}>
    <summary>
      <span class="pos-ico">${V.ico}</span>
      <span class="mov-txt"><b>${esc(p.empresa)}${p.ticker ? ` <small>${esc(p.ticker)}</small>` : ''}</b>
        <small>${fmtAcc.format(p.acciones)} ${V.unidad} · ${esFondo ? 'VL medio' : 'precio medio'} ${p.moneda !== 'EUR' ? fmtMon(p.precioMedioMoneda, p.moneda) : fmtPrecio.format(p.precioMedio)}</small></span>
      <span class="der"><b>${eur(p.valor)}</b>${p.precioActual !== null ? `<small class="${clase(p.latente)}">${conSigno(p.latente)} (${conSigno(p.invertido ? p.latente / p.invertido : NaN, pct1)})</small>` : '<small>a precio de compra</small>'}</span>
    </summary>
    <div class="pos-cuerpo">
      <div class="datos">
        <div><small>${esFondo ? 'Total aportado' : 'Total invertido'}</small><b>${eur(p.invertido)}</b></div>
        <div><small>${esFondo ? 'Participaciones' : 'Nº de acciones'}</small><b>${fmtAcc.format(p.acciones)}</b></div>
        <div><small>${esFondo ? 'Valor liquidativo medio' : 'Precio de compra medio'}</small><b>${p.moneda !== 'EUR' ? `${fmtMon(p.precioMedioMoneda, p.moneda)} <small>(${fmtPrecio.format(p.precioMedio)})</small>` : fmtPrecio.format(p.precioMedio)}</b></div>
        <div><small>Comisiones</small><b>${eur(p.comisionesAbiertas)} <small>(${pct1(p.invertido ? p.comisionesAbiertas / p.invertido : NaN)})</small></b></div>
        <div><small>${esFondo ? 'Nº de aportaciones' : 'Dinero real'}</small><b>${esFondo ? compras.length : eur(p.real)}</b></div>
        <div><small>Tiempo transcurrido</small><b>${tiempo(p.dias)}</b></div>
        <div class="dato-ancho"><small>${esFondo ? 'Valor liquidativo actual' : 'Precio actual'}</small>
          <b>${p.precioActual !== null ? `${p.precioActualMoneda != null ? `${fmtMon(p.precioActualMoneda, p.moneda)} · ` : ''}${fmtPrecio.format(p.precioActual)} <small>(${hace(p.precioFecha)})</small>` : '—'}</b>
          ${p.precioActual !== null ? `<small>Valor ${eur(p.valor)} · sin ${esFondo ? 'reembolsar' : 'vender'}: <span class="${clase(p.latente)}">${conSigno(p.latente)}</span></small>` : ''}
          <button class="btn btn-sec peq" data-accion="precio-actual" data-pos="${i}">Actualizar precio</button></div>
      </div>

      <h3>${esFondo ? 'Aportaciones y reembolsos' : 'Operaciones'}</h3>
      <ul class="filas peq">${[...p.ops].reverse().map(oe => {
        const o = oe._orig || oe, m = o.moneda || 'EUR';
        const com = Number(o.comision) || 0;
        const vv = esFondo && o.tipo === 'compra' ? varVL(oe) : null;
        return `<li data-accion="editar-op" data-id="${o.id}">
          <span><b>${o.tipo === 'compra' ? `🟢 ${V.Compra}` : `🔴 ${V.Venta}`} · ${fechaCorta(o.fecha)}</b>
            <small>${fmtAcc.format(o.acciones)} ${esFondo ? 'part.' : 'acc.'} a ${fmtMon(o.precio, m)}${vv !== null ? ` · <span class="${clase(vv)}">${conSigno(vv, pct1)} vs anterior</span>` : ''}${com > 0.005 || !esFondo ? ` · comisión ${fmtMon(com, m)}` : ''}${m !== 'EUR' ? ` · cambio ${Number(o.tipo_cambio).toLocaleString('es-ES', { maximumFractionDigits: 4 })} €/$` : ''}</small>
            ${o.notas ? `<small class="nota-op">${o.notas.startsWith('Apuntada sola') ? '🔔 ' : ''}${esc(o.notas)}</small>` : ''}</span>
          <span class="der"><b>${fmtMon(o.importe, m)}</b>${m !== 'EUR' ? `<small>${eur(oe.importe)}</small>` : ''}</span></li>`; }).join('')}</ul>

      <h3>${esFondo ? 'Valor liquidativo' : 'Precio'}</h3>
      ${(() => { const h = historialDe(p.clave);
        return graficoLineas(`precio-${i}`, [
          { nombre: esFondo ? 'Valor liquidativo' : 'Precio', color: 'var(--azul)', puntos: h, formato: fmtPrecio.format },
          { nombre: esFondo ? 'Tu VL medio' : 'Tu precio medio', color: 'var(--suave)', discontinua: true,
            puntos: h.length > 1 ? [[h[0][0], p.precioMedio], [h.at(-1)[0], p.precioMedio]] : [] },
        ], { formato: fmtPrecio.format, vacio: 'El gráfico aparecerá cuando haya precios de al menos dos días.' }); })()}

      <h3>¿Y si ${esFondo ? 'el valor liquidativo llega a' : 'cotiza a'}…?</h3>
      <div class="simular-caja">
        <input type="number" step="any" min="0" inputmode="decimal" class="simular" data-pos="${i}" placeholder="${esFondo ? 'Valor liquidativo (€)' : `Precio por acción (${SIMBOLO[p.moneda] || '€'})`}">
        <p class="ayuda simular-res" id="sim-${i}">Escribe un precio para ver cuánto valdría tu posición.</p>
      </div>

      <h3>Rentabilidades estimadas</h3>
      <table class="tabla-escenarios">
        <thead><tr><th>Variación</th><th>${esFondo ? 'VL' : 'Precio'}</th><th>Valor</th><th>Ganancia / pérdida</th></tr></thead>
        <tbody>${VARIACIONES.map(v => { const e = escenario(p, v); return `<tr>
          <td class="${clase(v)}">${conSigno(v, pct1)}</td><td>${fmtPrecio.format(e.precio)}</td><td>${eur(e.valor)}</td>
          <td class="${clase(e.ganancia)}">${conSigno(e.ganancia)}</td></tr>`; }).join('')}</tbody>
      </table>
      <p class="ayuda">${esFondo ? 'Respecto a tu valor liquidativo medio.' : `En euros, sin contar la comisión que pagarías al vender${p.moneda !== 'EUR' ? ' ni cambios del dólar' : ''}.`}</p>
    </div>
  </details>`;
}

// ─────────────────────────── vista: salud ───────────────────────────
function vSalud() {
  const d = diagnostico();
  const a = state.anio;
  const rA = resumen(movsDe(delAnio(a)));
  const gastos = lista(rA.porGasto, 'gasto');
  let generado = 0;
  for (const [id, t] of rA.porIngreso) if (!cat(id) || cat(id).generado) generado += t;

  // evolución mensual
  const meses = MESES.map((n, i) => ({ n: n.slice(0, 3), r: resumen(movsDe(delMes(`${a}-${pad(i + 1)}`))) }));
  const max = Math.max(1, ...meses.map(m => Math.max(m.r.ingresos, m.r.gastos)));

  const frases = [];
  if (rA.ingresos || rA.gastos) {
    frases.push(rA.balance < 0
      ? `Vives un <b>${rA.ingresos ? pct(-rA.balance / rA.ingresos) : '—'}</b> por encima de tus posibilidades.`
      : `Has ahorrado un <b>${pct(rA.tasa)}</b> de tus ingresos.`);
    if (rA.ingresos) frases.push(`Has generado tú un <b>${pct(generado / rA.ingresos)}</b> de tus ingresos; el <b>${pct(1 - generado / rA.ingresos)}</b> son paguitas o ayudas.`);
    if (gastos.length && rA.gastos > 0) frases.push(`Tu mayor gasto este año ha sido <b>${esc(gastos[0].c.nombre)}</b>, un <b>${pct(gastos[0].total / rA.gastos)}</b> del total.`);
  }

  return `
    <section class="tarjeta salud">
      <div class="anillo ${d.nivel[1]}" style="--p:${d.total}"><span><b>${d.total}</b><small>/100</small></span></div>
      <div><h2>Salud financiera: ${d.nivel[0]}</h2><p class="ayuda">Calculada con tus últimos meses con movimientos, tu patrimonio y tus presupuestos.</p></div>
    </section>
    <section class="tarjeta"><h2>Desglose</h2>
      <ul class="barras">${d.partes.map(p => `<li>
        <div class="barra-cab"><span>${p.nombre}</span><span><b>${Math.round(p.pts)}</b>/${p.max}</span></div>
        <div class="barra"><i style="width:${p.pts / p.max * 100}%;background:${p.pts / p.max >= .66 ? 'var(--verde)' : p.pts / p.max >= .33 ? 'var(--naranja)' : 'var(--rojo)'}"></i></div>
        <p class="ayuda">${p.detalle}</p></li>`).join('')}</ul>
    </section>
    ${d.consejos.length ? `<section class="tarjeta"><h2>Recomendaciones</h2><ul class="consejos">${d.consejos.map(c => `<li>${esc(c)}</li>`).join('')}</ul></section>` : ''}

    <div class="selector">
      <button class="btn-icono" data-accion="anio" data-n="-1">‹</button><strong>Año ${a}</strong><button class="btn-icono" data-accion="anio" data-n="1">›</button>
    </div>
    <div class="kpis">
      <div class="kpi"><small>Ingresos ${a}</small><b class="pos">${eur(rA.ingresos)}</b></div>
      <div class="kpi"><small>Gastos ${a}</small><b class="neg">${eur(rA.gastos)}</b></div>
      <div class="kpi"><small>Balance ${a}</small><b class="${rA.balance < 0 ? 'neg' : 'pos'}">${eur(rA.balance)}</b></div>
    </div>
    ${frases.length ? `<section class="tarjeta">${frases.map(f => `<p class="frase-linea">${f}</p>`).join('')}</section>` : ''}
    <section class="tarjeta"><h2>Evolución mensual</h2>
      <div class="grafico">${meses.map(m => `<div class="col" title="${m.n}: +${eur(m.r.ingresos)} / −${eur(m.r.gastos)}">
        <div class="pares"><i class="ing" style="height:${m.r.ingresos / max * 100}%"></i><i class="gas" style="height:${Math.max(0, m.r.gastos) / max * 100}%"></i></div>
        <small>${m.n}</small></div>`).join('')}</div>
      <p class="leyenda"><i class="ing"></i> Ingresos <i class="gas"></i> Gastos</p>
    </section>
    <section class="tarjeta"><h2>Gastos por categoría en ${a}</h2>${barras(gastos, rA.gastos)}</section>`;
}

// ─────────────────────────── vista: ajustes ───────────────────────────
function vAjustes() {
  const p = state.perfil || {};
  const url = `${SUPABASE_URL}/rest/v1/rpc/registrar_notificacion`;
  const cuerpo = `{"p_token":"${p.token_ingesta}","p_titulo":"[notification_title]","p_texto":"[notification]"}`;
  const cats = t => state.categorias.filter(c => c.tipo === t);
  return `
    <section class="tarjeta">
      <h2>Tu cuenta</h2>
      <p class="ayuda">Conectado como <b>${esc(state.user?.email)}</b></p>
      <form id="form-perfil" class="form-linea">
        <label>Ingresos fijos al mes<input name="ingresos_fijos" type="number" step="0.01" value="${p.ingresos_fijos ?? 0}"></label>
        <label>Inflación objetivo (%)<input name="inflacion" type="number" step="0.1" value="${p.inflacion ?? 3}"></label>
        <button class="btn btn-primario">Guardar</button>
      </form>
    </section>

    <section class="tarjeta">
      <h2>🔔 Conexión con las notificaciones del Sabadell</h2>
      <p class="ayuda">En MacroDroid crea una acción <b>Petición HTTP</b> con estos datos (toca para copiar):</p>
      <div class="copiar" data-copiar="${esc(url)}"><small>URL (método POST)</small><code>${esc(url)}</code></div>
      <div class="copiar" data-copiar="${esc(SUPABASE_KEY)}"><small>Cabecera <b>apikey</b></small><code>${esc(SUPABASE_KEY)}</code></div>
      <div class="copiar" data-copiar="application/json"><small>Cabecera <b>Content-Type</b></small><code>application/json</code></div>
      <div class="copiar" data-copiar="${esc(cuerpo)}"><small>Cuerpo (body)</small><code>${esc(cuerpo)}</code></div>
      <p class="ayuda">El token es secreto: quien lo tenga puede añadir movimientos a tu cuenta.</p>
      <div class="fila-botones">
        <button class="btn btn-sec" data-accion="probar">Probar con una notificación de ejemplo</button>
        <button class="btn btn-sec" data-accion="nuevo-token">Cambiar token</button>
      </div>
      <h3>Últimas notificaciones recibidas</h3>
      <ul class="filas peq" id="lista-notis"><li class="vacio">Cargando…</li></ul>
    </section>

    <section class="tarjeta">
      <div class="tarjeta-cab"><h2>Categorías</h2><button class="btn btn-sec peq" data-accion="nueva-cat">+ Añadir</button></div>
      ${['gasto', 'ingreso'].map(t => `<h3>${t === 'gasto' ? 'Gastos' : 'Ingresos'}</h3><ul class="filas">${cats(t).map(c => `
        <li data-accion="editar-cat" data-id="${c.id}"><span><i class="punto" style="background:${esc(c.color)}"></i>${esc(c.icono)} ${esc(c.nombre)}</span>
        <small>${t === 'gasto' ? (c.presupuesto ? `Presupuesto ${eur(c.presupuesto)}/mes` : 'Sin presupuesto') : (c.generado ? 'Generado por ti' : 'Paguita / ayuda')}</small></li>`).join('')}</ul>`).join('')}
    </section>

    <section class="tarjeta">
      <div class="tarjeta-cab"><h2>Reglas automáticas</h2><button class="btn btn-sec peq" data-accion="nueva-regla">+ Añadir</button></div>
      <p class="ayuda">Si el concepto de una compra contiene el texto, se le pone esa categoría sola.</p>
      <ul class="filas">${state.reglas.map(r => { const c = cat(r.categoria_id); return `
        <li><span><code>${esc(r.patron)}</code> → ${c ? `${esc(c.icono)} ${esc(c.nombre)}` : '—'}</span>
        <button class="btn-icono" data-accion="borrar-regla" data-id="${r.id}" aria-label="Borrar">✕</button></li>`; }).join('')}</ul>
    </section>

    <section class="tarjeta">
      <h2>Otros</h2>
      <div class="fila-botones">
        <button class="btn btn-sec" data-accion="exportar">⬇️ Exportar movimientos (CSV)</button>
        ${instalarEvento ? '<button class="btn btn-sec" data-accion="instalar">📲 Instalar la app</button>' : ''}
        <button class="btn btn-sec" data-accion="password">🔑 Cambiar contraseña</button>
        <button class="btn btn-peligro" data-accion="salir">Cerrar sesión</button>
      </div>
    </section>`;
}

async function cargarNotificaciones() {
  const { data, error } = await sb.from('notificaciones').select('*').order('recibida', { ascending: false }).limit(15);
  const ul = $('#lista-notis'); if (!ul) return;
  if (error) { ul.innerHTML = `<li class="vacio">${esc(error.message)}</li>`; return; }
  ul.innerHTML = data.length ? data.map(n => `<li><span><small>${new Date(n.recibida).toLocaleString('es-ES')}</small>${esc(n.texto)}</span>
    <span class="estado ${n.resultado}">${n.resultado}</span></li>`).join('') : '<li class="vacio">Todavía no ha llegado ninguna.</li>';
}

// ─────────────────────────── formularios (modal) ───────────────────────────
function abrirFormulario({ titulo, campos, onGuardar, onBorrar, alCambiar }) {
  const dlg = $('#modal');
  dlg.innerHTML = `<form method="dialog" class="form-modal">
    <h2>${titulo}</h2>
    ${campos.map(campoHTML).join('')}
    <div class="fila-botones">
      ${onBorrar ? '<button type="button" class="btn btn-peligro" data-borrar>Borrar</button>' : ''}
      <span class="flex"></span>
      <button type="button" class="btn btn-sec" data-cancelar>Cancelar</button>
      <button type="submit" class="btn btn-primario">Guardar</button>
    </div></form>`;
  const form = $('form', dlg);
  form.onsubmit = async e => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(form));
    $$('input[type=checkbox]', form).forEach(c => (datos[c.name] = c.checked));
    const ok = await onGuardar(datos);
    if (ok !== false) { dlg.close(); await recargar(); }
  };
  $('[data-cancelar]', form).onclick = () => dlg.close();
  if (onBorrar) $('[data-borrar]', form).onclick = async () => {
    if (!confirm('¿Seguro que quieres borrarlo?')) return;
    if (await onBorrar() !== false) { dlg.close(); await recargar(); }
  };
  if (alCambiar) { form.addEventListener('change', () => alCambiar(form)); form.addEventListener('input', () => alCambiar(form)); alCambiar(form); }
  dlg.showModal();
}

function campoHTML(c) {
  const v = esc(c.value ?? '');
  if (c.type === 'select') return `<label class="${c.clase || ''}">${c.label}<select name="${c.name}">${c.options.map(o =>
    `<option value="${esc(o.value)}" ${String(o.value) === String(c.value ?? '') ? 'selected' : ''} ${o.grupo ? `data-grupo="${o.grupo}"` : ''}>${esc(o.text)}</option>`).join('')}</select></label>`;
  if (c.type === 'checkbox') return `<label class="check ${c.clase || ''}"><input type="checkbox" name="${c.name}" ${c.value ? 'checked' : ''}> ${c.label}</label>`;
  if (c.type === 'textarea') return `<label>${c.label}<textarea name="${c.name}" rows="2">${v}</textarea></label>`;
  if (c.type === 'info') return `<p class="ayuda" ${c.id ? `id="${c.id}"` : ''}>${c.label}</p>`;
  const lista = c.lista ? `<datalist id="lista-${c.name}">${c.lista.map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : '';
  return `<label class="${c.clase || ''}">${c.label}<input name="${c.name}" type="${c.type || 'text'}" value="${v}" ${c.step ? `step="${c.step}"` : ''} ${c.required ? 'required' : ''} ${c.placeholder ? `placeholder="${esc(c.placeholder)}"` : ''} ${c.lista ? `list="lista-${c.name}" autocomplete="off"` : ''}>${lista}</label>`;
}

function opcionesCategoria() {
  return [{ value: '', text: '— Sin categoría —' }, ...state.categorias.map(c => ({ value: c.id, text: `${c.icono} ${c.nombre}`, grupo: c.tipo }))];
}

function formMovimiento(m = null) {
  const nuevo = !m;
  m = m || { tipo: 'gasto', importe: '', concepto: '', fecha: new Date().toISOString(), categoria_id: null, descripcion: '' };
  abrirFormulario({
    titulo: nuevo ? 'Nuevo movimiento' : 'Editar movimiento',
    campos: [
      { name: 'tipo', label: 'Tipo', type: 'select', value: m.tipo, options: [
        { value: 'gasto', text: '− Gasto' }, { value: 'ingreso', text: '+ Ingreso' }, { value: 'compensacion', text: '↩ Compensación (me devuelven un gasto)' },
        { value: 'traspaso', text: '⇄ Traspaso entre mis cuentas (no cuenta)' }] },
      { name: 'importe', label: 'Importe (€)', type: 'number', step: '0.01', value: m.importe, required: true },
      { name: 'concepto', label: 'Concepto', value: m.concepto, required: true },
      { name: 'categoria_id', label: 'Categoría', type: 'select', value: m.categoria_id ?? '', options: opcionesCategoria() },
      { name: 'fecha', label: 'Fecha', type: 'datetime-local', value: aLocalInput(m.fecha), required: true },
      { name: 'descripcion', label: 'Notas', type: 'textarea', value: m.descripcion },
      ...(m.origen === 'notificacion' ? [
        { name: 'crear_regla', label: 'Usar esta categoría siempre para este concepto', type: 'checkbox', clase: 'solo-gasto' },
        { name: 'patron', label: 'Texto que debe contener el concepto', value: (m.concepto || '').split(' ').slice(0, 2).join(' '), clase: 'solo-gasto' },
        { type: 'info', label: `Notificación original: «${esc(m.texto_original)}»` }] : []),
      ...(m.tipo === 'ingreso' && m.origen === 'notificacion' ? [{ type: 'info', label: '💡 ¿Es un Bizum que te devuelve un amigo por algo que pagaste tú? Elige «Compensación» y la categoría del gasto (p. ej. Fiesta): así no cuenta como ingreso y reduce ese gasto.' }] : []),
    ],
    alCambiar: form => {
      const tipo = form.tipo.value;
      const grupo = tipo === 'ingreso' ? 'ingreso' : 'gasto';
      $$('option[data-grupo]', form.categoria_id).forEach(o => { o.hidden = o.dataset.grupo !== grupo; });
      if (form.categoria_id.selectedOptions[0]?.hidden) form.categoria_id.value = '';
      $$('.solo-gasto', form).forEach(el => (el.hidden = tipo === 'ingreso' || tipo === 'traspaso'));
      form.categoria_id.closest('label').hidden = tipo === 'traspaso';
      if (tipo === 'traspaso') form.categoria_id.value = '';
    },
    onGuardar: async d => {
      const fila = {
        tipo: d.tipo, importe: Math.abs(parseFloat(String(d.importe).replace(',', '.'))), concepto: d.concepto.trim(),
        categoria_id: d.categoria_id ? Number(d.categoria_id) : null, fecha: new Date(d.fecha).toISOString(),
        descripcion: d.descripcion || null, revisar: false,
      };
      if (d.tipo === 'compensacion' && !fila.categoria_id) { toast('Elige qué categoría de gasto compensa', true); return false; }
      const { error } = nuevo ? await sb.from('movimientos').insert(fila) : await sb.from('movimientos').update(fila).eq('id', m.id);
      if (fallo(error)) return false;
      if (d.crear_regla && d.patron?.trim() && fila.categoria_id && d.tipo !== 'ingreso' && d.tipo !== 'traspaso') {
        const { error: e2 } = await sb.from('reglas').upsert({ patron: d.patron.trim().toUpperCase(), categoria_id: fila.categoria_id, user_id: state.user.id }, { onConflict: 'user_id,patron' });
        if (!fallo(e2)) toast('Regla guardada');
      } else toast('Guardado');
    },
    onBorrar: nuevo ? null : async () => !fallo((await sb.from('movimientos').delete().eq('id', m.id)).error),
  });
}

function formCuenta(c = null) {
  abrirFormulario({
    titulo: c ? 'Editar cuenta' : 'Nueva cuenta',
    campos: [
      { name: 'entidad', label: 'Dónde está (banco o sitio)', value: c?.entidad ?? '', required: true, placeholder: 'Sabadell',
        lista: [...new Set(['Sabadell', 'Revolut', 'Efectivo', ...state.cuentas.map(x => x.entidad)])] },
      { name: 'nombre', label: 'Nombre', value: c?.nombre, required: true, placeholder: 'Cuenta Sabadell' },
      { name: 'tipo', label: 'Tipo', type: 'select', value: c?.tipo || 'ahorro', options: [
        { value: 'corriente', text: '🏦 Cuenta corriente / efectivo en el banco' }, { value: 'ahorro', text: '🐷 Cuenta de ahorro' }, { value: 'efectivo', text: '💵 Efectivo en mano' }] },
      { name: 'saldo', label: 'Saldo actual (€)', type: 'number', step: '0.01', value: c?.saldo ?? 0, required: true },
    ],
    onGuardar: async d => {
      const fila = { entidad: d.entidad.trim(), nombre: d.nombre.trim(), tipo: d.tipo, saldo: num(d.saldo), actualizado: new Date().toISOString() };
      return !fallo((c ? await sb.from('cuentas').update(fila).eq('id', c.id) : await sb.from('cuentas').insert(fila)).error);
    },
    onBorrar: c ? async () => !fallo((await sb.from('cuentas').delete().eq('id', c.id)).error) : null,
  });
}

function formInversion(i = null) {
  abrirFormulario({
    titulo: i ? 'Editar inversión' : 'Nueva inversión',
    campos: [
      { name: 'nombre', label: 'Nombre', value: i?.nombre, required: true, placeholder: 'Fondo indexado MSCI World' },
      { name: 'tipo', label: 'Tipo', type: 'select', value: i?.tipo || 'Fondo', options: ['Fondo', 'ETF', 'Acciones', 'Cripto', 'Depósito', 'Plan de pensiones', 'Otro'].map(x => ({ value: x, text: x })) },
      { name: 'aportado', label: 'Dinero aportado (€)', type: 'number', step: '0.01', value: i?.aportado ?? 0 },
      { name: 'valor_actual', label: 'Valor actual (€)', type: 'number', step: '0.01', value: i?.valor_actual ?? 0 },
    ],
    onGuardar: async d => {
      const fila = { nombre: d.nombre, tipo: d.tipo, aportado: Number(d.aportado), valor_actual: Number(d.valor_actual), actualizado: new Date().toISOString() };
      return !fallo((i ? await sb.from('inversiones').update(fila).eq('id', i.id) : await sb.from('inversiones').insert(fila)).error);
    },
    onBorrar: i ? async () => !fallo((await sb.from('inversiones').delete().eq('id', i.id)).error) : null,
  });
}

// Cuenta de la que sale el dinero de las compras de acciones: el efectivo de Revolut
function cuentaRevolut() {
  const rev = state.cuentas.filter(c => (c.entidad || '').toLowerCase() === 'revolut');
  return rev.find(c => c.tipo !== 'efectivo') || rev[0] || null;
}
// Cuenta de la que salen las aportaciones al fondo: el Sabadell
function cuentaSabadell() {
  const s = state.cuentas.filter(c => (c.entidad || '').toLowerCase() === 'sabadell');
  return s.find(c => c.tipo !== 'efectivo') || s[0] || null;
}

// El fondo de MyInvestor (se usa como valor por defecto)
const FONDO = { nombre: 'iShares Developed World Index Fund', isin: 'IE000ZYRH0Q7' };

// Palabras según sea una acción o un fondo
function vocab(esFondo) {
  return esFondo
    ? { compra: 'aportación', venta: 'reembolso', Compra: 'Aportación', Venta: 'Reembolso', unidad: 'participaciones', precio: 'valor liquidativo', quien: 'Fondo', codigo: 'ISIN', nueva: 'Nueva', ico: '🌍' }
    : { compra: 'compra', venta: 'venta', Compra: 'Compra', Venta: 'Venta', unidad: 'acciones', precio: 'precio', quien: 'Compañía', codigo: 'Ticker', nueva: 'Nueva', ico: '📈' };
}
const esOpFondo = o => o.clase === 'fondo';

// Pasa una operación a euros (para los cálculos); guarda la original en _orig
function enEUR(o) {
  const fx = o.moneda && o.moneda !== 'EUR' ? Number(o.tipo_cambio) || 1 : 1;
  return { ...o, precio: Number(o.precio) * fx, importe: Number(o.importe) * fx, _orig: o._orig || o };
}
const SIMBOLO = { EUR: '€', USD: '$' };
function fmtMon(n, moneda = 'EUR') {
  return moneda === 'EUR' ? fmtPrecio.format(n)
    : `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${SIMBOLO[moneda] || moneda}`;
}
// Euros por 1 dólar en una fecha (cambio oficial del BCE; si es festivo, el último día con dato)
const CAMBIOS = new Map();
async function cambioEURporUSD(fecha) {
  const f = !fecha || fecha >= hoyISO() ? 'latest' : fecha;
  if (CAMBIOS.has(f)) return CAMBIOS.get(f);
  try {
    const r = await fetch(`https://api.frankfurter.dev/v1/${f}?base=USD&symbols=EUR`);
    const v = Math.round(Number((await r.json())?.rates?.EUR) * 1e6) / 1e6;
    if (v > 0) { CAMBIOS.set(f, v); return v; }
  } catch {}
  return null;
}

// Compra/venta de acciones o aportación/reembolso del fondo.
// tipo: 'compra' | 'venta'; o: operación existente (para editarla); clase: 'accion' | 'fondo'
// Acciones: pones nº de acciones, precio y comisión (en dólares o euros) → la app calcula el dinero invertido.
function formOperacion(tipo, o = null, claseOp = 'accion') {
  const nueva = !o;
  tipo = o?.tipo || tipo;
  claseOp = o?.clase || claseOp;
  const esFondo = claseOp === 'fondo';
  const V = vocab(esFondo);
  const mismas = state.operaciones.filter(x => (x.clase || 'accion') === claseOp);
  const resto = mismas.filter(x => x.id !== o?.id);                       // todas menos la que se edita
  const sin = calcularCartera(resto.map(enEUR), hoyISO());
  const nombresConocidos = [...new Set(mismas.map(x => x.empresa.trim()))].sort();
  const codigoDe = nombre => sin.empresas.find(e => e.clave === nombre.trim().toLowerCase())?.ticker || '';
  const tengoDe = nombre => sin.abiertas.find(e => e.clave === nombre.trim().toLowerCase())?.acciones || 0;
  const monedaDe = nombre => [...mismas].reverse().find(x => x.empresa.trim().toLowerCase() === nombre.trim().toLowerCase())?.moneda;

  const leer = form => {
    const precio = num(form.precio.value);
    let acciones = num(form.acciones.value);
    const moneda = esFondo ? 'EUR' : form.moneda.value;
    const tipo_cambio = moneda === 'EUR' ? 1 : num(form.tipo_cambio.value);
    let importe, comision;
    if (esFondo && tipo === 'compra') {
      importe = num(form.importe.value);
      // si no pones las participaciones, se calculan con dinero ÷ valor liquidativo
      if (form.acciones.value === '' && importe > 0 && precio > 0) acciones = importe / precio;
      comision = 0;
    } else {
      comision = form.comision.value === '' ? 0 : num(form.comision.value);
      importe = Math.round((tipo === 'compra' ? acciones * precio + comision : acciones * precio - comision) * 100) / 100;
    }
    return { id: o?.id, _propuesta: true, tipo, clase: claseOp, empresa: (form.empresa.value || '').trim(),
      ticker: form.ticker?.value.trim().toUpperCase() || null, fecha: form.fecha.value, acciones, precio, importe,
      comision, moneda, tipo_cambio, cuenta_id: form.cuenta_id.value ? Number(form.cuenta_id.value) : null };
  };

  const monedaInicial = o?.moneda || (esFondo ? 'EUR' : 'USD');
  const camposMoneda = esFondo ? [] : [
    { name: 'moneda', label: 'Moneda del precio', type: 'select', value: monedaInicial,
      options: [{ value: 'USD', text: '$ Dólares (acciones de EE. UU.)' }, { value: 'EUR', text: '€ Euros' }] },
  ];
  const campoCambio = esFondo ? [] : [
    { name: 'tipo_cambio', label: 'Tipo de cambio (€ por 1 $)', type: 'number', step: 'any', value: o && o.moneda === 'USD' ? o.tipo_cambio : '',
      placeholder: 'Se rellena solo con el cambio del BCE de ese día', clase: 'solo-usd' },
  ];
  const etiquetaMon = m => (m === 'EUR' ? '€' : '$');

  let campos;
  if (tipo === 'compra') {
    campos = esFondo ? [
      { name: 'empresa', label: 'Fondo', value: o?.empresa ?? (nombresConocidos[0] || FONDO.nombre), required: true, lista: nombresConocidos.length ? nombresConocidos : [FONDO.nombre] },
      { name: 'ticker', label: 'ISIN', value: o?.ticker ?? (nombresConocidos.length ? codigoDe(nombresConocidos[0]) : FONDO.isin), placeholder: FONDO.isin },
      { name: 'fecha', label: 'Fecha de la aportación', type: 'date', value: o?.fecha || hoyISO(), required: true },
      { name: 'importe', label: 'Dinero aportado (€)', type: 'number', step: 'any', value: o?.importe, required: true },
      { name: 'precio', label: 'Valor liquidativo (€ por participación)', type: 'number', step: 'any', value: o?.precio, required: true },
      { name: 'acciones', label: 'Participaciones · opcional', type: 'number', step: 'any', value: o?.acciones, placeholder: 'Si lo dejas vacío: dinero ÷ valor liquidativo' },
      campoCuenta('compra'),
      { type: 'info', id: 'calc-op', label: '' },
    ] : [
      { name: 'empresa', label: 'Compañía', value: o?.empresa, required: true, placeholder: 'Nvidia', lista: nombresConocidos },
      { name: 'ticker', label: 'Ticker (para los precios automáticos)', value: o?.ticker, placeholder: 'NVDA' },
      { name: 'fecha', label: 'Fecha', type: 'date', value: o?.fecha || hoyISO(), required: true },
      ...camposMoneda,
      { name: 'acciones', label: 'Número de acciones', type: 'number', step: 'any', value: o?.acciones, required: true },
      { name: 'precio', label: 'Precio de compra por acción', type: 'number', step: 'any', value: o?.precio, required: true },
      { name: 'comision', label: 'Comisión', type: 'number', step: 'any', value: o?.comision ?? '', placeholder: '0' },
      ...campoCambio,
      campoCuenta('compra'),
      { type: 'info', id: 'calc-op', label: '' },
    ];
  } else {
    const opciones = sin.abiertas.map(e => e.empresa);
    if (o && !opciones.some(n => n.toLowerCase() === o.empresa.trim().toLowerCase())) opciones.push(o.empresa.trim());
    const inicial = o?.empresa.trim() || opciones[0] || '';
    campos = [
      { name: 'empresa', label: V.quien, type: 'select', value: inicial, options: opciones.map(n => ({ value: n, text: n })) },
      { name: 'fecha', label: `Fecha ${esFondo ? 'del reembolso' : 'de venta'}`, type: 'date', value: o?.fecha || hoyISO(), required: true },
      ...(esFondo ? [] : [{ ...camposMoneda[0], value: o?.moneda || monedaDe(inicial) || 'USD' }]),
      { name: 'acciones', label: esFondo ? 'Participaciones que reembolsas' : 'Número de acciones vendidas', type: 'number', step: 'any', value: o?.acciones ?? tengoDe(inicial), required: true },
      { name: 'precio', label: esFondo ? 'Valor liquidativo (€ por participación)' : 'Precio de venta por acción', type: 'number', step: 'any', value: o?.precio, required: true },
      { name: 'comision', label: 'Comisión', type: 'number', step: 'any', value: o?.comision ?? '', placeholder: '0' },
      ...campoCambio,
      campoCuenta('venta'),
      { type: 'info', id: 'calc-op', label: '' },
    ];
  }

  function campoCuenta(t) {
    const porDefecto = nueva ? ((esFondo ? cuentaSabadell() : cuentaRevolut())?.id ?? '') : (o.cuenta_id ?? '');
    return { name: 'cuenta_id', label: t === 'compra' ? 'El dinero sale de' : 'El dinero entra en', type: 'select', value: porDefecto,
      options: [...state.cuentas.map(c => ({ value: c.id, text: `${c.entidad} · ${c.nombre}` })),
        { value: '', text: t === 'compra' ? `No descontar de ninguna cuenta (${V.compra} antigua)` : `No sumar a ninguna cuenta (${V.venta} antiguo)` }] };
  }
  // cómo quedará el saldo (en euros) de la cuenta elegida tras guardar
  function saldoTras(d) {
    const c = state.cuentas.find(x => x.id === d.cuenta_id);
    if (!c) return '';
    let saldo = Number(c.saldo);
    if (o && o.cuenta_id === c.id) saldo += (o.tipo === 'compra' ? 1 : -1) * Number(o.importe) * (Number(o.tipo_cambio) || 1);   // deshacer la versión anterior
    if (isFinite(d.importe) && d.tipo_cambio > 0) saldo += (tipo === 'compra' ? -1 : 1) * d.importe * d.tipo_cambio;
    return `<br>${esc(c.nombre)} pasará a <b class="${saldo < 0 ? 'neg' : ''}">${eur(saldo)}</b>${saldo < 0 ? ` ⚠️ no te llega el dinero (si es una ${V.compra} antigua, elige «No descontar»)` : ''}.`;
  }
  // fondo: variación del valor liquidativo respecto a la aportación anterior
  function variacionVL(d) {
    const previas = resto.filter(x => x.tipo === 'compra' && x.empresa.trim().toLowerCase() === d.empresa.toLowerCase() && x.fecha <= d.fecha)
      .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id));
    const ant = previas.at(-1);
    if (!ant || !(d.precio > 0)) return '';
    const v = d.precio / Number(ant.precio) - 1;
    return `<br>Valor liquidativo <b class="${clase(v)}">${conSigno(v, pct1)}</b> respecto a tu aportación del ${fechaCorta(ant.fecha)} (${fmtPrecio.format(ant.precio)}).`;
  }
  const enEuros = d => (d.moneda === 'EUR' ? '' : d.tipo_cambio > 0 ? ` = <b>${eur(d.importe * d.tipo_cambio)}</b>` : ' (falta el tipo de cambio)');

  let empresaAnterior = null, fxAuto = null, fxFecha = null;
  abrirFormulario({
    titulo: `${nueva ? (esFondo && tipo === 'venta' ? 'Nuevo' : 'Nueva') : 'Editar'} ${tipo === 'compra' ? V.compra : V.venta}`,
    campos,
    alCambiar: form => {
      if (!esFondo) {
        const usd = form.moneda.value === 'USD';
        form.tipo_cambio.closest('label').hidden = !usd;
        const s = etiquetaMon(form.moneda.value);
        form.precio.previousSibling.textContent = `${tipo === 'compra' ? 'Precio de compra' : 'Precio de venta'} por acción (${s})`;
        form.comision.previousSibling.textContent = `Comisión (${s})`;
        // cambio del BCE de ese día, salvo que lo hayas escrito tú
        if (usd && form.fecha.value && form.fecha.value !== fxFecha && (form.tipo_cambio.value === '' || num(form.tipo_cambio.value) === fxAuto)) {
          fxFecha = form.fecha.value;
          cambioEURporUSD(fxFecha).then(v => {
            if (v && (form.tipo_cambio.value === '' || num(form.tipo_cambio.value) === fxAuto)) {
              fxAuto = v; form.tipo_cambio.value = v; form.dispatchEvent(new Event('change'));
            } else if (!v) form.tipo_cambio.placeholder = 'No he podido obtenerlo: escríbelo (lo ves en Revolut)';
          });
        }
      }
      const d = leer(form);
      const info = $('#calc-op', form);
      if (tipo === 'compra') {
        if (form.ticker && !form.ticker.value && d.empresa) form.ticker.placeholder = codigoDe(d.empresa) || (esFondo ? FONDO.isin : 'NVDA');
        if (!(d.acciones > 0 && d.precio > 0)) { info.innerHTML = 'Rellena los datos para ver el cálculo.'; return; }
        info.innerHTML = (esFondo
          ? `Participaciones: <b>${fmtAcc.format(d.acciones)}</b>` + variacionVL(d)
          : `Dinero invertido: <b>${fmtMon(d.importe, d.moneda)}</b>${enEuros(d)}`
            + (d.comision > 0 ? ` · comisión ${fmtMon(d.comision, d.moneda)} (${pct1(d.comision / d.importe)})` : ' · sin comisión')) + saldoTras(d);
        return;
      }
      const tengo = tengoDe(d.empresa);
      if (empresaAnterior !== null && empresaAnterior !== d.empresa) {
        form.acciones.value = +tengo.toFixed(8); d.acciones = tengo;
        if (!esFondo && monedaDe(d.empresa)) form.moneda.value = monedaDe(d.empresa);
      }
      empresaAnterior = d.empresa;
      if (!(d.acciones > 0 && d.precio >= 0 && isFinite(d.importe) && d.tipo_cambio > 0)) { info.innerHTML = `Tienes <b>${fmtAcc.format(tengo)}</b> ${V.unidad} de ${esc(d.empresa)}.`; return; }
      const v = calcularCartera([...resto.map(enEUR), enEUR(d)], hoyISO()).ventas.find(x => x.op._propuesta);
      info.innerHTML = `Tienes <b>${fmtAcc.format(tengo)}</b> ${V.unidad}. Recibes <b>${fmtMon(d.importe, d.moneda)}</b>${enEuros(d)}.` + (v.faltan > 0
        ? ` <span class="neg">⚠️ En esa fecha no tenías tantas ${V.unidad}.</span>`
        : `<br>Te costaron <b>${eur(v.coste)}</b> · Resultado: <b class="${clase(v.ganancia)}">${conSigno(v.ganancia)} (${conSigno(v.rentabilidad, pct1)})</b> en ${tiempo(v.dias)}` + saldoTras(d));
    },
    onGuardar: async () => {
      const d = leer($('#modal form'));
      if (!d.empresa) { toast(`Escribe ${esFondo ? 'el fondo' : 'la compañía'}`, true); return false; }
      if (!(d.acciones > 0) || !(d.precio >= 0) || !(d.comision >= 0) || !(d.importe >= 0)) { toast('Revisa los números', true); return false; }
      if (!(d.tipo_cambio > 0)) { toast('Falta el tipo de cambio (€ por 1 $)', true); return false; }
      if (tipo === 'compra' && !d.ticker) d.ticker = codigoDe(d.empresa) || null;
      // ¿alguna venta se queda con más acciones de las que había?
      const prueba = calcularCartera([...resto.map(enEUR), enEUR(d)], hoyISO());
      if (prueba.errores.length) { const v = prueba.errores[0];
        toast(`El ${fechaCorta(v.fecha)} ${esFondo ? 'reembolsas' : 'vendes'} ${fmtAcc.format(v.acciones)} ${V.unidad} de ${v.empresa}, pero te faltarían ${fmtAcc.format(v.faltan)}.`, true); return false; }
      const fila = { clase: claseOp, empresa: d.empresa, ticker: tipo === 'compra' ? d.ticker : (codigoDe(d.empresa) || null), tipo, fecha: d.fecha,
        acciones: Math.round(d.acciones * 1e8) / 1e8, precio: d.precio, comision: Math.round(d.comision * 100) / 100,
        importe: Math.round(d.importe * 100) / 100, moneda: d.moneda, tipo_cambio: d.tipo_cambio, cuenta_id: d.cuenta_id,
        ...(nueva ? {} : { notas: o.notas?.startsWith('Apuntada sola') ? null : o.notas }) };
      const { error } = nueva ? await sb.from('operaciones').insert(fila) : await sb.from('operaciones').update(fila).eq('id', o.id);
      if (fallo(error)) return false;
      const c = state.cuentas.find(x => x.id === d.cuenta_id);
      toast(`${tipo === 'compra' ? V.Compra : V.Venta} guardad${tipo === 'venta' && esFondo ? 'o' : 'a'}${c ? ` · ${c.nombre} actualizado` : ''}`);
    },
    onBorrar: nueva ? null : async () => {
      const prueba = calcularCartera(resto.map(enEUR), hoyISO());
      if (prueba.errores.length) { toast(`No puedes borrar esta ${V.compra}: ${esFondo ? 'algún reembolso' : 'alguna venta'} posterior se quedaría sin ${V.unidad}. Borra ${esFondo ? 'ese reembolso' : 'esa venta'} antes.`, true); return false; }
      return !fallo((await sb.from('operaciones').delete().eq('id', o.id)).error);
    },
  });
}

function formPrecio(p) {
  if (!p) return;
  const esFondo = p.esFondo, usd = p.moneda === 'USD';
  abrirFormulario({
    titulo: `${esFondo ? 'Valor liquidativo' : 'Precio actual'} de ${esc(p.empresa)}`,
    campos: [
      { name: 'precio', label: esFondo ? 'Valor liquidativo de hoy (€ por participación)' : `Precio por acción hoy (${usd ? '$' : '€'})`, type: 'number', step: 'any',
        value: (usd ? p.precioActualMoneda : p.precioActual) ?? '', required: true },
      ...(usd ? [{ name: 'tipo_cambio', label: 'Tipo de cambio (€ por 1 $)', type: 'number', step: 'any', value: '', placeholder: 'Se rellena solo con el cambio del BCE' }] : []),
      { type: 'info', label: `Míralo en ${esFondo ? 'MyInvestor' : 'Revolut'}. Sirve para saber cuánto vale hoy lo que tienes y para el recuento del Patrimonio.${usd ? ' Si has puesto la clave de Finnhub, se actualiza solo cada día.' : ''}` },
    ],
    alCambiar: form => {
      if (usd && form.tipo_cambio.value === '' && !form.dataset.pedido) {
        form.dataset.pedido = '1';
        cambioEURporUSD().then(v => { if (v && form.tipo_cambio.value === '') form.tipo_cambio.value = v; });
      }
    },
    onGuardar: async d => {
      const precio = num(d.precio), fx = usd ? num(d.tipo_cambio) : 1;
      if (!(precio >= 0)) { toast('Escribe un precio válido', true); return false; }
      if (!(fx > 0)) { toast('Falta el tipo de cambio (€ por 1 $)', true); return false; }
      const { error } = await sb.from('cotizaciones').upsert({ user_id: state.user.id, empresa: p.clave, precio: Math.round(precio * fx * 10000) / 10000,
        moneda: usd ? 'USD' : 'EUR', precio_moneda: precio, actualizado: new Date().toISOString() }, { onConflict: 'user_id,empresa' });
      if (fallo(error)) return false;
      toast('Precio actualizado');
    },
  });
}

function formCategoria(c = null) {
  abrirFormulario({
    titulo: c ? 'Editar categoría' : 'Nueva categoría',
    campos: [
      { name: 'nombre', label: 'Nombre', value: c?.nombre, required: true },
      { name: 'tipo', label: 'Tipo', type: 'select', value: c?.tipo || 'gasto', options: [{ value: 'gasto', text: 'Gasto' }, { value: 'ingreso', text: 'Ingreso' }] },
      { name: 'icono', label: 'Icono (emoji)', value: c?.icono || '•' },
      { name: 'color', label: 'Color', type: 'color', value: c?.color || '#2e9e5b' },
      { name: 'presupuesto', label: 'Presupuesto mensual (€, opcional)', type: 'number', step: '0.01', value: c?.presupuesto ?? '', clase: 'solo-gasto' },
      { name: 'generado', label: 'Lo genero yo (desmárcalo si es una paguita o ayuda)', type: 'checkbox', value: c ? c.generado : true, clase: 'solo-ingreso' },
    ],
    alCambiar: form => {
      $$('.solo-gasto', form).forEach(el => (el.hidden = form.tipo.value !== 'gasto'));
      $$('.solo-ingreso', form).forEach(el => (el.hidden = form.tipo.value !== 'ingreso'));
    },
    onGuardar: async d => {
      const fila = { nombre: d.nombre.trim(), tipo: d.tipo, icono: d.icono || '•', color: d.color,
        presupuesto: d.tipo === 'gasto' && d.presupuesto ? Number(d.presupuesto) : null, generado: d.tipo === 'ingreso' ? !!d.generado : true };
      return !fallo((c ? await sb.from('categorias').update(fila).eq('id', c.id) : await sb.from('categorias').insert(fila)).error);
    },
    onBorrar: c ? async () => !fallo((await sb.from('categorias').delete().eq('id', c.id)).error) : null,
  });
}

function formPassword(recuperando = false) {
  abrirFormulario({
    titulo: recuperando ? 'Elige tu nueva contraseña' : 'Cambiar contraseña',
    campos: [
      { name: 'p1', label: 'Nueva contraseña (mínimo 6 caracteres)', type: 'password', required: true },
      { name: 'p2', label: 'Repite la nueva contraseña', type: 'password', required: true },
    ],
    onGuardar: async d => {
      if (d.p1.length < 6) { toast('La contraseña debe tener al menos 6 caracteres', true); return false; }
      if (d.p1 !== d.p2) { toast('Las dos contraseñas no coinciden', true); return false; }
      const { error } = await sb.auth.updateUser({ password: d.p1 });
      if (error) { toast(traducirError(error.message), true); return false; }
      toast('Contraseña cambiada ✅');
    },
  });
}

function formRegla() {
  abrirFormulario({
    titulo: 'Nueva regla',
    campos: [
      { name: 'patron', label: 'Si el concepto contiene…', required: true, placeholder: 'MERCADONA' },
      { name: 'categoria_id', label: '…ponle la categoría', type: 'select', options: state.categorias.filter(c => c.tipo === 'gasto').map(c => ({ value: c.id, text: `${c.icono} ${c.nombre}` })) },
    ],
    onGuardar: async d => !fallo((await sb.from('reglas').insert({ patron: d.patron.trim().toUpperCase(), categoria_id: Number(d.categoria_id) })).error),
  });
}

// ─────────────────────────── acciones ───────────────────────────
let instalarEvento = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); instalarEvento = e; });

document.addEventListener('click', async e => {
  const nav = e.target.closest('[data-vista]');
  if (nav && !nav.dataset.accion) { state.filtro = state.filtro === 'revisar' ? 'todos' : state.filtro; return irA(nav.dataset.vista); }

  const cp = e.target.closest('[data-copiar]');
  if (cp) { try { await navigator.clipboard.writeText(cp.dataset.copiar); toast('Copiado'); } catch { toast('No se pudo copiar', true); } return; }

  const el = e.target.closest('[data-accion]'); if (!el) return;
  const id = Number(el.dataset.id);
  switch (el.dataset.accion) {
    case 'ir': if (el.dataset.vista === 'cartera') state.subCartera = 'acciones'; irA(el.dataset.vista); break;
    case 'mes': state.mes = sumarMes(state.mes, Number(el.dataset.n)); pintar(); break;
    case 'anio': state.anio += Number(el.dataset.n); pintar(); break;
    case 'trim': {
      const t = state.trim.anio * 4 + state.trim.q + Number(el.dataset.n);
      state.trim = { anio: Math.floor(t / 4), q: t % 4 }; pintar(); break;
    }
    case 'filtro': state.filtro = el.dataset.f; pintar(); break;
    case 'ver-revisar': state.filtro = 'revisar'; irA('movimientos'); break;
    case 'editar-mov': formMovimiento(state.movimientos.find(m => m.id === id)); break;
    case 'nueva-cuenta': formCuenta(); break;
    case 'editar-cuenta': formCuenta(state.cuentas.find(c => c.id === id)); break;
    case 'nueva-inv': formInversion(); break;
    case 'editar-inv': formInversion(state.inversiones.find(i => i.id === id)); break;
    case 'nueva-compra': formOperacion('compra', null, el.dataset.clase || 'accion'); break;
    case 'nueva-venta': formOperacion('venta', null, el.dataset.clase || 'accion'); break;
    case 'sub-cartera': state.subCartera = el.dataset.s; pintar(); break;
    case 'editar-aportacion': formAportacionMensual(); break;
    case 'importar-revolut': $('#archivo-revolut')?.click(); break;
    case 'actualizar-precios': {
      el.disabled = true; el.textContent = 'Actualizando…';
      const { data, error } = await sb.functions.invoke('actualizar-precios', { body: {} });
      let msg = data?.error;
      if (error && !msg) { try { msg = (await error.context?.json())?.error; } catch {} msg ||= error.message; }
      if (msg) toast(msg, true);
      else toast(`${data.actualizados.length} precio${data.actualizados.length === 1 ? '' : 's'} actualizado${data.actualizados.length === 1 ? '' : 's'}${data.errores?.length ? ` · ${data.errores.join(' · ')}` : ''}${data.sin_ticker?.length ? ` · sin ticker: ${data.sin_ticker.join(', ')}` : ''}`, !!data.errores?.length);
      await recargar(); break;
    }
    case 'ver-fondo': state.subCartera = 'fondo'; irA('cartera'); break;
    case 'editar-op': formOperacion(null, state.operaciones.find(o => o.id === id)); break;
    case 'precio-actual': formPrecio(posicionesAbiertas()[Number(el.dataset.pos)]); break;
    case 'nueva-cat': formCategoria(); break;
    case 'editar-cat': formCategoria(cat(id)); break;
    case 'nueva-regla': formRegla(); break;
    case 'borrar-regla':
      if (!fallo((await sb.from('reglas').delete().eq('id', id)).error)) await recargar(); break;
    case 'probar': {
      const texto = prompt('Texto de la notificación de prueba:', '💳 Nueva compra de 1,00 EUR PRUEBA, ES, realizada con tu tarjeta');
      if (!texto) return;
      const { data, error } = await sb.rpc('registrar_notificacion', { p_token: state.perfil.token_ingesta, p_texto: texto, p_titulo: 'Prueba' });
      if (fallo(error)) return;
      toast(data.resultado === 'creado' ? `✅ ${data.tipo} de ${eur(data.importe)} · ${data.concepto}` : `Resultado: ${data.resultado}`);
      await recargar(); break;
    }
    case 'nuevo-token':
      if (!confirm('Tendrás que actualizar el token en MacroDroid. ¿Continuar?')) return;
      if (!fallo((await sb.rpc('nuevo_token')).error)) { toast('Token cambiado'); await recargar(); } break;
    case 'exportar': exportarCSV(); break;
    case 'password': formPassword(); break;
    case 'instalar': instalarEvento?.prompt(); break;
    case 'salir': await sb.auth.signOut(); location.reload(); break;
  }
});

document.addEventListener('input', e => {
  if (e.target.classList.contains('simular')) {
    const p = posicionesAbiertas()[Number(e.target.dataset.pos)];
    const out = $(`#sim-${e.target.dataset.pos}`);
    if (!p || !out) return;
    const precio = num(e.target.value) * (p.moneda && p.moneda !== 'EUR' ? p.fxActual : 1);   // a euros
    if (!(precio >= 0)) { out.textContent = 'Escribe un precio para ver cuánto valdría tu posición.'; return; }
    const r = simularPrecio(p, precio);
    out.innerHTML = `Tu posición valdría <b>${eur(r.valor)}</b> (${conSigno(r.variacion, pct1)} sobre tu precio medio):
      <b class="${clase(r.ganancia)}">${conSigno(r.ganancia)} (${conSigno(r.rentabilidad, pct1)})</b>, sin contar la comisión de venta.`;
    return;
  }
  if (e.target.id === 'buscar') {
    state.busqueda = e.target.value;
    const pos = e.target.selectionStart; pintar();
    const b = $('#buscar'); b.focus(); b.setSelectionRange(pos, pos);
  }
});

document.addEventListener('submit', async e => {
  if (e.target.id !== 'form-perfil') return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  const { error } = await sb.from('perfil').update({ ingresos_fijos: Number(d.ingresos_fijos), inflacion: Number(d.inflacion) }).eq('user_id', state.user.id);
  if (!fallo(error)) { toast('Guardado'); await recargar(); }
});

$('#fab').onclick = () => formMovimiento();

function exportarCSV() {
  const filas = [['fecha', 'tipo', 'importe', 'categoria', 'concepto', 'notas', 'origen']];
  for (const m of state.movimientos) filas.push([new Date(m.fecha).toLocaleString('es-ES'), m.tipo, String(m.importe).replace('.', ','), cat(m.categoria_id)?.nombre || '', m.concepto, m.descripcion || '', m.origen]);
  const csv = '﻿' + filas.map(f => f.map(x => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `mis-cuentas-${claveMes(hoy)}.csv`; a.click();
}

// ─────────────────────────── acceso ───────────────────────────
let modoLogin = 'entrar';
$$('#form-login button').forEach(b => b.addEventListener('click', () => (modoLogin = b.dataset.modo)));
$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  const { email, password } = Object.fromEntries(new FormData(e.target));
  const msg = $('#login-msg'); msg.textContent = '…'; msg.className = 'msg';
  const r = modoLogin === 'registro'
    ? await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split('#')[0] } })
    : await sb.auth.signInWithPassword({ email, password });
  if (r.error) { msg.textContent = traducirError(r.error.message); msg.className = 'msg error'; return; }
  if (modoLogin === 'registro' && !r.data.session) { msg.textContent = '📧 Te hemos enviado un email para confirmar la cuenta. Ábrelo y vuelve aquí.'; return; }
});

// ¿Has olvidado tu contraseña? → email con enlace para elegir una nueva
$('#btn-olvido').addEventListener('click', async () => {
  const email = $('#form-login [name=email]').value.trim();
  const msg = $('#login-msg');
  if (!email) { msg.textContent = 'Escribe primero tu email arriba y vuelve a pulsar.'; msg.className = 'msg error'; return; }
  msg.textContent = '…'; msg.className = 'msg';
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) { msg.textContent = traducirError(error.message); msg.className = 'msg error'; return; }
  msg.textContent = '📧 Te hemos enviado un email con un enlace para elegir una contraseña nueva.';
});

function traducirError(m) {
  if (/rate limit|security purposes/i.test(m)) return 'Demasiados intentos seguidos. Espera unos minutos y vuelve a probar.';
  if (/different from the old/i.test(m)) return 'La contraseña nueva tiene que ser distinta de la anterior.';
  if (/at least 6/i.test(m)) return 'La contraseña debe tener al menos 6 caracteres.';
  if (/invalid login/i.test(m)) return 'Email o contraseña incorrectos.';
  if (/not confirmed/i.test(m)) return 'Tienes que confirmar tu email primero (revisa tu correo).';
  if (/already registered/i.test(m)) return 'Ese email ya tiene cuenta. Pulsa «Entrar».';
  return m;
}

let canal = null;
async function alEntrar(session) {
  state.user = session.user;
  $('#pantalla-login').hidden = true; $('#app').hidden = false;
  $('#vista').innerHTML = '<p class="vacio">Cargando…</p>';
  await cargarTodo();
  irA(state.vista);
  // tiempo real: cuando entra una notificación nueva se actualiza solo
  canal?.unsubscribe();
  canal = sb.channel('movs').on('postgres_changes', { event: '*', schema: 'public', table: 'movimientos' }, () => recargar()).subscribe();
}

function mostrarLogin() { $('#app').hidden = true; $('#pantalla-login').hidden = false; }

document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user) recargar(); });

// ─────────────────────────── arranque ───────────────────────────
if (SUPABASE_KEY.startsWith('PEGA')) {
  document.body.innerHTML = '<div class="login"><div class="login-caja"><h1>Falta configurar</h1><p>Abre <code>config.js</code> y pega tu clave <b>publishable</b> de Supabase.</p></div></div>';
} else {
  sb.auth.onAuthStateChange((evento, session) => {
    // setTimeout: Supabase recomienda no llamar a la base de datos dentro de este callback
    if (session && (!state.user || state.user.id !== session.user.id)) { state.user = session.user; setTimeout(() => alEntrar(session), 0); }
    else if (!session) { state.user = null; mostrarLogin(); }
    // has llegado desde el enlace de «contraseña olvidada»: pedir la nueva
    if (evento === 'PASSWORD_RECOVERY') setTimeout(() => formPassword(true), 1200);
  });
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
