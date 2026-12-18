import { NextResponse, type NextRequest } from "next/server";
import { verifyWebhook } from "@/lib/billing/mercadopago";
import { syncAuthorizedPayment, syncPreapproval } from "@/lib/billing/sync";

// Webhook de Mercado Pago (Tus integraciones › Webhooks): URL https://<tu-dominio>/api/billing/webhook,
// eventos «Planes y suscripciones» (subscription_preapproval y subscription_authorized_payment).
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  const url = new URL(req.url);
  const body = await req.json().catch(() => ({} as any));
  const type = String(body?.type ?? body?.topic ?? url.searchParams.get("type") ?? url.searchParams.get("topic") ?? "");
  const dataId = String(url.searchParams.get("data.id") ?? body?.data?.id ?? body?.id ?? "");
  if (!verifyWebhook(req.headers.get("x-signature"), req.headers.get("x-request-id"), url.searchParams.get("data.id") ?? dataId)) {
    return NextResponse.json({ ok: false, error: "firma inválida" }, { status: 401 });
  }
  if (!dataId || !/^[\w-]{1,64}$/.test(dataId)) return NextResponse.json({ ok: true, ignored: true });
  try {
    if (type === "subscription_preapproval" || type === "preapproval") await syncPreapproval(dataId);
    else if (type === "subscription_authorized_payment" || type === "authorized_payment") await syncAuthorizedPayment(dataId);
    else return NextResponse.json({ ok: true, ignored: type || true });
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    // 500 hace que Mercado Pago reintente más tarde.
    console.error("billing webhook", type, dataId, e?.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
