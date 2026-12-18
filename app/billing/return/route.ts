import { NextResponse, type NextRequest } from "next/server";
import { syncPreapproval } from "@/lib/billing/sync";
import { mpConfigured } from "@/lib/billing/mercadopago";

// Vuelta desde el checkout de Mercado Pago (back_url). Sincroniza en el momento, por si el webhook tarda o no está configurado.
export const dynamic = "force-dynamic";
const SAFE = /^\/(accounting|contador)(\?[\w=&%.|\-]*)?$/;
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const to = SAFE.test(url.searchParams.get("to") ?? "") ? url.searchParams.get("to")! : "/accounting?v=plan";
  const pre = url.searchParams.get("preapproval_id");
  let msg = "ok=" + encodeURIComponent("Volviste de Mercado Pago. El plan se activa apenas se confirme el pago.");
  if (pre && /^[\w-]{1,64}$/.test(pre) && mpConfigured()) {
    try {
      const r = await syncPreapproval(pre);
      if (r?.status === "ACTIVE") msg = "ok=" + encodeURIComponent("¡Listo! Tu plan ya está activo.");
    } catch { /* el webhook lo va a actualizar */ }
  }
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "") || url.origin;
  return NextResponse.redirect(new URL(`${to}${to.includes("?") ? "&" : "?"}${msg}`, base));
}
