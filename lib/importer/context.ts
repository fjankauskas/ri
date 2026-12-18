// Datos de la empresa que necesita el importador (diccionarios, catálogo, depósitos, formatos de proveedor). Solo servidor.
import type { CatalogProduct, Dictionary, Warehouse } from "./engine";
import type { NumFmt } from "./numbers";
import type { UnitChoice } from "./units";
export type ImportSettings = { defaultCurrency: string; numberFormat: NumFmt; defaultLot: string };
export type Profile = { id: string; name: string; supplier_id: string | null; headers: string[]; mapping: Record<string, string>; unit_choices: Record<string, UnitChoice>; number_format: NumFmt; default_lot: string | null; default_currency: string | null; warehouse_id: string | null; times_used: number; last_used_at: string | null };
export type ImportContext = { dict: Dictionary; settings: ImportSettings; catalog: CatalogProduct[]; warehouses: Warehouse[]; profiles: Profile[]; suppliers: { id: string; name: string }[]; ready: boolean; problem?: string };
export const DEFAULT_SETTINGS: ImportSettings = { defaultCurrency: "ARS", numberFormat: "auto", defaultLot: "INICIAL" };

async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}
export async function loadImportContext(sb: any, orgId: string): Promise<ImportContext> {
  const [catalog, whs, dict, settings, profiles, suppliers] = await Promise.all([
    all<CatalogProduct>((a, b) => sb.from("products").select("id, sku, name, unit, gtin, is_active").eq("organization_id", orgId).order("sku").range(a, b)),
    sb.from("warehouses").select("id, name").eq("organization_id", orgId).eq("is_active", true).order("name"),
    sb.from("import_dictionary").select("kind, alias, value, factor").eq("organization_id", orgId).order("alias"),
    sb.from("import_settings").select("default_currency, number_format, default_lot").eq("organization_id", orgId).maybeSingle(),
    sb.from("import_profiles").select("id, name, supplier_id, headers, mapping, unit_choices, number_format, default_lot, default_currency, warehouse_id, times_used, last_used_at").eq("organization_id", orgId).order("name"),
    sb.from("suppliers").select("id, name").eq("organization_id", orgId).eq("is_active", true).order("name"),
  ]);
  const missing = [dict, profiles].find((r: any) => r.error);
  const D = ((dict.data as any[]) ?? []);
  const s = settings.data as any;
  return {
    ready: !missing,
    problem: missing ? `${(missing as any).error.message}. ¿Ejecutaste la migración 0016 en Supabase?` : undefined,
    catalog,
    warehouses: (whs.data as Warehouse[]) ?? [],
    dict: {
      units: D.filter((d) => d.kind === "unit").map((d) => ({ alias: d.alias, unit: d.value, factor: Number(d.factor ?? 1) })),
      columns: D.filter((d) => d.kind === "column").map((d) => ({ alias: d.alias, field: d.value })),
      categories: D.filter((d) => d.kind === "category").map((d) => ({ alias: d.alias, value: d.value })),
      currencies: D.filter((d) => d.kind === "currency").map((d) => ({ alias: d.alias, code: d.value })),
      customFields: D.filter((d) => d.kind === "custom_field").map((d) => ({ key: d.alias, label: d.value })),
    },
    settings: s ? { defaultCurrency: s.default_currency, numberFormat: s.number_format, defaultLot: s.default_lot } : DEFAULT_SETTINGS,
    profiles: ((profiles.data as Profile[]) ?? []),
    suppliers: (suppliers.data as { id: string; name: string }[]) ?? [],
  };
}
