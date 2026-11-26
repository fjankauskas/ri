import { OFF_SOURCES, type OffSource } from "../lib/off/config";
import type { AlertKind, Counts, OffRow, OffStore, Run } from "../lib/off/store";
// Almacenamiento en memoria con el mismo comportamiento que la base (para probar sin depender de Supabase ni de Open Facts).
export const pkey = (source: OffSource, gtin14: string) => `${source}:${gtin14}`;
export function memoryStore(clock: () => number = Date.now) {
  const products = new Map<string, OffRow>(), neg = new Map<string, Date>(), inflight = new Map<string, number>(), rate = new Map<string, number>(), state = new Map<string, unknown>();
  const runs: Run[] = [], issues: { run_id: string; code: string; reason: string }[] = [], alerts: { kind: AlertKind; message: string; at: number }[] = [];
  const calls = { upsert: 0, touch: 0 };
  let seq = 0;
  const store: OffStore & { products: typeof products; runs: Run[]; issues: typeof issues; alerts: typeof alerts; calls: typeof calls; neg: typeof neg } = {
    products, runs, issues, alerts, calls, neg,
    async getProduct(s, g) { return products.get(pkey(s, g)) ?? null; },
    async getProductAny(g, order) { for (const s of order) { const p = products.get(pkey(s, g)); if (p) return p; } return null; },
    async existing(s, gs) { const m = new Map<string, string | null>(); for (const g of gs) { const p = products.get(pkey(s, g)); if (p) m.set(g, p.off_last_modified_at); } return m; },
    async insertProducts(rows) { calls.upsert++; for (const r of rows) { const k = pkey(r.source, r.gtin14), cur = products.get(k); products.set(k, { ...(cur ?? {}), ...r, id: cur?.id ?? `p${++seq}`, imported_at: cur?.imported_at ?? new Date(clock()).toISOString() }); } },
    async updateProducts(rows) { for (const r of rows) { const { imported_at, first_run, id, ...rest } = r; const k = pkey(r.source, r.gtin14); products.set(k, { ...products.get(k)!, ...rest }); } },
    async touch(run, s, gs) { calls.touch++; for (const g of gs) { const p = products.get(pkey(s, g)); if (p) { p.last_seen_run = run; p.last_seen_at = new Date(clock()).toISOString(); } } },
    async getNotFound(s, g) { return neg.get(pkey(s, g)) ?? null; }, async putNotFound(s, g, e) { neg.set(pkey(s, g), e); }, async clearNotFound(s, g) { neg.delete(pkey(s, g)); },
    async claim(k, ttl) { const t = inflight.get(k); if (t !== undefined && clock() - t < ttl * 1000) return false; inflight.set(k, clock()); return true; },
    async release(k) { inflight.delete(k); },
    async acquire(b, n) { const k = `${b}:${Math.floor(clock() / 60000)}`; const c = (rate.get(k) ?? 0) + 1; rate.set(k, c); return c <= n; },
    async getState<T>(k: string) { return (state.get(k) as T) ?? null; }, async setState(k, v) { state.set(k, v); },
    async findRunning() { return runs.find((r) => r.status === "running") ?? null; },
    async latestRun(kind, st, source) { return [...runs].filter((r) => (kind === "any" || r.kind === kind) && st.includes(r.status) && (!source || r.source === source)).sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0] ?? null; },
    async createRun(r) { if (runs.some((x) => x.status === "running")) throw new Error("duplicate key value violates unique constraint off_one_running_import"); const run: Run = { id: `run${++seq}`, source: r.source, kind: r.kind, status: "running", source_label: r.source_label, source_url: r.source_url, started_at: new Date(clock()).toISOString(), finished_at: null, heartbeat_at: new Date(clock()).toISOString(), rows_read: 0, processed: 0, inserted: 0, updated: 0, unchanged: 0, rejected: 0, errors: 0, watermark_t: r.watermark_t ?? null, cursor: null, error_summary: null }; runs.push(run); return { ...run }; },
    async updateRun(id, patch) { Object.assign(runs.find((r) => r.id === id)!, patch, { heartbeat_at: new Date(clock()).toISOString() }); },
    async getRun(id) { const r = runs.find((x) => x.id === id); return r ? { ...r } : null; },
    async addIssues(run_id, is) { for (const i of is) issues.push({ run_id, ...i }); },
    async addAlert(kind, message) { if (alerts.some((a) => a.kind === kind && a.message === message && clock() - a.at < 3600_000)) return false; alerts.push({ kind, message, at: clock() }); return true; },
    async counts(): Promise<Counts> { const bySource = {} as Counts["bySource"]; let total = 0, argentina = 0; for (const s of OFF_SOURCES) { const all = [...products.values()].filter((p) => p.source === s); bySource[s] = { total: all.length, argentina: all.filter((p) => p.in_argentina).length }; total += all.length; argentina += bySource[s].argentina; } return { total, argentina, bySource }; },
  };
  return store;
}
