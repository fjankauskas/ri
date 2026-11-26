// Configuración de la integración con la familia Open Facts: Open Food Facts, Open Pet Food Facts, Open Beauty Facts y Open Products Facts.
export const DEFAULT_FIELDS = ["product_name", "generic_name", "brands", "quantity"] as const;
export type Field = (typeof DEFAULT_FIELDS)[number];
/** Proyectos, en orden de prioridad de búsqueda (los alimentos son lo más probable en un comercio). */
export const OFF_SOURCES = ["off", "opff", "obf", "opf"] as const;
export type OffSource = (typeof OFF_SOURCES)[number];
export type Category = "food" | "products" | "petfood" | "beauty";
export const SOURCE_INFO: Record<OffSource, { label: string; category: Category; categoryLabel: string; domain: string; api: string; staticBase: string; csvName: string; minArgentine: number }> = {
  off: { label: "Open Food Facts", category: "food", categoryLabel: "Alimentos y bebidas", domain: "openfoodfacts.org", api: "https://world.openfoodfacts.org", staticBase: "https://static.openfoodfacts.org/data", csvName: "en.openfoodfacts.org.products.csv.gz", minArgentine: 1 },
  opff: { label: "Open Pet Food Facts", category: "petfood", categoryLabel: "Alimentos para mascotas", domain: "openpetfoodfacts.org", api: "https://world.openpetfoodfacts.org", staticBase: "https://static.openpetfoodfacts.org/data", csvName: "en.openpetfoodfacts.org.products.csv.gz", minArgentine: 0 },
  obf: { label: "Open Beauty Facts", category: "beauty", categoryLabel: "Belleza e higiene", domain: "openbeautyfacts.org", api: "https://world.openbeautyfacts.org", staticBase: "https://static.openbeautyfacts.org/data", csvName: "en.openbeautyfacts.org.products.csv.gz", minArgentine: 0 },
  opf: { label: "Open Products Facts", category: "products", categoryLabel: "Productos generales", domain: "openproductsfacts.org", api: "https://world.openproductsfacts.org", staticBase: "https://static.openproductsfacts.org/data", csvName: "en.openproductsfacts.org.products.csv.gz", minArgentine: 0 },
};
export const CATEGORIES: { key: Category; label: string; source: OffSource }[] = OFF_SOURCES.map((s) => ({ key: SOURCE_INFO[s].category, label: SOURCE_INFO[s].categoryLabel, source: s }));
export const sourceOfCategory = (c: string | null | undefined): OffSource | null => CATEGORIES.find((x) => x.key === c)?.source ?? null;
export const sourceLabel = (s: string) => SOURCE_INFO[s as OffSource]?.label ?? s;
export const attributionOf = (s: OffSource) => `Contiene información de ${SOURCE_INFO[s].label} (${SOURCE_INFO[s].domain}), disponible bajo la licencia Open Database License (ODbL) 1.0.`;
export const productPage = (s: OffSource, code: string) => `${SOURCE_INFO[s].api}/product/${code}`;

export type OffConfig = {
  contactEmail: string; appName: string; appVersion: string; userAgentOverride: string;
  fields: Field[];                  // campos descriptivos que se guardan (code y last_modified_t son obligatorios)
  sources: OffSource[];             // proyectos habilitados
  productPerMinute: number;         // tope propio de consultas por escaneo, COMPARTIDO entre todos los proyectos (el límite publicado es de 15 por minuto por IP)
  negativeTtlDays: number; emptyTtlDays: number; requestTimeoutMs: number; maxRetries: number; failuresBeforeBreak: number; breakSeconds: number;
  batchSize: number; fullRefreshDays: number; staleRunMinutes: number; csvOverride: string; alertWebhook: string;
};
const int = (v: string | undefined, d: number, min = 1) => { const n = Number(v); return Number.isFinite(n) && n >= min ? Math.floor(n) : d; };
export function configFromEnv(env: Record<string, string | undefined> = process.env): OffConfig {
  const wanted = (env.OFF_FIELDS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const fields = wanted.length ? (DEFAULT_FIELDS.filter((f) => wanted.includes(f)) as Field[]) : [...DEFAULT_FIELDS];
  const want = (env.OFF_SOURCES ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean), sources = want.length ? OFF_SOURCES.filter((s) => want.includes(s)) : [...OFF_SOURCES];
  return {
    contactEmail: (env.OFF_CONTACT_EMAIL ?? "").trim(), appName: env.OFF_APP_NAME?.trim() || "RedDeInventario", appVersion: env.OFF_APP_VERSION?.trim() || "1.0", userAgentOverride: (env.OFF_USER_AGENT ?? "").trim(),
    fields, sources: sources.length ? sources : [...OFF_SOURCES], productPerMinute: int(env.OFF_PRODUCT_RPM, 12), negativeTtlDays: int(env.OFF_NEG_TTL_DAYS, 7), emptyTtlDays: int(env.OFF_EMPTY_TTL_DAYS, 1),
    requestTimeoutMs: int(env.OFF_TIMEOUT_MS, 4000), maxRetries: int(env.OFF_MAX_RETRIES, 2, 0), failuresBeforeBreak: int(env.OFF_FAILURES_BEFORE_BREAK, 3), breakSeconds: int(env.OFF_BREAK_SECONDS, 120),
    batchSize: int(env.OFF_BATCH_SIZE, 1000), fullRefreshDays: int(env.OFF_FULL_REFRESH_DAYS, 30), staleRunMinutes: int(env.OFF_STALE_RUN_MINUTES, 30),
    csvOverride: env.OFF_EXPORT_CSV_URL?.trim() ?? "", alertWebhook: (env.OFF_ALERT_WEBHOOK_URL ?? "").trim(),
  };
}
export const apiBase = (s: OffSource) => SOURCE_INFO[s].api;
export const csvUrl = (cfg: OffConfig, s: OffSource) => (s === "off" && cfg.csvOverride) || `${SOURCE_INFO[s].staticBase}/${SOURCE_INFO[s].csvName}`;
export const deltaIndexUrl = (s: OffSource) => `${SOURCE_INFO[s].staticBase}/delta/index.txt`;
export const deltaBaseUrl = (s: OffSource) => `${SOURCE_INFO[s].staticBase}/delta/`;
/** User-Agent descriptivo con un contacto válido (lo piden los proyectos Open Facts). Sin contacto no se hacen consultas externas. */
export function userAgent(c: OffConfig): string | null {
  if (c.userAgentOverride) return c.userAgentOverride;
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.contactEmail) ? `${c.appName}/${c.appVersion} (${c.contactEmail})` : null;
}
export const NO_CONTACT_MESSAGE = "Para consultar los catálogos Open Facts hay que configurar OFF_CONTACT_EMAIL (un email de contacto que se envía en el User-Agent, como piden esos proyectos).";
export const OFF_ATTRIBUTION = attributionOf("off");
export const OFF_LICENSE_URL = "https://opendatacommons.org/licenses/odbl/1-0/";
