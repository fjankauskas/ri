-- 0018: Contadores. Una empresa vincula a uno o varios contadores (sin compartir contraseñas ni crear usuarios duplicados),
-- con permisos propios para cada empresa, revocables en cualquier momento. El contador trabaja con todas sus empresas
-- desde una sola cuenta (portal /contador): facturas emitidas y recibidas, resumen de IVA, controles de compras,
-- documentación compartida, stock valorizado, tareas y vencimientos, y mensajes. Cada consulta del contador queda registrada.
-- Ejecutar DESPUÉS de 0017. No borra datos.

-- =====================================================================
-- A) Módulo nuevo en la matriz de permisos de la empresa: «accounting» (Contador y documentación)
--    consultar = ver contadores, documentos, tareas, mensajes y registro · crear = subir documentos, crear tareas, escribir
--    editar = actualizar tareas · eliminar = borrar documentos propios · autorizar = vincular, cambiar permisos y revocar contadores
-- =====================================================================
alter table org_role_perms drop constraint if exists org_role_perms_module_check;
alter table org_role_perms add constraint org_role_perms_module_check
  check (module in ('inventory', 'sales', 'invoicing', 'purchases', 'network', 'gs1', 'reports', 'users', 'accounting'));

create or replace function public.default_perm(rk text, m text, a text) returns boolean
language sql immutable as $$
  select case rk when 'owner' then true
    when 'admin' then (m || ':' || a) = any (array['inventory:view', 'inventory:create', 'inventory:edit', 'inventory:delete', 'inventory:approve', 'sales:view', 'sales:create', 'sales:edit', 'sales:delete', 'sales:approve', 'invoicing:view', 'invoicing:create', 'invoicing:edit', 'invoicing:delete', 'invoicing:approve', 'purchases:view', 'purchases:create', 'purchases:edit', 'purchases:delete', 'purchases:approve', 'network:view', 'network:create', 'network:edit', 'network:delete', 'network:approve', 'gs1:view', 'gs1:create', 'gs1:edit', 'gs1:delete', 'gs1:approve', 'reports:view', 'reports:create', 'reports:edit', 'reports:delete', 'reports:approve', 'users:view', 'users:create', 'users:edit', 'users:delete', 'users:approve', 'accounting:view', 'accounting:create', 'accounting:edit', 'accounting:delete', 'accounting:approve'])
    when 'manager' then (m || ':' || a) = any (array['inventory:view', 'inventory:create', 'inventory:edit', 'inventory:delete', 'inventory:approve', 'sales:view', 'sales:create', 'sales:edit', 'invoicing:view', 'invoicing:create', 'purchases:view', 'purchases:create', 'purchases:edit', 'purchases:approve', 'network:view', 'network:create', 'network:edit', 'network:approve', 'gs1:view', 'gs1:create', 'gs1:edit', 'reports:view', 'accounting:view', 'accounting:create', 'accounting:edit'])
    when 'worker' then (m || ':' || a) = any (array['inventory:view', 'inventory:create', 'inventory:edit', 'sales:view', 'sales:create', 'invoicing:view', 'purchases:view', 'purchases:create', 'network:view', 'gs1:view'])
    when 'auditor' then (m || ':' || a) = any (array['inventory:view', 'sales:view', 'invoicing:view', 'purchases:view', 'network:view', 'gs1:view', 'reports:view', 'users:view', 'accounting:view'])
    else false end $$;

-- =====================================================================
-- B) Tablas
-- =====================================================================
-- Perfil profesional (una cuenta = un contador). La matrícula la verifica el equipo de la plataforma a mano:
--   update public.accountant_profiles set verification_status = 'VERIFIED' where user_id = '…';
create table accountant_profiles (
  user_id uuid primary key references auth.users on delete cascade,
  full_name text not null check (length(btrim(full_name)) between 2 and 120),
  firm_name text check (firm_name is null or length(firm_name) <= 120),                 -- estudio contable
  license_number text check (license_number is null or length(license_number) <= 40),   -- matrícula
  professional_registry text check (professional_registry is null or length(professional_registry) <= 80), -- consejo (p. ej. CPCE Córdoba)
  province text, city text, specialties text, bio text check (bio is null or length(bio) <= 1000),
  phone text check (phone is null or length(phone) <= 40), contact_email text,
  public_listing boolean not null default false,                                        -- aparece en «Buscar contador»
  verification_status text not null default 'UNVERIFIED' check (verification_status in ('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());

-- Vínculo empresa ↔ contador, con permisos independientes por empresa.
create table accountant_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  accountant_user_id uuid references auth.users on delete cascade,   -- vacío mientras la invitación espera a alguien sin cuenta
  invite_email text,
  status text not null default 'INVITED' check (status in ('INVITED', 'ACTIVE', 'REVOKED', 'REJECTED')),
  can_invoices boolean not null default true,    -- facturas emitidas y recibidas, resumen de IVA y controles
  can_documents boolean not null default true,   -- ver, descargar y subir documentos
  can_stock boolean not null default false,      -- stock valorizado y movimientos
  can_reports boolean not null default false,    -- ventas, costos y margen
  can_tasks boolean not null default true,       -- crear y actualizar tareas y vencimientos
  valid_until date,                              -- vencimiento del acceso (vacío = sin vencimiento)
  invited_by uuid default auth.uid(), created_at timestamptz not null default now(),
  accepted_at timestamptz, ended_at timestamptz, ended_by uuid,
  check (accountant_user_id is not null or invite_email is not null));
create unique index accountant_links_open_user on accountant_links (organization_id, accountant_user_id) where status in ('INVITED', 'ACTIVE') and accountant_user_id is not null;
create unique index accountant_links_open_email on accountant_links (organization_id, lower(invite_email)) where status = 'INVITED' and accountant_user_id is null;
create index accountant_links_user on accountant_links (accountant_user_id) where accountant_user_id is not null;
create index accountant_links_email on accountant_links (lower(invite_email)) where status = 'INVITED';

-- Documentación compartida (el archivo está en el bucket privado «accounting» de Supabase Storage; solo el servidor lo lee).
create table accounting_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 160),
  doc_type text not null default 'OTRO' check (doc_type in ('COMPROBANTE', 'EXTRACTO', 'IMPUESTO', 'SUELDOS', 'CONTRATO', 'BALANCE', 'OTRO')),
  period text check (period is null or period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),   -- AAAA-MM
  note text check (note is null or length(note) <= 1000),
  file_path text not null unique, file_name text not null, mime text, size_bytes bigint,
  uploaded_by uuid default auth.uid(), uploader_name text, uploaded_side text not null check (uploaded_side in ('COMPANY', 'ACCOUNTANT')),
  created_at timestamptz not null default now());
create index accounting_documents_org on accounting_documents (organization_id, created_at desc);

-- Tareas, pendientes y vencimientos (assigned_side dice quién tiene que hacerla: el estudio o la empresa).
create table accounting_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations on delete cascade,
  title text not null check (length(btrim(title)) between 2 and 160),
  detail text check (detail is null or length(detail) <= 2000),
  due_date date,
  assigned_side text not null default 'ACCOUNTANT' check (assigned_side in ('ACCOUNTANT', 'COMPANY')),
  status text not null default 'PENDING' check (status in ('PENDING', 'IN_PROGRESS', 'DONE')),
  created_by uuid default auth.uid(), creator_name text, created_side text not null check (created_side in ('COMPANY', 'ACCOUNTANT')),
  created_at timestamptz not null default now(), done_at timestamptz);
create index accounting_tasks_org on accounting_tasks (organization_id, status, due_date);

-- Mensajes entre la empresa y su(s) contador(es): una conversación por empresa.
create table accounting_messages (
  id bigint generated always as identity primary key,
  organization_id uuid not null references organizations on delete cascade,
  author_id uuid default auth.uid(), author_name text, author_side text not null check (author_side in ('COMPANY', 'ACCOUNTANT')),
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now());
create index accounting_messages_org on accounting_messages (organization_id, created_at desc);

-- Estado de revisión de cada comprobante o documento: sin fila = «Recibido».
create table accounting_reviews (
  organization_id uuid not null references organizations on delete cascade,
  doc_kind text not null check (doc_kind in ('INVOICE', 'SUPPLIER_INVOICE', 'DOCUMENT')),
  doc_id uuid not null,
  status text not null check (status in ('REVIEWED', 'OBSERVED')),
  note text check (note is null or length(note) <= 1000),
  reviewed_by uuid default auth.uid(), reviewer_name text, reviewed_at timestamptz not null default now(),
  primary key (doc_kind, doc_id));
create index accounting_reviews_org on accounting_reviews (organization_id);

-- Registro de accesos y cambios (lo ve la empresa).
create table accounting_access_log (
  id bigint generated always as identity primary key,
  organization_id uuid not null references organizations on delete cascade,
  user_id uuid default auth.uid(), user_name text,
  action text not null, resource_type text, resource_id text, detail text,
  created_at timestamptz not null default now());
create index accounting_access_log_org on accounting_access_log (organization_id, created_at desc);

-- =====================================================================
-- C) Seguridad: ayudantes
-- =====================================================================
create function private.my_email() returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid() $$;

create function private.my_name() returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select a.full_name from public.accountant_profiles a where a.user_id = auth.uid()),
                  (select p.full_name from public.user_profiles p where p.user_id = auth.uid()),
                  (select u.email::text from auth.users u where u.id = auth.uid())) $$;

-- ¿El usuario actual es un contador con acceso vigente a la empresa, y con este permiso? perm: any · invoices · documents · stock · reports · tasks
create function private.acct_can(p_org uuid, p_perm text default 'any') returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.accountant_links l
    where l.organization_id = p_org and l.accountant_user_id = auth.uid() and l.status = 'ACTIVE'
      and (l.valid_until is null or l.valid_until >= current_date)
      and case p_perm when 'any' then true when 'invoices' then l.can_invoices when 'documents' then l.can_documents
        when 'stock' then l.can_stock when 'reports' then l.can_reports when 'tasks' then l.can_tasks else false end) $$;

create function private.acct_log(p_org uuid, p_action text, p_type text default null, p_id text default null, p_detail text default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.accounting_access_log(organization_id, user_id, user_name, action, resource_type, resource_id, detail)
  values (p_org, auth.uid(), private.my_name(), p_action, p_type, p_id, p_detail) $$;

-- Lado de quien llama para una empresa: COMPANY (miembro con el permiso de accounting pedido) · ACCOUNTANT (contador con el permiso pedido) · null
create function private.acct_side(p_org uuid, p_company_action text, p_acct_perm text) returns text
language sql stable security definer set search_path = '' as $$
  select case when public.has_perm(p_org, 'accounting', p_company_action) then 'COMPANY'
              when private.acct_can(p_org, p_acct_perm) then 'ACCOUNTANT' end $$;

-- =====================================================================
-- D) Reglas de lectura (RLS). Las escrituras van solo por funciones.
-- =====================================================================
alter table accountant_profiles enable row level security;
alter table accountant_links enable row level security;
alter table accounting_documents enable row level security;
alter table accounting_tasks enable row level security;
alter table accounting_messages enable row level security;
alter table accounting_reviews enable row level security;
alter table accounting_access_log enable row level security;
create policy accountant_profiles_own on accountant_profiles for select to authenticated using (user_id = (select auth.uid()));
create policy accountant_links_read on accountant_links for select to authenticated
  using (accountant_user_id = (select auth.uid()) or public.has_perm(organization_id, 'accounting', 'view'));
create policy accounting_documents_read on accounting_documents for select to authenticated
  using (public.has_perm(organization_id, 'accounting', 'view') or private.acct_can(organization_id, 'documents'));
create policy accounting_tasks_read on accounting_tasks for select to authenticated
  using (public.has_perm(organization_id, 'accounting', 'view') or private.acct_can(organization_id, 'any'));
create policy accounting_messages_read on accounting_messages for select to authenticated
  using (public.has_perm(organization_id, 'accounting', 'view') or private.acct_can(organization_id, 'any'));
create policy accounting_reviews_read on accounting_reviews for select to authenticated
  using (public.has_perm(organization_id, 'accounting', 'view') or private.acct_can(organization_id, 'any'));
create policy accounting_access_log_read on accounting_access_log for select to authenticated
  using (public.has_perm(organization_id, 'accounting', 'view'));
revoke insert, update, delete on accountant_profiles, accountant_links, accounting_documents, accounting_tasks, accounting_messages, accounting_reviews, accounting_access_log from anon, authenticated;
revoke all on accountant_profiles, accountant_links, accounting_documents, accounting_tasks, accounting_messages, accounting_reviews, accounting_access_log from anon;
grant select on accountant_profiles, accountant_links, accounting_documents, accounting_tasks, accounting_messages, accounting_reviews, accounting_access_log to authenticated;
grant select, insert, update, delete on accountant_profiles, accountant_links, accounting_documents, accounting_tasks, accounting_messages, accounting_reviews, accounting_access_log to service_role;

-- =====================================================================
-- E) Perfil del contador y búsqueda
-- =====================================================================
create function public.save_accountant_profile(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare t text := nullif(btrim(coalesce(p->>'full_name', '')), ''); lic text := nullif(btrim(coalesce(p->>'license_number', '')), ''); old text; begin
  if auth.uid() is null then raise exception 'FORBIDDEN: iniciá sesión'; end if;
  if t is null or length(t) < 2 then raise exception 'INVALID_NAME: escribí tu nombre y apellido'; end if;
  select license_number into old from public.accountant_profiles where user_id = auth.uid();
  insert into public.accountant_profiles as a (user_id, full_name, firm_name, license_number, professional_registry, province, city, specialties, bio, phone, contact_email, public_listing,
      verification_status)
    values (auth.uid(), t, nullif(btrim(coalesce(p->>'firm_name', '')), ''), lic, nullif(btrim(coalesce(p->>'professional_registry', '')), ''),
      nullif(btrim(coalesce(p->>'province', '')), ''), nullif(btrim(coalesce(p->>'city', '')), ''), nullif(btrim(coalesce(p->>'specialties', '')), ''),
      nullif(btrim(coalesce(p->>'bio', '')), ''), nullif(btrim(coalesce(p->>'phone', '')), ''), nullif(lower(btrim(coalesce(p->>'contact_email', ''))), ''),
      coalesce((p->>'public_listing')::boolean, false), case when lic is null then 'UNVERIFIED' else 'PENDING' end)
    on conflict (user_id) do update set full_name = excluded.full_name, firm_name = excluded.firm_name, license_number = excluded.license_number,
      professional_registry = excluded.professional_registry, province = excluded.province, city = excluded.city, specialties = excluded.specialties,
      bio = excluded.bio, phone = excluded.phone, contact_email = excluded.contact_email, public_listing = excluded.public_listing, updated_at = now(),
      -- cambiar la matrícula vuelve a pedir verificación
      verification_status = case when excluded.license_number is distinct from old then (case when excluded.license_number is null then 'UNVERIFIED' else 'PENDING' end) else a.verification_status end;
end $$;

-- «Buscar contador»: solo perfiles publicados por su dueño. No devuelve emails de cuenta.
create function public.search_accountants(p_q text default null) returns table(user_id uuid, full_name text, firm_name text, professional_registry text, province text, city text,
  specialties text, bio text, verified boolean)
language sql stable security definer set search_path = '' as $$
  select a.user_id, a.full_name, a.firm_name, a.professional_registry, a.province, a.city, a.specialties, a.bio, a.verification_status = 'VERIFIED'
  from public.accountant_profiles a
  where a.public_listing and a.verification_status <> 'REJECTED' and auth.uid() is not null
    and (coalesce(btrim(p_q), '') = '' or concat_ws(' ', a.full_name, a.firm_name, a.province, a.city, a.specialties, a.professional_registry) ilike '%' || btrim(p_q) || '%')
  order by (a.verification_status = 'VERIFIED') desc, a.full_name limit 50 $$;

-- =====================================================================
-- F) Lado empresa: vincular, permisos, revocar
-- =====================================================================
-- p_perms: {"invoices":true,"documents":true,"stock":false,"reports":false,"tasks":true}
create function public.invite_accountant(p_org uuid, p_email text, p_user uuid, p_perms jsonb, p_valid_until date default null) returns text
language plpgsql security definer set search_path = '' as $$
declare em text := nullif(lower(btrim(coalesce(p_email, ''))), ''); uid uuid := p_user; lid uuid; begin
  if not public.has_perm(p_org, 'accounting', 'approve') then raise exception 'FORBIDDEN: tu rol no permite vincular contadores'; end if;
  if uid is null and em is null then raise exception 'INVALID_EMAIL: escribí el email del contador'; end if;
  if em is not null and em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'INVALID_EMAIL: el email no es válido'; end if;
  if p_valid_until is not null and p_valid_until < current_date then raise exception 'INVALID_DATE: el vencimiento ya pasó'; end if;
  if uid is null then select id into uid from auth.users where lower(email) = em; end if;
  if uid is not null and not exists (select 1 from auth.users where id = uid) then raise exception 'INVALID_USER: el contador no existe'; end if;
  if uid is not null and exists (select 1 from public.memberships where organization_id = p_org and user_id = uid) then
    raise exception 'ALREADY_MEMBER: esa persona ya es usuario de la empresa; los contadores externos se vinculan con otra cuenta'; end if;
  if exists (select 1 from public.accountant_links where organization_id = p_org and status in ('INVITED', 'ACTIVE')
             and ((uid is not null and accountant_user_id = uid) or (em is not null and lower(invite_email) = em))) then
    raise exception 'ALREADY_LINKED: ese contador ya está vinculado o invitado'; end if;
  insert into public.accountant_links(organization_id, accountant_user_id, invite_email, can_invoices, can_documents, can_stock, can_reports, can_tasks, valid_until)
    values (p_org, uid, em, coalesce((p_perms->>'invoices')::boolean, true), coalesce((p_perms->>'documents')::boolean, true), coalesce((p_perms->>'stock')::boolean, false),
      coalesce((p_perms->>'reports')::boolean, false), coalesce((p_perms->>'tasks')::boolean, true), p_valid_until)
    returning id into lid;
  perform private.acct_log(p_org, 'accountant.invited', 'link', lid::text, coalesce(em, (select email from auth.users where id = uid)));
  return case when uid is null then 'INVITED_NEW' else 'INVITED' end; end $$;

create function public.set_accountant_access(p_link uuid, p_perms jsonb, p_valid_until date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.accountant_links; begin
  select * into l from public.accountant_links where id = p_link;
  if l.id is null or not public.has_perm(l.organization_id, 'accounting', 'approve') then raise exception 'FORBIDDEN: tu rol no permite cambiar los permisos del contador'; end if;
  if l.status not in ('INVITED', 'ACTIVE') then raise exception 'ENDED: ese vínculo ya terminó; invitá de nuevo al contador'; end if;
  update public.accountant_links set can_invoices = coalesce((p_perms->>'invoices')::boolean, false), can_documents = coalesce((p_perms->>'documents')::boolean, false),
    can_stock = coalesce((p_perms->>'stock')::boolean, false), can_reports = coalesce((p_perms->>'reports')::boolean, false), can_tasks = coalesce((p_perms->>'tasks')::boolean, false),
    valid_until = p_valid_until where id = p_link;
  perform private.acct_log(l.organization_id, 'accountant.permissions_changed', 'link', p_link::text, p_perms::text); end $$;

create function public.revoke_accountant(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.accountant_links; begin
  select * into l from public.accountant_links where id = p_link;
  if l.id is null or not public.has_perm(l.organization_id, 'accounting', 'approve') then raise exception 'FORBIDDEN: tu rol no permite revocar contadores'; end if;
  if l.status not in ('INVITED', 'ACTIVE') then return; end if;
  update public.accountant_links set status = 'REVOKED', ended_at = now(), ended_by = auth.uid() where id = p_link;
  perform private.acct_log(l.organization_id, 'accountant.access_revoked', 'link', p_link::text, null); end $$;

create function public.list_org_accountants(p_org uuid) returns table(id uuid, status text, email text, full_name text, firm_name text, license_number text,
  professional_registry text, phone text, verification text, can_invoices boolean, can_documents boolean, can_stock boolean, can_reports boolean, can_tasks boolean,
  valid_until date, created_at timestamptz, accepted_at timestamptz, ended_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_perm(p_org, 'accounting', 'view') then raise exception 'FORBIDDEN: tu rol no permite ver los contadores'; end if;
  return query select l.id, l.status, coalesce(u.email::text, l.invite_email), a.full_name, a.firm_name, a.license_number, a.professional_registry,
      coalesce(a.phone, null), coalesce(a.verification_status, 'UNVERIFIED'), l.can_invoices, l.can_documents, l.can_stock, l.can_reports, l.can_tasks,
      l.valid_until, l.created_at, l.accepted_at, l.ended_at
    from public.accountant_links l left join auth.users u on u.id = l.accountant_user_id left join public.accountant_profiles a on a.user_id = l.accountant_user_id
    where l.organization_id = p_org
    order by (l.status in ('ACTIVE', 'INVITED')) desc, l.created_at desc; end $$;

-- =====================================================================
-- G) Lado contador: invitaciones y clientes
-- =====================================================================
create function public.acct_my_links() returns table(id uuid, organization_id uuid, org_name text, tax_id text, status text, can_invoices boolean, can_documents boolean,
  can_stock boolean, can_reports boolean, can_tasks boolean, valid_until date, expired boolean, created_at timestamptz, accepted_at timestamptz,
  open_tasks integer, overdue_tasks integer, docs_to_review integer)
language sql stable security definer set search_path = '' as $$
  select l.id, l.organization_id, o.display_name, coalesce(ap.cuit, o.tax_id), l.status, l.can_invoices, l.can_documents, l.can_stock, l.can_reports, l.can_tasks,
    l.valid_until, l.valid_until is not null and l.valid_until < current_date, l.created_at, l.accepted_at,
    case when l.status = 'ACTIVE' then (select count(*)::int from public.accounting_tasks t where t.organization_id = l.organization_id and t.status <> 'DONE') end,
    case when l.status = 'ACTIVE' then (select count(*)::int from public.accounting_tasks t where t.organization_id = l.organization_id and t.status <> 'DONE' and t.due_date < current_date) end,
    case when l.status = 'ACTIVE' and l.can_documents then (select count(*)::int from public.accounting_documents d where d.organization_id = l.organization_id and d.uploaded_side = 'COMPANY'
      and not exists (select 1 from public.accounting_reviews r where r.doc_kind = 'DOCUMENT' and r.doc_id = d.id)) end
  from public.accountant_links l join public.organizations o on o.id = l.organization_id left join public.arca_profile ap on ap.organization_id = l.organization_id
  where (l.accountant_user_id = auth.uid() and l.status in ('INVITED', 'ACTIVE'))
     or (l.accountant_user_id is null and l.status = 'INVITED' and lower(l.invite_email) = private.my_email())
  order by (l.status = 'INVITED') desc, o.display_name $$;

create function public.acct_respond(p_link uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.accountant_links; begin
  select * into l from public.accountant_links where id = p_link for update;
  if l.id is null or l.status <> 'INVITED' or not (l.accountant_user_id = auth.uid() or (l.accountant_user_id is null and lower(l.invite_email) = private.my_email())) then
    raise exception 'NOT_FOUND: la invitación no existe o ya fue respondida'; end if;
  if p_accept and not exists (select 1 from public.accountant_profiles where user_id = auth.uid()) then
    raise exception 'NO_PROFILE: completá primero tu perfil profesional'; end if;
  if p_accept and exists (select 1 from public.memberships where organization_id = l.organization_id and user_id = auth.uid()) then
    raise exception 'ALREADY_MEMBER: ya sos usuario de esa empresa'; end if;
  if p_accept and exists (select 1 from public.accountant_links where organization_id = l.organization_id and accountant_user_id = auth.uid() and status = 'ACTIVE' and id <> p_link) then
    raise exception 'ALREADY_LINKED: ya tenés acceso a esa empresa'; end if;
  update public.accountant_links set accountant_user_id = auth.uid(), status = case when p_accept then 'ACTIVE' else 'REJECTED' end,
    accepted_at = case when p_accept then now() end, ended_at = case when p_accept then null else now() end where id = p_link;
  perform private.acct_log(l.organization_id, case when p_accept then 'accountant.accepted' else 'accountant.rejected' end, 'link', p_link::text, null); end $$;

-- El contador también puede dejar de atender a una empresa.
create function public.acct_leave(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.accountant_links; begin
  select * into l from public.accountant_links where id = p_link and accountant_user_id = auth.uid() and status = 'ACTIVE';
  if l.id is null then raise exception 'NOT_FOUND: no tenés un vínculo activo con esa empresa'; end if;
  update public.accountant_links set status = 'REVOKED', ended_at = now(), ended_by = auth.uid() where id = p_link;
  perform private.acct_log(l.organization_id, 'accountant.left', 'link', p_link::text, null); end $$;

-- Datos de la empresa para el contador (solo con vínculo activo).
create function public.acct_client(p_org uuid) returns table(org_id uuid, org_name text, legal_name text, tax_id text, iva_condition text, address text,
  can_invoices boolean, can_documents boolean, can_stock boolean, can_reports boolean, can_tasks boolean, valid_until date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.acct_can(p_org, 'any') then raise exception 'FORBIDDEN: no tenés acceso vigente a esa empresa'; end if;
  return query select o.id, o.display_name, coalesce(ap.legal_name, o.legal_name), coalesce(ap.cuit, o.tax_id), ap.iva_condition, ap.address,
      l.can_invoices, l.can_documents, l.can_stock, l.can_reports, l.can_tasks, l.valid_until
    from public.organizations o join public.accountant_links l on l.organization_id = o.id and l.accountant_user_id = auth.uid() and l.status = 'ACTIVE'
    left join public.arca_profile ap on ap.organization_id = o.id where o.id = p_org; end $$;

-- Facturas emitidas (ARCA) y recibidas (proveedores) del período, con su estado de revisión.
create function public.acct_invoices(p_org uuid, p_from date, p_to date) returns table(dir text, id uuid, doc_date date, kind text, letter text, pto_vta int, number bigint,
  party text, party_doc text, net numeric, iva numeric, total numeric, environment text, cae text, linked boolean, review_status text, review_note text)
language plpgsql security definer set search_path = '' as $$
begin
  if not private.acct_can(p_org, 'invoices') then raise exception 'FORBIDDEN: no tenés permiso para ver las facturas de esta empresa'; end if;
  perform private.acct_log(p_org, 'invoices.viewed', 'period', p_from::text || '..' || p_to::text, null);
  return query
  select 'OUT'::text, i.id, i.cbte_fch, i.kind, i.cbte_tipo::text, i.pto_vta, i.cbte_nro, i.receptor_nombre, i.doc_nro,
      (case when i.kind = 'CREDIT_NOTE' then -1 else 1 end) * (i.imp_neto + i.imp_tot_conc + i.imp_op_ex), (case when i.kind = 'CREDIT_NOTE' then -1 else 1 end) * i.imp_iva,
      (case when i.kind = 'CREDIT_NOTE' then -1 else 1 end) * i.imp_total, i.environment, i.cae, true, r.status, r.note
    from public.invoices i left join public.accounting_reviews r on r.doc_kind = 'INVOICE' and r.doc_id = i.id
    where i.organization_id = p_org and i.cbte_fch between p_from and p_to
  union all
  select 'IN'::text, s.id, s.invoice_date, s.doc_type, s.doc_type, s.pto_vta, s.number, sp.name, sp.cuit,
      (case when s.doc_type = 'NC' then -1 else 1 end) * s.total_net, (case when s.doc_type = 'NC' then -1 else 1 end) * s.total_iva,
      (case when s.doc_type = 'NC' then -1 else 1 end) * s.total, 'produccion'::text, s.cae,
      exists (select 1 from public.supplier_invoice_receipts x where x.invoice_id = s.id), r.status, r.note
    from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    left join public.accounting_reviews r on r.doc_kind = 'SUPPLIER_INVOICE' and r.doc_id = s.id
    where s.organization_id = p_org and s.invoice_date between p_from and p_to
  order by 3 desc, 1, 7 desc; end $$;

-- Resumen de IVA por mes (ventas facturadas en producción y compras registradas).
create function public.acct_iva_summary(p_org uuid, p_from date, p_to date) returns table(month text, sales_net numeric, sales_iva numeric, sales_total numeric, sales_count integer,
  purchases_net numeric, purchases_iva numeric, purchases_total numeric, purchases_count integer)
language plpgsql security definer set search_path = '' as $$
begin
  if not private.acct_can(p_org, 'invoices') then raise exception 'FORBIDDEN: no tenés permiso para ver las facturas de esta empresa'; end if;
  perform private.acct_log(p_org, 'iva_summary.viewed', 'period', p_from::text || '..' || p_to::text, null);
  return query
  with s as (select to_char(i.cbte_fch, 'YYYY-MM') m, sum(sg * (i.imp_neto + i.imp_tot_conc + i.imp_op_ex)) n, sum(sg * i.imp_iva) v, sum(sg * i.imp_total) t, count(*) c
             from (select *, case when kind = 'CREDIT_NOTE' then -1 else 1 end sg from public.invoices) i
             where i.organization_id = p_org and i.environment = 'produccion' and i.cbte_fch between p_from and p_to group by 1),
       p as (select to_char(x.invoice_date, 'YYYY-MM') m, sum(sg * x.total_net) n, sum(sg * x.total_iva) v, sum(sg * x.total) t, count(*) c
             from (select *, case when doc_type = 'NC' then -1 else 1 end sg from public.supplier_invoices) x
             where x.organization_id = p_org and x.invoice_date between p_from and p_to group by 1)
  select coalesce(s.m, p.m), coalesce(s.n, 0), coalesce(s.v, 0), coalesce(s.t, 0), coalesce(s.c, 0)::int, coalesce(p.n, 0), coalesce(p.v, 0), coalesce(p.t, 0), coalesce(p.c, 0)::int
  from s full join p on p.m = s.m order by 1 desc; end $$;

-- Controles de compras: facturas sin mercadería, mercadería sin factura, diferencias de importe y posibles duplicados.
create function public.acct_controls(p_org uuid) returns table(kind text, ref_id uuid, ref_date date, label text, party text, amount numeric, expected numeric)
language plpgsql security definer set search_path = '' as $$
begin
  if not private.acct_can(p_org, 'invoices') then raise exception 'FORBIDDEN: no tenés permiso para ver las facturas de esta empresa'; end if;
  perform private.acct_log(p_org, 'controls.viewed', null, null, null);
  return query
  -- factura recibida sin ingreso de mercadería asociado
  select 'INVOICE_NO_RECEIPT'::text, s.id, s.invoice_date, 'Factura ' || s.doc_type || ' ' || lpad(s.pto_vta::text, 5, '0') || '-' || lpad(s.number::text, 8, '0'), sp.name, s.total, null::numeric
    from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    where s.organization_id = p_org and s.doc_type not in ('NC', 'ND') and not exists (select 1 from public.supplier_invoice_receipts x where x.invoice_id = s.id)
  union all
  -- ingreso de mercadería sin factura asociada
  select 'RECEIPT_NO_INVOICE'::text, r.id, r.receipt_date, 'Recepción OC-' || lpad(po.number::text, 4, '0'), sp.name,
      (select round(sum(ri.qty * ri.unit_price), 2) from public.purchase_receipt_items ri where ri.receipt_id = r.id), null::numeric
    from public.purchase_receipts r join public.purchase_orders po on po.id = r.po_id join public.suppliers sp on sp.id = r.supplier_id
    where r.organization_id = p_org and not exists (select 1 from public.supplier_invoice_receipts x where x.receipt_id = r.id)
  union all
  -- diferencia entre el neto facturado y lo recibido (más de 1 % y más de $1)
  select 'AMOUNT_MISMATCH'::text, s.id, s.invoice_date, 'Factura ' || s.doc_type || ' ' || lpad(s.pto_vta::text, 5, '0') || '-' || lpad(s.number::text, 8, '0'), sp.name, s.total_net, e.v
    from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    join (select x.invoice_id, round(sum(ri.qty * ri.unit_price), 2) v from public.supplier_invoice_receipts x join public.purchase_receipt_items ri on ri.receipt_id = x.receipt_id group by x.invoice_id) e
      on e.invoice_id = s.id
    where s.organization_id = p_org and abs(s.total_net - e.v) > greatest(1, 0.01 * e.v)
  union all
  -- posible duplicado: mismo proveedor, misma fecha y mismo total con otro número
  select 'POSSIBLE_DUPLICATE'::text, s.id, s.invoice_date, 'Factura ' || s.doc_type || ' ' || lpad(s.pto_vta::text, 5, '0') || '-' || lpad(s.number::text, 8, '0'), sp.name, s.total, null::numeric
    from public.supplier_invoices s join public.suppliers sp on sp.id = s.supplier_id
    where s.organization_id = p_org and exists (select 1 from public.supplier_invoices d where d.organization_id = s.organization_id and d.supplier_id = s.supplier_id
      and d.id <> s.id and d.invoice_date = s.invoice_date and d.total = s.total)
  order by 1, 3 desc; end $$;

-- Stock valorizado al costo promedio.
create function public.acct_stock(p_org uuid) returns table(product_id uuid, sku text, name text, unit text, qty numeric, avg_cost numeric, value numeric)
language plpgsql security definer set search_path = '' as $$
begin
  if not private.acct_can(p_org, 'stock') then raise exception 'FORBIDDEN: no tenés permiso para ver el stock de esta empresa'; end if;
  perform private.acct_log(p_org, 'stock.viewed', null, null, null);
  return query select p.id, p.sku, p.name, p.unit, coalesce(sum(ip.quantity), 0), p.avg_cost, round(coalesce(sum(ip.quantity), 0) * coalesce(p.avg_cost, 0), 2)
    from public.products p left join public.inventory_positions ip on ip.product_id = p.id and ip.organization_id = p_org
    where p.organization_id = p_org and p.is_active group by p.id having coalesce(sum(ip.quantity), 0) > 0 order by 7 desc, p.name; end $$;

create function public.acct_movements(p_org uuid, p_from date, p_to date) returns table(occurred_at timestamptz, event_type text, product text, unit text, lot text, qty numeric,
  from_wh text, to_wh text, note text)
language plpgsql security definer set search_path = '' as $$
begin
  if not private.acct_can(p_org, 'stock') then raise exception 'FORBIDDEN: no tenés permiso para ver el stock de esta empresa'; end if;
  perform private.acct_log(p_org, 'movements.viewed', 'period', p_from::text || '..' || p_to::text, null);
  return query select e.occurred_at, e.event_type::text, p.name, p.unit, l.lot_number, e.quantity, fw.name, tw.name, t.note
    from public.inventory_events e join public.products p on p.id = e.product_id join public.lots l on l.id = e.lot_id
    join public.inventory_transactions t on t.id = e.transaction_id
    left join public.warehouses fw on fw.id = e.from_warehouse_id left join public.warehouses tw on tw.id = e.to_warehouse_id
    where e.organization_id = p_org and e.occurred_at >= p_from::timestamptz and e.occurred_at < (p_to + 1)::timestamptz
    order by e.occurred_at desc limit 500; end $$;

-- Ventas, costo y margen por producto (neto, sin IVA).
create function public.acct_sales_report(p_org uuid, p_from date, p_to date) returns table(product_id uuid, sku text, name text, unit text, qty numeric, revenue numeric, cost numeric)
language plpgsql security definer set search_path = '' as $$
begin
  if not private.acct_can(p_org, 'reports') then raise exception 'FORBIDDEN: no tenés permiso para ver los reportes de esta empresa'; end if;
  perform private.acct_log(p_org, 'reports.viewed', 'period', p_from::text || '..' || p_to::text, null);
  return query select p.id, p.sku, p.name, p.unit, sum(si.qty), round(sum(si.qty * si.unit_price), 2), round(sum(si.qty) * coalesce(p.avg_cost, 0), 2)
    from public.sale_items si join public.sales s on s.id = si.sale_id join public.products p on p.id = si.product_id
    where si.organization_id = p_org and s.sale_date between p_from and p_to group by p.id order by 6 desc; end $$;

-- Marcar un comprobante o documento como revisado u observado (o volver a «Recibido» con p_status null).
create function public.acct_review(p_org uuid, p_kind text, p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind not in ('INVOICE', 'SUPPLIER_INVOICE', 'DOCUMENT') then raise exception 'INVALID_KIND'; end if;
  if not private.acct_can(p_org, case when p_kind = 'DOCUMENT' then 'documents' else 'invoices' end) then raise exception 'FORBIDDEN: no tenés permiso para revisar esto'; end if;
  if not (case p_kind when 'INVOICE' then exists (select 1 from public.invoices where id = p_id and organization_id = p_org)
                      when 'SUPPLIER_INVOICE' then exists (select 1 from public.supplier_invoices where id = p_id and organization_id = p_org)
                      else exists (select 1 from public.accounting_documents where id = p_id and organization_id = p_org) end) then
    raise exception 'NOT_FOUND: el comprobante no existe'; end if;
  if p_status is null then delete from public.accounting_reviews where doc_kind = p_kind and doc_id = p_id;
  elsif p_status in ('REVIEWED', 'OBSERVED') then
    if p_status = 'OBSERVED' and coalesce(btrim(p_note), '') = '' then raise exception 'NOTE_REQUIRED: escribí qué hay que corregir'; end if;
    insert into public.accounting_reviews(organization_id, doc_kind, doc_id, status, note, reviewer_name)
      values (p_org, p_kind, p_id, p_status, nullif(btrim(coalesce(p_note, '')), ''), private.my_name())
      on conflict (doc_kind, doc_id) do update set status = excluded.status, note = excluded.note, reviewed_by = auth.uid(), reviewer_name = excluded.reviewer_name, reviewed_at = now();
  else raise exception 'INVALID_STATUS'; end if;
  perform private.acct_log(p_org, 'review.' || lower(coalesce(p_status, 'cleared')), lower(p_kind), p_id::text, p_note); end $$;

-- Agenda del contador: tareas abiertas de todas sus empresas.
create function public.acct_agenda() returns table(id uuid, organization_id uuid, org_name text, title text, due_date date, assigned_side text, status text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.organization_id, o.display_name, t.title, t.due_date, t.assigned_side, t.status
  from public.accounting_tasks t join public.organizations o on o.id = t.organization_id
  where t.status <> 'DONE' and private.acct_can(t.organization_id, 'any')
  order by t.due_date nulls last, o.display_name limit 300 $$;

-- =====================================================================
-- H) Compartido: documentos, tareas, mensajes (desde la empresa o desde el contador)
-- =====================================================================
-- Registra el documento. El servidor sube el archivo a Storage justo después (y lo borra con delete_accounting_document si falla).
create function public.add_accounting_document(p_org uuid, p_title text, p_type text, p_period text, p_note text, p_file_name text, p_mime text, p_size bigint)
returns table(id uuid, file_path text)
language plpgsql security definer set search_path = '' as $$
declare side text := private.acct_side(p_org, 'create', 'documents'); did uuid := gen_random_uuid(); fp text; fname text; begin
  if side is null then raise exception 'FORBIDDEN: no tenés permiso para subir documentos a esta empresa'; end if;
  if p_size is null or p_size <= 0 then raise exception 'EMPTY_FILE: elegí un archivo'; end if;
  fname := left(regexp_replace(coalesce(nullif(btrim(p_file_name), ''), 'archivo'), '[^A-Za-z0-9._-]+', '_', 'g'), 120);
  fp := p_org::text || '/' || did::text || '/' || fname;
  insert into public.accounting_documents(id, organization_id, title, doc_type, period, note, file_path, file_name, mime, size_bytes, uploader_name, uploaded_side)
    values (did, p_org, coalesce(nullif(btrim(p_title), ''), p_file_name), coalesce(nullif(p_type, ''), 'OTRO'), nullif(btrim(coalesce(p_period, '')), ''),
      nullif(btrim(coalesce(p_note, '')), ''), fp, coalesce(nullif(btrim(p_file_name), ''), fname), p_mime, p_size, private.my_name(), side);
  perform private.acct_log(p_org, 'document.uploaded', 'document', did::text, p_title);
  return query select did, fp; end $$;

-- Para descargar: verifica el acceso, deja registro y devuelve dónde está el archivo.
create function public.open_accounting_document(p_id uuid) returns table(file_path text, file_name text, mime text)
language plpgsql security definer set search_path = '' as $$
declare d public.accounting_documents; begin
  select * into d from public.accounting_documents where id = p_id;
  if d.id is null or private.acct_side(d.organization_id, 'view', 'documents') is null then raise exception 'FORBIDDEN: no tenés acceso a ese documento'; end if;
  perform private.acct_log(d.organization_id, 'document.downloaded', 'document', p_id::text, d.title);
  return query select d.file_path, d.file_name, d.mime; end $$;

-- Borra el registro y devuelve la ruta del archivo para que el servidor lo quite de Storage.
-- La empresa borra lo que subió la empresa (permiso eliminar); el contador, lo que subió él.
create function public.delete_accounting_document(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare d public.accounting_documents; begin
  select * into d from public.accounting_documents where id = p_id;
  if d.id is null then raise exception 'NOT_FOUND: el documento no existe'; end if;
  if not ((d.uploaded_side = 'COMPANY' and public.has_perm(d.organization_id, 'accounting', 'delete'))
       or (d.uploaded_side = 'ACCOUNTANT' and d.uploaded_by = auth.uid() and private.acct_can(d.organization_id, 'documents'))
       or (d.uploaded_by = auth.uid() and d.created_at > now() - interval '10 minutes')) then
    raise exception 'FORBIDDEN: no podés borrar ese documento'; end if;
  delete from public.accounting_reviews where doc_kind = 'DOCUMENT' and doc_id = p_id;
  delete from public.accounting_documents where id = p_id;
  perform private.acct_log(d.organization_id, 'document.deleted', 'document', p_id::text, d.title);
  return d.file_path; end $$;

create function public.save_accounting_task(p_org uuid, p_id uuid, p_title text, p_detail text, p_due date, p_assigned text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare side text; tid uuid := p_id; begin
  side := private.acct_side(p_org, case when p_id is null then 'create' else 'edit' end, 'tasks');
  if side is null then raise exception 'FORBIDDEN: no tenés permiso para gestionar tareas de esta empresa'; end if;
  if p_assigned not in ('ACCOUNTANT', 'COMPANY') then raise exception 'INVALID_SIDE: elegí quién la tiene que hacer'; end if;
  if coalesce(length(btrim(p_title)), 0) < 2 then raise exception 'INVALID_TITLE: escribí la tarea'; end if;
  if p_id is null then
    insert into public.accounting_tasks(organization_id, title, detail, due_date, assigned_side, creator_name, created_side)
      values (p_org, btrim(p_title), nullif(btrim(coalesce(p_detail, '')), ''), p_due, p_assigned, private.my_name(), side) returning id into tid;
    perform private.acct_log(p_org, 'task.created', 'task', tid::text, p_title);
  else
    update public.accounting_tasks set title = btrim(p_title), detail = nullif(btrim(coalesce(p_detail, '')), ''), due_date = p_due, assigned_side = p_assigned
      where id = p_id and organization_id = p_org;
    if not found then raise exception 'NOT_FOUND: la tarea no existe'; end if;
    perform private.acct_log(p_org, 'task.updated', 'task', tid::text, p_title);
  end if;
  return tid; end $$;

-- Cambiar el estado: el contador con permiso de tareas, o la empresa (editar; o crear si la tarea le toca a la empresa).
create function public.set_accounting_task_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.accounting_tasks; begin
  select * into t from public.accounting_tasks where id = p_id;
  if t.id is null then raise exception 'NOT_FOUND: la tarea no existe'; end if;
  if p_status not in ('PENDING', 'IN_PROGRESS', 'DONE') then raise exception 'INVALID_STATUS'; end if;
  if not (private.acct_can(t.organization_id, 'tasks') or public.has_perm(t.organization_id, 'accounting', 'edit')
          or (t.assigned_side = 'COMPANY' and public.has_perm(t.organization_id, 'accounting', 'create'))) then
    raise exception 'FORBIDDEN: no tenés permiso para cambiar esta tarea'; end if;
  update public.accounting_tasks set status = p_status, done_at = case when p_status = 'DONE' then now() end where id = p_id;
  perform private.acct_log(t.organization_id, 'task.' || lower(p_status), 'task', p_id::text, t.title); end $$;

create function public.post_accounting_message(p_org uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare side text := private.acct_side(p_org, 'create', 'any'); begin
  if side is null then raise exception 'FORBIDDEN: no tenés permiso para escribir en esta conversación'; end if;
  if coalesce(length(btrim(p_body)), 0) = 0 then raise exception 'EMPTY_MESSAGE: escribí el mensaje'; end if;
  insert into public.accounting_messages(organization_id, author_name, author_side, body) values (p_org, private.my_name(), side, btrim(p_body)); end $$;

-- =====================================================================
-- I) Archivos: bucket privado «accounting» (solo si Storage está disponible; sin reglas para usuarios: lo usa el servidor con la clave de servicio)
-- =====================================================================
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') and exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public) values ('accounting', 'accounting', false) on conflict (id) do nothing;
  end if; end $$;

-- =====================================================================
-- J) Permisos de ejecución
-- =====================================================================
-- private.acct_can queda ejecutable porque la usan las reglas de lectura (igual que private.is_member); las demás solo las usan otras funciones.
revoke all on function private.my_email, private.my_name, private.acct_log, private.acct_side from public, anon, authenticated;
revoke all on function public.save_accountant_profile, public.search_accountants, public.invite_accountant, public.set_accountant_access, public.revoke_accountant,
  public.list_org_accountants, public.acct_my_links, public.acct_respond, public.acct_leave, public.acct_client, public.acct_invoices, public.acct_iva_summary,
  public.acct_controls, public.acct_stock, public.acct_movements, public.acct_sales_report, public.acct_review, public.acct_agenda, public.add_accounting_document,
  public.open_accounting_document, public.delete_accounting_document, public.save_accounting_task, public.set_accounting_task_status, public.post_accounting_message from public, anon;
grant execute on function public.save_accountant_profile, public.search_accountants, public.invite_accountant, public.set_accountant_access, public.revoke_accountant,
  public.list_org_accountants, public.acct_my_links, public.acct_respond, public.acct_leave, public.acct_client, public.acct_invoices, public.acct_iva_summary,
  public.acct_controls, public.acct_stock, public.acct_movements, public.acct_sales_report, public.acct_review, public.acct_agenda, public.add_accounting_document,
  public.open_accounting_document, public.delete_accounting_document, public.save_accounting_task, public.set_accounting_task_status, public.post_accounting_message to authenticated;
notify pgrst, 'reload schema';
