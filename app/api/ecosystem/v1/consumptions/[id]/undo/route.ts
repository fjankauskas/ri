import { z } from "zod";
import { body, call, fail, isUuid, withKey } from "@/lib/ecosystem";
/** Anula un descuento hecho por esta vía: devuelve lo mismo, a los mismos lotes. */
export const POST = withKey(async (key, req, p) => {
  if (!isUuid(p.id)) return fail(404, "not_found", "Ese descuento no existe");
  const b = await body(req, z.object({ reason: z.string().trim().max(200).optional() })); if (!b.ok) return b.res;
  return call("eco_undo", { p_key_hash: key, p_tx: p.id, p_reason: b.data.reason ?? null });
});
