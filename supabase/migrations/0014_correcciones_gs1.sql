-- 0014: correcciones encontradas al revisar 0001-0013 en un Postgres local (GLN vacío en gs1_settings y gs1_resolve sin lote).
-- Ejecutar DESPUÉS de 0013. No borra datos.

-- 1) gs1_settings: el GLN vacío (null) hacía fallar el check, porque gs1_valid(null) devuelve false.
--    Resultado: no se podía guardar la configuración GS1 sin GLN (prefijo o "páginas públicas").
alter table public.gs1_settings drop constraint if exists gs1_settings_gln_check;
alter table public.gs1_settings add constraint gs1_settings_gln_check
  check (gln is null or (gln ~ '^[0-9]{13}$' and public.gs1_valid(gln)));

-- 2) gs1_resolve: sin lote fallaba con "record l is not assigned yet" (página pública /id/<gtin> sin lote).
create or replace function public.gs1_resolve(p_gtin text, p_lot text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare g14 text := lpad(regexp_replace(coalesce(p_gtin, ''), '[^0-9]', '', 'g'), 14, '0'); r record; lot_json jsonb; lvl text := 'UNIT'; upp numeric := 1; begin
  if g14 !~ '^[0-9]{14}$' or not public.gs1_valid(g14) then return jsonb_build_object('found', false, 'reason', 'invalid'); end if;
  select p.id, p.name, o.display_name as org_name into r
    from public.products p join public.organizations o on o.id = p.organization_id join public.gs1_settings s on s.organization_id = p.organization_id and s.public_enabled
    where p.is_active and p.gtin is not null and lpad(p.gtin, 14, '0') = g14 order by s.updated_at desc limit 1;
  if r.id is null then
    select p.id, p.name, o.display_name as org_name, k.level, k.units_per_pack into r
      from public.product_gtins k join public.products p on p.id = k.product_id and p.is_active join public.organizations o on o.id = p.organization_id
      join public.gs1_settings s on s.organization_id = p.organization_id and s.public_enabled
      where lpad(k.gtin, 14, '0') = g14 order by s.updated_at desc limit 1;
    if r.id is not null then lvl := r.level; upp := r.units_per_pack; end if;
  end if;
  if r.id is null then return jsonb_build_object('found', false, 'reason', 'unknown'); end if;
  if p_lot is not null then
    select jsonb_build_object('lot_number', l.lot_number, 'expiration_date', l.expiration_date, 'production_date', l.production_date) into lot_json
      from public.lots l where l.product_id = r.id and l.lot_number = p_lot;
  end if;
  return jsonb_build_object('found', true, 'gtin', g14, 'level', lvl, 'units_per_pack', upp, 'organization', r.org_name, 'name', r.name,
    'master', (select to_jsonb(m) - 'product_id' - 'organization_id' - 'updated_at' from public.product_gs1 m where m.product_id = r.id),
    'lot', lot_json); end $$;
revoke all on function public.gs1_resolve from public;
grant execute on function public.gs1_resolve to anon, authenticated;

notify pgrst, 'reload schema';
