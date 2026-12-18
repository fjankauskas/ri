import { createAdmin } from "@/lib/supabase/admin";
import { cancelPreapproval, getAuthorizedPayment, getPreapproval, type Preapproval } from "./mercadopago";

// Sincroniza el estado de Mercado Pago con billing_subscriptions / billing_payments (con la clave de servicio).
// Lo usan el webhook y la vuelta desde el checkout; siempre se consulta el recurso a la API, nunca se confía en el aviso.
const STATUS: Record<Preapproval["status"], string> = { pending: "PENDING", authorized: "ACTIVE", paused: "PAUSED", cancelled: "CANCELLED" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function syncPreapproval(preapprovalId: string) {
  const pre = await getPreapproval(preapprovalId);
  const admin = createAdmin();
  const ref = pre.external_reference && UUID.test(pre.external_reference) ? pre.external_reference : null;
  const q = admin.from("billing_subscriptions").select("id, subject_type, subject_id, status, provider_ref");
  const { data: sub } = ref ? await q.eq("id", ref).maybeSingle() : await q.eq("provider_ref", pre.id).maybeSingle();
  if (!sub) return null;
  if (sub.provider_ref && sub.provider_ref !== pre.id) return null; // otra suscripción con la misma referencia: no se toca
  const status = STATUS[pre.status] ?? "PENDING";
  if (status === "ACTIVE" && sub.status !== "ACTIVE") {
    // Un solo plan vivo por cuenta: el anterior queda cancelado (y se cancela también en Mercado Pago, si era de ahí).
    const { data: old } = await admin.from("billing_subscriptions").select("id, provider, provider_ref")
      .eq("subject_type", sub.subject_type).eq("subject_id", sub.subject_id).in("status", ["ACTIVE", "PAUSED"]).neq("id", sub.id);
    for (const o of old ?? []) {
      await admin.from("billing_subscriptions").update({ status: "CANCELLED", cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", o.id);
      if (o.provider === "MERCADOPAGO" && o.provider_ref) await cancelPreapproval(o.provider_ref).catch(() => undefined);
    }
  }
  const { error } = await admin.from("billing_subscriptions").update({
    status, provider_ref: pre.id, payer_email: pre.payer_email ?? undefined,
    current_period_end: pre.next_payment_date ?? null, updated_at: new Date().toISOString(),
    ...(status === "CANCELLED" ? { cancelled_at: new Date().toISOString() } : {}),
  }).eq("id", sub.id);
  if (error) throw new Error(error.message);
  return { id: sub.id as string, status };
}

export async function syncAuthorizedPayment(paymentId: string) {
  const p = await getAuthorizedPayment(paymentId);
  const admin = createAdmin();
  const find = async () => (await admin.from("billing_subscriptions").select("id").eq("provider_ref", p.preapproval_id).maybeSingle()).data;
  let sub2 = await find();
  if (!sub2) { await syncPreapproval(p.preapproval_id).catch(() => null); sub2 = await find(); }
  if (!sub2) return null;
  const status = p.payment?.status ?? p.status;
  await admin.from("billing_payments").upsert({
    subscription_id: sub2.id, provider_ref: String(p.id), amount: p.transaction_amount ?? null, status,
    paid_at: status === "approved" || status === "processed" ? p.debit_date ?? p.date_created ?? new Date().toISOString() : null, detail: p as any,
  }, { onConflict: "provider_ref" });
  // Un cobro aprobado mueve el vencimiento (next_payment_date) y un rechazo puede pausar: se relee la suscripción.
  await syncPreapproval(p.preapproval_id).catch(() => null);
  return { id: sub2.id as string, status };
}
