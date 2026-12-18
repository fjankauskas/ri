"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ctx } from "@/lib/ctx";
import { mustCan } from "@/lib/perms-server";
import { key, unitKey } from "@/lib/importer/text";
import { CANON_BY } from "@/lib/importer/units";
import { isStd } from "@/lib/importer/columns";
import { parseNumber } from "@/lib/importer/numbers";
// Administración del importador de stock antiguo: diccionarios de equivalencias, configuración y formatos de proveedores.
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const BASE = "/inventory?v=import";
const KINDS = ["unit", "column", "category", "currency", "custom_field"] as const;
type Kind = (typeof KINDS)[number];
export type DictEntry = { kind: Kind; alias: string; value: string; factor?: number };
const slugKey = (x: string) => key(x).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

function validate(e: DictEntry): { alias: string; alias_key: string; value: string; factor: number | null } {
  if (!KINDS.includes(e.kind)) throw new Error("Tipo de equivalencia inválido");
  const alias = e.alias.trim(), value = e.value.trim();
  if (!alias || alias.length > 120) throw new Error("Escribí el texto recibido (hasta 120 caracteres)");
  if (!value) throw new Error("Elegí a qué equivale");
  switch (e.kind) {
    case "unit": {
      if (!CANON_BY.has(value)) throw new Error(`La unidad «${value}» no está en el diccionario maestro`);
      const factor = e.factor ?? 1;
      if (!(factor > 0) || !Number.isFinite(factor) || factor > 1e9) throw new Error("La equivalencia debe ser un número mayor que 0");
      if (!unitKey(alias)) throw new Error("El texto recibido no puede estar vacío");
      return { alias, alias_key: unitKey(alias), value, factor };
    }
    case "column":
      if (!isStd(value) && !/^custom:[a-z0-9_]{1,40}$/.test(value)) throw new Error("Campo de destino inválido");
      if (!key(alias)) throw new Error("El encabezado no puede estar vacío");
      return { alias, alias_key: key(alias), value, factor: null };
    case "category":
      if (value.length > 120) throw new Error("La categoría es demasiado larga");
      return { alias, alias_key: key(alias) || alias.toLowerCase(), value, factor: null };
    case "currency": {
      const v = value.toUpperCase();
      if (!/^[A-Z]{3}$/.test(v)) throw new Error("La moneda va como código de 3 letras (ARS, USD, EUR…)");
      return { alias, alias_key: key(alias) || alias.toLowerCase(), value: v, factor: null };
    }
    case "custom_field": {
      const k = slugKey(alias);
      if (!k) throw new Error("El nombre del campo necesita letras o números");
      return { alias: k, alias_key: k, value: value || alias, factor: null };
    }
  }
}
async function upsert(entries: DictEntry[]) {
  const { sb, org } = await ctx();
  await mustCan("inventory", "edit");
  const rows = entries.map((e) => ({ organization_id: org.id, kind: e.kind, ...validate(e) }));
  if (!rows.length) return 0;
  const { error } = await sb.from("import_dictionary").upsert(rows, { onConflict: "organization_id,kind,alias_key" });
  if (error) throw new Error(error.message);
  return rows.length;
}
function done(path: string, err: string, ok: string): never {
  revalidatePath("/", "layout");
  redirect(`${path}&${err ? "e=" + encodeURIComponent(err) : "ok=" + encodeURIComponent(ok)}`);
}

/** Desde la vista previa del importador: guarda equivalencias (unidades, sinónimos) y devuelve el resultado sin redirigir. */
export async function saveDictEntries(entries: DictEntry[]): Promise<{ ok: true; saved: number } | { ok: false; error: string }> {
  try { return { ok: true, saved: await upsert(entries.slice(0, 200)) }; }
  catch (e: any) { return { ok: false, error: e?.message ?? "No se pudo guardar" }; }
}

export async function saveDictEntry(f: FormData) {
  let err = "";
  const kind = s(f, "kind") as Kind;
  try {
    const fac = s(f, "factor");
    let factor: number | undefined;
    if (fac) { const p = parseNumber(fac, "auto"); if (!p.ok) throw new Error("La equivalencia debe ser un número (por ejemplo 25 o 0,5)"); factor = p.value; }
    const value = kind === "custom_field" ? s(f, "value") || s(f, "alias") : s(f, "value");
    await upsert([{ kind, alias: s(f, "alias"), value, factor }]);
  } catch (e: any) { err = e?.message ?? "Error inesperado"; }
  done(`${BASE}&t=dict&k=${encodeURIComponent(kind)}`, err, "Equivalencia guardada");
}

export async function deleteDictEntry(f: FormData) {
  let err = "";
  try {
    const { sb, org } = await ctx();
    await mustCan("inventory", "edit");
    const { error } = await sb.from("import_dictionary").delete().eq("organization_id", org.id).eq("id", s(f, "id"));
    if (error) throw new Error(error.message);
  } catch (e: any) { err = e?.message ?? "Error inesperado"; }
  done(`${BASE}&t=dict&k=${encodeURIComponent(s(f, "kind"))}`, err, "Equivalencia eliminada");
}

export async function saveImportSettings(f: FormData) {
  let err = "";
  try {
    const { sb, org } = await ctx();
    await mustCan("inventory", "edit");
    const cur = s(f, "default_currency").toUpperCase(), nf = s(f, "number_format"), lot = s(f, "default_lot");
    if (!/^[A-Z]{3}$/.test(cur)) throw new Error("La moneda va como código de 3 letras (ARS, USD…)");
    if (!["auto", "es", "en"].includes(nf)) throw new Error("Formato numérico inválido");
    if (!lot || lot.length > 60) throw new Error("El lote por defecto no puede estar vacío (máximo 60 caracteres)");
    const { error } = await sb.from("import_settings").upsert({ organization_id: org.id, default_currency: cur, number_format: nf, default_lot: lot, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);
  } catch (e: any) { err = e?.message ?? "Error inesperado"; }
  done(`${BASE}&t=dict&k=settings`, err, "Configuración guardada");
}

export async function deleteProfile(f: FormData) {
  let err = "";
  try {
    const { sb, org } = await ctx();
    await mustCan("inventory", "delete");
    const { error } = await sb.from("import_profiles").delete().eq("organization_id", org.id).eq("id", s(f, "id"));
    if (error) throw new Error(error.message);
  } catch (e: any) { err = e?.message ?? "Error inesperado"; }
  done(`${BASE}&t=formats`, err, "Formato eliminado");
}

export async function renameProfile(f: FormData) {
  let err = "";
  try {
    const { sb, org } = await ctx();
    await mustCan("inventory", "edit");
    const name = s(f, "name"); if (!name || name.length > 120) throw new Error("Poné un nombre (hasta 120 caracteres)");
    const sup = s(f, "supplier_id") || null;
    const { error } = await sb.from("import_profiles").update({ name, supplier_id: sup, updated_at: new Date().toISOString() }).eq("organization_id", org.id).eq("id", s(f, "id"));
    if (error) throw new Error(error.code === "23505" ? "Ya hay un formato con ese nombre" : error.message);
  } catch (e: any) { err = e?.message ?? "Error inesperado"; }
  done(`${BASE}&t=formats`, err, "Formato actualizado");
}
