import { createAdmin, hasServiceKey } from "@/lib/supabase/admin";
// Avisos por email del módulo de contadores. Son opcionales: si faltan RESEND_API_KEY o NOTIFY_FROM, no se manda nada.
// Nunca hacen fallar la acción que los dispara. Los destinatarios salen de la base con la clave de servicio (un usuario no puede listarlos).
const site = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
export const emailEnabled = () => !!process.env.RESEND_API_KEY && !!process.env.NOTIFY_FROM && hasServiceKey();
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function send(to: string[], subject: string, text: string, path: string) {
  if (!emailEnabled() || !to.length) return;
  const link = site() ? `${site()}${path}` : "";
  const html = `<p>${esc(text).replace(/\n/g, "<br>")}</p>${link ? `<p><a href="${esc(link)}">Abrir en Red de Inventario</a></p>` : ""}<p style="color:#888;font-size:12px">Aviso automático de Red de Inventario.</p>`;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.NOTIFY_FROM, to: to.slice(0, 50), subject, text: link ? `${text}\n\n${link}` : text, html }),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* el aviso es opcional */ }
}
async function emails(org: string, to: "COMPANY" | "ACCOUNTANT", exclude?: string | null): Promise<string[]> {
  const { data } = await createAdmin().rpc("accounting_notify_emails", { p_org: org, p_to: to });
  return ((data as { email: string }[] | null) ?? []).map((r) => r.email).filter((e) => e && e !== exclude?.toLowerCase());
}
/** Aviso a la otra parte de una empresa: la empresa (COMPANY) o sus contadores (ACCOUNTANT). */
export async function notifyOrg(org: string, to: "COMPANY" | "ACCOUNTANT", subject: string, text: string, me?: string | null) {
  if (!emailEnabled()) return;
  try { await send(await emails(org, to, me), subject, text, to === "COMPANY" ? "/accounting" : `/contador/${org}`); } catch { /* opcional */ }
}
/** Aviso a una persona puntual (por email, o por id de usuario). */
export async function notifyPerson(target: { email?: string | null; user?: string | null }, subject: string, text: string, path: string) {
  if (!emailEnabled()) return;
  try {
    let email = target.email ?? null;
    if (!email && target.user) { const { data } = await createAdmin().rpc("user_email", { p_user: target.user }); email = (data as string | null) ?? null; }
    if (email) await send([email], subject, text, path);
  } catch { /* opcional */ }
}
