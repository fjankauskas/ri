import { createHmac, timingSafeEqual } from "node:crypto";

// Cliente mínimo de la API de suscripciones de Mercado Pago («suscripciones sin plan asociado», /preapproval).
// Variables: MP_ACCESS_TOKEN (Tus integraciones › Credenciales de producción) y MP_WEBHOOK_SECRET (Webhooks › Clave secreta).
const API = process.env.MP_API_URL ?? "https://api.mercadopago.com"; // MP_API_URL solo para pruebas locales
export const mpConfigured = () => !!process.env.MP_ACCESS_TOKEN;

async function mp<T>(path: string, init?: RequestInit & { idempotency?: string }): Promise<T> {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) throw new Error("Los pagos con Mercado Pago no están configurados (falta MP_ACCESS_TOKEN).");
  const res = await fetch(`${API}${path}`, {
    ...init, cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.idempotency ? { "X-Idempotency-Key": init.idempotency } : {}), ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Mercado Pago respondió ${res.status}: ${body?.message ?? body?.error ?? "error"}`);
  return body as T;
}

export type Preapproval = {
  id: string; status: "pending" | "authorized" | "paused" | "cancelled"; external_reference?: string; init_point?: string;
  payer_email?: string; next_payment_date?: string; reason?: string;
  auto_recurring?: { transaction_amount?: number; currency_id?: string };
};
export type AuthorizedPayment = {
  id: number | string; preapproval_id: string; status: string; transaction_amount?: number; debit_date?: string; date_created?: string;
  payment?: { id?: number; status?: string; status_detail?: string };
};

/** Crea la suscripción mensual. Devuelve el link de pago (init_point) al que se manda a la persona. */
export function createPreapproval(p: { reason: string; externalReference: string; amount: number; payerEmail: string; backUrl: string; trialDays?: number }) {
  return mp<Preapproval>("/preapproval", {
    method: "POST", idempotency: p.externalReference,
    body: JSON.stringify({
      reason: p.reason.slice(0, 250), external_reference: p.externalReference, payer_email: p.payerEmail, back_url: p.backUrl, status: "pending",
      auto_recurring: {
        frequency: 1, frequency_type: "months", transaction_amount: Math.round(p.amount * 100) / 100, currency_id: "ARS",
        ...(p.trialDays ? { free_trial: { frequency: p.trialDays, frequency_type: "days" } } : {}),
      },
    }),
  });
}
export const getPreapproval = (id: string) => mp<Preapproval>(`/preapproval/${encodeURIComponent(id)}`);
export const cancelPreapproval = (id: string) => mp<Preapproval>(`/preapproval/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ status: "cancelled" }) });
export const getAuthorizedPayment = (id: string) => mp<AuthorizedPayment>(`/authorized_payments/${encodeURIComponent(id)}`);

/**
 * Valida el encabezado x-signature («ts=...,v1=...») de un webhook: HMAC-SHA256 con la clave secreta sobre
 * «id:<data.id>;request-id:<x-request-id>;ts:<ts>;». Sin MP_WEBHOOK_SECRET no se valida (igual se vuelve a consultar
 * cada recurso a la API antes de creerle, así que un aviso falso no puede activar nada).
 */
export function verifyWebhook(signature: string | null, requestId: string | null, dataId: string | null): boolean {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) return true;
  if (!signature || !dataId) return false;
  const parts = Object.fromEntries(signature.split(",").map((kv) => kv.trim().split("=", 2) as [string, string]));
  if (!parts.ts || !parts.v1) return false;
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  let manifest = `id:${id};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${parts.ts};`;
  const want = createHmac("sha256", secret).update(manifest).digest("hex");
  const a = Buffer.from(want), b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}
