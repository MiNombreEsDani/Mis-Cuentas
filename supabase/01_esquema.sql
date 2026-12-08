-- =====================================================================
--  MIS CUENTAS · Esquema de base de datos (Supabase / PostgreSQL)
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run.
--  Se puede ejecutar más de una vez sin romper nada.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. TABLAS
-- ---------------------------------------------------------------------

-- Perfil del usuario: ajustes y token secreto para MacroDroid
create table if not exists public.perfil (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  ingresos_fijos  numeric(12,2) not null default 0,     -- p.ej. la paguita mensual
  inflacion       numeric(5,2)  not null default 3,     -- % objetivo a superar
  token_ingesta   uuid not null default gen_random_uuid() unique,
  creado          timestamptz not null default now()
);

-- Categorías de gasto e ingreso
create table if not exists public.categorias (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  nombre      text not null,
  tipo        text not null check (tipo in ('gasto','ingreso')),
  color       text not null default '#2e9e5b',
  icono       text not null default '•',
  presupuesto numeric(12,2),                -- límite mensual (solo gastos)
  generado    boolean not null default true,-- ingresos: true = lo generas tú (trabajo, inversiones…); false = paguita/ayuda
  orden       int not null default 0,
  unique (user_id, nombre, tipo)
);

-- Movimientos
--   tipo = 'gasto'        → resta
--   tipo = 'ingreso'      → suma
--   tipo = 'compensacion' → dinero que te devuelven (p.ej. un Bizum de un amigo por una cena).
--                           No cuenta como ingreso: reduce el gasto de su categoría.
create table if not exists public.movimientos (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references auth.users(id) on delete cascade,
  fecha          timestamptz not null default now(),
  importe        numeric(12,2) not null check (importe >= 0),
  tipo           text not null check (tipo in ('gasto','ingreso','compensacion','traspaso')),
  categoria_id   bigint references public.categorias(id) on delete set null,
  concepto       text not null default '',
  descripcion    text,
  origen         text not null default 'manual' check (origen in ('notificacion','manual','excel')),
  texto_original text,
  revisar        boolean not null default false,
  creado         timestamptz not null default now()
);
create index if not exists movimientos_user_fecha on public.movimientos (user_id, fecha desc);

-- Reglas para categorizar solas las notificaciones (si el concepto contiene "patron")
create table if not exists public.reglas (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  patron       text not null,
  categoria_id bigint not null references public.categorias(id) on delete cascade,
  unique (user_id, patron)
);

-- Cuentas (dinero líquido): ahorro, corriente, efectivo
create table if not exists public.cuentas (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  nombre      text not null,
  tipo        text not null default 'ahorro' check (tipo in ('corriente','ahorro','efectivo')),
  saldo       numeric(12,2) not null default 0,
  actualizado timestamptz not null default now()
);
-- dónde está ese dinero (Sabadell, Revolut, Efectivo…): sirve para el recuento por sitio
alter table public.cuentas add column if not exists entidad text not null default 'Otros';

-- Inversiones
create table if not exists public.inversiones (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  nombre       text not null,
  tipo         text not null default 'Fondo',   -- Fondo, Acciones, ETF, Cripto, Depósito…
  aportado     numeric(12,2) not null default 0,
  valor_actual numeric(12,2) not null default 0,
  actualizado  timestamptz not null default now()
);

-- Cartera de acciones: cada compra y cada venta es una fila
--   compra → importe = dinero invertido (con comisiones incluidas)
--   venta  → importe = dinero recibido (ya descontadas las comisiones)
--   comisión = |importe − precio × acciones|
create table if not exists public.operaciones (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references auth.users(id) on delete cascade,
  empresa   text not null,
  ticker    text,
  tipo      text not null check (tipo in ('compra','venta')),
  fecha     date not null default current_date,
  acciones  numeric(18,8) not null check (acciones > 0),
  precio    numeric(14,4) not null check (precio >= 0),
  importe   numeric(12,2) not null check (importe >= 0),
  notas     text,
  creado    timestamptz not null default now()
);
-- 'accion' = acciones (Revolut) · 'fondo' = fondo de inversión (MyInvestor). En los fondos, ticker guarda el ISIN.
alter table public.operaciones add column if not exists clase text not null default 'accion';
alter table public.operaciones drop constraint if exists operaciones_clase_check;
alter table public.operaciones add constraint operaciones_clase_check check (clase in ('accion','fondo'));
create index if not exists operaciones_user_fecha on public.operaciones (user_id, fecha);
-- cuenta de la que sale el dinero de una compra (o a la que entra el de una venta),
-- normalmente el efectivo de Revolut. Vacía = no mueve ningún saldo (operación antigua).
alter table public.operaciones add column if not exists cuenta_id bigint references public.cuentas(id) on delete set null;

create or replace function public.ajustar_saldo_operacion()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- deshacer el efecto anterior (al editar o borrar)
  if tg_op in ('UPDATE','DELETE') and old.cuenta_id is not null then
    update public.cuentas set saldo = saldo + case when old.tipo = 'compra' then old.importe else -old.importe end
    where id = old.cuenta_id;
  end if;
  -- aplicar el nuevo: una compra saca dinero de la cuenta, una venta lo mete
  if tg_op in ('INSERT','UPDATE') and new.cuenta_id is not null then
    update public.cuentas set saldo = saldo - case when new.tipo = 'compra' then new.importe else -new.importe end
    where id = new.cuenta_id;
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.ajustar_saldo_operacion() from public, anon, authenticated;
drop trigger if exists ajustar_saldo_operacion on public.operaciones;
create trigger ajustar_saldo_operacion after insert or update or delete on public.operaciones
  for each row execute function public.ajustar_saldo_operacion();

-- Último precio conocido de cada compañía de la cartera (lo actualizas tú desde la app)
create table if not exists public.cotizaciones (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  empresa     text not null,                 -- nombre de la compañía en minúsculas
  precio      numeric(14,4) not null check (precio >= 0),
  actualizado timestamptz not null default now(),
  unique (user_id, empresa)
);

-- Registro de todas las notificaciones recibidas (sirve para depurar el lector)
create table if not exists public.notificaciones (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  recibida      timestamptz not null default now(),
  titulo        text,
  texto         text,
  resultado     text not null,           -- creado | duplicado | ignorado
  movimiento_id bigint references public.movimientos(id) on delete set null
);
create index if not exists notificaciones_user on public.notificaciones (user_id, recibida desc);

-- ---------------------------------------------------------------------
-- 2. SEGURIDAD: cada usuario solo ve y toca sus propios datos
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['perfil','categorias','movimientos','reglas','cuentas','inversiones','notificaciones','operaciones','cotizaciones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "solo_mis_datos" on public.%I', t);
    execute format(
      'create policy "solo_mis_datos" on public.%I for all to authenticated
         using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Rellena user_id automáticamente al insertar desde la app
do $$
declare t text;
begin
  foreach t in array array['categorias','movimientos','reglas','cuentas','inversiones','operaciones','cotizaciones'] loop
    execute format('alter table public.%I alter column user_id set default auth.uid()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3. DATOS INICIALES de cada usuario nuevo (basados en tu Excel)
-- ---------------------------------------------------------------------
create or replace function public.crear_datos_iniciales(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.perfil (user_id) values (p_user) on conflict do nothing;

  insert into public.categorias (user_id, nombre, tipo, color, icono, orden, generado) values
    (p_user, 'Comida',      'gasto',   '#e8833a', '🍔', 1, true),
    (p_user, 'Fiesta',      'gasto',   '#9b59d0', '🎉', 2, true),
    (p_user, 'Tabaco',      'gasto',   '#8a6d5a', '🚬', 3, true),
    (p_user, 'Viaje',       'gasto',   '#2f8fd8', '✈️', 4, true),
    (p_user, 'Poker',       'gasto',   '#d64545', '🃏', 5, true),
    (p_user, 'Otros',       'gasto',   '#7f8c8d', '📦', 6, true),
    (p_user, 'Paguita',     'ingreso', '#f2b632', '💶', 1, false),
    (p_user, 'Trabajo',     'ingreso', '#2e9e5b', '💼', 2, true),
    (p_user, 'Inversiones', 'ingreso', '#16a085', '📈', 3, true),
    (p_user, 'Poker',       'ingreso', '#d64545', '🃏', 4, true)
  on conflict do nothing;

  -- Reglas automáticas de ejemplo (puedes añadir más desde la app)
  insert into public.reglas (user_id, patron, categoria_id)
  select p_user, r.patron, c.id
  from (values
    ('MERCADONA','Comida'),('CONSUM','Comida'),('LIDL','Comida'),('CARREFOUR','Comida'),
    ('ALDI','Comida'),('DIA ','Comida'),('BURGER','Comida'),('MCDONALD','Comida'),
    ('TELEPIZZA','Comida'),('GLOVO','Comida'),('JUST EAT','Comida'),
    ('ESTANCO','Tabaco'),('TABAC','Tabaco'),
    ('REPSOL','Viaje'),('CEPSA','Viaje'),('GALP','Viaje'),('RENFE','Viaje'),
    ('RYANAIR','Viaje'),('VUELING','Viaje'),('BOOKING','Viaje'),
    ('POKERSTARS','Poker'),('PARKING','Otros'),('AMAZON','Otros')
  ) as r(patron, cat)
  join public.categorias c on c.user_id = p_user and c.nombre = r.cat and c.tipo = 'gasto'
  on conflict do nothing;
end $$;

create or replace function public.al_crear_usuario()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.crear_datos_iniciales(new.id);
  return new;
end $$;

drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario after insert on auth.users
  for each row execute function public.al_crear_usuario();

-- Por si ya te registraste antes de ejecutar este script
select public.crear_datos_iniciales(id) from auth.users;

-- ---------------------------------------------------------------------
-- 4. LECTOR DE NOTIFICACIONES DEL SABADELL
--    Devuelve: tipo, importe y concepto a partir del texto.
--    Ejemplos reales:
--      "Has recibido un Bizum de 23,00 EUR de MARIA GARCIA"
--      "💳 Nueva compra de 12,00 EUR TORRES, ES, realizada con tu tarjeta…"
-- ---------------------------------------------------------------------
create or replace function public.leer_notificacion(p_texto text,
  out tipo text, out importe numeric, out concepto text)
language plpgsql immutable set search_path = '' as $$
declare
  t      text;
  m      text[];
  num    text;
  resto  text;
begin
  -- limpiar: quitar emojis/símbolos del principio y espacios repetidos
  t := regexp_replace(coalesce(p_texto, ''), '^[^[:alnum:]]+', '');
  t := btrim(regexp_replace(t, '\s+', ' ', 'g'));

  -- importe: 1.234,56 EUR · 12,00 EUR · 12 € · -12,00EUR
  m := regexp_match(t, '([0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]{1,2})?|[0-9]+(?:,[0-9]{1,2})?)\s*(?:EUR|€|euros?)', 'i');
  if m is null then
    tipo := null; importe := null; concepto := null;   -- no es un movimiento
    return;
  end if;
  num     := m[1];
  importe := replace(replace(num, '.', ''), ',', '.')::numeric;
  -- lo que viene después del importe
  resto := btrim(substr(t, strpos(t, num) + length(num)));
  resto := btrim(regexp_replace(resto, '^(EUR|€|euros?)\s*', '', 'i'));

  -- ¿entra o sale dinero?
  if t ~* '(has recibido|te ha(n)? (enviado|hecho|pagado)|abono|ingreso|transferencia recibida|devoluci|reembolso|n[oó]mina|te devuelven)' then
    tipo := 'ingreso';
  else
    tipo := 'gasto';
  end if;

  -- concepto según el tipo de aviso
  if t ~* 'bizum' then
    if tipo = 'ingreso' then
      m := regexp_match(resto, '^de\s+(.+)$', 'i');
      concepto := 'Bizum de ' || coalesce(m[1], resto);
    else
      m := regexp_match(resto, '^(?:a|para)\s+(.+)$', 'i');
      concepto := 'Bizum a ' || coalesce(m[1], resto);
    end if;
  elsif t ~* '(compra|pago con tarjeta|cargo)' then
    -- "TORRES, ES, realizada…" → "TORRES"
    resto := regexp_replace(resto, '^(en|a)\s+', '', 'i');
    m := regexp_match(resto, '^(.+?),\s*[A-Z]{2}\M');
    concepto := btrim(coalesce(m[1], split_part(resto, ',', 1)));
  elsif t ~* 'transferencia' then
    m := regexp_match(resto, '^(?:de|a)\s+(.+)$', 'i');
    concepto := 'Transferencia ' || coalesce(m[1], resto);
  elsif t ~* 'recibo' then
    concepto := 'Recibo ' || resto;
  else
    concepto := t;
  end if;

  concepto := btrim(regexp_replace(concepto, '(\.\.|…)+$', ''));
  if concepto = '' or concepto ~* '^(bizum de|bizum a)$' then concepto := t; end if;
  concepto := left(concepto, 120);
end $$;

-- ---------------------------------------------------------------------
-- 5. PUNTO DE ENTRADA PARA MACRODROID
--    POST https://<proyecto>.supabase.co/rest/v1/rpc/registrar_notificacion
--    Cabeceras: apikey: <clave publishable/anon> · Content-Type: application/json
--    Cuerpo:    {"p_token":"<tu token>","p_titulo":"...","p_texto":"..."}
-- ---------------------------------------------------------------------
-- (traspaso: dinero que pasa entre tus propias cuentas, p. ej. Sabadell → MyInvestor; no es gasto ni ingreso)
alter table public.movimientos drop constraint if exists movimientos_tipo_check;
alter table public.movimientos add constraint movimientos_tipo_check check (tipo in ('gasto','ingreso','compensacion','traspaso'));

-- ── Convierte un número del aviso en numeric: «49.94», «49,94», «1.234,56» o «1,234.56»

create or replace function public.a_numero(t text)
returns numeric language sql immutable set search_path = '' as $$
  select case when btrim(t) ~ ',[0-9]{1,4}$'
              then replace(replace(btrim(t), '.', ''), ',', '.')
              else replace(btrim(t), ',', '') end::numeric
$$;

-- ── Lee el aviso de MyInvestor «CONFIRMACIÓN DE OPERACIÓN DE VALORES»
--    Ej.: ** MYINVESTOR **CONFIRMACIÓN DE OPERACIÓN DE VALORES : XXXXXX5624 # 25/11/2026 # SUSCRIPCION
--         # ISHARES DEVELOPED WRD IN S EUR # TIT: 4.16 # PRE: 12.01 # 49.94 EUR
create or replace function public.leer_aviso_fondo(p_texto text,
  out operacion text, out fecha date, out valor text, out titulos numeric, out precio numeric, out importe numeric)
returns record language plpgsql immutable set search_path = '' as $$
declare m text[];
begin
  -- .{1,2} admite la Ó tanto bien escrita como mal codificada (Ã“)
  m := regexp_match(coalesce(p_texto, ''),
    'OPERACI.{1,2}N DE VALORES[^#]*#\s*([0-9]{2}/[0-9]{2}/[0-9]{4})\s*#([^#]+)#([^#]+)#\s*TIT:\s*([0-9.,]+)\s*#\s*PRE:\s*([0-9.,]+)\s*#\s*([0-9.,]+)\s*EUR', 'i');
  if m is null then return; end if;
  operacion := case when m[2] ~* 'REEMBOLSO' then 'venta' when m[2] ~* 'SUSCRIP' then 'compra' else 'otra' end;
  fecha     := to_date(m[1], 'DD/MM/YYYY');
  valor     := btrim(m[3]);
  titulos   := public.a_numero(m[4]);
  precio    := public.a_numero(m[5]);
  importe   := public.a_numero(m[6]);
end $$;

create or replace function public.registrar_notificacion(p_token uuid, p_texto text, p_titulo text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_user  uuid;
  v_leido record;
  v_fondo record;
  v_cat   bigint;
  v_id    bigint;
  v_revisar boolean;
  v_tipo  text;
  v_emp   text;
  v_isin  text;
  v_cta   bigint;
  v_acc   numeric;
  v_pre   numeric;
begin
  select user_id into v_user from public.perfil where token_ingesta = p_token;
  if v_user is null then
    raise exception 'Token no válido' using errcode = '28000';
  end if;

  if exists (select 1 from public.notificaciones
             where user_id = v_user and texto = p_texto and resultado in ('creado','aportacion')
               and recibida > now() - interval '10 minutes') then
    insert into public.notificaciones (user_id, titulo, texto, resultado) values (v_user, p_titulo, p_texto, 'duplicado');
    return json_build_object('resultado', 'duplicado');
  end if;

  -- ── 1. Aviso de MyInvestor: compra o reembolso de participaciones del fondo
  select * into v_fondo from public.leer_aviso_fondo(p_texto);
  if v_fondo.fecha is not null then
    if v_fondo.operacion = 'otra' or not (v_fondo.importe > 0 and v_fondo.titulos > 0 and v_fondo.precio > 0) then
      insert into public.notificaciones (user_id, titulo, texto, resultado) values (v_user, p_titulo, p_texto, 'revisar');
      return json_build_object('resultado', 'revisar', 'motivo', 'operación del fondo no reconocida');
    end if;
    -- fondo al que se asigna: el último que hayas usado, o el iShares Developed World por defecto
    select o.empresa, o.ticker into v_emp, v_isin from public.operaciones o
      where o.user_id = v_user and o.clase = 'fondo' order by o.fecha desc, o.id desc limit 1;
    v_emp  := coalesce(v_emp, 'iShares Developed World Index Fund');
    v_isin := coalesce(v_isin, 'IE000ZYRH0Q7');
    -- ¿ya estaba apuntada? (mismo fondo, día, tipo e importe)
    if exists (select 1 from public.operaciones o where o.user_id = v_user and o.clase = 'fondo'
               and o.tipo = v_fondo.operacion and o.fecha = v_fondo.fecha and o.importe = v_fondo.importe) then
      insert into public.notificaciones (user_id, titulo, texto, resultado) values (v_user, p_titulo, p_texto, 'duplicado');
      return json_build_object('resultado', 'duplicado', 'motivo', 'operación ya apuntada');
    end if;
    -- el aviso redondea títulos y precio a 2 decimales: se usa el que tenga menos error y se calcula el otro
    -- (si el valor liquidativo trae más de 2 decimales es el exacto del correo: se usa ese)
    if v_fondo.titulos >= v_fondo.precio and scale(v_fondo.precio) <= 2 then
      v_acc := v_fondo.titulos;                         v_pre := round(v_fondo.importe / v_fondo.titulos, 4);
    else
      v_acc := round(v_fondo.importe / v_fondo.precio, 8); v_pre := v_fondo.precio;
    end if;
    -- el dinero sale del Sabadell (y los reembolsos vuelven ahí)
    select c.id into v_cta from public.cuentas c where c.user_id = v_user and lower(c.entidad) = 'sabadell'
      order by (c.tipo = 'efectivo'), c.id limit 1;

    insert into public.operaciones (user_id, clase, empresa, ticker, tipo, fecha, acciones, precio, importe, cuenta_id, notas)
    values (v_user, 'fondo', v_emp, v_isin, v_fondo.operacion, v_fondo.fecha, v_acc, v_pre, v_fondo.importe, v_cta,
            case when scale(v_fondo.precio) > 2
                 then 'Apuntada sola con el correo de MyInvestor (valor liquidativo exacto).'
                 else 'Apuntada sola con el aviso de MyInvestor (participaciones y valor liquidativo redondeados; el dato exacto está en el correo).' end)
    returning id into v_id;
    insert into public.notificaciones (user_id, titulo, texto, resultado) values (v_user, p_titulo, p_texto, 'aportacion');
    return json_build_object('resultado', 'aportacion', 'id', v_id, 'tipo', v_fondo.operacion, 'importe', v_fondo.importe,
                             'participaciones', v_acc, 'valor_liquidativo', v_pre);
  end if;

  -- ── 2. Avisos del banco (Sabadell)
  select * into v_leido from public.leer_notificacion(p_texto);
  if v_leido.importe is null then
    -- no es un movimiento: NO se guarda el texto (podría ser un código de seguridad)
    insert into public.notificaciones (user_id, titulo, texto, resultado)
    values (v_user, null, '(aviso sin importe: texto no guardado)', 'ignorado');
    return json_build_object('resultado', 'ignorado', 'motivo', 'no contiene importe');
  end if;

  v_tipo := v_leido.tipo;
  -- transferencia a MyInvestor = dinero que pasa a tu fondo, no un gasto
  if v_tipo = 'gasto' and p_texto ~* 'transferencia' and p_texto ~* '(myinvestor|para el fondo)' then
    v_tipo := 'traspaso';
  end if;

  if v_tipo = 'gasto' then
    select r.categoria_id into v_cat
    from public.reglas r
    where r.user_id = v_user and v_leido.concepto ilike '%' || r.patron || '%'
    order by length(r.patron) desc limit 1;
  end if;

  v_revisar := v_tipo in ('gasto','ingreso') and v_cat is null;

  insert into public.movimientos (user_id, fecha, importe, tipo, categoria_id, concepto, origen, texto_original, revisar)
  values (v_user, now(), v_leido.importe, v_tipo, v_cat, v_leido.concepto, 'notificacion', p_texto, v_revisar)
  returning id into v_id;

  insert into public.notificaciones (user_id, titulo, texto, resultado, movimiento_id)
  values (v_user, p_titulo, p_texto, 'creado', v_id);

  return json_build_object('resultado', 'creado', 'id', v_id, 'tipo', v_tipo,
                           'importe', v_leido.importe, 'concepto', v_leido.concepto);
end $$;

revoke all on function public.registrar_notificacion(uuid, text, text) from public;
grant execute on function public.registrar_notificacion(uuid, text, text) to anon, authenticated;
revoke all on function public.leer_aviso_fondo(text) from public, anon;
grant execute on function public.leer_aviso_fondo(text) to authenticated;
revoke all on function public.a_numero(text) from public, anon;
grant execute on function public.a_numero(text) to authenticated;
grant execute on function public.leer_notificacion(text) to authenticated;
revoke execute on function public.crear_datos_iniciales(uuid) from public, anon, authenticated;

-- Avisar a la app en tiempo real cuando entra un movimiento nuevo
do $$ begin
  alter publication supabase_realtime add table public.movimientos;
exception when others then null; end $$;

-- Para regenerar el token desde la app (si alguna vez se filtra)
create or replace function public.nuevo_token()
returns uuid language sql security definer set search_path = '' as $$
  update public.perfil set token_ingesta = gen_random_uuid()
  where user_id = auth.uid() returning token_ingesta;
$$;
revoke all on function public.nuevo_token() from public, anon;
grant execute on function public.nuevo_token() to authenticated;

-- ---------------------------------------------------------------------
-- 6. PERMISOS de las tablas para el usuario que ha iniciado sesión
--    (las reglas RLS de arriba limitan cada fila a su dueño)
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated, anon;
grant select, update on public.perfil to authenticated;
grant select on public.notificaciones to authenticated;
grant select, insert, update, delete on public.categorias, public.movimientos, public.reglas, public.cuentas, public.inversiones, public.operaciones, public.cotizaciones to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Quitar permisos por defecto que la app no usa
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;


-- ═════════════════════════════════════════════════════════════
--  Aportación mensual al fondo (MyInvestor)
-- ═════════════════════════════════════════════════════════════
create extension if not exists pg_cron;

alter table public.perfil add column if not exists aportacion_fondo numeric(10,2) not null default 50 check (aportacion_fondo >= 0);
alter table public.perfil add column if not exists dia_aportacion smallint not null default 25 check (dia_aportacion between 1 and 28);

-- Apunta la aportación mensual al fondo (una vez al mes, a partir del día elegido).
-- Participaciones = importe ÷ último valor liquidativo conocido (aproximado: se puede corregir a mano).
create or replace function public.aportaciones_mensuales()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  hoy date := (now() at time zone 'Europe/Madrid')::date;
  p   record;
  v_emp text; v_isin text; v_vl numeric; v_cta bigint; n integer := 0;
begin
  for p in select user_id, aportacion_fondo, dia_aportacion from public.perfil where aportacion_fondo > 0 loop
    continue when extract(day from hoy) < p.dia_aportacion;
    -- ¿ya hay una aportación este mes? (automática o apuntada a mano)
    continue when exists (select 1 from public.operaciones o where o.user_id = p.user_id and o.clase = 'fondo'
                          and o.tipo = 'compra' and date_trunc('month', o.fecha) = date_trunc('month', hoy));
    select o.empresa, o.ticker into v_emp, v_isin from public.operaciones o
      where o.user_id = p.user_id and o.clase = 'fondo' order by o.fecha desc, o.id desc limit 1;
    v_emp  := coalesce(v_emp, 'iShares Developed World Index Fund');
    v_isin := coalesce(v_isin, 'IE000ZYRH0Q7');
    select c.precio into v_vl from public.cotizaciones c where c.user_id = p.user_id and c.empresa = lower(v_emp);
    if v_vl is null then
      select o.precio into v_vl from public.operaciones o where o.user_id = p.user_id and o.clase = 'fondo'
        order by o.fecha desc, o.id desc limit 1;
    end if;
    continue when v_vl is null or v_vl <= 0;
    select c.id into v_cta from public.cuentas c where c.user_id = p.user_id and lower(c.entidad) = 'sabadell'
      order by (c.tipo = 'efectivo'), c.id limit 1;
    insert into public.operaciones (user_id, clase, empresa, ticker, tipo, fecha, acciones, precio, importe, cuenta_id, notas)
    values (p.user_id, 'fondo', v_emp, v_isin, 'compra', hoy, round(p.aportacion_fondo / v_vl, 8), v_vl, p.aportacion_fondo, v_cta,
            'Aportación mensual automática (valor liquidativo aproximado: el último conocido). Puedes corregirlo con el de MyInvestor.');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.aportaciones_mensuales() from public, anon, authenticated;

-- todos los días a las 9:00 UTC (10:00 en Madrid en invierno)
select cron.unschedule(jobid) from cron.job where jobname = 'aportaciones-mensuales';
select cron.schedule('aportaciones-mensuales', '0 9 * * *', 'select public.aportaciones_mensuales()');


-- ═════════════════════════════════════════════════════════════
--  Precios: historial para los gráficos y actualización diaria con Finnhub
-- ═════════════════════════════════════════════════════════════
create extension if not exists pg_net schema extensions;

-- Un precio por compañía/fondo y día (para los gráficos). Se rellena solo cada vez que cambia `cotizaciones`.
create table if not exists public.precios_historial (
  id       bigint generated always as identity primary key,
  user_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  empresa  text not null,
  fecha    date not null,
  precio   numeric(14,4) not null check (precio >= 0),
  unique (user_id, empresa, fecha)
);
alter table public.precios_historial enable row level security;
drop policy if exists "solo_mis_datos" on public.precios_historial;
create policy "solo_mis_datos" on public.precios_historial for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.precios_historial from anon, authenticated;
grant select, insert, update, delete on public.precios_historial to authenticated;

create or replace function public.guardar_historial_precio()
returns trigger language plpgsql set search_path = '' as $$
begin
  insert into public.precios_historial (user_id, empresa, fecha, precio)
  values (new.user_id, new.empresa, (new.actualizado at time zone 'Europe/Madrid')::date, new.precio)
  on conflict (user_id, empresa, fecha) do update set precio = excluded.precio;
  return new;
end $$;
revoke all on function public.guardar_historial_precio() from public, anon, authenticated;
drop trigger if exists guardar_historial_precio on public.cotizaciones;
create trigger guardar_historial_precio after insert or update of precio, actualizado on public.cotizaciones
  for each row execute function public.guardar_historial_precio();

-- Secreto para que la tarea diaria pueda llamar a la función de precios (vive en el Vault, no en el código)
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'cron_precios') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_precios', 'Llamada diaria a actualizar-precios');
  end if;
end $$;

-- La función de precios comprueba el secreto con esto (solo la puede llamar service_role)
create or replace function public.cron_precios_valido(p_secreto text)
returns boolean language sql security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cron_precios' and decrypted_secret = p_secreto)
$$;
revoke all on function public.cron_precios_valido(text) from public, anon, authenticated;
grant execute on function public.cron_precios_valido(text) to service_role;

-- De lunes a viernes a las 22:15 UTC (tras el cierre de la bolsa de EE. UU.) llama a la Edge Function
-- `actualizar-precios` (código en supabase/functions/actualizar-precios/index.ts; secreto FINNHUB_KEY).
select cron.unschedule(jobid) from cron.job where jobname = 'actualizar-precios';
select cron.schedule('actualizar-precios', '15 22 * * 1-5', $c$
  select net.http_post(
    url := 'https://biuosgtrwjytonsimhaj.supabase.co/functions/v1/actualizar-precios',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secreto', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_precios')),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
$c$);


-- ═════════════════════════════════════════════════════════════
--  Moneda, tipo de cambio y comisión de cada operación (acciones de EE. UU. en dólares)
-- ═════════════════════════════════════════════════════════════
alter table public.operaciones add column if not exists moneda text not null default 'EUR' check (moneda in ('EUR','USD'));
alter table public.operaciones add column if not exists tipo_cambio numeric(12,6) not null default 1 check (tipo_cambio > 0);  -- € por 1 unidad
alter table public.operaciones add column if not exists comision numeric(12,2) not null default 0 check (comision >= 0);         -- la pone el usuario
-- importe = acciones × precio + comisión (compra) o − comisión (venta), en la moneda de la operación

-- el saldo de la cuenta (en euros) se mueve con el importe pasado a euros
create or replace function public.ajustar_saldo_operacion()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op in ('UPDATE','DELETE') and old.cuenta_id is not null then
    update public.cuentas set saldo = saldo + round(case when old.tipo = 'compra' then old.importe else -old.importe end * old.tipo_cambio, 2)
    where id = old.cuenta_id;
  end if;
  if tg_op in ('INSERT','UPDATE') and new.cuenta_id is not null then
    update public.cuentas set saldo = saldo - round(case when new.tipo = 'compra' then new.importe else -new.importe end * new.tipo_cambio, 2)
    where id = new.cuenta_id;
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.ajustar_saldo_operacion() from public, anon, authenticated;

-- precio actual también en su moneda original (los dólares que se ven en Revolut); `precio` sigue en euros
alter table public.cotizaciones add column if not exists moneda text not null default 'EUR' check (moneda in ('EUR','USD'));
alter table public.cotizaciones add column if not exists precio_moneda numeric(14,4);
