import { cache } from "react";
import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";
// Usuario y empresa de la sesión. `cache` hace que, dentro de una misma carga de pantalla, se consulte una sola vez
// aunque lo pidan la página, la vista y los permisos. El usuario y su membresía se piden en paralelo (un viaje menos a Supabase).
export const ctx = cache(async () => {
  const sb = await supabaseServer();
  const [{ data: { user } }, { data: ms }] = await Promise.all([
    sb.auth.getUser(),
    sb.from("memberships").select("user_id, role, organizations(id, display_name)").limit(200),
  ]);
  if (!user) redirect("/login");
  // La regla de seguridad deja ver a los demás miembros de la empresa: se toma la membresía propia.
  const m = ((ms as any[] | null) ?? []).find((x) => x.user_id === user.id);
  const org = m?.organizations as { id: string; display_name: string } | undefined;
  if (!org) {
    // Sin empresa propia: si es contador, va a su portal; si no, a crear su empresa.
    const { data: ap } = await sb.from("accountant_profiles").select("user_id").eq("user_id", user.id).maybeSingle();
    redirect(ap ? "/contador" : "/onboarding");
  }
  return { sb, user, org, role: m.role as string };
});
