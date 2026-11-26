-- 0013: Open Products Facts, Open Pet Food Facts y Open Beauty Facts. Usan el mismo catálogo que Open Food Facts, identificando de qué proyecto sale cada dato.
-- Ejecutar DESPUÉS de 0012. No borra datos.

insert into catalog_sources (source, name, license, license_url, attribution, homepage, redistributable, notes) values
 ('opf', 'Open Products Facts', 'ODbL 1.0', 'https://opendatacommons.org/licenses/odbl/1-0/',
  'Contiene información de Open Products Facts (openproductsfacts.org), disponible bajo la licencia Open Database License (ODbL) 1.0.', 'https://world.openproductsfacts.org/', true,
  'Proyecto hermano de Open Food Facts (productos generales). Verificar su licencia y condiciones en su sitio antes de redistribuir.'),
 ('opff', 'Open Pet Food Facts', 'ODbL 1.0', 'https://opendatacommons.org/licenses/odbl/1-0/',
  'Contiene información de Open Pet Food Facts (openpetfoodfacts.org), disponible bajo la licencia Open Database License (ODbL) 1.0.', 'https://world.openpetfoodfacts.org/', true,
  'Proyecto hermano de Open Food Facts (alimentos para mascotas). Verificar su licencia y condiciones en su sitio antes de redistribuir.'),
 ('obf', 'Open Beauty Facts', 'ODbL 1.0', 'https://opendatacommons.org/licenses/odbl/1-0/',
  'Contiene información de Open Beauty Facts (openbeautyfacts.org), disponible bajo la licencia Open Database License (ODbL) 1.0.', 'https://world.openbeautyfacts.org/', true,
  'Proyecto hermano de Open Food Facts (cosmética e higiene). Verificar su licencia y condiciones en su sitio antes de redistribuir.')
on conflict (source) do nothing;

-- Un mismo GTIN puede figurar en más de un proyecto: la unicidad pasa a ser por proyecto.
alter table off_products drop constraint if exists off_products_gtin14_unique;
alter table off_products add constraint off_products_source_gtin14_unique unique (source, gtin14);
create index if not exists off_products_gtin14_idx on off_products (gtin14);

-- La caché negativa se lleva por proyecto (un producto puede no estar en uno y sí en otro).
alter table off_lookups add column if not exists source text not null default 'off' references catalog_sources;
alter table off_lookups drop constraint if exists off_lookups_pkey;
alter table off_lookups add primary key (source, gtin14);

-- Las consultas en curso identifican proyecto + código.
alter table off_inflight alter column gtin14 type text;

-- Las importaciones se registran por proyecto.
alter table off_import_runs add column if not exists source text not null default 'off' references catalog_sources;
create index if not exists off_runs_source on off_import_runs (source, started_at desc);

-- off_touch ahora recibe el proyecto.
drop function if exists public.off_touch(uuid, text[]);
create function public.off_touch(p_run uuid, p_source text, p_gtins text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; begin
  update public.off_products set last_seen_at = now(), last_seen_run = p_run where source = p_source and gtin14 = any(p_gtins);
  get diagnostics n = row_count; return n; end $$;
revoke all on function public.off_touch(uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.off_touch(uuid, text, text[]) to service_role;
notify pgrst, 'reload schema';
