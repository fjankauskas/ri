-- Pruebas de 0018_ecosistema.sql. Usa datos inventados y deshace todo al terminar.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/ecosistema.sql
begin;
create function pg_temp.login(u uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', u::text, true); select null::void $$;
create function pg_temp.fails(q text, like_ text) returns void language plpgsql as $$ begin execute q; raise exception 'TENIA_QUE_FALLAR: %', q; exception when others then if sqlerrm not like like_ then raise exception 'Esperaba «%» y dio «%» en: %', like_, sqlerrm, q; end if; end $$;
do $$
declare ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uw uuid := gen_random_uuid(); oa uuid; ob uuid; wa uuid; wa2 uuid; wb uuid; pa uuid := gen_random_uuid(); pb uuid := gen_random_uuid(); ka text := repeat('a', 64); kb text := repeat('b', 64); ca text := repeat('c', 64); r jsonb; r2 jsonb; tx uuid; lv uuid; ln uuid; n numeric;
begin
  insert into auth.users(id, email) values (ua, 'duenia-a@prueba.test'), (ub, 'duenio-b@prueba.test'), (uw, 'trabajador@prueba.test');
  perform pg_temp.login(ua); oa := public.create_organization('Empresa A de prueba'); wa := public.create_warehouse(oa, 'Depósito A1'); wa2 := public.create_warehouse(oa, 'Depósito A2');
  insert into public.products(id, organization_id, sku, name, unit, min_stock) values (pa, oa, 'GUA-1', 'Guantes de prueba', 'u', 50);
  perform public.stock_in(oa, wa, pa, 'VENCIDO', 100, null, 'RECEIPT', current_date - 1), public.stock_in(oa, wa, pa, 'CERCA', 10, null, 'RECEIPT', current_date + 10), public.stock_in(oa, wa, pa, 'LEJOS', 20, null, 'RECEIPT', current_date + 300), public.stock_in(oa, wa2, pa, 'LEJOS', 5, null, 'RECEIPT', current_date + 300);
  perform pg_temp.login(ub); ob := public.create_organization('Empresa B de prueba'); wb := public.create_warehouse(ob, 'Depósito B'); insert into public.products(id, organization_id, sku, name, unit) values (pb, ob, 'GAS-1', 'Gasas de prueba', 'u'); perform public.stock_in(ob, wb, pb, 'L1', 8);

  -- Códigos: sólo quien administra, de un solo uso, con vencimiento y sólo el último.
  insert into public.memberships(organization_id, user_id, role, role_key) values (oa, uw, 'WAREHOUSE', 'worker');
  perform pg_temp.login(uw), pg_temp.fails(format('select public.eco_create_code(%L, %L)', oa, ca), 'FORBIDDEN%');
  perform pg_temp.login(ub), pg_temp.fails(format('select public.eco_create_code(%L, %L)', oa, ca), 'FORBIDDEN%');
  perform pg_temp.login(ua); perform public.eco_create_code(oa, repeat('1', 64)), public.eco_create_code(oa, ca);
  assert public.eco_connect(repeat('1', 64), 'hilo', 'x', 'Clínica', ka) is null, 'un código anterior no tiene que servir';
  r := public.eco_connect(ca, 'hilo', 'org-1', 'Clínica de prueba', ka); assert r->'organization'->>'id' = oa::text, 'la empresa sale del código';
  assert public.eco_connect(ca, 'hilo', 'org-1', 'Clínica de prueba', kb) is null, 'un código usado no sirve otra vez';
  perform pg_temp.login(ub); perform public.eco_create_code(ob, repeat('2', 64)); perform public.eco_connect(repeat('2', 64), 'hilo', 'org-2', 'Otra clínica', kb);
  perform pg_temp.fails($q$select public.eco_status('inventada')$q$, 'UNAUTHORIZED%');

  -- Stock: cada clave ve sólo lo suyo.
  r := public.eco_stock(ka); assert (r->>'total')::int = 1 and r->'items'->0->>'name' = 'Guantes de prueba' and (r->'items'->0->>'available')::numeric = 135, 'stock de A: ' || r::text;
  assert (public.eco_stock(ka, null, array[wa2])->'items'->0->>'available')::numeric = 5, 'filtra por depósito'; assert (public.eco_stock(ka, 'zzz')->>'total')::int = 0; assert (public.eco_stock(ka, 'gua-1')->>'total')::int = 1; assert (public.eco_stock(ka, null, null, array[pb])->>'total')::int = 0, 'no ve productos de otra empresa'; assert (public.eco_stock(ka, '%')->>'total')::int = 0, 'los comodines se buscan tal cual';
  r := public.eco_alerts(ka, 30); assert jsonb_array_length(r->'expiring') = 2 and jsonb_array_length(r->'low') = 0, 'avisos: ' || r::text; assert position('price' in r::text) = 0;

  -- Descuento: primero el que vence antes, nunca el vencido.
  r := public.eco_consume(ka, 'clave-de-prueba-0001', 'h1', wa, jsonb_build_array(jsonb_build_object('productId', pa, 'qty', 12)), 'Curación'); tx := (r->>'transactionId')::uuid;
  assert r->'lines'->0->>'lot' = 'CERCA' and (r->'lines'->0->>'qty')::numeric = 10 and r->'lines'->1->>'lot' = 'LEJOS' and (r->'lines'->1->>'qty')::numeric = 2, 'orden de lotes: ' || r::text;
  r2 := public.eco_consume(ka, 'clave-de-prueba-0001', 'h1', wa, jsonb_build_array(jsonb_build_object('productId', pa, 'qty', 12)), 'Curación'); assert (r2->>'transactionId')::uuid = tx and (r2->>'repeated')::boolean, 'repetir no descuenta de nuevo';
  assert (select sum(quantity) from public.inventory_positions where product_id = pa) = 123; perform pg_temp.fails(format('select public.eco_consume(%L, %L, %L, %L, %L, null)', ka, 'clave-de-prueba-0001', 'h2', wa, jsonb_build_array(jsonb_build_object('productId', pa, 'qty', 1))), 'KEY_REUSED%');
  assert (select t.note from public.inventory_transactions t where t.id = tx) = 'Curación · Clínica de prueba'; assert (select t.created_by from public.inventory_transactions t where t.id = tx) = ua, 'queda a nombre de quien autorizó';
  perform pg_temp.fails(format('select public.eco_consume(%L, %L, %L, %L, %L, null)', ka, 'clave-de-prueba-0002', 'h', wa, jsonb_build_array(jsonb_build_object('productId', pa, 'qty', 19))), 'INSUFFICIENT_STOCK%');
  perform pg_temp.fails(format('select public.eco_consume(%L, %L, %L, %L, %L, null)', ka, 'clave-de-prueba-0003', 'h', wa, jsonb_build_array(jsonb_build_object('productId', pa, 'qty', 10), jsonb_build_object('productId', pa, 'qty', 9))), 'INSUFFICIENT_STOCK%');   -- el mismo producto en dos renglones suma
  perform pg_temp.fails(format('select public.eco_consume(%L, %L, %L, %L, %L, null)', ka, 'clave-de-prueba-0004', 'h', wb, jsonb_build_array(jsonb_build_object('productId', pa, 'qty', 1))), 'INVALID_WAREHOUSE%');
  perform pg_temp.fails(format('select public.eco_consume(%L, %L, %L, %L, %L, null)', ka, 'clave-de-prueba-0005', 'h', wa, jsonb_build_array(jsonb_build_object('productId', pb, 'qty', 1))), 'INVALID_PRODUCT%');
  select id into lv from public.lots where product_id = pa and lot_number = 'VENCIDO'; perform pg_temp.fails(format('select public.eco_consume(%L, %L, %L, %L, %L, null)', ka, 'clave-de-prueba-0006', 'h', wa, jsonb_build_array(jsonb_build_object('productId', pa, 'lotId', lv, 'qty', 1))), 'INSUFFICIENT_STOCK%');   -- ni pidiendo el lote vencido
  select id into ln from public.lots where product_id = pa and lot_number = 'LEJOS'; r := public.eco_consume(ka, 'clave-de-prueba-0007', 'h', wa, jsonb_build_array(jsonb_build_object('productId', pa, 'lotId', ln, 'qty', 1.5)), null); assert r->'lines'->0->>'lot' = 'LEJOS';
  assert jsonb_array_length(public.eco_alerts(ka, 365)->'expiring') >= 2;

  -- Anular: vuelve a los mismos lotes, una sola vez, y sólo desde la misma empresa.
  perform pg_temp.fails(format('select public.eco_undo(%L, %L, null)', kb, tx), 'NOT_FOUND%'); r := public.eco_undo(ka, tx, 'me equivoqué'); assert (r->>'reversed')::boolean; perform public.eco_undo(ka, tx, 'otra vez');
  select sum(quantity) into n from public.inventory_positions where product_id = pa; assert n = 133.5, 'stock después de anular: ' || n; assert not exists (select 1 from public.inventory_drift d where d.product_id = pa), 'la posición coincide con los movimientos';

  -- Permisos: la conexión vale lo que valga quien la autorizó.
  update public.memberships set role = 'VIEWER', role_key = 'auditor' where organization_id = oa and user_id = ua; perform public.eco_stock(ka); perform pg_temp.fails(format('select public.eco_consume(%L, %L, %L, %L, %L, null)', ka, 'clave-de-prueba-0008', 'h', wa, jsonb_build_array(jsonb_build_object('productId', pa, 'qty', 1))), 'AUTHORIZER_LOST_PERMISSION%');
  delete from public.memberships where organization_id = oa and user_id = ua; perform pg_temp.fails(format('select public.eco_stock(%L)', ka), 'AUTHORIZER_LOST_PERMISSION%');
  perform pg_temp.login(ub); perform public.eco_revoke(ob, (select l.id from public.eco_list(ob) l)); perform pg_temp.fails(format('select public.eco_status(%L)', kb), 'UNAUTHORIZED%');
  raise notice 'ecosistema: todo bien';
end $$;
-- Nadie con sesión puede usar las funciones de la API ni leer las tablas.
do $$ declare f text; begin
  foreach f in array array['eco_connect','eco_status','eco_disconnect','eco_stock','eco_alerts','eco_consume','eco_undo'] loop
    assert not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = f and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))), f || ' no tiene que estar abierta'; end loop;
  foreach f in array array['eco_link_codes','eco_connections','eco_consumptions'] loop assert not has_table_privilege('authenticated', 'public.' || f, 'select') and not has_table_privilege('anon', 'public.' || f, 'select'), f; end loop; end $$;
rollback;
