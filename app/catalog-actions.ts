"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ctx } from "@/lib/ctx";
import { mustCan } from "@/lib/perms-server";
import { validateGtin } from "@/lib/gs1/check";
import { completeness } from "@/lib/gs1/master";
import { gtinTaken } from "@/lib/gs1/data";
import { lookupCatalog } from "@/lib/catalog/lookup";
import { sourceLabel } from "@/lib/off/config";
import { createFromGs1ar, createFromOff, fillFromGs1arProduct, fillFromOffProduct } from "@/lib/catalog/apply";
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (f: FormData, def: string) => (/^\/gs1(\?[\w=&%.|\-]*)?$/.test(s(f, "back")) ? s(f, "back") : def);
const withParam = (path: string, k: string, v: string) => `${path}${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(v)}`;
type Result = void | { path?: string; ok?: string };
async function run(path: string, fn: () => Promise<Result>, ok: string, perm?: string[]) {
  let err = "", out: Result = undefined;
  try { if (perm) await mustCan(perm[0], perm[1]); out = await fn(); } catch (e: any) { err = String(e?.message ?? "Error inesperado").replace(/^[A-Z_]+: /, ""); }
  revalidatePath("/", "layout");
  const to = (out && out.path) || path;
  redirect(err ? withParam(to, "e", err) : withParam(to, "ok", (out && out.ok) || ok));
}
const labelOf = (r: { source: "gs1ar" | "off" | null; offProduct: { source: string } | null }) => (r.source === "gs1ar" ? "GS1 Argentina" : sourceLabel(r.offProduct?.source ?? "off"));
const NOT_FOUND = "No se encontró el producto en GS1 Argentina ni en Open Food Facts.";

/** Crea un producto con los datos de la primera fuente que lo tenga: GS1 Argentina y, si no se puede, Open Food Facts. */
export async function createProductFromCatalog(f: FormData) {
  const { sb, org } = await ctx();
  await run(back(f, "/gs1?v=products"), async () => {
    const g = s(f, "gtin").replace(/[\s-]/g, ""), v = validateGtin(g); if (!v.ok) throw new Error(v.error);
    if (await gtinTaken(sb, org.id, g)) throw new Error("Ya tenés un producto con ese GTIN.");
    const r = await lookupCatalog(org.id, g);
    if (!r.source) throw new Error(r.message ?? NOT_FOUND);
    const id = r.source === "gs1ar" ? await createFromGs1ar(sb, org.id, g, r.gs1Product!) : await createFromOff(sb, org.id, g, r.offProduct!);
    return { path: `/gs1?v=products&id=${id}`, ok: `Producto creado con datos de ${labelOf(r)}. Revisá el IVA y el precio en Inventario.` };
  }, "Producto creado", ["inventory", "create"]);
}
/** Completa los datos maestros de un producto tuyo con la primera fuente disponible. */
export async function fillFromCatalog(f: FormData) {
  const { sb, org } = await ctx();
  await run(back(f, "/gs1?v=products"), async () => {
    const { data: p } = await sb.from("products").select("id, gtin").eq("id", s(f, "product")).eq("organization_id", org.id).maybeSingle();
    if (!p?.gtin) throw new Error("El producto no tiene GTIN.");
    const r = await lookupCatalog(org.id, p.gtin, { force: true });
    if (!r.source) throw new Error(r.message ?? NOT_FOUND);
    const changed = r.source === "gs1ar" ? (await fillFromGs1arProduct(sb, org.id, p.id, r.gs1Product!, !!f.get("overwrite"))) > 0 : (await fillFromOffProduct(sb, org.id, p.id, r.offProduct!)).length > 0;
    return { ok: changed ? `Ficha completada con datos de ${labelOf(r)}.` : `La ficha ya tenía todos los datos que informa ${labelOf(r)}.` };
  }, "Ficha completada", ["gs1", "edit"]);
}
/** Completa de una vez las fichas incompletas (hasta 25 por vez). Cada producto: GS1 Argentina primero y, si no, el catálogo local de Open Food Facts. */
export async function fillAllFromCatalog(f: FormData) {
  const { sb, org } = await ctx();
  await run(back(f, "/gs1?v=products"), async () => {
    if (!f.get("confirm")) throw new Error("Marcá la confirmación para consultar varios productos.");
    const [{ data: prods }, { data: masters }] = await Promise.all([sb.from("products").select("id, name, gtin").eq("organization_id", org.id).eq("is_active", true).not("gtin", "is", null), sb.from("product_gs1").select("*").eq("organization_id", org.id)]);
    const M = new Map(((masters as any[]) ?? []).map((m) => [m.product_id, m])), todo = ((prods as any[]) ?? []).filter((p) => completeness(p, M.get(p.id)).pct < 100).slice(0, 25);
    if (!todo.length) throw new Error("Todas las fichas con GTIN ya están completas.");
    let done = 0, none = 0, gs1 = 0, off = 0, note = "";
    for (const p of todo) {
      try {
        const r = await lookupCatalog(org.id, p.gtin, { offLocalOnly: true });   // en lote no se consulta la API externa: solo la base local de OFF
        if (r.gs1.status === "error" && !note) note = r.gs1.message ?? "";
        if (r.source === "gs1ar") { gs1++; if ((await fillFromGs1arProduct(sb, org.id, p.id, r.gs1Product!, false)) > 0) done++; }
        else if (r.source === "off") { off++; if ((await fillFromOffProduct(sb, org.id, p.id, r.offProduct!)).length > 0) done++; }
        else none++;
      } catch { none++; }
    }
    return { ok: `Fichas completadas: ${done} (GS1 Argentina: ${gs1} · catálogos abiertos: ${off}) · sin datos en ninguna fuente: ${none}${note ? ` · GS1 Argentina no estuvo disponible (${note})` : ""}${todo.length === 25 ? ". Había más: repetí la acción para seguir." : "."}` };
  }, "Fichas completadas", ["gs1", "edit"]);
}
