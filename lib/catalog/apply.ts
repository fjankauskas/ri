import { masterFromGs1ar, mergeMaster, suggestedName as gs1Name, unitFor, type Gs1arProduct } from "@/lib/gs1ar/normalize";
import { parseQuantity, suggestedName as offName } from "@/lib/off/normalize";
import type { OffRow } from "@/lib/off/store";
import type { Master } from "@/lib/gs1/master";
// Copia de datos de una fuente a los productos de la empresa, dejando anotada la procedencia.
const mergeSource = (cur: string | null | undefined, add: string) => (!cur ? add : cur.split("+").includes(add) ? cur : `${cur}+${add}`);
const firstBrand = (b: string | null) => (b ?? "").split(",")[0].trim() || null;

export async function createFromGs1ar(sb: any, orgId: string, gtin: string, p: Gs1arProduct): Promise<string> {
  const cand = /^[\w.-]{1,40}$/.test(p.codigoInterno) ? p.codigoInterno : gtin;
  const { data: dup } = await sb.from("products").select("id").eq("organization_id", orgId).ilike("sku", cand).limit(1);
  const { data, error } = await sb.from("products").insert({ organization_id: orgId, sku: dup?.length ? gtin : cand, name: gs1Name(p) || `Producto ${gtin}`, unit: unitFor(p), gtin, min_stock: 0, iva: "21" }).select("id").single();
  if (error) throw new Error(error.code === "23505" ? "Ya existe un producto con ese código interno o GTIN." : error.message);
  const m = masterFromGs1ar(p); await sb.from("product_gs1").upsert({ product_id: data.id, organization_id: orgId, ...m, data_source: "gs1ar", data_source_at: new Date().toISOString() });
  return data.id;
}
export async function createFromOff(sb: any, orgId: string, gtin: string, p: OffRow): Promise<string> {
  const q = parseQuantity(p.quantity);
  const { data: dup } = await sb.from("products").select("id").eq("organization_id", orgId).ilike("sku", gtin).limit(1);
  if (dup?.length) throw new Error("Ya existe un producto con ese código interno.");
  const { data, error } = await sb.from("products").insert({ organization_id: orgId, sku: gtin, name: offName(p) || `Producto ${gtin}`, unit: q?.unit ?? "u", gtin, min_stock: 0, iva: "21" }).select("id").single();
  if (error) throw new Error(error.code === "23505" ? "Ya existe un producto con ese código o GTIN." : error.message);
  await sb.from("product_gs1").upsert({ product_id: data.id, organization_id: orgId, brand: firstBrand(p.brands), ...(q ? { net_content: q.value, net_content_uom: q.uom } : {}), data_source: p.source, data_source_at: new Date().toISOString() });
  return data.id;
}
/** Completa los datos maestros con los de GS1 (solo los vacíos, salvo overwrite). Devuelve cuántos datos cambió. */
export async function fillFromGs1arProduct(sb: any, orgId: string, productId: string, p: Gs1arProduct, overwrite: boolean): Promise<number> {
  const { data: cur } = await sb.from("product_gs1").select("*").eq("product_id", productId).maybeSingle();
  const { next, changed } = mergeMaster(cur as Partial<Master> | null, masterFromGs1ar(p), overwrite);
  if (changed.length) { const { error } = await sb.from("product_gs1").upsert({ product_id: productId, organization_id: orgId, ...next, data_source: mergeSource(cur?.data_source, "gs1ar"), data_source_at: new Date().toISOString() }); if (error) throw new Error(error.message); }
  return changed.length;
}
/** Completa marca y contenido neto con los de Open Food Facts (solo si están vacíos). */
export async function fillFromOffProduct(sb: any, orgId: string, productId: string, p: OffRow): Promise<string[]> {
  const { data: cur } = await sb.from("product_gs1").select("brand, net_content, net_content_uom, data_source").eq("product_id", productId).maybeSingle();
  const q = parseQuantity(p.quantity), next: Record<string, unknown> = {}, changed: string[] = [];
  if (!cur?.brand && firstBrand(p.brands)) { next.brand = firstBrand(p.brands); changed.push("marca"); }
  if (cur?.net_content == null && q) { next.net_content = q.value; next.net_content_uom = q.uom; changed.push("contenido neto"); }
  if (changed.length) { const { error } = await sb.from("product_gs1").upsert({ product_id: productId, organization_id: orgId, ...next, data_source: mergeSource(cur?.data_source, p.source), data_source_at: new Date().toISOString() }); if (error) throw new Error(error.message); }
  return changed;
}
