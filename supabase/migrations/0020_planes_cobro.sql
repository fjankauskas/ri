-- 0020 · Planes y cobro (Mercado Pago), límites por plan, comisión del marketplace y métricas de la plataforma.
-- Requiere 0018 y 0019. Los límites NO se aplican hasta que un administrador de la plataforma active «Aplicar límites»
-- (billing_settings.enforce): correr esta migración no le cambia nada a nadie.

-- ---------------- Administradores de la plataforma ----------------
-- Las personas que administran Red de Inventario (precios, planes asignados a mano, comisiones, métricas).
-- Se agregan desde el editor SQL de Supabase:  insert into platform_admins(user_id) select id from auth.users where email = 'vos@ejemplo.com';
create table platform_admins (user_id uuid primary key references auth.users on delete cascade, created_at timestamptz not null default now());
alter table platform_admins enable row level security;
create policy platform_admins_self on platform_admins for select to authenticated using (user_id = auth.uid());
create function private.is_platform_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid()) $$;
create function public.am_platform_admin() returns boolean language sql stable security definer set search_path = '' as $$ select private.is_platform_admin() $$;

-- ---------------- Planes ----------------
-- audience: ORG (empresa), ACCOUNTANT (contador independiente), FIRM (estudio contable).
-- Límites (null = sin límite): max_accountants (empresa), max_clients (contador / estudio), max_members (estudio).
-- Funciones: arca_import (importar Mis Comprobantes), accounting_docs (documentos y mensajes con el estudio).
create table billing_plans (
  code text primary key check (code ~ '^[a-z0-9_]{2,40}$'),
  audience text not null check (audience in ('ORG', 'ACCOUNTANT', 'FIRM')),
  name text not null, description text,
  price_ars numeric(14,2) not null default 0 check (price_ars >= 0),     -- por mes
  is_default boolean not null default false,                             -- el plan gratuito que tiene quien no pagó
  max_accountants int, max_clients int, max_members int,
  arca_import boolean not null default true, featured_listing boolean not null default false,
  sort int not null default 0, active boolean not null default true, updated_at timestamptz not null default now());
create unique index billing_plans_one_default on billing_plans (audience) where is_default;
alter table billing_plans enable row level security;
create policy billing_plans_read on billing_plans for select to authenticated using (active or private.is_platform_admin());

insert into billing_plans(code, audience, name, description, price_ars, is_default, max_accountants, max_clients, max_members, arca_import, featured_listing, sort) values
  ('empresa_gestion', 'ORG', 'Gestión', 'Stock, compras, ventas y facturación. Incluye vincular un contador.', 0, true, 1, null, null, false, false, 10),
  ('empresa_contable', 'ORG', 'Gestión + módulo contable', 'Todo lo de Gestión, contadores sin límite e importación de Mis Comprobantes de ARCA con controles.', 15000, false, null, null, null, true, false, 20),
  ('contador_gratis', 'ACCOUNTANT', 'Profesional gratis', 'Aparecés en «Buscar contador» y atendés hasta 3 empresas.', 0, true, null, 3, null, true, false, 10),
  ('contador_pro', 'ACCOUNTANT', 'Panel profesional', 'Hasta 40 empresas, destacado en el buscador.', 12000, false, null, 40, null, true, true, 20),
  ('estudio_gratis', 'FIRM', 'Estudio inicial', 'Hasta 2 integrantes y 5 empresas del estudio.', 0, true, null, 5, 2, true, false, 10),
  ('estudio', 'FIRM', 'Panel de estudio', 'Empresas sin límite y hasta 15 integrantes, destacado en el buscador.', 35000, false, null, null, 15, true, true, 20);

-- ---------------- Ajustes ----------------
create table billing_settings (
  id boolean primary key default true check (id),
  enforce boolean not null default false,                                 -- aplicar los límites de cada plan
  commission_pct numeric(5,2) not null default 10 check (commission_pct between 0 and 100),  -- sobre el primer mes del presupuesto aceptado
  trial_days int not null default 0 check (trial_days between 0 and 90),
  updated_at timestamptz not null default now());
insert into billing_settings default values;
alter table billing_settings enable row level security;
create policy billing_settings_read on billing_settings for select to authenticated using (true);

-- ---------------- Suscripciones y pagos ----------------
create table billing_subscriptions (
  id uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('ORG', 'ACCOUNTANT', 'FIRM')),
  subject_id uuid not null,                       -- organizations.id, auth.users.id o accounting_firms.id
  plan_code text not null references billing_plans,
  status text not null default 'PENDING' check (status in ('PENDING', 'ACTIVE', 'PAUSED', 'CANCELLED')),
  provider text not null default 'MERCADOPAGO' check (provider in ('MERCADOPAGO', 'MANUAL')),
  provider_ref text unique,                       -- id del preapproval de Mercado Pago
  price_ars numeric(14,2) not null default 0,
  payer_email text, checkout_url text,
  current_period_end timestamptz,                 -- hasta cuándo está pago (null en planes manuales sin vencimiento)
  note text, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  cancelled_at timestamptz);
create unique index billing_subscriptions_live on billing_subscriptions (subject_type, subject_id) where status in ('ACTIVE', 'PAUSED');
create index billing_subscriptions_subject on billing_subscriptions (subject_type, subject_id, created_at desc);
create table billing_payments (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references billing_subscriptions on delete cascade,
  provider_ref text not null unique,              -- id del cobro (authorized_payment) en Mercado Pago
  amount numeric(14,2), status text not null, paid_at timestamptz, detail jsonb, created_at timestamptz not null default now());
create index billing_payments_sub on billing_payments (subscription_id, created_at desc);
alter table billing_subscriptions enable row level security;
alter table billing_payments enable row level security;

-- Quién puede ver y contratar el plan de cada sujeto.
create function private.billing_can(p_type text, p_id uuid, p_manage boolean default false) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_platform_admin() or case p_type
    when 'ORG' then case when p_manage then public.has_perm(p_id, 'accounting', 'approve')
                         else exists (select 1 from public.memberships where organization_id = p_id and user_id = auth.uid()) end
    when 'ACCOUNTANT' then p_id = auth.uid()
    when 'FIRM' then p_id = private.my_firm() and (not p_manage or private.my_firm_role() = 'OWNER')
    else false end $$;
create policy billing_subscriptions_read on billing_subscriptions for select to authenticated using (private.billing_can(subject_type, subject_id));
create policy billing_payments_read on billing_payments for select to authenticated
  using (exists (select 1 from public.billing_subscriptions s where s.id = subscription_id and private.billing_can(s.subject_type, s.subject_id)));

-- Plan vigente: la suscripción activa (con 3 días de gracia si se atrasó el cobro) o, si no hay, el plan gratuito.
create function private.plan_of(p_type text, p_id uuid) returns public.billing_plans language sql stable security definer set search_path = '' as $$
  select p.* from public.billing_plans p where p.code = coalesce(
    (select s.plan_code from public.billing_subscriptions s
      where s.subject_type = p_type and s.subject_id = p_id and s.status = 'ACTIVE'
        and (s.current_period_end is null or s.current_period_end > now() - interval '3 days')
      order by s.updated_at desc limit 1),
    (select d.code from public.billing_plans d where d.audience = p_type and d.is_default limit 1)) $$;
create function private.billing_enforced() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select enforce from public.billing_settings), false) $$;

-- Uso actual contra los límites del plan.
create function private.billing_usage(p_type text, p_id uuid) returns table(used_accountants int, used_clients int, used_members int) language sql stable security definer set search_path = '' as $$
  select
    case when p_type = 'ORG' then (select count(*)::int from public.accountant_links where organization_id = p_id and status in ('INVITED', 'ACTIVE')) end,
    case when p_type = 'ACCOUNTANT' then (select count(*)::int from public.accountant_links where accountant_user_id = p_id and firm_id is null and status = 'ACTIVE')
         when p_type = 'FIRM' then (select count(*)::int from public.accountant_links where firm_id = p_id and status = 'ACTIVE') end,
    case when p_type = 'FIRM' then (select count(*)::int from public.accounting_firm_members where firm_id = p_id) end $$;

-- Los planes de quien está mirando: su empresa (si la pasa), él como contador y su estudio.
create function public.my_billing(p_org uuid default null) returns table(subject_type text, subject_id uuid, subject_name text, can_manage boolean,
  plan_code text, plan_name text, price_ars numeric, max_accountants int, max_clients int, max_members int, arca_import boolean,
  used_accountants int, used_clients int, used_members int, status text, current_period_end timestamptz, provider text, subscription_id uuid, pending_url text, pending_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare t text; sid uuid; nm text; begin
  for t, sid, nm in
    select 'ORG', o.id, o.display_name from public.organizations o where p_org is not null and o.id = p_org and private.billing_can('ORG', o.id)
    union all select 'ACCOUNTANT', auth.uid(), coalesce((select full_name from public.accountant_profiles where user_id = auth.uid()), 'Vos')
      where exists (select 1 from public.accountant_profiles where user_id = auth.uid())
    union all select 'FIRM', f.id, f.name from public.accounting_firms f where f.id = private.my_firm()
  loop
    return query select t, sid, nm, private.billing_can(t, sid, true), p.code, p.name, p.price_ars, p.max_accountants, p.max_clients, p.max_members, p.arca_import,
      u.used_accountants, u.used_clients, u.used_members, s.status, s.current_period_end, s.provider, s.id,
      pe.checkout_url, pe.id
      from private.plan_of(t, sid) p cross join private.billing_usage(t, sid) u
      left join lateral (select * from public.billing_subscriptions x where x.subject_type = t and x.subject_id = sid and x.status in ('ACTIVE', 'PAUSED') order by x.updated_at desc limit 1) s on true
      left join lateral (select * from public.billing_subscriptions x where x.subject_type = t and x.subject_id = sid and x.status = 'PENDING' and x.checkout_url is not null
                           and x.created_at > now() - interval '2 days' order by x.created_at desc limit 1) pe on true;
  end loop; end $$;

-- Empezar a contratar: deja la suscripción en PENDING; el servidor crea el cobro en Mercado Pago y guarda su id con la clave de servicio.
create function public.billing_start(p_type text, p_id uuid, p_plan text) returns table(id uuid, price_ars numeric, reason text)
language plpgsql security definer set search_path = '' as $$
declare p public.billing_plans; sid uuid; begin
  if not private.billing_can(p_type, p_id, true) then raise exception 'FORBIDDEN: no podés cambiar ese plan'; end if;
  select * into p from public.billing_plans where code = p_plan and active;
  if p.code is null or p.audience <> p_type then raise exception 'INVALID_PLAN: ese plan no existe para este tipo de cuenta'; end if;
  if p.price_ars <= 0 then raise exception 'FREE_PLAN: ese plan es gratuito; para volver a él cancelá tu suscripción'; end if;
  if exists (select 1 from public.billing_subscriptions where subject_type = p_type and subject_id = p_id and status = 'ACTIVE' and plan_code = p_plan) then
    raise exception 'SAME_PLAN: ya tenés ese plan'; end if;
  insert into public.billing_subscriptions(subject_type, subject_id, plan_code, price_ars, payer_email)
    values (p_type, p_id, p.code, p.price_ars, private.my_email()) returning billing_subscriptions.id into sid;
  return query select sid, p.price_ars, ('Red de Inventario · ' || p.name)::text; end $$;

-- ---------------- Límites (solo con «Aplicar límites» activo) ----------------
create function private.billing_check_link() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.billing_plans; u record; begin
  if not private.billing_enforced() then return new; end if;
  if tg_op = 'INSERT' and new.status in ('INVITED', 'ACTIVE') then
    p := private.plan_of('ORG', new.organization_id); select * into u from private.billing_usage('ORG', new.organization_id);
    if p.max_accountants is not null and u.used_accountants >= p.max_accountants then
      raise exception 'PLAN_LIMIT: el plan «%» permite % contador(es). Pasate a un plan superior en Contador › Plan.', p.name, p.max_accountants; end if;
  end if;
  if new.status = 'ACTIVE' and (tg_op = 'INSERT' or old.status <> 'ACTIVE' or old.firm_id is distinct from new.firm_id) then
    if new.firm_id is not null then
      p := private.plan_of('FIRM', new.firm_id); select * into u from private.billing_usage('FIRM', new.firm_id);
    else
      p := private.plan_of('ACCOUNTANT', new.accountant_user_id); select * into u from private.billing_usage('ACCOUNTANT', new.accountant_user_id);
    end if;
    if p.max_clients is not null and u.used_clients >= p.max_clients then
      raise exception 'PLAN_LIMIT: el plan «%» permite atender % empresa(s). Pasate a un plan superior en Portal contable › Mi plan.', p.name, p.max_clients; end if;
  end if;
  return new; end $$;
create trigger accountant_links_plan before insert or update of status, firm_id on accountant_links for each row execute function private.billing_check_link();

create function private.billing_check_member() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.billing_plans; u record; begin
  if not private.billing_enforced() then return new; end if;
  p := private.plan_of('FIRM', new.firm_id); select * into u from private.billing_usage('FIRM', new.firm_id);
  if p.max_members is not null and u.used_members >= p.max_members then
    raise exception 'PLAN_LIMIT: el plan «%» permite % integrante(s) en el estudio.', p.name, p.max_members; end if;
  return new; end $$;
create trigger accounting_firm_members_plan before insert on accounting_firm_members for each row execute function private.billing_check_member();

-- ARCA: un control por importación (por sentencia), no por fila.
create function private.billing_check_arca_stmt() returns trigger language plpgsql security definer set search_path = '' as $$
declare o uuid; p public.billing_plans; begin
  if not private.billing_enforced() then return null; end if;
  for o in select distinct organization_id from new_rows loop
    p := private.plan_of('ORG', o);
    if not p.arca_import then raise exception 'PLAN_LIMIT: importar Mis Comprobantes de ARCA es parte del plan «Gestión + módulo contable».'; end if;
  end loop;
  return null; end $$;
create trigger arca_comprobantes_plan after insert on arca_comprobantes referencing new table as new_rows for each statement execute function private.billing_check_arca_stmt();

-- ---------------- Comisión del marketplace ----------------
create table marketplace_commissions (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null unique references accountant_quote_requests on delete cascade,
  organization_id uuid not null references organizations on delete cascade,
  accountant_user_id uuid not null references auth.users on delete cascade,
  base_ars numeric(14,2) not null, pct numeric(5,2) not null, amount_ars numeric(14,2) not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'INVOICED', 'PAID', 'WAIVED')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table marketplace_commissions enable row level security;
create policy marketplace_commissions_read on marketplace_commissions for select to authenticated using (accountant_user_id = auth.uid() or private.is_platform_admin());
create function private.billing_commission() returns trigger language plpgsql security definer set search_path = '' as $$
declare pct numeric := coalesce((select commission_pct from public.billing_settings), 0); begin
  if new.status = 'ACCEPTED' and old.status <> 'ACCEPTED' and coalesce(new.fee_monthly, 0) > 0 and pct > 0 then
    insert into public.marketplace_commissions(quote_id, organization_id, accountant_user_id, base_ars, pct, amount_ars)
      values (new.id, new.organization_id, new.accountant_user_id, new.fee_monthly, pct, round(new.fee_monthly * pct / 100, 2)) on conflict (quote_id) do nothing;
  end if;
  return new; end $$;
create trigger accountant_quote_requests_commission after update of status on accountant_quote_requests for each row execute function private.billing_commission();

-- Destacados primero en «Buscar contador» (plan con featured_listing): mismo resultado de 0019, otro orden.
create function public.accountant_featured(p_users uuid[]) returns table(user_id uuid) language sql stable security definer set search_path = '' as $$
  select u from unnest(p_users) u where (private.plan_of('ACCOUNTANT', u)).featured_listing
     or exists (select 1 from public.accounting_firm_members m where m.user_id = u and (private.plan_of('FIRM', m.firm_id)).featured_listing) $$;

-- ---------------- Administración de la plataforma ----------------
create function private.require_platform_admin() returns void language plpgsql stable security definer set search_path = '' as $$
begin if not private.is_platform_admin() then raise exception 'FORBIDDEN: solo para administradores de la plataforma'; end if; end $$;

create function public.admin_save_plan(p_code text, p_price numeric, p_active boolean, p_max_accountants int, p_max_clients int, p_max_members int) returns void
language plpgsql security definer set search_path = '' as $$
begin perform private.require_platform_admin();
  if p_price is null or p_price < 0 then raise exception 'INVALID_PRICE: el precio no es válido'; end if;
  update public.billing_plans set price_ars = p_price, active = p_active or is_default, max_accountants = p_max_accountants, max_clients = p_max_clients,
    max_members = p_max_members, updated_at = now() where code = p_code;
  if not found then raise exception 'NOT_FOUND: el plan no existe'; end if; end $$;

create function public.admin_save_settings(p_enforce boolean, p_pct numeric, p_trial int) returns void
language plpgsql security definer set search_path = '' as $$
begin perform private.require_platform_admin();
  update public.billing_settings set enforce = p_enforce, commission_pct = p_pct, trial_days = p_trial, updated_at = now(); end $$;

-- Asignar un plan a mano (convenios, pruebas, pagos por transferencia). p_until null = sin vencimiento.
create function public.admin_assign_plan(p_type text, p_id uuid, p_plan text, p_until date, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.billing_plans; begin perform private.require_platform_admin();
  select * into p from public.billing_plans where code = p_plan;
  if p.code is null or p.audience <> p_type then raise exception 'INVALID_PLAN: ese plan no corresponde a ese tipo de cuenta'; end if;
  if (p_type = 'ORG' and not exists (select 1 from public.organizations where id = p_id))
     or (p_type = 'ACCOUNTANT' and not exists (select 1 from public.accountant_profiles where user_id = p_id))
     or (p_type = 'FIRM' and not exists (select 1 from public.accounting_firms where id = p_id)) then raise exception 'NOT_FOUND: no existe esa cuenta'; end if;
  update public.billing_subscriptions set status = 'CANCELLED', cancelled_at = now(), updated_at = now()
    where subject_type = p_type and subject_id = p_id and status in ('ACTIVE', 'PAUSED');
  if not p.is_default then
    insert into public.billing_subscriptions(subject_type, subject_id, plan_code, status, provider, price_ars, current_period_end, note)
      values (p_type, p_id, p.code, 'ACTIVE', 'MANUAL', p.price_ars, p_until::timestamptz + interval '1 day', nullif(btrim(coalesce(p_note, '')), ''));
  end if; end $$;

create function public.admin_set_commission(p_id uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin perform private.require_platform_admin();
  update public.marketplace_commissions set status = p_status, updated_at = now() where id = p_id; end $$;

-- Cuentas a las que se les puede asignar un plan (búsqueda por nombre, CUIT o email).
create function public.admin_find_subjects(p_q text) returns table(subject_type text, subject_id uuid, name text, detail text, plan_name text, status text)
language plpgsql stable security definer set search_path = '' as $$
declare q text := '%' || lower(btrim(coalesce(p_q, ''))) || '%'; begin perform private.require_platform_admin();
  return query
  select x.t, x.id, x.nm, x.det, (private.plan_of(x.t, x.id)).name,
    (select s.status from public.billing_subscriptions s where s.subject_type = x.t and s.subject_id = x.id order by s.updated_at desc limit 1)
  from (
    select 'ORG'::text t, o.id, o.display_name::text nm, coalesce(o.tax_id, '')::text det from public.organizations o
      where lower(o.display_name) like q or coalesce(o.tax_id, '') like q
    union all select 'ACCOUNTANT', a.user_id, a.full_name, coalesce(u.email::text, '') from public.accountant_profiles a join auth.users u on u.id = a.user_id
      where lower(a.full_name) like q or lower(u.email) like q
    union all select 'FIRM', f.id, f.name, coalesce(f.tax_id, '') from public.accounting_firms f where lower(f.name) like q or coalesce(f.tax_id, '') like q
  ) x order by x.nm limit 50; end $$;

create function public.admin_subscriptions() returns table(id uuid, subject_type text, subject_id uuid, subject_name text, plan_name text, status text, provider text,
  price_ars numeric, current_period_end timestamptz, payer_email text, note text, created_at timestamptz, last_payment timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin perform private.require_platform_admin();
  return query select s.id, s.subject_type, s.subject_id,
    coalesce((select o.display_name::text from public.organizations o where s.subject_type = 'ORG' and o.id = s.subject_id),
             (select a.full_name from public.accountant_profiles a where s.subject_type = 'ACCOUNTANT' and a.user_id = s.subject_id),
             (select f.name from public.accounting_firms f where s.subject_type = 'FIRM' and f.id = s.subject_id), '—'),
    p.name, s.status, s.provider, s.price_ars, s.current_period_end, s.payer_email, s.note, s.created_at,
    (select max(paid_at) from public.billing_payments b where b.subscription_id = s.id and b.status in ('approved', 'processed'))
  from public.billing_subscriptions s join public.billing_plans p on p.code = s.plan_code
  where s.status <> 'PENDING' or s.created_at > now() - interval '7 days'
  order by (s.status = 'ACTIVE') desc, s.updated_at desc limit 300; end $$;

create function public.admin_commissions() returns table(id uuid, org_name text, accountant_name text, base_ars numeric, pct numeric, amount_ars numeric, status text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin perform private.require_platform_admin();
  return query select c.id, o.display_name::text, a.full_name, c.base_ars, c.pct, c.amount_ars, c.status, c.created_at
  from public.marketplace_commissions c join public.organizations o on o.id = c.organization_id left join public.accountant_profiles a on a.user_id = c.accountant_user_id
  order by (c.status = 'PENDING') desc, c.created_at desc limit 300; end $$;

-- Métricas para validar el negocio (sección 8 de la propuesta). Ventana: últimos p_days días.
create function public.platform_metrics(p_days int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365))); r jsonb; begin
  perform private.require_platform_admin();
  select jsonb_build_object(
    'orgs', (select count(*) from public.organizations),
    'orgs_with_accountant', (select count(distinct organization_id) from public.accountant_links where status = 'ACTIVE'),
    'accountants', (select count(*) from public.accountant_profiles),
    'accountants_listed', (select count(*) from public.accountant_profiles where public_listing),
    'firms', (select count(*) from public.accounting_firms),
    'active_accountants', (select count(distinct g.user_id) from public.accounting_access_log g where g.created_at >= since
        and exists (select 1 from public.accountant_profiles a where a.user_id = g.user_id)
        and not exists (select 1 from public.memberships m where m.organization_id = g.organization_id and m.user_id = g.user_id)),
    'reviews', (select count(*) from public.accounting_reviews where reviewed_at >= since),
    'reviews_per_active_accountant', (select round(count(*)::numeric / nullif(count(distinct reviewed_by), 0), 1) from public.accounting_reviews where reviewed_at >= since),
    'documents', (select count(*) from public.accounting_documents where created_at >= since),
    'tasks_done', (select count(*) from public.accounting_tasks where status = 'DONE' and done_at >= since),
    'quotes', (select count(*) from public.accountant_quote_requests where created_at >= since),
    'quotes_accepted', (select count(*) from public.accountant_quote_requests where status = 'ACCEPTED' and decided_at >= since),
    'orgs_paid_accounting', (select count(*) from public.billing_subscriptions s join public.billing_plans p on p.code = s.plan_code
                              where s.status = 'ACTIVE' and s.subject_type = 'ORG' and p.arca_import and not p.is_default),
    'paid_subscriptions', (select count(*) from public.billing_subscriptions where status = 'ACTIVE' and price_ars > 0),
    'mrr_ars', (select coalesce(sum(price_ars), 0) from public.billing_subscriptions where status = 'ACTIVE' and provider = 'MERCADOPAGO'),
    'commissions_pending_ars', (select coalesce(sum(amount_ars), 0) from public.marketplace_commissions where status in ('PENDING', 'INVOICED')),
    'top_accountants', (select coalesce(jsonb_agg(t), '[]') from (
        select a.full_name name, count(distinct l.organization_id) clients,
          (select count(*) from public.accounting_reviews r where r.reviewed_by = a.user_id and r.reviewed_at >= since) reviews,
          (select max(g.created_at) from public.accounting_access_log g where g.user_id = a.user_id) last_seen
        from public.accountant_profiles a left join public.accountant_links l on l.accountant_user_id = a.user_id and l.status = 'ACTIVE'
        group by a.user_id, a.full_name order by clients desc, reviews desc limit 15) t)
  ) into r;
  return r; end $$;

-- El webhook y el retorno de Mercado Pago escriben con la clave de servicio; el resto de las RPC son para usuarios con sesión.
revoke all on function public.admin_save_plan(text, numeric, boolean, int, int, int), public.admin_save_settings(boolean, numeric, int),
  public.admin_assign_plan(text, uuid, text, date, text), public.admin_set_commission(uuid, text), public.admin_find_subjects(text),
  public.admin_subscriptions(), public.admin_commissions(), public.platform_metrics(int), public.billing_start(text, uuid, text),
  public.my_billing(uuid), public.am_platform_admin(), public.accountant_featured(uuid[]) from public, anon;
grant execute on function public.admin_save_plan(text, numeric, boolean, int, int, int), public.admin_save_settings(boolean, numeric, int),
  public.admin_assign_plan(text, uuid, text, date, text), public.admin_set_commission(uuid, text), public.admin_find_subjects(text),
  public.admin_subscriptions(), public.admin_commissions(), public.platform_metrics(int), public.billing_start(text, uuid, text),
  public.my_billing(uuid), public.am_platform_admin(), public.accountant_featured(uuid[]) to authenticated;
