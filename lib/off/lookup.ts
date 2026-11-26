import { validateGtin, toGtin14 } from "../gs1/check";
import { fetchProductV3, type FetchLike } from "./client";
import { sourceLabel, sourceOfCategory, userAgent, NO_CONTACT_MESSAGE, type Category, type OffConfig, type OffSource } from "./config";
import { normalizeRaw, type OffRecord } from "./normalize";
import type { OffRow, OffStore } from "./store";
// Consulta bajo demanda de un GTIN escaneado en los catálogos Open Facts: catálogo local → caché negativa → API de cada proyecto (una consulta por proyecto y GTIN a la vez).
export type OffResult =
  | { status: "local"; product: OffRow }
  | { status: "found"; product: OffRow }
  | { status: "not_found"; cached: boolean }
  | { status: "miss" }
  | { status: "rate_limited"; retryAfterS: number | null }
  | { status: "unavailable"; message: string }
  | { status: "invalid_response"; message: string }
  | { status: "invalid_gtin"; message: string }
  | { status: "disabled"; message: string }
  | { status: "pending" };
export type Deps = { store: OffStore; cfg: OffConfig; fetch?: FetchLike; now?: () => number; sleep?: (ms: number) => Promise<unknown>; notify?: (kind: "api_down" | "rate_limited", message: string) => Promise<unknown> };
export type LookupOpts = { localOnly?: boolean; category?: Category | "auto" | null };
type Breaker = { failures: number; openUntil: number };
const POLL_MS = 400, POLL_TRIES = 10, breakerKey = (s: OffSource) => `breaker:${s}`;
const real = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Proyectos a consultar: si se eligió una categoría, solo ese; si es automática, todos los habilitados por prioridad. */
export function sourcesFor(cfg: OffConfig, category?: Category | "auto" | null): OffSource[] {
  const only = category && category !== "auto" ? sourceOfCategory(category) : null;
  return only ? (cfg.sources.includes(only) ? [only] : []) : cfg.sources;
}

export async function offLookup(d: Deps, input: string, opts: LookupOpts = {}): Promise<OffResult> {
  const { store, cfg } = d, now = d.now ?? Date.now, sleep = d.sleep ?? real;
  const v = validateGtin(input); if (!v.ok) return { status: "invalid_gtin", message: v.error! };
  const digits = input.replace(/[\s-]/g, ""), key = toGtin14(digits), order = sourcesFor(cfg, opts.category);
  if (!order.length) return { status: "disabled", message: "Esa fuente de información no está habilitada (OFF_SOURCES)." };
  const local = await store.getProductAny(key, order); if (local) return { status: "local", product: local };
  if (opts.localOnly) return { status: "miss" };
  if (!userAgent(cfg)) return { status: "disabled", message: NO_CONTACT_MESSAGE };

  let notFound = 0, cachedNeg = 0, unavailable: string[] = [], invalid: string[] = [], pending = 0, limited: number | null | undefined;
  for (const source of order) {
    const neg = await store.getNotFound(source, key); if (neg && neg.getTime() > now()) { notFound++; cachedNeg++; continue; }
    const br = await store.getState<Breaker>(breakerKey(source));
    if (br && br.openUntil > now()) { unavailable.push(`${sourceLabel(source)} no responde en este momento; se reintentará en unos minutos.`); continue; }
    const claimKey = `${source}:${key}`;
    if (!(await store.claim(claimKey, 30))) {   // otra solicitud ya está consultando este código en este proyecto: se espera su resultado en vez de repetir la consulta
      let settled = false;
      for (let i = 0; i < POLL_TRIES && !settled; i++) {
        await sleep(POLL_MS);
        const p = await store.getProduct(source, key); if (p) return { status: "local", product: p };
        const n = await store.getNotFound(source, key); if (n && n.getTime() > now()) { notFound++; cachedNeg++; settled = true; }
      }
      if (!settled) pending++;
      continue;
    }
    try {
      if (!(await store.acquire("product", cfg.productPerMinute))) {   // el tope es compartido por todos los proyectos: si se alcanzó, no se sigue
        await d.notify?.("rate_limited", "Se alcanzó el límite propio de consultas a los catálogos Open Facts; se reintentará con el próximo escaneo.");
        limited = 30; break;
      }
      const candidates = digits.length === 12 ? [digits, "0" + digits] : [digits];   // un UPC-A de 12 dígitos figura con un cero adelante
      let out = await fetchProductV3(cfg, source, candidates[0], d.fetch, sleep);
      if (out.kind === "not_found" && candidates[1]) out = await fetchProductV3(cfg, source, candidates[1], d.fetch, sleep);
      if (out.kind === "disabled") return { status: "disabled", message: out.message };
      if (out.kind === "rate_limited") { await d.notify?.("rate_limited", `${sourceLabel(source)} respondió 429 (límite de consultas alcanzado).`); limited = out.retryAfterS; break; }
      if (out.kind === "unavailable") {
        const b = (await store.getState<Breaker>(breakerKey(source))) ?? { failures: 0, openUntil: 0 }, failures = b.failures + 1, open = failures >= cfg.failuresBeforeBreak;
        await store.setState(breakerKey(source), { failures: open ? 0 : failures, openUntil: open ? now() + cfg.breakSeconds * 1000 : 0 });
        if (open) await d.notify?.("api_down", `${sourceLabel(source)} no respondió ${failures} veces seguidas: ${out.message}`);
        unavailable.push(out.message); continue;
      }
      if (out.kind === "invalid_response") { invalid.push(out.message); continue; }
      await resetBreaker(store, source);
      if (out.kind === "not_found") { await store.putNotFound(source, key, new Date(now() + cfg.negativeTtlDays * 864e5)); notFound++; continue; }
      const n = normalizeRaw(out.product, cfg.fields);
      if (!n.ok) { await store.putNotFound(source, key, new Date(now() + cfg.emptyTtlDays * 864e5)); notFound++; continue; }   // existe pero sin datos útiles
      const row: OffRow = { ...(n.rec as OffRecord), gtin14: key, source, origin: "on_demand", last_seen_at: null, last_seen_run: null };
      await store.insertProducts([row]); await store.clearNotFound(source, key);
      return { status: "found", product: (await store.getProduct(source, key)) ?? row };
    } finally { await store.release(claimKey); }
  }
  // Ningún proyecto lo tiene: el motivo más importante es el que impide saberlo con certeza (un error nunca equivale a «no existe»).
  if (limited !== undefined) return { status: "rate_limited", retryAfterS: limited };
  if (unavailable.length) return { status: "unavailable", message: unavailable.join(" ") };
  if (invalid.length) return { status: "invalid_response", message: invalid.join(" ") };
  if (pending) return { status: "pending" };
  return { status: "not_found", cached: cachedNeg === notFound && notFound === order.length };
}
async function resetBreaker(store: OffStore, s: OffSource) { const b = await store.getState<Breaker>(breakerKey(s)); if (b && (b.failures || b.openUntil)) await store.setState(breakerKey(s), { failures: 0, openUntil: 0 }); }
