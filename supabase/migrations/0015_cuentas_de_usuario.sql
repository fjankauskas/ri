-- 0015: datos de la cuenta de cada usuario (nombre, CUIL/CUIT, teléfono).
-- Ejecutar DESPUÉS de 0014. No borra datos.
-- Las cuentas nuevas se crean con CUIL/CUIT obligatorio (lo valida la app y lo guarda el trigger de abajo).
-- Las cuentas que ya existían quedan con CUIL/CUIT vacío hasta que lo completen en «Mi cuenta».

-- 1) Validación de CUIT/CUIL: 11 dígitos + dígito verificador módulo 11 (igual que lib/arca/cuit.ts).
create or replace function public.cuit_valid(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare d text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'); w int[] := array[5,4,3,2,7,6,5,4,3,2]; s int := 0; v int; begin
  if length(d) <> 11 then return false; end if;
  for i in 1..10 loop s := s + w[i] * substr(d, i, 1)::int; end loop;
  v := 11 - (s % 11); if v = 11 then v := 0; elsif v = 10 then v := 9; end if;
  return v = substr(d, 11, 1)::int; end $$;

-- 2) Perfil de usuario (uno por cuenta de auth.users).
create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users on delete cascade,
  full_name text check (full_name is null or length(btrim(full_name)) between 2 and 120),
  tax_id text unique check (tax_id is null or (tax_id ~ '^[0-9]{11}$' and public.cuit_valid(tax_id))),
  phone text check (phone is null or length(phone) <= 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_profiles enable row level security;
drop policy if exists user_profiles_read on public.user_profiles;
create policy user_profiles_read on public.user_profiles for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists user_profiles_update on public.user_profiles;
create policy user_profiles_update on public.user_profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.user_profiles from anon, authenticated;
grant select on public.user_profiles to authenticated;
grant update (full_name, tax_id, phone) on public.user_profiles to authenticated;
grant select, insert, update, delete on public.user_profiles to service_role;

create or replace function public.user_profiles_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists user_profiles_touch on public.user_profiles;
create trigger user_profiles_touch before update on public.user_profiles for each row execute function public.user_profiles_touch();

-- 3) Al crear la cuenta (signUp), el perfil se arma con los datos que manda la app en user_metadata.
--    Si el CUIL/CUIT viene vacío o es inválido (p. ej. usuario creado desde el panel de Supabase) queda en null.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t text := regexp_replace(coalesce(new.raw_user_meta_data->>'tax_id', ''), '[^0-9]', '', 'g');
        n text := nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', '')), ''); begin
  if not public.cuit_valid(t) then t := null; end if;
  if n is not null and length(n) not between 2 and 120 then n := null; end if;
  insert into public.user_profiles(user_id, full_name, tax_id) values (new.id, n, t) on conflict (user_id) do nothing;
  return new; end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Cuentas existentes: perfil vacío.
insert into public.user_profiles(user_id) select id from auth.users on conflict (user_id) do nothing;

-- 4) ¿El CUIL/CUIT ya está usado por otra cuenta? (se consulta antes de crear la cuenta, sin sesión).
create or replace function public.tax_id_available(p_tax_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.user_profiles
    where tax_id = regexp_replace(coalesce(p_tax_id, ''), '[^0-9]', '', 'g')
      and user_id is distinct from auth.uid()) $$;
revoke all on function public.tax_id_available(text) from public;
grant execute on function public.tax_id_available(text) to anon, authenticated;
