import { call, fail, uuids, withKey } from "@/lib/ecosystem";
/** Lo que está por debajo del mínimo y lo que vence dentro de ?days= (por defecto, 30). */
export const GET = withKey(async (key, req) => {
  const u = new URL(req.url).searchParams, wh = uuids(u.get("warehouses")), days = Number(u.get("days") ?? 30); if (wh === undefined || !Number.isInteger(days)) return fail(400, "invalid", "El pedido no es válido");
  return call("eco_alerts", { p_key_hash: key, p_days: days, p_wh: wh });
});
