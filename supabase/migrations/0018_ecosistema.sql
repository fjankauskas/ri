-- 0018 · Ecosistema: otras apps (por ejemplo, la App Hospital) consultan y descuentan stock por API.
-- Requiere 0015 (inventory_apply con has_perm) y 0016 (products.category). Solo agrega; no cambia tablas ni funciones existentes.
-- Reglas:
--  · La empresa sale SIEMPRE de la clave: ninguna función recibe la organización desde afuera.
--  · La conexión actúa en nombre de quien la autorizó, con los permisos que esa persona tenga en cada momento: si deja la empresa o pierde el permiso, se corta.
--  · El stock se sigue moviendo únicamente con inventory_apply().

create table eco_link_codes (            -- código de un solo uso para conectar; se guarda solo el hash
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  code_hash text not null unique, created_by uuid not null references auth.users on delete cascade,
  expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default now());
create index on eco_link_codes (organization_id);

create table eco_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  partner text not null check (partner in ('hilo')), partner_org_id text not null, partner_org_name text not null,
  key_hash text not null unique, status text not null default 'ACTIVE' check (status in ('ACTIVE','REVOKED')),
  created_by uuid not null references auth.users on delete cascade,
  last_seen_at timestamptz, revoked_at timestamptz, created_at timestamptz not null default now());
create unique index eco_connections_live on eco_connections (organization_id, partner) where status = 'ACTIVE';

create table eco_consumptions (          -- cada descuento pedido por otra app: permite repetir el pedido sin descontar dos veces, y anularlo
  connection_id uuid not null references eco_connections on delete cascade,
  idempotency_key text not null, request_hash text not null,
  transaction_id uuid not null unique references inventory_transactions, reversed_by uuid references inventory_transactions,
  created_at timestamptz not null default now(), primary key (connection_id, idempotency_key));

-- Nadie lee ni escribe estas tablas directo: solo las funciones de abajo.
alter table eco_link_codes enable row level security; alter table eco_connections enable row level security; alter table eco_consumptions enable row level security;
revoke all on eco_link_codes, eco_connections, eco_consumptions from anon, authenticated;

-- ---------- Panel (usuario con sesión) ----------
create function public.eco_create_code(p_org uuid, p_code_hash text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare t timestamptz := now() + interval '15 minutes'; begin
  if not (public.has_perm(p_org, 'users', 'edit') and public.has_perm(p_org, 'inventory', 'edit')) then raise exception 'FORBIDDEN: tu rol no permite conectar otras apps'; end if;
  if p_code_hash !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_CODE'; end if;
  update public.eco_link_codes set expires_at = now() where organization_id = p_org and used_at is null;   -- vale solo el último
  insert into public.eco_link_codes(organization_id, code_hash, created_by, expires_at) values (p_org, p_code_hash, auth.uid(), t); return t; end $$;

create function public.eco_list(p_org uuid) returns table(id uuid, partner text, partner_org_name text, created_at timestamptz, last_seen_at timestamptz, authorized_by text, works boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.partner, c.partner_org_name, c.created_at, c.last_seen_at, u.email::text, exists (select 1 from public.memberships m where m.organization_id = c.organization_id and m.user_id = c.created_by)
  from public.eco_connections c join auth.users u on u.id = c.created_by
  where c.organization_id = p_org and c.status = 'ACTIVE' and public.has_perm(p_org, 'inventory', 'view') order by c.created_at desc $$;

create function public.eco_revoke(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_perm(p_org, 'users', 'edit') then raise exception 'FORBIDDEN: tu rol no permite desconectar otras apps'; end if;
  update public.eco_connections set status = 'REVOKED', revoked_at = now() where id = p_id and organization_id = p_org and status = 'ACTIVE';
  if not found then raise exception 'NOT_FOUND: esa conexión ya no está activa'; end if; end $$;

-- ---------- API (solo el servidor, con la clave de servicio) ----------
create function public.eco_connect(p_code_hash text, p_partner text, p_partner_org text, p_partner_name text, p_key_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.eco_link_codes; cid uuid; begin
  -- Se consume en el mismo paso que se comprueba: dos pedidos a la vez no pueden usar el mismo código.
  update public.eco_link_codes set used_at = now() where code_hash = p_code_hash and used_at is null and expires_at > now() returning * into c;
  if c.id is null then return null; end if;
  update public.eco_connections set status = 'REVOKED', revoked_at = now() where organization_id = c.organization_id and partner = p_partner and status = 'ACTIVE';
  insert into public.eco_connections(organization_id, partner, partner_org_id, partner_org_name, key_hash, created_by) values (c.organization_id, p_partner, p_partner_org, p_partner_name, p_key_hash, c.created_by) returning id into cid;
  insert into public.audit_logs(organization_id, user_id, action, entity_type, entity_id, metadata) values (c.organization_id, c.created_by, 'ECOSYSTEM_CONNECT', 'eco_connection', cid, jsonb_build_object('partner', p_partner, 'name', p_partner_name));
  return jsonb_build_object('connectionId', cid, 'organization', (select jsonb_build_object('id', o.id, 'name', o.display_name) from public.organizations o where o.id = c.organization_id)); end $$;

-- Reconoce la clave y deja la transacción actuando en nombre de quien autorizó la conexión.
create function private.eco_enter(p_key_hash text, p_action text default 'view') returns public.eco_connections
language plpgsql security definer set search_path = '' as $$
declare c public.eco_connections; begin
  select * into c from public.eco_connections where key_hash = p_key_hash and status = 'ACTIVE';
  if c.id is null then raise exception 'UNAUTHORIZED'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', c.created_by, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', c.created_by::text, true);
  if not public.has_perm(c.organization_id, 'inventory', p_action) then raise exception 'AUTHORIZER_LOST_PERMISSION: quien autorizó la conexión ya no tiene permiso en Ri'; end if;
  return c; end $$;

create function public.eco_status(p_key_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.eco_connections; begin
  c := private.eco_enter(p_key_hash); update public.eco_connections set last_seen_at = now() where id = c.id and (last_seen_at is null or last_seen_at < now() - interval '1 minute');
  return jsonb_build_object('organization', (select jsonb_build_object('id', o.id, 'name', o.display_name) from public.organizations o where o.id = c.organization_id),
    'warehouses', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name) order by w.name), '[]'::jsonb) from public.warehouses w where w.organization_id = c.organization_id and w.is_active)); end $$;

create function public.eco_disconnect(p_key_hash text) returns void
language plpgsql security definer set search_path = '' as $$
begin update public.eco_connections set status = 'REVOKED', revoked_at = now() where key_hash = p_key_hash and status = 'ACTIVE'; end $$;

-- Productos con su stock por depósito y lote. p_wh vacío = todos los depósitos.
create function public.eco_stock(p_key_hash text, p_q text default null, p_wh uuid[] default null, p_ids uuid[] default null, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.eco_connections; lim int := least(greatest(coalesce(p_limit, 50), 1), 200); r jsonb; n int; needle text := nullif(btrim(coalesce(p_q, '')), ''); begin
  c := private.eco_enter(p_key_hash);
  with hit as (
    select p.* from public.products p where p.organization_id = c.organization_id and p.is_active and (p_ids is null or p.id = any(p_ids))
      and (needle is null or position(lower(needle) in lower(p.name)) > 0 or lower(p.sku) = lower(needle) or p.gtin = needle or exists (select 1 from public.product_gtins g where g.product_id = p.id and g.gtin = needle))),
  page as (select * from hit order by lower(name), id limit lim offset greatest(coalesce(p_offset, 0), 0))
  select (select count(*) from hit), coalesce(jsonb_agg(jsonb_build_object('productId', p.id, 'sku', p.sku, 'name', p.name, 'unit', p.unit, 'gtin', p.gtin, 'category', p.category, 'minStock', p.min_stock,
      'available', coalesce(s.available, 0), 'lots', coalesce(s.lots, '[]'::jsonb)) order by lower(p.name), p.id), '[]'::jsonb) into n, r
  from page p left join lateral (
    select sum(ip.quantity - ip.reserved) as available, jsonb_agg(jsonb_build_object('lotId', l.id, 'lot', l.lot_number, 'expires', l.expiration_date, 'warehouseId', w.id, 'warehouse', w.name, 'available', ip.quantity - ip.reserved) order by l.expiration_date nulls last, l.lot_number) as lots
    from public.inventory_positions ip join public.lots l on l.id = ip.lot_id join public.warehouses w on w.id = ip.warehouse_id
    where ip.product_id = p.id and ip.organization_id = c.organization_id and ip.quantity - ip.reserved > 0 and (p_wh is null or cardinality(p_wh) = 0 or ip.warehouse_id = any(p_wh))) s on true;
  return jsonb_build_object('total', n, 'items', r); end $$;

create function public.eco_alerts(p_key_hash text, p_days int default 30, p_wh uuid[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.eco_connections; d int := least(greatest(coalesce(p_days, 30), 1), 365); begin
  c := private.eco_enter(p_key_hash);
  return jsonb_build_object(
    'low', (select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (select jsonb_build_object('productId', p.id, 'name', p.name, 'unit', p.unit, 'available', coalesce(sum(ip.quantity - ip.reserved), 0), 'minStock', p.min_stock) x
      from public.products p left join public.inventory_positions ip on ip.product_id = p.id and (p_wh is null or cardinality(p_wh) = 0 or ip.warehouse_id = any(p_wh))
      where p.organization_id = c.organization_id and p.is_active and p.min_stock > 0 group by p.id having coalesce(sum(ip.quantity - ip.reserved), 0) < p.min_stock) t),
    'expiring', (select coalesce(jsonb_agg(x order by x->>'expires', x->>'name'), '[]'::jsonb) from (select jsonb_build_object('productId', p.id, 'name', p.name, 'unit', p.unit, 'lot', l.lot_number, 'expires', l.expiration_date, 'expired', l.expiration_date < current_date, 'warehouse', w.name, 'available', ip.quantity - ip.reserved) x
      from public.inventory_positions ip join public.lots l on l.id = ip.lot_id join public.products p on p.id = ip.product_id join public.warehouses w on w.id = ip.warehouse_id
      where ip.organization_id = c.organization_id and ip.quantity > 0 and l.expiration_date <= current_date + d and (p_wh is null or cardinality(p_wh) = 0 or ip.warehouse_id = any(p_wh))) t)); end $$;

-- Descuenta insumos usados. Sin lote, usa primero el que vence antes; nunca uno vencido. p_items: [{"productId":…,"lotId":…|null,"qty":n}]
create function public.eco_consume(p_key_hash text, p_key text, p_request_hash text, p_wh uuid, p_items jsonb, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.eco_connections; prev public.eco_consumptions; it jsonb; pos record; need numeric; take numeric; legs jsonb := '[]'::jsonb; tx uuid; pname text; begin
  c := private.eco_enter(p_key_hash, 'edit');
  if coalesce(p_key, '') !~ '^[\w-]{16,64}$' then raise exception 'INVALID_KEY: falta la clave del pedido'; end if;
  perform pg_advisory_xact_lock(hashtextextended(c.id::text || p_key, 0));   -- el mismo pedido dos veces a la vez espera su turno
  select * into prev from public.eco_consumptions where connection_id = c.id and idempotency_key = p_key;
  if prev.transaction_id is not null then
    if prev.request_hash <> p_request_hash then raise exception 'KEY_REUSED: esa clave ya se usó para otro pedido'; end if;
    return private.eco_consumption(prev.transaction_id, true); end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'INVALID_ITEMS: indicá entre 1 y 50 productos'; end if;
  if not exists (select 1 from public.warehouses w where w.id = p_wh and w.organization_id = c.organization_id and w.is_active) then raise exception 'INVALID_WAREHOUSE: ese depósito ya no está activo en Ri'; end if;
  for it in select value from jsonb_array_elements(p_items) order by value->>'productId', value->>'lotId' loop
    need := (it->>'qty')::numeric; if need is null or need <= 0 then raise exception 'INVALID_QUANTITY: las cantidades tienen que ser mayores que cero'; end if;
    select p.name into pname from public.products p where p.id = (it->>'productId')::uuid and p.organization_id = c.organization_id and p.is_active; if pname is null then raise exception 'INVALID_PRODUCT: uno de los productos ya no existe en Ri'; end if;
    for pos in select ip.lot_id, ip.quantity - ip.reserved - coalesce((select sum((g->>'qty')::numeric) from jsonb_array_elements(legs) g where g->>'product_id' = it->>'productId' and g->>'lot_id' = ip.lot_id::text), 0) as free
        from public.inventory_positions ip join public.lots l on l.id = ip.lot_id
        where ip.warehouse_id = p_wh and ip.product_id = (it->>'productId')::uuid and ip.quantity - ip.reserved > 0 and (nullif(it->>'lotId', '') is null or ip.lot_id = (it->>'lotId')::uuid) and (l.expiration_date is null or l.expiration_date >= current_date)
        order by l.expiration_date nulls last, l.lot_number, l.id for update of ip loop
      exit when need <= 0; take := least(need, pos.free); continue when take <= 0;
      legs := legs || jsonb_build_object('product_id', it->>'productId', 'lot_id', pos.lot_id, 'from', p_wh, 'qty', take); need := need - take;
    end loop;
    if need > 0 then raise exception 'INSUFFICIENT_STOCK: no alcanza el stock vigente de «%»', pname; end if;
  end loop;
  tx := public.inventory_apply(c.organization_id, 'ADJUSTMENT', legs, left(coalesce(nullif(btrim(p_note), ''), 'Uso en atención') || ' · ' || c.partner_org_name, 300));
  insert into public.eco_consumptions(connection_id, idempotency_key, request_hash, transaction_id) values (c.id, p_key, p_request_hash, tx);
  return private.eco_consumption(tx, false); end $$;

create function private.eco_consumption(p_tx uuid, p_repeated boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('transactionId', p_tx, 'repeated', p_repeated, 'reversed', (select e.reversed_by is not null from public.eco_consumptions e where e.transaction_id = p_tx),
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('productId', p.id, 'name', p.name, 'unit', p.unit, 'lotId', l.id, 'lot', l.lot_number, 'expires', l.expiration_date, 'qty', e.quantity) order by e.id), '[]'::jsonb)
      from public.inventory_events e join public.products p on p.id = e.product_id join public.lots l on l.id = e.lot_id where e.transaction_id = p_tx and e.from_warehouse_id is not null)) $$;

-- Anula un descuento: devuelve lo mismo, a los mismos lotes y depósito. Repetirlo no devuelve dos veces.
create function public.eco_undo(p_key_hash text, p_tx uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.eco_connections; e public.eco_consumptions; back uuid; begin
  c := private.eco_enter(p_key_hash, 'edit');
  select x.* into e from public.eco_consumptions x join public.eco_connections k on k.id = x.connection_id where x.transaction_id = p_tx and k.organization_id = c.organization_id and k.partner = c.partner for update of x;
  if e.transaction_id is null then raise exception 'NOT_FOUND: ese descuento no existe'; end if;
  if e.reversed_by is null then
    back := public.inventory_apply(c.organization_id, 'ADJUSTMENT', (select jsonb_agg(jsonb_build_object('product_id', v.product_id, 'lot_id', v.lot_id, 'to', v.from_warehouse_id, 'qty', v.quantity)) from public.inventory_events v where v.transaction_id = p_tx),
      left('Anulación: ' || coalesce(nullif(btrim(p_reason), ''), 'cargado por error') || ' · ' || c.partner_org_name, 300));
    update public.eco_consumptions set reversed_by = back where transaction_id = p_tx; end if;
  return private.eco_consumption(p_tx, e.reversed_by is not null); end $$;

revoke all on function public.eco_create_code(uuid, text), public.eco_list(uuid), public.eco_revoke(uuid, uuid) from public, anon;
grant execute on function public.eco_create_code(uuid, text), public.eco_list(uuid), public.eco_revoke(uuid, uuid) to authenticated;
revoke all on function public.eco_connect(text, text, text, text, text), public.eco_status(text), public.eco_disconnect(text), public.eco_stock(text, text, uuid[], uuid[], int, int), public.eco_alerts(text, int, uuid[]), public.eco_consume(text, text, text, uuid, jsonb, text), public.eco_undo(text, uuid, text) from public, anon, authenticated;
grant execute on function public.eco_connect(text, text, text, text, text), public.eco_status(text), public.eco_disconnect(text), public.eco_stock(text, text, uuid[], uuid[], int, int), public.eco_alerts(text, int, uuid[]), public.eco_consume(text, text, text, uuid, jsonb, text), public.eco_undo(text, uuid, text) to service_role;
revoke all on function private.eco_enter(text, text), private.eco_consumption(uuid, boolean) from public, anon, authenticated;
