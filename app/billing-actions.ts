"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { createAdmin } from "@/lib/supabase/admin";
import { cancelPreapproval, createPreapproval, mpConfigured } from "@/lib/billing/mercadopago";

// Planes: contratar con Mercado Pago, cancelar y, para administradores de la plataforma, precios, límites, planes a mano y comisiones.
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = ["ORG", "ACCOUNTANT", "FIRM"];
const back = (f: FormData, def: string) => (/^\/(accounting|contador|admin)(\?[\w=&%.|\-]*)?$/.test(s(f, "back")) ? s(f, "back") : def);
const withParam = (path: string, k: string, v: string) => `${path}${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(v)}`;
const clean = (e: any) => {
  const m = String(e?.message ?? "Error inesperado");
  return /billing_|platform_|admin_|my_billing/.test(m) && /does not exist|Could not find/.test(m) ? "Falta ejecutar la migración 0020_planes_cobro.sql en Supabase." : m.replace(/^[A-Z_]+: /, "");
};
async function run(path: string, fn: () => Promise<string | void>, ok: string) {
  let err = "", out: string | void = undefined, to: string | null = null;
  try { out = await fn(); if (out && /^https?:\/\//.test(out)) { to = out; out = undefined; } } catch (e: any) { err = clean(e); }
  revalidatePath("/", "layout");
  if (to) redirect(to);
  redirect(err ? withParam(path, "e", err) : withParam(path, "ok", out || ok));
}
const rpc = async (sb: any, fn: string, args: Record<string, unknown>) => { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };
const intOrNull = (f: FormData, k: string) => { const v = s(f, k); if (!v) return null; const n = Number(v); if (!Number.isInteger(n) || n < 0) throw new Error("Los límites tienen que ser números enteros"); return n; };
async function origin() {
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  if (site) return site;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

/** Contratar un plan pago: crea la suscripción pendiente y manda a la persona al checkout de Mercado Pago. */
export async function startPlan(f: FormData) {
  const sb = await supabaseServer();
  const path = back(f, "/accounting?v=plan");
  await run(path, async () => {
    const type = s(f, "type"), subject = s(f, "subject"), plan = s(f, "plan");
    if (!TYPES.includes(type) || !UUID.test(subject)) throw new Error("Falta un dato del formulario. Recargá la pantalla.");
    if (!mpConfigured()) throw new Error("El cobro con Mercado Pago todavía no está configurado. Escribinos y te activamos el plan a mano.");
    const [row] = (await rpc(sb, "billing_start", { p_type: type, p_id: subject, p_plan: plan })) as { id: string; price_ars: number; reason: string }[];
    const email = (await sb.auth.getUser()).data.user?.email;
    if (!email) throw new Error("Tu cuenta no tiene email");
    const { data: st } = await sb.from("billing_settings").select("trial_days").maybeSingle();
    const pre = await createPreapproval({
      trialDays: Number(st?.trial_days ?? 0) || undefined, reason: row.reason, externalReference: row.id, amount: Number(row.price_ars), payerEmail: email,
      backUrl: `${await origin()}/billing/return?to=${encodeURIComponent(path.replace(/[?&](ok|e)=[^&]*/g, ""))}`,
    });
    if (!pre.init_point) throw new Error("Mercado Pago no devolvió el link de pago");
    const { error } = await createAdmin().from("billing_subscriptions").update({ provider_ref: pre.id, checkout_url: pre.init_point, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (error) throw new Error(error.message);
    return pre.init_point;
  }, "Listo");
}

/** Cancelar: se da de baja en Mercado Pago y se vuelve al plan gratuito. */
export async function cancelPlan(f: FormData) {
  const sb = await supabaseServer();
  await run(back(f, "/accounting?v=plan"), async () => {
    const id = s(f, "id");
    if (!UUID.test(id)) throw new Error("Falta un dato del formulario. Recargá la pantalla.");
    // La fila solo se ve si la persona puede ver ese plan (RLS); para cancelar además tiene que poder administrarlo.
    const { data: sub } = await sb.from("billing_subscriptions").select("id, subject_type, subject_id, provider, provider_ref, status").eq("id", id).maybeSingle();
    if (!sub || !["ACTIVE", "PAUSED"].includes(sub.status)) throw new Error("Esa suscripción no está activa");
    const rows = (await rpc(sb, "my_billing", { p_org: sub.subject_type === "ORG" ? sub.subject_id : null })) as any[];
    if (!rows.some((r) => r.subject_type === sub.subject_type && r.subject_id === sub.subject_id && r.can_manage)) throw new Error("No podés cancelar ese plan");
    if (sub.provider === "MERCADOPAGO" && sub.provider_ref) await cancelPreapproval(sub.provider_ref);
    else if (sub.provider === "MANUAL") throw new Error("Este plan lo asignó la administración. Escribinos para darlo de baja.");
    const { error } = await createAdmin().from("billing_subscriptions").update({ status: "CANCELLED", cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(error.message);
  }, "Suscripción cancelada. Volviste al plan gratuito.");
}

// ---------------- Administración de la plataforma ----------------
export async function adminSavePlan(f: FormData) {
  const sb = await supabaseServer();
  await run("/admin?v=plans", async () => {
    const price = Number(s(f, "price").replace(",", "."));
    await rpc(sb, "admin_save_plan", { p_code: s(f, "code"), p_price: price, p_active: f.get("active") === "on",
      p_max_accountants: intOrNull(f, "max_accountants"), p_max_clients: intOrNull(f, "max_clients"), p_max_members: intOrNull(f, "max_members") });
  }, "Plan guardado. Las suscripciones ya contratadas mantienen su precio en Mercado Pago.");
}
export async function adminSaveSettings(f: FormData) {
  const sb = await supabaseServer();
  await run("/admin?v=settings", async () => {
    await rpc(sb, "admin_save_settings", { p_enforce: f.get("enforce") === "on", p_pct: Number(s(f, "pct").replace(",", ".")), p_trial: intOrNull(f, "trial") ?? 0 });
  }, "Ajustes guardados");
}
export async function adminAssignPlan(f: FormData) {
  const sb = await supabaseServer();
  await run(back(f, "/admin?v=subscriptions"), async () => {
    const [type, subject] = s(f, "subject").split(":");
    if (!TYPES.includes(type) || !UUID.test(subject ?? "")) throw new Error("Elegí la cuenta");
    const until = s(f, "until");
    if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new Error("La fecha no es válida");
    await rpc(sb, "admin_assign_plan", { p_type: type, p_id: subject, p_plan: s(f, "plan"), p_until: until || null, p_note: s(f, "note") || null });
  }, "Plan asignado");
}
export async function adminSetCommission(f: FormData) {
  const sb = await supabaseServer();
  await run("/admin?v=commissions", async () => {
    const st = s(f, "status");
    if (!["PENDING", "INVOICED", "PAID", "WAIVED"].includes(st) || !UUID.test(s(f, "id"))) throw new Error("Dato inválido");
    await rpc(sb, "admin_set_commission", { p_id: s(f, "id"), p_status: st });
  }, "Comisión actualizada");
}
