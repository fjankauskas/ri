import { apiBase, userAgent, NO_CONTACT_MESSAGE, SOURCE_INFO, type OffConfig, type OffSource } from "./config";
// Consulta de un producto en la API v3 de un proyecto Open Facts. Un error externo nunca se confunde con «producto inexistente».
export type FetchLike = (url: string, init?: any) => Promise<{ status: number; headers: { get(n: string): string | null }; text(): Promise<string> }>;
export type ProductOutcome =
  | { kind: "found"; product: Record<string, unknown> }
  | { kind: "not_found" }
  | { kind: "rate_limited"; retryAfterS: number | null }
  | { kind: "unavailable"; message: string }
  | { kind: "invalid_response"; message: string }
  | { kind: "disabled"; message: string };
const sleepReal = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const PRODUCT_FIELDS = (fields: readonly string[]) => ["code", "last_modified_t", "countries_tags", ...fields].join(",");
async function once(f: FetchLike, url: string, ua: string, ms: number) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { const r = await f(url, { headers: { "User-Agent": ua, Accept: "application/json" }, signal: ctl.signal }); return { status: r.status, retry: r.headers.get("retry-after"), text: await r.text() }; }
  finally { clearTimeout(t); }
}
/** GET /api/v3/product/{código}. Reintenta pocas veces (espera exponencial) ante 503 o fallas de red; ante 429 no insiste. */
export async function fetchProductV3(cfg: OffConfig, source: OffSource, code: string, f: FetchLike = fetch as any, sleep: (ms: number) => Promise<unknown> = sleepReal): Promise<ProductOutcome> {
  const ua = userAgent(cfg); if (!ua) return { kind: "disabled", message: NO_CONTACT_MESSAGE };
  const label = SOURCE_INFO[source].label, url = `${apiBase(source)}/api/v3/product/${encodeURIComponent(code)}?fields=${encodeURIComponent(PRODUCT_FIELDS(cfg.fields))}`;
  let last = "";
  for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
    try {
      const r = await once(f, url, ua, cfg.requestTimeoutMs);
      if (r.status === 429) { const s = Number(r.retry); return { kind: "rate_limited", retryAfterS: Number.isFinite(s) && s > 0 ? s : null }; }
      if (r.status >= 500) { last = `${label} respondió HTTP ${r.status}.`; if (attempt < cfg.maxRetries) { await sleep(Math.min(500 * 2 ** attempt, 4000)); continue; } return { kind: "unavailable", message: last }; }
      let j: any; try { j = JSON.parse(r.text); } catch { j = undefined; }
      // Un 404 solo significa «producto inexistente» si trae el JSON de la API; un 404 de otro tipo (página, ruta inexistente) no prueba nada.
      if (r.status === 404) return j && typeof j === "object" ? { kind: "not_found" } : { kind: "invalid_response", message: `${label} respondió 404 sin el formato esperado de la API.` };
      if (j === undefined) return { kind: "invalid_response", message: `${label} devolvió una respuesta que no es JSON.` };
      if (j && typeof j === "object" && !Array.isArray(j)) {
        const status = String(j.status ?? j.status_id ?? "").toLowerCase(), rid = String(j.result?.id ?? "").toLowerCase();
        if (rid === "product_not_found" || status === "failure" || j.status === 0) return { kind: "not_found" };
        if (j.product && typeof j.product === "object") return { kind: "found", product: { code, ...j.product } };
      }
      if (r.status >= 400) return { kind: "invalid_response", message: `${label} respondió HTTP ${r.status}.` };
      return { kind: "invalid_response", message: `La respuesta de ${label} no trae el producto.` };
    } catch (e: any) {
      last = e?.name === "AbortError" ? `${label} tardó demasiado en responder.` : `No se pudo conectar con ${label}.`;
      if (attempt < cfg.maxRetries) { await sleep(Math.min(500 * 2 ** attempt, 4000)); continue; }
    }
  }
  return { kind: "unavailable", message: last || "El catálogo no está disponible." };
}
