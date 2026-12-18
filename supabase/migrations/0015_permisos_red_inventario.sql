-- 0015 · Red e Inventario usan la matriz de permisos nueva (has_perm) en lugar de los roles viejos (org_role).
-- Requiere 0009 (has_perm, role_key_of, org_role_perms). Solo cambia la línea del chequeo de permiso: el resto de cada función es igual a su última versión.
-- create or replace conserva los grants existentes. Se puede volver a ejecutar sin problema.
-- Nota: va como 0015 porque la 0014 queda reservada para las correcciones de GS1.

-- request_connection (antes en 0002_ops.sql) → network:create
create or replace function public.request_connection(p_my_org uuid, p_tax_id text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare o uuid; r uuid; begin
  if not public.has_perm(p_my_org, 'network', 'create') then raise exception 'FORBIDDEN'; end if;
  select id into o from public.organizations where tax_id = btrim(p_tax_id);
  if o is null then raise exception 'ORG_NOT_FOUND: esa empresa todavía no usa la plataforma'; end if;
  if o = p_my_org then raise exception 'SAME_ORG'; end if;
  insert into public.business_relationships(organization_a, organization_b) values (p_my_org, o) returning id into r; return r; end $$;

-- accept_connection (antes en 0002_ops.sql) → network:approve
create or replace function public.accept_connection(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.business_relationships set status = 'ACTIVE'
   where id = p_id and status = 'PENDING' and public.has_perm(organization_b, 'network', 'approve');
  if not found then raise exception 'FORBIDDEN_OR_NOT_PENDING'; end if; end $$;

-- create_invitation (antes en 0003_features.sql) → network:create
create or replace function public.create_invitation(p_org uuid, p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare t text; begin
  if not public.has_perm(p_org, 'network', 'create') then raise exception 'FORBIDDEN'; end if;
  if position('@' in coalesce(p_email,'')) = 0 then raise exception 'INVALID_EMAIL: email inválido'; end if;
  insert into public.invitations(organization_id, email) values (p_org, lower(btrim(p_email))) returning token into t; return t; end $$;

-- redeem_invitation (antes en 0010_red_busqueda_invitaciones.sql) → network:approve
create or replace function public.redeem_invitation(p_token text, p_my_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.invitations; begin
  if not public.has_perm(p_my_org, 'network', 'approve') then raise exception 'FORBIDDEN'; end if;
  select * into i from public.invitations where token = p_token and status = 'PENDING' for update;
  if i.id is null then return; end if;
  insert into public.business_relationships(organization_a, organization_b, status) values (i.organization_id, p_my_org, 'ACTIVE') on conflict do nothing;
  if i.link_kind = 'customer' and i.link_id is not null then update public.customers set linked_org_id = p_my_org where id = i.link_id and organization_id = i.organization_id and linked_org_id is null;
  elsif i.link_kind = 'supplier' and i.link_id is not null then update public.suppliers set linked_org_id = p_my_org where id = i.link_id and organization_id = i.organization_id and linked_org_id is null; end if;
  update public.invitations set status = 'ACCEPTED' where id = i.id; end $$;

-- create_sales_order (antes en 0003_features.sql) → network:create
create or replace function public.create_sales_order(p_wh uuid, p_buyer uuid, p_product uuid, p_lot uuid, p_qty numeric) returns uuid
language plpgsql security definer set search_path = '' as $$
declare fo uuid; oid uuid; begin
  select organization_id into fo from public.warehouses where id = p_wh;
  if not public.has_perm(fo, 'network', 'create') then raise exception 'FORBIDDEN'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'INVALID_QUANTITY'; end if;
  if not exists (select 1 from public.business_relationships r where r.status = 'ACTIVE'
      and ((r.organization_a = fo and r.organization_b = p_buyer) or (r.organization_a = p_buyer and r.organization_b = fo))) then raise exception 'NO_ACTIVE_RELATIONSHIP'; end if;
  update public.inventory_positions set reserved = reserved + p_qty
    where warehouse_id = p_wh and product_id = p_product and lot_id = p_lot and quantity - reserved >= p_qty;
  if not found then raise exception 'INSUFFICIENT_STOCK: no hay stock disponible suficiente para reservar'; end if;
  insert into public.sales_orders(seller_org, buyer_org, warehouse_id, product_id, lot_id, qty) values (fo, p_buyer, p_wh, p_product, p_lot, p_qty) returning id into oid;
  return oid; end $$;

-- cancel_sales_order (antes en 0003_features.sql) → network:delete
create or replace function public.cancel_sales_order(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders; begin
  select * into o from public.sales_orders where id = p_id for update;
  if o.id is null or o.status <> 'CONFIRMED' then raise exception 'ORDER_NOT_PENDING'; end if;
  if not public.has_perm(o.seller_org, 'network', 'delete') then raise exception 'FORBIDDEN'; end if;
  update public.inventory_positions set reserved = greatest(reserved - o.qty, 0) where warehouse_id = o.warehouse_id and product_id = o.product_id and lot_id = o.lot_id;
  update public.sales_orders set status = 'CANCELLED' where id = p_id; end $$;

-- ship_sales_order (antes en 0006_pedidos_recibidos_y_baja_de_productos.sql) → network:edit
create or replace function public.ship_sales_order(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders; sid uuid; begin
  select * into o from public.sales_orders where id = p_id for update;
  if o.id is null or o.status <> 'CONFIRMED' then raise exception 'ORDER_NOT_PENDING'; end if;
  if not public.has_perm(o.seller_org, 'network', 'edit') then raise exception 'FORBIDDEN'; end if;
  update public.inventory_positions set reserved = reserved - o.qty where warehouse_id = o.warehouse_id and product_id = o.product_id and lot_id = o.lot_id;
  sid := public.ship_to_org(o.warehouse_id, o.buyer_org, o.product_id, o.lot_id, o.qty);
  update public.shipments set sales_order_id = p_id where id = sid;                                          -- vincula el envío con su pedido
  update public.sales_orders set status = 'SHIPPED' where id = p_id; return sid; end $$;

-- request_purchase (antes en 0005_correcciones_y_precios.sql) → network:create
create or replace function public.request_purchase(p_org uuid, p_supplier uuid, p_product uuid, p_qty numeric, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare av numeric; rid uuid; v_price numeric; v_per numeric; begin
  if not public.has_perm(p_org, 'network', 'create') then raise exception 'FORBIDDEN'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'INVALID_QUANTITY: la cantidad debe ser mayor que cero'; end if;
  if p_org = p_supplier then raise exception 'INVALID_SUPPLIER: no podés hacerte un pedido a vos mismo'; end if;
  if not exists (select 1 from public.business_relationships r where r.status = 'ACTIVE'
      and ((r.organization_a = p_org and r.organization_b = p_supplier) or (r.organization_a = p_supplier and r.organization_b = p_org))) then
    raise exception 'NO_ACTIVE_RELATIONSHIP: no tenés una conexión activa con esa empresa'; end if;
  select so.qty into av from public.stock_offers so join public.products p on p.id = so.product_id
    where so.organization_id = p_supplier and so.product_id = p_product and p.organization_id = p_supplier;
  if av is null or av <= 0 then raise exception 'NOT_OFFERED: el proveedor no tiene ese producto publicado'; end if;
  if p_qty > av then raise exception 'INVALID_QUANTITY: el proveedor publicó solo % disponibles', av; end if;
  select p.price, p.price_per into v_price, v_per from public.products p where p.id = p_product;
  insert into public.purchase_requests(buyer_org, supplier_org, product_id, qty, note, unit_price, price_per, total)
    values (p_org, p_supplier, p_product, p_qty, nullif(btrim(coalesce(p_note, '')), ''), v_price, v_per,
            case when v_price is null then null else round(p_qty / v_per * v_price, 2) end) returning id into rid;
  return rid; end $$;

-- accept_purchase_request (antes en 0005_correcciones_y_precios.sql) → network:approve
create or replace function public.accept_purchase_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests; need numeric; a record; take numeric; begin
  select * into r from public.purchase_requests where id = p_id for update;
  if r.id is null or r.status <> 'REQUESTED' then raise exception 'REQUEST_NOT_PENDING: el pedido ya no está pendiente'; end if;
  if not public.has_perm(r.supplier_org, 'network', 'approve') then raise exception 'FORBIDDEN'; end if;
  need := r.qty;
  for a in select ip.warehouse_id, ip.lot_id, ip.quantity - ip.reserved as av
           from public.inventory_positions ip join public.lots l on l.id = ip.lot_id
           where ip.organization_id = r.supplier_org and ip.product_id = r.product_id and ip.quantity - ip.reserved > 0
           order by l.expiration_date nulls last, l.production_date nulls last, l.lot_number loop
    exit when need <= 0;
    take := least(a.av, need);
    perform public.create_sales_order(a.warehouse_id, r.buyer_org, r.product_id, a.lot_id, take);
    need := need - take;
  end loop;
  if need > 0 then raise exception 'INSUFFICIENT_STOCK: tu stock disponible no alcanza para este pedido (faltan %)', need; end if;
  update public.purchase_requests set status = 'ACCEPTED', resolved_at = now() where id = p_id; end $$;

-- reject_purchase_request (antes en 0004_compras_y_precio.sql) → network:approve
create or replace function public.reject_purchase_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests; begin
  select * into r from public.purchase_requests where id = p_id for update;
  if r.id is null or r.status <> 'REQUESTED' then raise exception 'REQUEST_NOT_PENDING: el pedido ya no está pendiente'; end if;
  if not public.has_perm(r.supplier_org, 'network', 'approve') then raise exception 'FORBIDDEN'; end if;
  update public.purchase_requests set status = 'REJECTED', resolved_at = now() where id = p_id; end $$;

-- cancel_purchase_request (antes en 0004_compras_y_precio.sql) → network:edit
create or replace function public.cancel_purchase_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests; begin
  select * into r from public.purchase_requests where id = p_id for update;
  if r.id is null or r.status <> 'REQUESTED' then raise exception 'REQUEST_NOT_PENDING: el pedido ya no está pendiente'; end if;
  if not public.has_perm(r.buyer_org, 'network', 'edit') then raise exception 'FORBIDDEN'; end if;
  update public.purchase_requests set status = 'CANCELLED', resolved_at = now() where id = p_id; end $$;

-- set_offer (antes en 0005_correcciones_y_precios.sql) → network:edit
create or replace function public.set_offer(p_org uuid, p_product uuid, p_qty numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare av numeric; begin
  if not public.has_perm(p_org, 'network', 'edit') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.products where id = p_product and organization_id = p_org) then raise exception 'INVALID_PRODUCT'; end if;
  select coalesce(sum(quantity - reserved), 0) into av from public.inventory_positions where organization_id = p_org and product_id = p_product;
  if p_qty is null or p_qty < 0 or p_qty > av then raise exception 'INVALID_QUANTITY: solo podés publicar hasta el stock disponible (%)', av; end if;
  if p_qty = 0 then delete from public.stock_offers where organization_id = p_org and product_id = p_product; return; end if;
  insert into public.stock_offers values (p_org, p_product, p_qty) on conflict (organization_id, product_id) do update set qty = excluded.qty; end $$;

-- receive_shipment (antes en 0006_pedidos_recibidos_y_baja_de_productos.sql) → network:edit
create or replace function public.receive_shipment(p_ship uuid, p_to_wh uuid, p_qty numeric) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.shipments; sp public.products; sl public.lots; pid uuid; lid uuid; tx uuid; begin
  select * into s from public.shipments where id = p_ship for update;
  if s.id is null or s.status <> 'IN_TRANSIT' then raise exception 'SHIPMENT_NOT_PENDING'; end if;
  if not public.has_perm(s.to_org, 'network', 'edit') then raise exception 'FORBIDDEN'; end if;
  if p_qty is null or p_qty <= 0 or p_qty > s.qty_shipped then raise exception 'INVALID_QUANTITY: debe estar entre 0 y %', s.qty_shipped; end if;
  if not exists (select 1 from public.warehouses w where w.id = p_to_wh and w.organization_id = s.to_org) then raise exception 'INVALID_WAREHOUSE'; end if;
  select * into sp from public.products where id = s.product_id;
  select * into sl from public.lots where id = s.lot_id;
  insert into public.products(organization_id, sku, name, unit) values (s.to_org, sp.sku, sp.name, sp.unit)
    on conflict (organization_id, sku) do update set name = excluded.name returning id into pid;
  insert into public.lots(product_id, lot_number, production_date, expiration_date, origin_lot_id) values (pid, sl.lot_number, sl.production_date, sl.expiration_date, s.lot_id)
    on conflict (product_id, lot_number) do update set origin_lot_id = coalesce(public.lots.origin_lot_id, excluded.origin_lot_id) returning id into lid;
  insert into public.inventory_transactions(organization_id, type, note) values (s.to_org, 'RECEIPT', 'Recepción de envío') returning id into tx;
  insert into public.inventory_positions(organization_id, warehouse_id, product_id, lot_id, quantity) values (s.to_org, p_to_wh, pid, lid, p_qty)
    on conflict (warehouse_id, product_id, lot_id) do update set quantity = public.inventory_positions.quantity + excluded.quantity;
  insert into public.inventory_events(transaction_id, organization_id, event_type, product_id, lot_id, to_warehouse_id, quantity)
    values (tx, s.to_org, 'RECEIPT', pid, lid, p_to_wh, p_qty);
  update public.shipments set status = 'RECEIVED', qty_received = p_qty, received_at = now(), to_warehouse = p_to_wh where id = p_ship;
  update public.sales_orders set status = 'RECEIVED' where id = s.sales_order_id and status = 'SHIPPED';   -- cierra el pedido asociado
  return tx; end $$;

-- stock_in (antes en 0002_ops.sql) → inventory:create, o purchases:create porque receive_purchase_order la llama al recibir una OC
create or replace function public.stock_in(p_org uuid, p_wh uuid, p_product uuid, p_lot text, p_qty numeric, p_note text default null,
  p_type public.event_type default 'RECEIPT', p_expires date default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare lid uuid; begin
  if not (public.has_perm(p_org, 'inventory', 'create') or public.has_perm(p_org, 'purchases', 'create')) then raise exception 'FORBIDDEN'; end if;
  if p_type not in ('RECEIPT','ADJUSTMENT') then raise exception 'INVALID_TYPE'; end if;
  if not exists (select 1 from public.products where id = p_product and organization_id = p_org) then raise exception 'INVALID_PRODUCT'; end if;
  insert into public.lots(product_id, lot_number, expiration_date) values (p_product, btrim(p_lot), p_expires)
    on conflict (product_id, lot_number) do update set expiration_date = coalesce(excluded.expiration_date, public.lots.expiration_date) returning id into lid;
  return public.inventory_apply(p_org, p_type, jsonb_build_array(jsonb_build_object('product_id',p_product,'lot_id',lid,'to',p_wh,'qty',p_qty)), p_note);
end $$;

-- import_stock (antes en 0003_features.sql) → inventory:create
create or replace function public.import_stock(p_org uuid, p_wh uuid, p_rows jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare legs jsonb := '[]'; r jsonb; pid uuid; lid uuid; begin
  if not public.has_perm(p_org, 'inventory', 'create') then raise exception 'FORBIDDEN'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    select id into pid from public.products where organization_id = p_org and lower(sku) = lower(r->>'sku');
    if pid is null then raise exception 'UNKNOWN_SKU: el SKU % no existe en tu catálogo', r->>'sku'; end if;
    insert into public.lots(product_id, lot_number, expiration_date) values (pid, btrim(r->>'lot'), nullif(r->>'expires','')::date)
      on conflict (product_id, lot_number) do update set expiration_date = coalesce(excluded.expiration_date, public.lots.expiration_date) returning id into lid;
    legs := legs || jsonb_build_object('product_id', pid, 'lot_id', lid, 'to', p_wh, 'qty', (r->>'qty')::numeric);
  end loop;
  return public.inventory_apply(p_org, 'RECEIPT', legs, 'Importación CSV'); end $$;

-- inventory_apply (antes en 0001_schema.sql) → inventory:create/edit; además la llaman create_sale (sales:create), ship_to_org (network:edit) y stock_in desde una OC (purchases:create)
create or replace function public.inventory_apply(p_org uuid, p_type event_type, p_legs jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare tx uuid; leg jsonb; qty numeric; src uuid; dst uuid; avail numeric;
begin
  if not (public.has_perm(p_org, 'inventory', 'create') or public.has_perm(p_org, 'inventory', 'edit')
      or (p_type = 'SALE' and public.has_perm(p_org, 'sales', 'create'))
      or (p_type = 'SHIPMENT' and public.has_perm(p_org, 'network', 'edit'))
      or (p_type = 'RECEIPT' and public.has_perm(p_org, 'purchases', 'create'))) then
    raise exception 'FORBIDDEN'; end if;
  if p_type = 'ADJUSTMENT' and coalesce(btrim(p_note),'') = '' then raise exception 'ADJUSTMENT_REQUIRES_REASON'; end if;
  insert into public.inventory_transactions(organization_id,type,note) values (p_org,p_type,p_note) returning id into tx;
  for leg in select * from jsonb_array_elements(p_legs) loop
    qty := (leg->>'qty')::numeric; src := nullif(leg->>'from','')::uuid; dst := nullif(leg->>'to','')::uuid;
    if qty is null or qty <= 0 then raise exception 'INVALID_QUANTITY'; end if;
    if (src is not null and not exists (select 1 from public.warehouses w where w.id = src and w.organization_id = p_org))
       or (dst is not null and not exists (select 1 from public.warehouses w where w.id = dst and w.organization_id = p_org)) then
      raise exception 'INVALID_WAREHOUSE'; end if;
    if not exists (select 1 from public.products p where p.id = (leg->>'product_id')::uuid and p.organization_id = p_org) then
      raise exception 'INVALID_PRODUCT'; end if;
    if src is not null then
      select quantity - reserved into avail from public.inventory_positions
        where warehouse_id = src and product_id = (leg->>'product_id')::uuid and lot_id = (leg->>'lot_id')::uuid for update;
      if coalesce(avail,0) < qty then raise exception 'INSUFFICIENT_STOCK: disponible %, requerido %', coalesce(avail,0), qty; end if;
      update public.inventory_positions set quantity = quantity - qty
        where warehouse_id = src and product_id = (leg->>'product_id')::uuid and lot_id = (leg->>'lot_id')::uuid;
    end if;
    if dst is not null then
      insert into public.inventory_positions(organization_id,warehouse_id,product_id,lot_id,quantity)
        select w.organization_id, dst, (leg->>'product_id')::uuid, (leg->>'lot_id')::uuid, qty
        from public.warehouses w where w.id = dst
      on conflict (warehouse_id, product_id, lot_id) do update set quantity = public.inventory_positions.quantity + excluded.quantity;
    end if;
    insert into public.inventory_events(transaction_id,organization_id,event_type,product_id,lot_id,from_warehouse_id,to_warehouse_id,quantity)
      values (tx,p_org,coalesce((leg->>'type')::public.event_type,p_type),(leg->>'product_id')::uuid,(leg->>'lot_id')::uuid,src,dst,qty);
  end loop;
  insert into public.audit_logs(organization_id,action,entity_type,entity_id,metadata)
    values (p_org,'INVENTORY_'||p_type,'inventory_transaction',tx,jsonb_build_object('note',p_note,'legs',jsonb_array_length(p_legs)));
  return tx;                                  -- cualquier excepción revierte la transacción completa
end $$;

-- create_warehouse (antes en 0005_correcciones_y_precios.sql) → inventory:create
create or replace function public.create_warehouse(p_org uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare w uuid; begin
  if not public.has_perm(p_org, 'inventory', 'create') then raise exception 'FORBIDDEN: no tenés permiso para crear depósitos'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'NAME_REQUIRED: indicá el nombre del depósito'; end if;
  insert into public.warehouses(organization_id, name) values (p_org, btrim(p_name)) returning id into w; return w; end $$;

-- produce (antes en 0005_correcciones_y_precios.sql) → inventory:create
create or replace function public.produce(p_org uuid, p_wh uuid, p_product uuid, p_qty numeric, p_lot text, p_expires date default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare b uuid; legs jsonb := '[]'; r record; a record; need numeric; take numeric; lid uuid; short text := ''; begin
  if not public.has_perm(p_org, 'inventory', 'create') then raise exception 'FORBIDDEN'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'INVALID_QUANTITY'; end if;
  if coalesce(btrim(p_lot),'') = '' then raise exception 'LOT_REQUIRED: indicá el lote'; end if;
  select id into b from public.bill_of_materials where organization_id = p_org and product_id = p_product and is_active order by created_at desc limit 1;
  if b is null then raise exception 'NO_BOM: el producto no tiene receta activa'; end if;
  for r in select i.component_id, round(i.qty_per_unit * p_qty, 4) as req, cp.name, cp.unit
           from public.bom_items i join public.products cp on cp.id = i.component_id where i.bom_id = b loop
    need := r.req;
    for a in select ip.lot_id, ip.quantity - ip.reserved as av from public.inventory_positions ip join public.lots l on l.id = ip.lot_id
             where ip.warehouse_id = p_wh and ip.product_id = r.component_id and ip.quantity - ip.reserved > 0
             order by l.expiration_date nulls last, l.production_date nulls last, l.lot_number loop
      exit when need <= 0;
      take := least(a.av, need);
      legs := legs || jsonb_build_object('type','PRODUCTION_INPUT','product_id',r.component_id,'lot_id',a.lot_id,'from',p_wh,'qty',take);
      need := need - take;
    end loop;
    if need > 0 then short := short || format('%s %s de %s, ', round(need,3), r.unit, lower(r.name)); end if;
  end loop;
  if short <> '' then raise exception 'INSUFFICIENT_STOCK: no se puede producir, faltan %', rtrim(short, ', '); end if;
  insert into public.lots(product_id, lot_number, expiration_date, production_date) values (p_product, btrim(p_lot), p_expires, current_date)
    on conflict (product_id, lot_number) do update set expiration_date = coalesce(excluded.expiration_date, public.lots.expiration_date) returning id into lid;
  legs := legs || jsonb_build_object('type','PRODUCTION_OUTPUT','product_id',p_product,'lot_id',lid,'to',p_wh,'qty',p_qty);
  return public.inventory_apply(p_org, 'PRODUCTION_OUTPUT', legs, 'Producción'); end $$;

-- save_bom (antes en 0003_features.sql) → inventory:edit
create or replace function public.save_bom(p_org uuid, p_product uuid, p_items jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare b uuid; it jsonb; begin
  if not public.has_perm(p_org, 'inventory', 'edit') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.products where id = p_product and organization_id = p_org) then raise exception 'INVALID_PRODUCT'; end if;
  update public.bill_of_materials set is_active = false where organization_id = p_org and product_id = p_product;
  insert into public.bill_of_materials(organization_id, product_id) values (p_org, p_product) returning id into b;
  for it in select * from jsonb_array_elements(p_items) loop
    if not exists (select 1 from public.products where id = (it->>'component')::uuid and organization_id = p_org) then raise exception 'INVALID_PRODUCT'; end if;
    if (it->>'component')::uuid = p_product then raise exception 'INVALID_RECIPE: un producto no puede ser su propio insumo'; end if;
    insert into public.bom_items values (b, (it->>'component')::uuid, (it->>'qty')::numeric);
  end loop;
  return b; end $$;

-- ship_to_org (antes en 0002_ops.sql, sin chequeo propio) → network:edit
create or replace function public.ship_to_org(p_from_wh uuid, p_to_org uuid, p_product uuid, p_lot uuid, p_qty numeric) returns uuid
language plpgsql security definer set search_path = '' as $$
declare fo uuid; sid uuid; begin
  select organization_id into fo from public.warehouses where id = p_from_wh;
  if not public.has_perm(fo, 'network', 'edit') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.business_relationships r where r.status = 'ACTIVE'
      and ((r.organization_a = fo and r.organization_b = p_to_org) or (r.organization_a = p_to_org and r.organization_b = fo))) then
    raise exception 'NO_ACTIVE_RELATIONSHIP'; end if;
  perform public.inventory_apply(fo, 'SHIPMENT', jsonb_build_array(jsonb_build_object('product_id',p_product,'lot_id',p_lot,'from',p_from_wh,'qty',p_qty)), 'Envío a otra empresa');
  insert into public.shipments(from_org,to_org,from_warehouse,product_id,lot_id,qty_shipped) values (fo,p_to_org,p_from_wh,p_product,p_lot,p_qty) returning id into sid;
  return sid; end $$;

notify pgrst, 'reload schema';
