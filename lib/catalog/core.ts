import { validateGtin } from "../gs1/check";
import { suggestedName as gs1Name, unitFor as gs1Unit, type Gs1arProduct } from "../gs1ar/normalize";
import { displayName, parseQuantity, suggestedName as offName } from "../off/normalize";
import { AUTO_SCOPE, offStatusText, type Scope } from "../off/messages";
import { sourceLabel, sourceOfCategory, type Category, type OffSource } from "../off/config";
import type { OffResult } from "../off/lookup";
import type { OffRow } from "../off/store";
// Búsqueda de un GTIN con prioridad: primero GS1 Argentina; si no está conectado, falla, tarda o no lo tiene, sigue SIN cortar la búsqueda
// con el catálogo de Open Food Facts (la base local y, si falta, una consulta puntual).
export type Gs1Outcome =
  | { ok: true; found: true; product: Gs1arProduct; cached: boolean; fetchedAt: string }
  | { ok: true; found: false; message: string; cached: boolean }
  | { ok: false; code: string; message: string };
export type Gs1State = { status: "found" | "not_found" | "not_configured" | "error" | "skipped"; message?: string; code?: string };
export type CatalogLookup = {
  gtin: string; source: "gs1ar" | "off" | null;
  gs1: Gs1State; gs1Product: Gs1arProduct | null; gs1Cached: boolean; gs1FetchedAt: string | null;
  off: OffResult | null; offProduct: OffRow | null;
  notice: string | null;       // aviso para el usuario cuando se usó otra fuente (no bloquea nada)
  message: string | null;      // por qué no se encontró nada (solo si source es null)
};
export type CatalogDeps = {
  gs1: (gtin: string, o: { force?: boolean; timeoutMs: number }) => Promise<Gs1Outcome>;
  off: (gtin: string, o: { localOnly?: boolean; category?: Category | "auto" | null }) => Promise<OffResult>;
  now?: () => number;
};
export type CatalogOpts = { force?: boolean; gs1TimeoutMs?: number; offLocalOnly?: boolean; category?: Category | "auto" | null };
const GS1_COOLDOWN_MS = 60_000;
const gs1Down = new Map<string, number>();   // por empresa: tras una falla de GS1 no se insiste durante un minuto (así no se espera el timeout en cada búsqueda)
export const resetCatalogCooldown = () => gs1Down.clear();

const empty = (gtin: string): CatalogLookup => ({ gtin, source: null, gs1: { status: "skipped" }, gs1Product: null, gs1Cached: false, gs1FetchedAt: null, off: null, offProduct: null, notice: null, message: null });

export async function lookupCatalogWith(deps: CatalogDeps, scope: string, input: string, opts: CatalogOpts = {}): Promise<CatalogLookup> {
  const now = deps.now ?? Date.now, v = validateGtin(input), digits = input.replace(/[\s-]/g, "");
  const r = empty(digits);
  if (!v.ok) { r.message = v.error!; return r; }

  // 1) GS1 Argentina primero. Cualquier problema se registra como estado y se sigue adelante.
  if (!opts.force && (gs1Down.get(scope) ?? 0) > now()) r.gs1 = { status: "skipped", message: "GS1 Argentina no respondió hace instantes" };
  else {
    try {
      const g = await deps.gs1(digits, { force: opts.force, timeoutMs: opts.gs1TimeoutMs ?? 6000 });
      if (g.ok && g.found) { r.gs1 = { status: "found" }; r.gs1Product = g.product; r.gs1Cached = g.cached; r.gs1FetchedAt = g.fetchedAt; }
      else if (g.ok) r.gs1 = { status: "not_found", message: g.message };
      else if (g.code === "NO_ACCOUNT") r.gs1 = { status: "not_configured", code: g.code, message: g.message };
      else { r.gs1 = { status: "error", code: g.code, message: g.message }; gs1Down.set(scope, now() + GS1_COOLDOWN_MS); }
    } catch (e: any) { r.gs1 = { status: "error", message: String(e?.message ?? e) }; gs1Down.set(scope, now() + GS1_COOLDOWN_MS); }
  }
  if (r.gs1.status === "found") { r.source = "gs1ar"; return r; }

  // 2) Open Food Facts: catálogo local y, si falta, consulta puntual (salvo que se pida solo el local).
  try { r.off = await deps.off(digits, { localOnly: opts.offLocalOnly, category: opts.category }); } catch (e: any) { r.off = { status: "unavailable", message: String(e?.message ?? e) }; }
  if (r.off && (r.off.status === "local" || r.off.status === "found")) { r.source = "off"; r.offProduct = r.off.product; }

  const why = gs1Why(r.gs1), chosen = opts.category && opts.category !== "auto" ? sourceOfCategory(opts.category) : null, offScope: Scope = chosen ? { label: sourceLabel(chosen) } : AUTO_SCOPE;
  if (r.source === "off") r.notice = `${why}: se usaron los datos de ${sourceLabel(r.offProduct!.source)}.${r.gs1.status === "not_configured" ? " Para ver datos oficiales de GS1 Argentina, un administrador tiene que conectarlo en GS1 → Configuración." : ""}`;
  else {
    const offText = r.off && r.off.status !== "miss" ? offStatusText(r.off, offScope) : "No está en el catálogo local de los catálogos abiertos.";
    r.message = `${why}. ${offText}`.replace(/\.\./g, ".");
  }
  return r;
}
function gs1Why(g: Gs1State): string {
  switch (g.status) {
    case "not_configured": return "GS1 Argentina todavía no está conectado";
    case "not_found": return "GS1 Argentina no tiene este producto";
    case "skipped": return "GS1 Argentina no respondió hace instantes";
    default: return `GS1 Argentina no está disponible (${(g.message ?? "sin detalle").replace(/\.$/, "")})`;
  }
}

export type Suggestion = { source: "gs1ar" | "off"; project: OffSource | null; sourceLabel: string; name: string; unit: string | null; brand: string | null; quantity: string | null; company: string | null; status: string | null };
/** Datos listos para completar un formulario, sin importar de qué fuente salieron. */
export function toSuggestion(r: CatalogLookup): Suggestion | null {
  if (r.source === "gs1ar" && r.gs1Product) { const p = r.gs1Product; return { source: "gs1ar", project: null, sourceLabel: "GS1 Argentina", name: gs1Name(p) || p.descripcion, unit: gs1Unit(p), brand: p.marca || null, quantity: p.contenidoNeto != null ? `${p.contenidoNeto} ${p.unidadMedida}`.trim() : null, company: p.razonSocial || null, status: p.estado || null }; }
  if (r.source === "off" && r.offProduct) { const o = r.offProduct; return { source: "off", project: o.source, sourceLabel: sourceLabel(o.source), name: offName(o) || displayName(o), unit: parseQuantity(o.quantity)?.unit ?? null, brand: (o.brands ?? "").split(",")[0].trim() || null, quantity: o.quantity, company: null, status: null }; }
  return null;
}
