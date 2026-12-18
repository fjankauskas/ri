import { call, fail, uuids, withKey } from "@/lib/ecosystem";
/** ?q= &warehouses=a,b &products=a,b &limit= &offset= */
export const GET = withKey(async (key, req) => {
  const u = new URL(req.url).searchParams, wh = uuids(u.get("warehouses")), ids = uuids(u.get("products")); if (wh === undefined || ids === undefined) return fail(400, "invalid", "Hay un identificador mal escrito");
  const num = (k: string, def: number) => { const n = Number(u.get(k) ?? def); return Number.isInteger(n) && n >= 0 ? n : def; };
  return call("eco_stock", { p_key_hash: key, p_q: (u.get("q") ?? "").slice(0, 80) || null, p_wh: wh, p_ids: ids, p_limit: num("limit", 50), p_offset: num("offset", 0) });
});
