import { z } from "zod";
import { body, call, sha, withKey } from "@/lib/ecosystem";
const schema = z.object({ warehouseId: z.string().uuid("Elegí el depósito"), note: z.string().trim().max(200).optional(), items: z.array(z.object({ productId: z.string().uuid(), lotId: z.string().uuid().nullish(), qty: z.number().positive("La cantidad tiene que ser mayor que cero").max(1_000_000) })).min(1, "Indicá al menos un producto").max(50) });
/** Descuenta insumos. Exige Idempotency-Key: repetir el mismo pedido devuelve el mismo descuento. */
export const POST = withKey(async (key, req) => {
  const b = await body(req, schema); if (!b.ok) return b.res;
  const items = b.data.items.map((i) => ({ productId: i.productId, lotId: i.lotId ?? null, qty: i.qty }));
  return call("eco_consume", { p_key_hash: key, p_key: req.headers.get("idempotency-key") ?? "", p_request_hash: sha(JSON.stringify([b.data.warehouseId, items])), p_wh: b.data.warehouseId, p_items: items, p_note: b.data.note ?? null });
});
