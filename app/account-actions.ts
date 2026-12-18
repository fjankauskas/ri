"use server";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { isValidCuit, cleanCuit } from "@/lib/arca/cuit";
import { RESET_COOKIE } from "@/lib/auth";

const site = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function go(path: string, key: "e" | "ok", msg: string): never { redirect(`${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(msg)}`); }
const confirmUrl = (next: string) => `${site()}/auth/confirm?next=${encodeURIComponent(next)}`;

function checkNewPassword(f: FormData): string | null {
  const pw = s(f, "password"), again = s(f, "password2");
  if (pw.length < 8) return "La contraseña debe tener al menos 8 caracteres";
  if (pw !== again) return "Las contraseñas no coinciden";
  return null;
}

/** Traduce los errores más comunes de Supabase Auth. */
function authMsg(m: string): string {
  if (/rate limit|too many|security purposes/i.test(m)) return "Hiciste demasiados intentos seguidos. Esperá unos minutos y probá de nuevo.";
  if (/same.*password|different from the old/i.test(m)) return "La contraseña nueva tiene que ser distinta de la actual";
  if (/weak|pwned|leaked/i.test(m)) return "Esa contraseña es muy débil o apareció en filtraciones. Elegí otra.";
  if (/already (been )?registered|already exists/i.test(m)) return "Ya existe una cuenta con ese email";
  if (/invalid.*email|email.*invalid/i.test(m)) return "El email no es válido";
  return m;
}

// ── Crear cuenta (con CUIL/CUIT obligatorio) ────────────────────────────────
export async function signUp(f: FormData) {
  const invite = s(f, "invite");
  const back = "/login/signup" + (invite ? "?invite=" + encodeURIComponent(invite) : "");
  const name = s(f, "full_name"), taxId = cleanCuit(s(f, "tax_id")), email = s(f, "email").toLowerCase();
  if (name.length < 2) go(back, "e", "Ingresá tu nombre y apellido");
  if (!isValidCuit(taxId)) go(back, "e", "El CUIL/CUIT no es válido: son 11 dígitos y el último es el verificador");
  const pwErr = checkNewPassword(f); if (pwErr) go(back, "e", pwErr);

  const sb = await supabaseServer();
  const { data: free, error: freeErr } = await sb.rpc("tax_id_available", { p_tax_id: taxId });
  if (freeErr) go(back, "e", "No se pudo verificar el CUIL/CUIT. ¿Ejecutaste la migración 0015?");
  if (!free) go(back, "e", "Ya existe una cuenta con ese CUIL/CUIT. Si es tuya, ingresá o recuperá la contraseña.");

  const next = "/onboarding" + (invite ? "?invite=" + encodeURIComponent(invite) : "");
  const { data, error } = await sb.auth.signUp({
    email, password: s(f, "password"),
    options: { data: { full_name: name, tax_id: taxId }, emailRedirectTo: confirmUrl(next) },
  });
  if (error) go(back, "e", /database error/i.test(error.message) ? "No se pudo crear la cuenta (¿CUIL/CUIT repetido?)" : authMsg(error.message));
  if (data.session) { const { data: joined } = await sb.rpc("claim_member_invites"); if (Number(joined) > 0) redirect("/inventory"); redirect(next); }
  go("/login", "ok", "Revisá tu email para confirmar la cuenta y después ingresá");
}

// ── Olvidé mi contraseña ────────────────────────────────────────────────────
export async function requestPasswordReset(f: FormData) {
  const email = s(f, "email").toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) go("/login/forgot", "e", "Ingresá un email válido");
  const sb = await supabaseServer();
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: confirmUrl("/account/password") });
  if (error && /rate limit|security purposes/i.test(error.message)) go("/login/forgot", "e", authMsg(error.message));
  // Mismo mensaje exista o no la cuenta, para no revelar qué emails están registrados.
  go("/login", "ok", "Si el email tiene una cuenta, te enviamos un link para elegir una contraseña nueva. Abrilo en este mismo navegador.");
}

/** Contraseña nueva después de entrar con el link del email (no pide la actual). */
export async function setNewPassword(f: FormData) {
  const jar = await cookies();
  if (!jar.get(RESET_COOKIE)) go("/login/forgot", "e", "El link de recuperación venció. Pedí uno nuevo.");
  const pwErr = checkNewPassword(f); if (pwErr) go("/account/password", "e", pwErr);
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) go("/login/forgot", "e", "El link de recuperación venció. Pedí uno nuevo.");
  const { error } = await sb.auth.updateUser({ password: s(f, "password") });
  if (error) go("/account/password", "e", authMsg(error.message));
  jar.delete(RESET_COOKIE);
  go("/account", "ok", "Contraseña actualizada");
}

// ── Mi cuenta ───────────────────────────────────────────────────────────────
async function me() {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect("/login");
  return { sb, user };
}

export async function updateProfile(f: FormData) {
  const { sb, user } = await me();
  const name = s(f, "full_name"), taxId = cleanCuit(s(f, "tax_id")), phone = s(f, "phone");
  if (name.length < 2) go("/account", "e", "Ingresá tu nombre y apellido");
  if (!isValidCuit(taxId)) go("/account", "e", "El CUIL/CUIT no es válido: son 11 dígitos y el último es el verificador");
  if (phone.length > 40) go("/account", "e", "El teléfono es demasiado largo");
  const { data: free } = await sb.rpc("tax_id_available", { p_tax_id: taxId });
  if (free === false) go("/account", "e", "Ese CUIL/CUIT ya está registrado en otra cuenta");
  const { error } = await sb.from("user_profiles").update({ full_name: name, tax_id: taxId, phone: phone || null }).eq("user_id", user.id);
  if (error) go("/account", "e", error.code === "23505" ? "Ese CUIL/CUIT ya está registrado en otra cuenta" : error.message);
  await sb.auth.updateUser({ data: { full_name: name, tax_id: taxId } });
  revalidatePath("/account");
  go("/account", "ok", "Datos guardados");
}

export async function changeEmail(f: FormData) {
  const { sb, user } = await me();
  const email = s(f, "email").toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) go("/account", "e", "Ingresá un email válido");
  if (email === (user.email ?? "").toLowerCase()) go("/account", "e", "Ese ya es tu email");
  const { error } = await sb.auth.updateUser({ email }, { emailRedirectTo: confirmUrl("/account") });
  if (error) go("/account", "e", authMsg(error.message));
  go("/account", "ok", `Te enviamos un link de confirmación a ${email} (y puede que también a tu email actual). El cambio se aplica al confirmarlo.`);
}

export async function changePassword(f: FormData) {
  const { sb, user } = await me();
  const pwErr = checkNewPassword(f); if (pwErr) go("/account", "e", pwErr);
  // Pedimos la contraseña actual para que nadie la cambie con una sesión abierta ajena.
  const { error: authErr } = await sb.auth.signInWithPassword({ email: user.email ?? "", password: s(f, "current") });
  if (authErr) go("/account", "e", "La contraseña actual no es correcta");
  const { error } = await sb.auth.updateUser({ password: s(f, "password") });
  if (error) go("/account", "e", authMsg(error.message));
  go("/account", "ok", "Contraseña actualizada");
}
