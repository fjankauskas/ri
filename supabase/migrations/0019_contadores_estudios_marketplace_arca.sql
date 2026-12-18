-- 0019: Contadores, segunda parte.
--   A) Estudios contables: varios contadores y asistentes comparten las empresas del estudio.
--   B) Marketplace: pedidos de presupuesto, propuesta de honorarios y calificaciones.
--   C) Importación de «Mis Comprobantes» de ARCA (recibidos y emitidos) y cruce con lo registrado.
--   D) Avisos: contadores para los globitos del menú y destinatarios de los emails.
-- Ejecutar DESPUÉS de 0018. No borra datos.

-- =====================================================================
-- A) ESTUDIOS CONTABLES
-- =====================================================================
create table accounting_firms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 120),
  tax_id text check (tax_id is null or tax_id ~ '^[0-9]{11}$'),
  created_by uuid default auth.uid(), created_at timestamptz not null default now());
-- Una persona pertenece a un solo estudio. OWNER administra · ACCOUNTANT trabaja y acepta clientes · ASSISTANT trabaja (sin información financiera).
create table accounting_firm_members (
  firm_id uuid not null references accounting_firms on delete cascade,
  user_id uuid not null unique references auth.users on delete cascade,
  role text not null check (role in ('OWNER', 'ACCOUNTANT', 'ASSISTANT')),
  joined_at timestamptz not null default now(),
  primary key (firm_id, user_id));
create table accounting_firm_invites (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references accounting_firms on delete cascade,
  email text not null, role text not null check (role in ('ACCOUNTANT', 'ASSISTANT')),
  invited_by uuid default auth.uid(), created_at timestamptz not null default now(), accepted_at timestamptz);
create unique index accounting_firm_invites_open on accounting_firm_invites (firm_id, lower(email)) where accepted_at is null;
alter table accountant_links add column firm_id uuid references accounting_firms on delete set null;
create index accountant_links_firm on accountant_links (firm_id) where firm_id is not null;

create function private.my_firm() returns uuid language sql stable security definer set search_path = '' as $$
  select firm_id from public.accounting_firm_members where user_id = auth.uid() $$;
create function private.my_firm_role() returns text language sql stable security definer set search_path = '' as $$
  select role from public.accounting_firm_members where user_id = auth.uid() $$;

-- Acceso del contador: vínculo propio, o vínculo de su estudio. Los asistentes no ven la información financiera.
create or replace function private.acct_can(p_org uuid, p_perm text default 'any') returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.accountant_links l
    where l.organization_id = p_org and l.status = 'ACTIVE' and (l.valid_until is null or l.valid_until >= current_date)
      and (l.accountant_user_id = auth.uid() or (l.firm_id is not null and l.firm_id = private.my_firm()))
      and not (p_perm = 'reports' and l.accountant_user_id is distinct from auth.uid() and private.my_firm_role() = 'ASSISTANT')
      and case p_perm when 'any' then true when 'invoices' then l.can_invoices when 'documents' then l.can_documents
        when 'stock' then l.can_stock when 'reports' then l.can_reports when 'tasks' then l.can_tasks else false end) $$;

-- Vínculo vigente con el que el usuario ve la empresa (primero el propio).
create function private.acct_link(p_org uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select l.id from public.accountant_links l
  where l.organization_id = p_org and l.status = 'ACTIVE' and (l.valid_until is null or l.valid_until >= current_date)
    and (l.accountant_user_id = auth.uid() or (l.firm_id is not null and l.firm_id = private.my_firm()))
  order by (l.accountant_user_id = auth.uid()) desc limit 1 $$;

alter table accounting_firms enable row level security;
alter table accounting_firm_members enable row level security;
alter table accounting_firm_invites enable row level security;
create policy accounting_firms_read on accounting_firms for select to authenticated using (id = private.my_firm());
create policy accounting_firm_members_read on accounting_firm_members for select to authenticated using (firm_id = private.my_firm());
create policy accounting_firm_invites_read on accounting_firm_invites for select to authenticated using (firm_id = private.my_firm() or lower(email) = private.my_email());
create policy accountant_links_firm_read on accountant_links for select to authenticated using (firm_id is not null and firm_id = private.my_firm());
revoke all on accounting_firms, accounting_firm_members, accounting_firm_invites from anon;
revoke insert, update, delete on accounting_firms, accounting_firm_members, accounting_firm_invites from authenticated;
grant select on accounting_firms, accounting_firm_members, accounting_firm_invites to authenticated;
grant select, insert, update, delete on accounting_firms, accounting_firm_members, accounting_firm_invites to service_role;

create function public.create_firm(p_name text, p_tax_id text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare fid uuid; t text := nullif(regexp_replace(coalesce(p_tax_id, ''), '[^0-9]', '', 'g'), ''); begin
  if not exists (select 1 from public.accountant_profiles where user_id = auth.uid()) then raise exception 'NO_PROFILE: completá primero tu perfil profesional'; end if;
  if private.my_firm() is not null then raise exception 'ALREADY_IN_FIRM: ya sos parte de un estudio'; end if;
  if coalesce(length(btrim(p_name)), 0) < 2 then raise exception 'INVALID_NAME: escribí el nombre del estudio'; end if;
  if t is not null and not public.cuit_valid(t) then raise exception 'INVALID_CUIT: el CUIT del estudio no es válido'; end if;
  insert into public.accounting_firms(name, tax_id) values (btrim(p_name), t) returning id into fid;
  insert into public.accounting_firm_members(firm_id, user_id, role) values (fid, auth.uid(), 'OWNER');
  update public.accountant_profiles set firm_name = btrim(p_name), updated_at = now() where user_id = auth.uid();
  return fid; end $$;

create function public.invite_firm_member(p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare em text := lower(btrim(coalesce(p_email, ''))); fid uuid := private.my_firm(); begin
  if fid is null or private.my_firm_role() <> 'OWNER' then raise exception 'FORBIDDEN: solo quien administra el estudio puede sumar personas'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'INVALID_EMAIL: el email no es válido'; end if;
  if p_role not in ('ACCOUNTANT', 'ASSISTANT') then raise exception 'INVALID_ROLE: elegí contador o asistente'; end if;
  if exists (select 1 from public.accounting_firm_members m join auth.users u on u.id = m.user_id where m.firm_id = fid and lower(u.email) = em) then raise exception 'ALREADY_MEMBER: esa persona ya está en el estudio'; end if;
  insert into public.accounting_firm_invites(firm_id, email, role) values (fid, em, p_role)
    on conflict (firm_id, lower(email)) where accepted_at is null do update set role = excluded.role; end $$;

create function public.my_firm_invites() returns table(id uuid, firm_id uuid, firm_name text, role text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.firm_id, f.name, i.role, i.created_at from public.accounting_firm_invites i join public.accounting_firms f on f.id = i.firm_id
  where i.accepted_at is null and lower(i.email) = private.my_email() $$;

create function public.respond_firm_invite(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.accounting_firm_invites; begin
  select * into i from public.accounting_firm_invites where id = p_id and accepted_at is null and lower(email) = private.my_email();
  if i.id is null then raise exception 'NOT_FOUND: la invitación no existe o ya fue respondida'; end if;
  if not p_accept then delete from public.accounting_firm_invites where id = p_id; return; end if;
  if not exists (select 1 from public.accountant_profiles where user_id = auth.uid()) then raise exception 'NO_PROFILE: completá primero tu perfil profesional'; end if;
  if private.my_firm() is not null then raise exception 'ALREADY_IN_FIRM: ya sos parte de un estudio; salí de ese primero'; end if;
  insert into public.accounting_firm_members(firm_id, user_id, role) values (i.firm_id, auth.uid(), i.role);
  update public.accounting_firm_invites set accepted_at = now() where id = p_id; end $$;

create function public.list_firm_members() returns table(user_id uuid, email text, full_name text, role text, joined_at timestamptz, is_you boolean)
language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text, a.full_name, m.role, m.joined_at, m.user_id = auth.uid()
  from public.accounting_firm_members m join auth.users u on u.id = m.user_id left join public.accountant_profiles a on a.user_id = m.user_id
  where m.firm_id = private.my_firm() order by (m.role = 'OWNER') desc, m.role, 3 $$;

create function public.set_firm_member_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if private.my_firm_role() is distinct from 'OWNER' then raise exception 'FORBIDDEN: solo quien administra el estudio puede cambiar roles'; end if;
  if p_user = auth.uid() then raise exception 'SELF_CHANGE: no podés cambiar tu propio rol'; end if;
  if p_role not in ('OWNER', 'ACCOUNTANT', 'ASSISTANT') then raise exception 'INVALID_ROLE'; end if;
  update public.accounting_firm_members set role = p_role where firm_id = private.my_firm() and user_id = p_user;
  if not found then raise exception 'NOT_FOUND: esa persona no está en el estudio'; end if; end $$;

-- Quitar a alguien (administrador) o salir uno mismo. El último administrador no puede irse si quedan otros.
create function public.remove_firm_member(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare fid uuid := private.my_firm(); begin
  if fid is null then raise exception 'NOT_FOUND: no sos parte de un estudio'; end if;
  if p_user <> auth.uid() and private.my_firm_role() <> 'OWNER' then raise exception 'FORBIDDEN: solo quien administra el estudio puede quitar personas'; end if;
  if (select role from public.accounting_firm_members where firm_id = fid and user_id = p_user) = 'OWNER'
     and (select count(*) from public.accounting_firm_members where firm_id = fid and role = 'OWNER') = 1
     and (select count(*) from public.accounting_firm_members where firm_id = fid) > 1 then
    raise exception 'LAST_OWNER: pasale la administración a otra persona antes de irte'; end if;
  delete from public.accounting_firm_members where firm_id = fid and user_id = p_user;
  if not exists (select 1 from public.accounting_firm_members where firm_id = fid) then
    update public.accountant_links set firm_id = null where firm_id = fid;   -- los vínculos quedan a nombre de quien los aceptó
    delete from public.accounting_firms where id = fid;
  end if; end $$;

-- Lista de clientes del contador: incluye las empresas de su estudio.
drop function public.acct_my_links();
create function public.acct_my_links() returns table(id uuid, organization_id uuid, org_name text, tax_id text, status text, can_invoices boolean, can_documents boolean,
  can_stock boolean, can_reports boolean, can_tasks boolean, valid_until date, expired boolean, created_at timestamptz, accepted_at timestamptz,
  open_tasks integer, overdue_tasks integer, docs_to_review integer, via_firm boolean, owner_name text)
language sql stable security definer set search_path = '' as $$
  select l.id, l.organization_id, o.display_name, coalesce(ap.cuit, o.tax_id), l.status, l.can_invoices, l.can_documents, l.can_stock, l.can_reports, l.can_tasks,
    l.valid_until, l.valid_until is not null and l.valid_until < current_date, l.created_at, l.accepted_at,
    case when l.status = 'ACTIVE' then (select count(*)::int from public.accounting_tasks t where t.organization_id = l.organization_id and t.status <> 'DONE') end,
    case when l.status = 'ACTIVE' then (select count(*)::int from public.accounting_tasks t where t.organization_id = l.organization_id and t.status <> 'DONE' and t.due_date < current_date) end,
    case when l.status = 'ACTIVE' and l.can_documents then (select count(*)::int from public.accounting_documents d where d.organization_id = l.organization_id and d.uploaded_side = 'COMPANY'
      and not exists (select 1 from public.accounting_reviews r where r.doc_kind = 'DOCUMENT' and r.doc_id = d.id)) end,
    l.accountant_user_id is distinct from auth.uid(),
    (select a.full_name from public.accountant_profiles a where a.user_id = l.accountant_user_id)
  from public.accountant_links l join public.organizations o on o.id = l.organization_id left join public.arca_profile ap on ap.organization_id = l.organization_id
  where (l.accountant_user_id = auth.uid() and l.status in ('INVITED', 'ACTIVE'))
     or (l.accountant_user_id is null and l.status = 'INVITED' and lower(l.invite_email) = private.my_email())
     or (l.firm_id is not null and l.firm_id = private.my_firm() and l.status = 'ACTIVE'
         and not exists (select 1 from public.accountant_links x where x.organization_id = l.organization_id and x.accountant_user_id = auth.uid() and x.status = 'ACTIVE'))
  order by (l.status = 'INVITED') desc, o.display_name $$;

-- Aceptar para uno mismo o para el estudio (solo administradores y contadores del estudio).
drop function public.acct_respond(uuid, boolean);
create function public.acct_respond(p_link uuid, p_accept boolean, p_for_firm boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.accountant_links; fid uuid; begin
  select * into l from public.accountant_links where id = p_link for update;
  if l.id is null or l.status <> 'INVITED' or not (l.accountant_user_id = auth.uid() or (l.accountant_user_id is null and lower(l.invite_email) = private.my_email())) then
    raise exception 'NOT_FOUND: la invitación no existe o ya fue respondida'; end if;
  if p_accept and not exists (select 1 from public.accountant_profiles where user_id = auth.uid()) then raise exception 'NO_PROFILE: completá primero tu perfil profesional'; end if;
  if p_accept and exists (select 1 from public.memberships where organization_id = l.organization_id and user_id = auth.uid()) then raise exception 'ALREADY_MEMBER: ya sos usuario de esa empresa'; end if;
  if p_accept and exists (select 1 from public.accountant_links where organization_id = l.organization_id and accountant_user_id = auth.uid() and status = 'ACTIVE' and id <> p_link) then
    raise exception 'ALREADY_LINKED: ya tenés acceso a esa empresa'; end if;
  if p_accept and p_for_firm then
    fid := private.my_firm();
    if fid is null or private.my_firm_role() not in ('OWNER', 'ACCOUNTANT') then raise exception 'FORBIDDEN: para aceptar a nombre del estudio tenés que ser administrador o contador del estudio'; end if;
  end if;
  update public.accountant_links set accountant_user_id = auth.uid(), status = case when p_accept then 'ACTIVE' else 'REJECTED' end, firm_id = fid,
    accepted_at = case when p_accept then now() end, ended_at = case when p_accept then null else now() end where id = p_link;
  perform private.acct_log(l.organization_id, case when p_accept then 'accountant.accepted' else 'accountant.rejected' end, 'link', p_link::text,
    case when fid is not null then 'Para el estudio ' || (select name from public.accounting_firms where id = fid) end); end $$;

-- Terminar el vínculo: quien lo aceptó, o quien administra el estudio.
create or replace function public.acct_leave(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.accountant_links; begin
  select * into l from public.accountant_links where id = p_link and status = 'ACTIVE'
    and (accountant_user_id = auth.uid() or (firm_id is not null and firm_id = private.my_firm() and private.my_firm_role() = 'OWNER'));
  if l.id is null then raise exception 'NOT_FOUND: no podés terminar ese vínculo'; end if;
  update public.accountant_links set status = 'REVOKED', ended_at = now(), ended_by = auth.uid() where id = p_link;
  perform private.acct_log(l.organization_id, 'accountant.left', 'link', p_link::text, null); end $$;

create or replace function public.acct_client(p_org uuid) returns table(org_id uuid, org_name text, legal_name text, tax_id text, iva_condition text, address text,
  can_invoices boolean, can_documents boolean, can_stock boolean, can_reports boolean, can_tasks boolean, valid_until date)
language plpgsql stable security definer set search_path = '' as $$
declare lid uuid := private.acct_link(p_org); begin
  if lid is null then raise exception 'FORBIDDEN: no tenés acceso vigente a esa empresa'; end if;
  return query select o.id, o.display_name, coalesce(ap.legal_name, o.legal_name), coalesce(ap.cuit, o.tax_id), ap.iva_condition, ap.address,
      l.can_invoices, l.can_documents, l.can_stock, l.can_reports and private.acct_can(p_org, 'reports'), l.can_tasks, l.valid_until
    from public.accountant_links l join public.organizations o on o.id = l.organization_id
    left join public.arca_profile ap on ap.organization_id = o.id where l.id = lid; end $$;

drop function public.list_org_accountants(uuid);
create function public.list_org_accountants(p_org uuid) returns table(id uuid, status text, email text, full_name text, firm_name text, license_number text,
  professional_registry text, phone text, verification text, can_invoices boolean, can_documents boolean, can_stock boolean, can_reports boolean, can_tasks boolean,
  valid_until date, created_at timestamptz, accepted_at timestamptz, ended_at timestamptz, accountant_user_id uuid, firm_members integer, my_rating integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_perm(p_org, 'accounting', 'view') then raise exception 'FORBIDDEN: tu rol no permite ver los contadores'; end if;
  return query select l.id, l.status, coalesce(u.email::text, l.invite_email), a.full_name, coalesce(f.name, a.firm_name), a.license_number, a.professional_registry,
      a.phone, coalesce(a.verification_status, 'UNVERIFIED'), l.can_invoices, l.can_documents, l.can_stock, l.can_reports, l.can_tasks,
      l.valid_until, l.created_at, l.accepted_at, l.ended_at, l.accountant_user_id,
      (select count(*)::int from public.accounting_firm_members m where m.firm_id = l.firm_id),
      (select r.rating from public.accountant_ratings r where r.organization_id = p_org and r.accountant_user_id = l.accountant_user_id)
    from public.accountant_links l left join auth.users u on u.id = l.accountant_user_id left join public.accountant_profiles a on a.user_id = l.accountant_user_id
    left join public.accounting_firms f on f.id = l.firm_id
    where l.organization_id = p_org
    order by (l.status in ('ACTIVE', 'INVITED')) desc, l.created_at desc; end $$;

-- =====================================================================
-- B) MARKETPLACE: presupuestos y calificaciones
-- =====================================================================
create table accountant_quote_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  accountant_user_id uuid not null references auth.users on delete cascade,
  business_type text check (business_type is null or length(business_type) <= 120),
  iva_condition text check (iva_condition is null or iva_condition in ('RI', 'MONO', 'EXENTO')),
  monthly_invoices int check (monthly_invoices is null or monthly_invoices >= 0),
  employees int check (employees is null or employees >= 0),
  message text check (message is null or length(message) <= 2000),
  status text not null default 'REQUESTED' check (status in ('REQUESTED', 'PROPOSED', 'ACCEPTED', 'DECLINED', 'CANCELLED')),
  fee_monthly numeric(14,2) check (fee_monthly is null or fee_monthly >= 0),
  proposal text check (proposal is null or length(proposal) <= 2000),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), proposed_at timestamptz, decided_at timestamptz);
create unique index accountant_quote_requests_open on accountant_quote_requests (organization_id, accountant_user_id) where status in ('REQUESTED', 'PROPOSED');
create index accountant_quote_requests_acct on accountant_quote_requests (accountant_user_id, status);

create table accountant_ratings (
  organization_id uuid not null references organizations on delete cascade,
  accountant_user_id uuid not null references auth.users on delete cascade,
  rating int not null check (rating between 1 and 5),
  comment text check (comment is null or length(comment) <= 1000),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (organization_id, accountant_user_id));
create index accountant_ratings_acct on accountant_ratings (accountant_user_id);

alter table accountant_quote_requests enable row level security;
alter table accountant_ratings enable row level security;
create policy quote_read on accountant_quote_requests for select to authenticated
  using (accountant_user_id = (select auth.uid()) or public.has_perm(organization_id, 'accounting', 'view'));
create policy ratings_read on accountant_ratings for select to authenticated
  using (accountant_user_id = (select auth.uid()) or public.has_perm(organization_id, 'accounting', 'view'));
revoke all on accountant_quote_requests, accountant_ratings from anon;
revoke insert, update, delete on accountant_quote_requests, accountant_ratings from authenticated;
grant select on accountant_quote_requests, accountant_ratings to authenticated;
grant select, insert, update, delete on accountant_quote_requests, accountant_ratings to service_role;

create function public.request_accountant_quote(p_org uuid, p_user uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare qid uuid; begin
  if not public.has_perm(p_org, 'accounting', 'approve') then raise exception 'FORBIDDEN: tu rol no permite pedir presupuestos a contadores'; end if;
  if not exists (select 1 from public.accountant_profiles where user_id = p_user and public_listing and verification_status <> 'REJECTED') then raise exception 'NOT_FOUND: ese contador no está publicado'; end if;
  if exists (select 1 from public.accountant_quote_requests where organization_id = p_org and accountant_user_id = p_user and status in ('REQUESTED', 'PROPOSED')) then
    raise exception 'ALREADY_REQUESTED: ya le pediste un presupuesto a ese contador'; end if;
  insert into public.accountant_quote_requests(organization_id, accountant_user_id, business_type, iva_condition, monthly_invoices, employees, message)
    values (p_org, p_user, nullif(btrim(coalesce(p->>'business_type', '')), ''), nullif(p->>'iva_condition', ''), nullif(p->>'monthly_invoices', '')::int,
      nullif(p->>'employees', '')::int, nullif(btrim(coalesce(p->>'message', '')), '')) returning id into qid;
  perform private.acct_log(p_org, 'quote.requested', 'quote', qid::text, (select full_name from public.accountant_profiles where user_id = p_user));
  return qid; end $$;

create function public.acct_quotes() returns table(id uuid, organization_id uuid, org_name text, address text, business_type text, iva_condition text, monthly_invoices int,
  employees int, message text, status text, fee_monthly numeric, proposal text, created_at timestamptz, proposed_at timestamptz, decided_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select q.id, q.organization_id, o.display_name, ap.address, q.business_type, q.iva_condition, q.monthly_invoices, q.employees, q.message, q.status, q.fee_monthly, q.proposal,
    q.created_at, q.proposed_at, q.decided_at
  from public.accountant_quote_requests q join public.organizations o on o.id = q.organization_id left join public.arca_profile ap on ap.organization_id = q.organization_id
  where q.accountant_user_id = auth.uid() order by (q.status = 'REQUESTED') desc, q.created_at desc limit 200 $$;

create function public.acct_answer_quote(p_id uuid, p_fee numeric, p_proposal text, p_decline boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.accountant_quote_requests; begin
  select * into q from public.accountant_quote_requests where id = p_id and accountant_user_id = auth.uid() and status in ('REQUESTED', 'PROPOSED');
  if q.id is null then raise exception 'NOT_FOUND: el pedido no existe o ya se cerró'; end if;
  if p_decline then
    update public.accountant_quote_requests set status = 'DECLINED', proposal = nullif(btrim(coalesce(p_proposal, '')), ''), decided_at = now() where id = p_id;
  else
    if p_fee is null or p_fee < 0 then raise exception 'INVALID_FEE: escribí los honorarios mensuales'; end if;
    update public.accountant_quote_requests set status = 'PROPOSED', fee_monthly = p_fee, proposal = nullif(btrim(coalesce(p_proposal, '')), ''), proposed_at = now() where id = p_id;
  end if;
  perform private.acct_log(q.organization_id, case when p_decline then 'quote.declined' else 'quote.proposed' end, 'quote', p_id::text, p_fee::text); end $$;

create function public.list_org_quotes(p_org uuid) returns table(id uuid, accountant_user_id uuid, full_name text, firm_name text, verified boolean, status text,
  fee_monthly numeric, proposal text, message text, created_at timestamptz, proposed_at timestamptz, decided_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_perm(p_org, 'accounting', 'view') then raise exception 'FORBIDDEN: tu rol no permite ver los presupuestos'; end if;
  return query select q.id, q.accountant_user_id, a.full_name, a.firm_name, a.verification_status = 'VERIFIED', q.status, q.fee_monthly, q.proposal, q.message,
      q.created_at, q.proposed_at, q.decided_at
    from public.accountant_quote_requests q left join public.accountant_profiles a on a.user_id = q.accountant_user_id
    where q.organization_id = p_org order by (q.status = 'PROPOSED') desc, q.created_at desc limit 100; end $$;

-- Aceptar la propuesta invita al contador con los permisos habituales (facturas, documentos y tareas).
create function public.decide_accountant_quote(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.accountant_quote_requests; begin
  select * into q from public.accountant_quote_requests where id = p_id;
  if q.id is null or not public.has_perm(q.organization_id, 'accounting', 'approve') then raise exception 'FORBIDDEN: tu rol no permite decidir presupuestos'; end if;
  if p_accept and q.status <> 'PROPOSED' then raise exception 'NOT_PROPOSED: el contador todavía no mandó su propuesta'; end if;
  if not p_accept and q.status not in ('REQUESTED', 'PROPOSED') then raise exception 'CLOSED: el pedido ya está cerrado'; end if;
  update public.accountant_quote_requests set status = case when p_accept then 'ACCEPTED' else 'CANCELLED' end, decided_at = now() where id = p_id;
  if p_accept and not exists (select 1 from public.accountant_links where organization_id = q.organization_id and accountant_user_id = q.accountant_user_id and status in ('INVITED', 'ACTIVE')) then
    perform public.invite_accountant(q.organization_id, null, q.accountant_user_id, '{"invoices":true,"documents":true,"tasks":true}'::jsonb, null);
  end if;
  perform private.acct_log(q.organization_id, case when p_accept then 'quote.accepted' else 'quote.cancelled' end, 'quote', p_id::text, null); end $$;

-- Calificar: solo empresas que trabajan o trabajaron con ese contador.
create function public.rate_accountant(p_org uuid, p_user uuid, p_rating int, p_comment text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_perm(p_org, 'accounting', 'approve') then raise exception 'FORBIDDEN: tu rol no permite calificar contadores'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'INVALID_RATING: elegí de 1 a 5 estrellas'; end if;
  if not exists (select 1 from public.accountant_links where organization_id = p_org and accountant_user_id = p_user and accepted_at is not null) then
    raise exception 'NOT_CLIENT: solo podés calificar a contadores que trabajaron con tu empresa'; end if;
  insert into public.accountant_ratings(organization_id, accountant_user_id, rating, comment) values (p_org, p_user, p_rating, nullif(btrim(coalesce(p_comment, '')), ''))
    on conflict (organization_id, accountant_user_id) do update set rating = excluded.rating, comment = excluded.comment, updated_at = now(), created_by = auth.uid(); end $$;

-- Búsqueda con calificación promedio y estudio.
drop function public.search_accountants(text);
create function public.search_accountants(p_q text default null) returns table(user_id uuid, full_name text, firm_name text, professional_registry text, province text, city text,
  specialties text, bio text, verified boolean, rating_avg numeric, rating_count integer, clients integer)
language sql stable security definer set search_path = '' as $$
  select a.user_id, a.full_name, coalesce(f.name, a.firm_name), a.professional_registry, a.province, a.city, a.specialties, a.bio, a.verification_status = 'VERIFIED',
    (select round(avg(r.rating), 1) from public.accountant_ratings r where r.accountant_user_id = a.user_id),
    (select count(*)::int from public.accountant_ratings r where r.accountant_user_id = a.user_id),
    (select count(*)::int from public.accountant_links l where l.status = 'ACTIVE' and (l.accountant_user_id = a.user_id or (l.firm_id is not null and l.firm_id = m.firm_id)))
  from public.accountant_profiles a left join public.accounting_firm_members m on m.user_id = a.user_id left join public.accounting_firms f on f.id = m.firm_id
  where a.public_listing and a.verification_status <> 'REJECTED' and auth.uid() is not null
    and (coalesce(btrim(p_q), '') = '' or concat_ws(' ', a.full_name, a.firm_name, f.name, a.province, a.city, a.specialties, a.professional_registry) ilike '%' || btrim(p_q) || '%')
  order by (a.verification_status = 'VERIFIED') desc, 10 desc nulls last, a.full_name limit 50 $$;

-- Opiniones públicas de un contador (sin decir qué empresa las dejó).
create function public.accountant_public_ratings(p_user uuid) returns table(rating int, comment text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.rating, r.comment, r.updated_at from public.accountant_ratings r join public.accountant_profiles a on a.user_id = r.accountant_user_id
  where r.accountant_user_id = p_user and (a.public_listing or p_user = auth.uid()) and auth.uid() is not null order by r.updated_at desc limit 50 $$;

-- =====================================================================
-- C) «MIS COMPROBANTES» DE ARCA (archivo que se baja de la web de ARCA) y cruce con lo registrado
-- =====================================================================
create table arca_comprobantes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  direction text not null check (direction in ('RECEIVED', 'ISSUED')),
  issue_date date not null, cbte_tipo int not null, pto_vta int not null, number bigint not null,
  cae text, counterpart_doc text, counterpart_name text, currency text not null default 'PES', exchange_rate numeric(14,6) not null default 1,
  net_taxed numeric(15,2) not null default 0, net_untaxed numeric(15,2) not null default 0, exempt numeric(15,2) not null default 0,
  iva numeric(15,2) not null default 0, other_taxes numeric(15,2) not null default 0, total numeric(15,2) not null,
  supplier_invoice_id uuid references supplier_invoices on delete set null,   -- cuando la empresa la registra como factura de proveedor
  imported_by uuid default auth.uid(), imported_side text not null check (imported_side in ('COMPANY', 'ACCOUNTANT')), created_at timestamptz not null default now());
create unique index arca_comprobantes_uq on arca_comprobantes (organization_id, direction, coalesce(counterpart_doc, ''), cbte_tipo, pto_vta, number);
create index arca_comprobantes_org on arca_comprobantes (organization_id, direction, issue_date desc);
alter table arca_comprobantes enable row level security;
create policy arca_comprobantes_read on arca_comprobantes for select to authenticated
  using (public.has_perm(organization_id, 'accounting', 'view') or public.has_perm(organization_id, 'purchases', 'view') or private.acct_can(organization_id, 'invoices'));
revoke all on arca_comprobantes from anon;
revoke insert, update, delete on arca_comprobantes from authenticated;
grant select on arca_comprobantes to authenticated;
grant select, insert, update, delete on arca_comprobantes to service_role;

-- Letra/clase del comprobante para facturas de proveedor.
create function private.arca_doc_type(t int) returns text language sql immutable as $$
  select case when t in (3, 8, 13, 53) then 'NC' when t in (2, 7, 12, 52) then 'ND' when t in (1, 4, 5, 63) then 'A' when t in (6, 9, 10, 64) then 'B'
              when t in (11, 15, 16) then 'C' when t in (51, 54) then 'M' else 'OTRO' end $$;

-- p_rows: [{"issue_date":"2026-11-03","cbte_tipo":1,"pto_vta":3,"number":1501,"cae":"…","counterpart_doc":"30…","counterpart_name":"…","currency":"PES",
--           "exchange_rate":1,"net_taxed":1000,"net_untaxed":0,"exempt":0,"iva":210,"other_taxes":0,"total":1210}, …]
create function public.import_arca_comprobantes(p_org uuid, p_direction text, p_rows jsonb) returns table(inserted integer, duplicates integer)
language plpgsql security definer set search_path = '' as $$
declare side text := private.acct_side(p_org, 'create', 'invoices'); r jsonb; n int := 0; d int := 0; begin
  if side is null then raise exception 'FORBIDDEN: no tenés permiso para importar comprobantes en esta empresa'; end if;
  if p_direction not in ('RECEIVED', 'ISSUED') then raise exception 'INVALID_DIRECTION'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'EMPTY: el archivo no tiene comprobantes'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'TOO_MANY: importá de a 5.000 comprobantes como máximo'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.arca_comprobantes(organization_id, direction, issue_date, cbte_tipo, pto_vta, number, cae, counterpart_doc, counterpart_name, currency, exchange_rate,
        net_taxed, net_untaxed, exempt, iva, other_taxes, total, imported_side)
      values (p_org, p_direction, (r->>'issue_date')::date, (r->>'cbte_tipo')::int, (r->>'pto_vta')::int, (r->>'number')::bigint, nullif(r->>'cae', ''),
        nullif(regexp_replace(coalesce(r->>'counterpart_doc', ''), '[^0-9]', '', 'g'), ''), nullif(btrim(coalesce(r->>'counterpart_name', '')), ''),
        coalesce(nullif(r->>'currency', ''), 'PES'), coalesce((r->>'exchange_rate')::numeric, 1),
        coalesce((r->>'net_taxed')::numeric, 0), coalesce((r->>'net_untaxed')::numeric, 0), coalesce((r->>'exempt')::numeric, 0),
        coalesce((r->>'iva')::numeric, 0), coalesce((r->>'other_taxes')::numeric, 0), (r->>'total')::numeric, side)
      on conflict do nothing;
    if found then n := n + 1; else d := d + 1; end if;
  end loop;
  perform private.acct_log(p_org, 'arca.imported', 'arca', p_direction, n::text || ' nuevos, ' || d::text || ' repetidos');
  return query select n, d; end $$;

-- ¿Ya está registrada como factura de proveedor? (mismo CUIT, punto de venta y número)
create function private.arca_match(c public.arca_comprobantes) returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(c.supplier_invoice_id, (select s.id from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    where s.organization_id = c.organization_id and sp.cuit = c.counterpart_doc and s.pto_vta = c.pto_vta and s.number = c.number limit 1)) $$;

create function public.list_arca_comprobantes(p_org uuid, p_direction text, p_from date, p_to date) returns table(id uuid, issue_date date, cbte_tipo int, pto_vta int, number bigint,
  cae text, counterpart_doc text, counterpart_name text, currency text, exchange_rate numeric, net numeric, iva numeric, total numeric, total_ars numeric, matched boolean, match_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.acct_side(p_org, 'view', 'invoices') is null and not public.has_perm(p_org, 'purchases', 'view') then raise exception 'FORBIDDEN: no tenés acceso a estos comprobantes'; end if;
  return query select c.id, c.issue_date, c.cbte_tipo, c.pto_vta, c.number, c.cae, c.counterpart_doc, c.counterpart_name, c.currency, c.exchange_rate,
      c.net_taxed + c.net_untaxed + c.exempt, c.iva, c.total, round(c.total * c.exchange_rate, 2),
      case when c.direction = 'RECEIVED' then private.arca_match(c) is not null
           else exists (select 1 from public.invoices i where i.organization_id = c.organization_id and i.environment = 'produccion' and i.cbte_tipo = c.cbte_tipo and i.pto_vta = c.pto_vta and i.cbte_nro = c.number) end,
      case when c.direction = 'RECEIVED' then private.arca_match(c) end
    from public.arca_comprobantes c
    where c.organization_id = p_org and c.direction = p_direction and c.issue_date between p_from and p_to
    order by c.issue_date desc, c.pto_vta, c.number desc limit 2000; end $$;

-- La empresa registra un comprobante recibido de ARCA como factura de proveedor (crea el proveedor por CUIT si no existe). Importes en pesos.
create function public.register_arca_received(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.arca_comprobantes; sid uuid; iid uuid; k numeric; begin
  select * into c from public.arca_comprobantes where id = p_id and direction = 'RECEIVED';
  if c.id is null then raise exception 'NOT_FOUND: el comprobante no existe'; end if;
  if not public.has_perm(c.organization_id, 'purchases', 'create') then raise exception 'FORBIDDEN: tu rol no permite registrar facturas de proveedor'; end if;
  if private.arca_match(c) is not null then raise exception 'ALREADY_REGISTERED: ese comprobante ya está registrado'; end if;
  if c.counterpart_doc is null or c.counterpart_doc !~ '^[0-9]{11}$' then raise exception 'NO_CUIT: el emisor no tiene CUIT; registralo a mano'; end if;
  select id into sid from public.suppliers where organization_id = c.organization_id and cuit = c.counterpart_doc and is_active limit 1;
  if sid is null then
    insert into public.suppliers(organization_id, name, cuit) values (c.organization_id, coalesce(c.counterpart_name, 'CUIT ' || c.counterpart_doc), c.counterpart_doc) returning id into sid;
  end if;
  k := coalesce(nullif(c.exchange_rate, 0), 1);
  insert into public.supplier_invoices(organization_id, supplier_id, doc_type, pto_vta, number, invoice_date, total_net, total_iva, total, cae, notes)
    values (c.organization_id, sid, private.arca_doc_type(c.cbte_tipo), c.pto_vta, c.number, c.issue_date, round((c.net_taxed + c.net_untaxed + c.exempt) * k, 2),
      round(c.iva * k, 2), round(c.total * k, 2), c.cae, 'Importada de Mis Comprobantes (ARCA)' || case when c.currency <> 'PES' then ' · ' || c.currency || ' a ' || c.exchange_rate::text else '' end)
    returning id into iid;
  update public.arca_comprobantes set supplier_invoice_id = iid where id = p_id;
  perform private.acct_log(c.organization_id, 'arca.registered', 'arca', p_id::text, coalesce(c.counterpart_name, '') || ' ' || c.pto_vta || '-' || c.number);
  return iid; end $$;

-- Controles: suma los cruces con ARCA a los de 0018.
create or replace function public.acct_controls(p_org uuid) returns table(kind text, ref_id uuid, ref_date date, label text, party text, amount numeric, expected numeric)
language plpgsql security definer set search_path = '' as $$
declare rmin date; rmax date; begin
  if not private.acct_can(p_org, 'invoices') then raise exception 'FORBIDDEN: no tenés permiso para ver las facturas de esta empresa'; end if;
  perform private.acct_log(p_org, 'controls.viewed', null, null, null);
  select min(issue_date), max(issue_date) into rmin, rmax from public.arca_comprobantes where organization_id = p_org and direction = 'RECEIVED';
  return query
  select 'INVOICE_NO_RECEIPT'::text, s.id, s.invoice_date, 'Factura ' || s.doc_type || ' ' || lpad(s.pto_vta::text, 5, '0') || '-' || lpad(s.number::text, 8, '0'), sp.name, s.total, null::numeric
    from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    where s.organization_id = p_org and s.doc_type not in ('NC', 'ND') and not exists (select 1 from public.supplier_invoice_receipts x where x.invoice_id = s.id)
      and not exists (select 1 from public.arca_comprobantes a where a.supplier_invoice_id = s.id)
  union all
  select 'RECEIPT_NO_INVOICE'::text, r.id, r.receipt_date, 'Recepción OC-' || lpad(po.number::text, 4, '0'), sp.name,
      (select round(sum(ri.qty * ri.unit_price), 2) from public.purchase_receipt_items ri where ri.receipt_id = r.id), null::numeric
    from public.purchase_receipts r join public.purchase_orders po on po.id = r.po_id join public.suppliers sp on sp.id = r.supplier_id
    where r.organization_id = p_org and not exists (select 1 from public.supplier_invoice_receipts x where x.receipt_id = r.id)
  union all
  select 'AMOUNT_MISMATCH'::text, s.id, s.invoice_date, 'Factura ' || s.doc_type || ' ' || lpad(s.pto_vta::text, 5, '0') || '-' || lpad(s.number::text, 8, '0'), sp.name, s.total_net, e.v
    from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    join (select x.invoice_id, round(sum(ri.qty * ri.unit_price), 2) v from public.supplier_invoice_receipts x join public.purchase_receipt_items ri on ri.receipt_id = x.receipt_id group by x.invoice_id) e
      on e.invoice_id = s.id
    where s.organization_id = p_org and abs(s.total_net - e.v) > greatest(1, 0.01 * e.v)
  union all
  select 'POSSIBLE_DUPLICATE'::text, s.id, s.invoice_date, 'Factura ' || s.doc_type || ' ' || lpad(s.pto_vta::text, 5, '0') || '-' || lpad(s.number::text, 8, '0'), sp.name, s.total, null::numeric
    from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    where s.organization_id = p_org and exists (select 1 from public.supplier_invoices d where d.organization_id = s.organization_id and d.supplier_id = s.supplier_id
      and d.id <> s.id and d.invoice_date = s.invoice_date and d.total = s.total)
  union all
  -- en ARCA y no registrada en el sistema
  select 'ARCA_NOT_REGISTERED'::text, c.id, c.issue_date, 'Comprobante ' || c.cbte_tipo || ' ' || lpad(c.pto_vta::text, 5, '0') || '-' || lpad(c.number::text, 8, '0'),
      coalesce(c.counterpart_name, c.counterpart_doc), round(c.total * c.exchange_rate, 2), null::numeric
    from public.arca_comprobantes c where c.organization_id = p_org and c.direction = 'RECEIVED' and private.arca_match(c) is null
  union all
  -- registrada en el sistema pero no figura en ARCA (solo dentro de las fechas importadas)
  select 'REGISTERED_NOT_IN_ARCA'::text, s.id, s.invoice_date, 'Factura ' || s.doc_type || ' ' || lpad(s.pto_vta::text, 5, '0') || '-' || lpad(s.number::text, 8, '0'), sp.name, s.total, null::numeric
    from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    where s.organization_id = p_org and rmin is not null and s.invoice_date between rmin and rmax
      and not exists (select 1 from public.arca_comprobantes c where c.organization_id = p_org and c.direction = 'RECEIVED'
        and (c.supplier_invoice_id = s.id or (c.counterpart_doc = sp.cuit and c.pto_vta = s.pto_vta and c.number = s.number)))
  union all
  -- emitido en ARCA por fuera del sistema
  select 'ISSUED_OUTSIDE'::text, c.id, c.issue_date, 'Comprobante ' || c.cbte_tipo || ' ' || lpad(c.pto_vta::text, 5, '0') || '-' || lpad(c.number::text, 8, '0'),
      coalesce(c.counterpart_name, c.counterpart_doc), round(c.total * c.exchange_rate, 2), null::numeric
    from public.arca_comprobantes c where c.organization_id = p_org and c.direction = 'ISSUED'
      and not exists (select 1 from public.invoices i where i.organization_id = p_org and i.environment = 'produccion' and i.cbte_tipo = c.cbte_tipo and i.pto_vta = c.pto_vta and i.cbte_nro = c.number)
  order by 1, 3 desc; end $$;

-- =====================================================================
-- D) AVISOS
-- =====================================================================
-- Globito de «Contador» para la empresa: tareas que le tocan a la empresa sin hacer + propuestas de contadores por decidir.
create function public.my_accounting_badge() returns integer
language sql stable security definer set search_path = '' as $$
  select (select count(*)::int from public.accounting_tasks t where t.assigned_side = 'COMPANY' and t.status <> 'DONE'
            and exists (select 1 from public.memberships m where m.organization_id = t.organization_id and m.user_id = auth.uid()) and public.has_perm(t.organization_id, 'accounting', 'view'))
       + (select count(*)::int from public.accountant_quote_requests q where q.status = 'PROPOSED'
            and exists (select 1 from public.memberships m where m.organization_id = q.organization_id and m.user_id = auth.uid()) and public.has_perm(q.organization_id, 'accounting', 'approve')) $$;

-- Globito del portal: invitaciones de empresas, del estudio y pedidos de presupuesto sin responder.
create function public.acct_badge() returns integer
language sql stable security definer set search_path = '' as $$
  select (select count(*)::int from public.accountant_links l where l.status = 'INVITED' and (l.accountant_user_id = auth.uid() or (l.accountant_user_id is null and lower(l.invite_email) = private.my_email())))
       + (select count(*)::int from public.accounting_firm_invites i where i.accepted_at is null and lower(i.email) = private.my_email())
       + (select count(*)::int from public.accountant_quote_requests q where q.accountant_user_id = auth.uid() and q.status = 'REQUESTED') $$;

-- Destinatarios de los emails de aviso. SOLO para el servidor (clave de servicio): no la puede llamar un usuario.
-- p_to: COMPANY (usuarios de la empresa con permiso de consulta en «Contador») · ACCOUNTANT (contadores con vínculo vigente y su estudio)
create function public.accounting_notify_emails(p_org uuid, p_to text) returns table(email text)
language sql stable security definer set search_path = '' as $$
  select distinct lower(u.email::text) from auth.users u
  where u.email is not null and (
    (p_to = 'COMPANY' and exists (select 1 from public.memberships m where m.organization_id = p_org and m.user_id = u.id
       and (coalesce(m.role_key, '') in ('admin', 'manager', 'auditor') or m.role = 'OWNER'
            or exists (select 1 from public.org_role_perms p where p.organization_id = p_org and p.role_key = m.role_key and p.module = 'accounting' and p.action = 'view' and p.allowed))
       and not exists (select 1 from public.org_role_perms p where p.organization_id = p_org and p.role_key = m.role_key and p.module = 'accounting' and p.action = 'view' and not p.allowed)))
    or (p_to = 'ACCOUNTANT' and exists (select 1 from public.accountant_links l where l.organization_id = p_org and l.status = 'ACTIVE'
       and (l.accountant_user_id = u.id or (l.firm_id is not null and exists (select 1 from public.accounting_firm_members fm where fm.firm_id = l.firm_id and fm.user_id = u.id))))))
  limit 50 $$;
create function public.user_email(p_user uuid) returns text language sql stable security definer set search_path = '' as $$ select email::text from auth.users where id = p_user $$;

-- =====================================================================
-- Permisos de ejecución
-- =====================================================================
revoke all on function private.my_firm, private.my_firm_role, private.acct_link, private.arca_doc_type, private.arca_match from public, anon, authenticated;
grant execute on function private.my_firm, private.my_firm_role, private.my_email to authenticated;   -- las usan reglas de lectura (solo devuelven datos de uno mismo)
revoke all on function public.create_firm, public.invite_firm_member, public.my_firm_invites, public.respond_firm_invite, public.list_firm_members, public.set_firm_member_role,
  public.remove_firm_member, public.acct_my_links, public.acct_respond, public.list_org_accountants, public.request_accountant_quote, public.acct_quotes, public.acct_answer_quote,
  public.list_org_quotes, public.decide_accountant_quote, public.rate_accountant, public.search_accountants, public.accountant_public_ratings, public.import_arca_comprobantes,
  public.list_arca_comprobantes, public.register_arca_received, public.my_accounting_badge, public.acct_badge, public.accounting_notify_emails, public.user_email from public, anon;
grant execute on function public.create_firm, public.invite_firm_member, public.my_firm_invites, public.respond_firm_invite, public.list_firm_members, public.set_firm_member_role,
  public.remove_firm_member, public.acct_my_links, public.acct_respond, public.list_org_accountants, public.request_accountant_quote, public.acct_quotes, public.acct_answer_quote,
  public.list_org_quotes, public.decide_accountant_quote, public.rate_accountant, public.search_accountants, public.accountant_public_ratings, public.import_arca_comprobantes,
  public.list_arca_comprobantes, public.register_arca_received, public.my_accounting_badge, public.acct_badge to authenticated;
revoke all on function public.accounting_notify_emails, public.user_email from authenticated;
grant execute on function public.accounting_notify_emails, public.user_email to service_role;
notify pgrst, 'reload schema';
