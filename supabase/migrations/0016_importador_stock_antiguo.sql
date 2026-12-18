-- 0016 · Importador inteligente de stock antiguo (Excel .xlsx, JSON, CSV).
-- Diccionarios editables (unidades, sinónimos de columnas, categorías, monedas, campos personalizados), formatos de proveedor,
-- y registro de cada importación con el dato original, el normalizado y la regla de conversión aplicada.
-- Ejecutar DESPUÉS de 0015. No borra ni modifica datos existentes.

-- Campos estándar que antes no existían en el producto (todos opcionales).
alter table products add column if not exists category text;
alter table products add column if not exists subcategory text;
alter table products add column if not exists description text;
alter table products add column if not exists attributes jsonb not null default '{}'::jsonb;   -- campos personalizados

-- Diccionario de equivalencias de la empresa. alias_key es el alias normalizado (sin acentos, minúsculas) que calcula la app.
-- unit: 1 alias = factor × value (unidad del diccionario maestro) · column: value = campo estándar o custom:clave
-- category: value = categoría canónica · currency: value = código ISO · custom_field: alias = clave, value = nombre visible
create table import_dictionary (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  kind text not null check (kind in ('unit', 'column', 'category', 'currency', 'custom_field')),
  alias text not null check (btrim(alias) <> '' and length(alias) <= 120),
  alias_key text not null check (alias_key <> '' and length(alias_key) <= 120),
  value text not null check (btrim(value) <> '' and length(value) <= 120),
  factor numeric(24,12) check (factor is null or factor > 0),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (organization_id, kind, alias_key),
  check (kind <> 'currency' or value ~ '^[A-Z]{3}$'),
  check (kind <> 'unit' or factor is not null));

create table import_settings (
  organization_id uuid primary key references organizations on delete cascade,
  default_currency text not null default 'ARS' check (default_currency ~ '^[A-Z]{3}$'),
  number_format text not null default 'auto' check (number_format in ('auto', 'es', 'en')),
  default_lot text not null default 'INICIAL' check (btrim(default_lot) <> '' and length(default_lot) <= 60),
  updated_at timestamptz not null default now());

-- Formato de cada proveedor: se reconoce por sus encabezados y guarda cómo interpretarlo.
create table import_profiles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  name text not null check (btrim(name) <> '' and length(name) <= 120),
  supplier_id uuid references suppliers on delete set null,
  headers text[] not null default '{}',
  mapping jsonb not null default '{}'::jsonb,
  unit_choices jsonb not null default '{}'::jsonb,
  number_format text not null default 'auto' check (number_format in ('auto', 'es', 'en')),
  default_lot text check (default_lot is null or length(default_lot) <= 60),
  default_currency text check (default_currency is null or default_currency ~ '^[A-Z]{3}$'),
  warehouse_id uuid references warehouses on delete set null,
  times_used int not null default 0, last_used_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index import_profiles_name on import_profiles (organization_id, lower(name));

-- Cada importación y cada fila (importada, rechazada por error o excluida), con trazabilidad completa.
create table import_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  file_name text not null, file_kind text,
  profile_id uuid references import_profiles on delete set null,
  transaction_id uuid references inventory_transactions,
  settings jsonb not null default '{}'::jsonb,
  total_rows int not null default 0, imported_rows int not null default 0, rejected_rows int not null default 0,
  excluded_rows int not null default 0, products_created int not null default 0,
  created_by uuid default auth.uid(), created_at timestamptz not null default now());
create index import_batches_org on import_batches (organization_id, created_at desc);
create table import_batch_rows (
  id bigint generated always as identity primary key,
  batch_id uuid not null references import_batches on delete cascade,
  organization_id uuid not null references organizations on delete cascade,
  sheet text not null default '', line int not null default 0,
  status text not null check (status in ('imported', 'rejected', 'excluded')),
  product_id uuid references products on delete set null,
  original jsonb not null default '{}'::jsonb,      -- valores tal como venían en el archivo (por encabezado)
  normalized jsonb not null default '{}'::jsonb,    -- estructura estándar
  conversions jsonb not null default '[]'::jsonb,   -- [{campo, original, normalizado, regla}]
  messages jsonb not null default '[]'::jsonb);
create index import_batch_rows_batch on import_batch_rows (batch_id, status, id);

alter table import_dictionary enable row level security;
alter table import_settings enable row level security;
alter table import_profiles enable row level security;
alter table import_batches enable row level security;
alter table import_batch_rows enable row level security;
create policy import_dictionary_read on import_dictionary for select to authenticated using (private.is_member(organization_id));
create policy import_dictionary_write on import_dictionary for all to authenticated
  using (public.has_perm(organization_id, 'inventory', 'edit')) with check (public.has_perm(organization_id, 'inventory', 'edit'));
create policy import_settings_read on import_settings for select to authenticated using (private.is_member(organization_id));
create policy import_settings_write on import_settings for all to authenticated
  using (public.has_perm(organization_id, 'inventory', 'edit')) with check (public.has_perm(organization_id, 'inventory', 'edit'));
create policy import_profiles_read on import_profiles for select to authenticated using (private.is_member(organization_id));
create policy import_profiles_insert on import_profiles for insert to authenticated with check (public.has_perm(organization_id, 'inventory', 'edit'));
create policy import_profiles_update on import_profiles for update to authenticated
  using (public.has_perm(organization_id, 'inventory', 'edit')) with check (public.has_perm(organization_id, 'inventory', 'edit'));
create policy import_profiles_delete on import_profiles for delete to authenticated using (public.has_perm(organization_id, 'inventory', 'delete'));
create policy import_batches_read on import_batches for select to authenticated using (public.has_perm(organization_id, 'inventory', 'view'));
create policy import_batch_rows_read on import_batch_rows for select to authenticated using (public.has_perm(organization_id, 'inventory', 'view'));
revoke all on import_dictionary, import_settings, import_profiles, import_batches, import_batch_rows from anon;
revoke insert, update, delete on import_batches, import_batch_rows from authenticated;
grant select, insert, update, delete on import_dictionary, import_settings, import_profiles, import_batches, import_batch_rows to service_role;

-- Importación atómica: crea los productos nuevos, los lotes y un único movimiento de recepción con todas las filas aprobadas,
-- y registra también las rechazadas y excluidas. Si algo falla, no se carga nada.
-- p_rows: [{status: import|rejected|excluded, ref, sheet, line, product_id?, sku, name, unit, gtin?, set_price?, category?, subcategory?,
--           description?, attributes?, qty, lot, expires?, warehouse_id, original, normalized, conversions, messages}]
create function public.import_legacy_stock(p_org uuid, p_batch jsonb, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b uuid; r jsonb; pid uuid; lid uuid; legs jsonb := '[]'::jsonb; tx uuid; prof uuid; wh uuid; q numeric; st text;
  punit text; pactive boolean; created int := 0; imported int := 0; rejected int := 0; excl int := 0;
  allowed text[] := array['u', 'kg', 'g', 'l', 'ml', 'm', 'caja', 'pack', 'bolsa', 'docena'];
begin
  if not public.has_perm(p_org, 'inventory', 'create') then raise exception 'FORBIDDEN: tu rol no permite cargar stock'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'INVALID_INPUT: filas'; end if;
  if jsonb_array_length(p_rows) > 10000 then raise exception 'TOO_MANY_ROWS: máximo 10000 filas por importación'; end if;
  prof := nullif(p_batch->>'profile_id', '')::uuid;
  if prof is not null and not exists (select 1 from public.import_profiles where id = prof and organization_id = p_org) then prof := null; end if;
  insert into public.import_batches(organization_id, file_name, file_kind, profile_id, settings, total_rows)
    values (p_org, left(coalesce(nullif(btrim(p_batch->>'file_name'), ''), 'archivo'), 255), left(p_batch->>'file_kind', 10), prof,
            coalesce(p_batch->'settings', '{}'::jsonb), jsonb_array_length(p_rows))
    returning id into b;
  for r in select * from jsonb_array_elements(p_rows) loop
    st := r->>'status'; pid := null;
    if st is null or st not in ('import', 'rejected', 'excluded') then raise exception 'INVALID_INPUT: estado de fila %', st; end if;
    if st = 'import' then
      q := (r->>'qty')::numeric;
      if q is null or q < 0 then raise exception 'INVALID_QUANTITY: fila %', r->>'ref'; end if;
      wh := nullif(r->>'warehouse_id', '')::uuid;
      if wh is null or not exists (select 1 from public.warehouses w where w.id = wh and w.organization_id = p_org and w.is_active) then
        raise exception 'INVALID_WAREHOUSE: fila %', r->>'ref'; end if;
      if nullif(r->>'product_id', '') is not null then
        select p.id, p.unit, p.is_active into pid, punit, pactive from public.products p where p.id = (r->>'product_id')::uuid and p.organization_id = p_org;
        if pid is null or not pactive then raise exception 'INVALID_PRODUCT: el producto de la fila % ya no está disponible; volvé a analizar el archivo', r->>'ref'; end if;
        if punit is distinct from r->>'unit' then raise exception 'UNIT_CHANGED: el producto % ahora se mide en %; volvé a analizar el archivo', r->>'sku', punit; end if;
        if nullif(r->>'set_price', '') is not null then update public.products set price = (r->>'set_price')::numeric, price_per = 1 where id = pid; end if;
      else
        select p.id, p.unit, p.is_active into pid, punit, pactive from public.products p where p.organization_id = p_org and lower(p.sku) = lower(btrim(r->>'sku'));
        if pid is not null then   -- lo creó otra fila de esta importación o alguien mientras tanto
          if not pactive then raise exception 'INVALID_PRODUCT: el SKU % es de un producto dado de baja', r->>'sku'; end if;
          if punit is distinct from r->>'unit' then raise exception 'UNIT_MISMATCH: el SKU % ya existe medido en %', r->>'sku', punit; end if;
        else
          if coalesce(btrim(r->>'sku'), '') = '' or coalesce(btrim(r->>'name'), '') = '' then raise exception 'INVALID_PRODUCT: la fila % no tiene SKU o nombre', r->>'ref'; end if;
          if not ((r->>'unit') = any (allowed)) then raise exception 'INVALID_UNIT: unidad % en la fila %', r->>'unit', r->>'ref'; end if;
          insert into public.products(organization_id, sku, name, unit, gtin, price, category, subcategory, description, attributes)
            values (p_org, btrim(r->>'sku'), btrim(r->>'name'), r->>'unit', nullif(r->>'gtin', ''), nullif(r->>'set_price', '')::numeric,
                    nullif(btrim(r->>'category'), ''), nullif(btrim(r->>'subcategory'), ''), nullif(btrim(r->>'description'), ''),
                    case when jsonb_typeof(r->'attributes') = 'object' then r->'attributes' else '{}'::jsonb end)
            returning id into pid;
          created := created + 1;
        end if;
      end if;
      if q > 0 then
        if coalesce(btrim(r->>'lot'), '') = '' then raise exception 'INVALID_LOT: fila %', r->>'ref'; end if;
        insert into public.lots(product_id, lot_number, expiration_date) values (pid, btrim(r->>'lot'), nullif(r->>'expires', '')::date)
          on conflict (product_id, lot_number) do update set expiration_date = coalesce(public.lots.expiration_date, excluded.expiration_date)
          returning id into lid;
        legs := legs || jsonb_build_array(jsonb_build_object('product_id', pid, 'lot_id', lid, 'to', wh, 'qty', q));
      end if;
      imported := imported + 1;
    elsif st = 'rejected' then rejected := rejected + 1;
    else excl := excl + 1; end if;
    insert into public.import_batch_rows(batch_id, organization_id, sheet, line, status, product_id, original, normalized, conversions, messages)
      values (b, p_org, left(coalesce(r->>'sheet', ''), 120), coalesce((r->>'line')::int, 0), case st when 'import' then 'imported' else st end, pid,
              coalesce(r->'original', '{}'::jsonb), coalesce(r->'normalized', '{}'::jsonb), coalesce(r->'conversions', '[]'::jsonb), coalesce(r->'messages', '[]'::jsonb));
  end loop;
  if imported = 0 then raise exception 'NOTHING_TO_IMPORT: no hay filas aprobadas para importar'; end if;
  if jsonb_array_length(legs) > 0 then
    tx := public.inventory_apply(p_org, 'RECEIPT', legs, left('Carga de stock antiguo: ' || coalesce(p_batch->>'file_name', 'archivo'), 200));
  end if;
  update public.import_batches set transaction_id = tx, imported_rows = imported, rejected_rows = rejected, excluded_rows = excl, products_created = created where id = b;
  if prof is not null then update public.import_profiles set times_used = times_used + 1, last_used_at = now() where id = prof; end if;
  return jsonb_build_object('batch_id', b, 'imported', imported, 'rejected', rejected, 'excluded', excl, 'products_created', created, 'transaction_id', tx);
end $$;
revoke all on function public.import_legacy_stock(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.import_legacy_stock(uuid, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';
