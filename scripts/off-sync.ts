/**
 * Sincronización de los catálogos Open Facts (productos asociados a Argentina): Open Food Facts (off), Open Pet Food Facts (opff),
 * Open Beauty Facts (obf) y Open Products Facts (opf).
 *
 *   npx tsx scripts/off-sync.ts auto [fuente|all]    decide solo: importación completa o cambios diarios
 *   npx tsx scripts/off-sync.ts full [fuente|all]    importación completa desde el CSV oficial
 *   npx tsx scripts/off-sync.ts delta [fuente|all]   solo los cambios de los últimos días (archivos delta oficiales)
 *   npx tsx scripts/off-sync.ts check [fuente|all]   verifica qué exportaciones existen y cuánto pesan (no importa nada)
 *   npx tsx scripts/off-sync.ts status               estado del catálogo, últimas ejecuciones y alertas
 *
 * Sin «fuente» se usan todas las habilitadas (OFF_SOURCES). Cada fuente se sincroniza por separado: si una falla, las demás siguen.
 * Usa SUPABASE_SERVICE_ROLE_KEY y la URL de Supabase de tu .env.local, y OFF_CONTACT_EMAIL para el User-Agent.
 * Open Food Facts pide no recorrer su base con la API: por eso la carga masiva usa sus exportaciones oficiales.
 */
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { configFromEnv, userAgent, NO_CONTACT_MESSAGE, csvUrl, deltaBaseUrl, deltaIndexUrl, OFF_SOURCES, SOURCE_INFO, type OffSource } from "../lib/off/config";
import { supabaseStore } from "../lib/off/store";
import { csvSource, jsonlSource, parseDeltaIndex, planDelta, type RecordSource } from "../lib/off/export";
import { openLines } from "../lib/off/stream";
import { webhook } from "../lib/off/notify";
import { decideMode, syncOnce, SyncBusyError, type Plan } from "../lib/off/sync";

// Lee .env.local si las variables no están definidas (para correrlo a mano en tu PC).
for (const file of [".env.local", ".env"]) if (existsSync(file)) for (const l of readFileSync(file, "utf8").split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ""); }
const cfg = configFromEnv(), ua = userAgent(cfg);
const SB_URL = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const mb = (n: number | null) => (n ? `${(n / 1048576).toFixed(0)} MB` : "tamaño desconocido");

async function head(url: string) {
  try { const r = await fetch(url, { method: "HEAD", headers: { "User-Agent": ua ?? "RedDeInventario/1.0" } }); return { ok: r.ok, status: r.status, bytes: Number(r.headers.get("content-length")) || null, modified: r.headers.get("last-modified") }; }
  catch (e: any) { return { ok: false, status: 0, bytes: null, modified: null, error: e?.message as string }; }
}
async function check(sources: OffSource[]) {
  log("Verificando las exportaciones (no se descarga nada).");
  for (const src of sources) {
    const L = SOURCE_INFO[src].label;
    for (const [name, url] of [[`${L}: CSV completo`, csvUrl(cfg, src)], [`${L}: índice de archivos delta`, deltaIndexUrl(src)]] as [string, string][]) { const r = await head(url); log(`${r.ok ? "✔" : "✖"} ${name}: ${r.ok ? `HTTP ${r.status}, ${mb(r.bytes)}, modificado ${r.modified ?? "?"}` : `no disponible (${r.error ?? "HTTP " + r.status})`}\n    ${url}`); }
    try { const t = await (await fetch(deltaIndexUrl(src), { headers: { "User-Agent": ua ?? "RedDeInventario/1.0" } })).text(), f = parseDeltaIndex(t, deltaBaseUrl(src)); log(`  Delta de ${L}: ${f.length} archivos${f.length ? `, desde ${new Date(f[0].from * 1000).toISOString().slice(0, 10)} hasta ${new Date(f[f.length - 1].to * 1000).toISOString().slice(0, 10)}` : ""}.`); } catch (e: any) { log(`  No se pudo leer el índice delta de ${L}:`, e?.message); }
  }
  log("Ninguno de estos proyectos publica un CSV filtrado por país: se filtra Argentina localmente. Si verificás uno, se puede usar con OFF_EXPORT_CSV_URL (solo para Open Food Facts).");
}
const progress = (lines: AsyncIterable<string>, label: string): AsyncIterable<string> => (async function* () { let n = 0; for await (const l of lines) { if (++n % 500_000 === 0) log(`  ${label}: ${n.toLocaleString("es-AR")} filas leídas…`); yield l; } })();

async function fullPlan(src: OffSource): Promise<Plan> {
  const url = csvUrl(cfg, src), L = SOURCE_INFO[src].label, h = await head(url), watermark = h.modified ? Math.floor(Date.parse(h.modified) / 1000) : Math.floor(Date.now() / 1000) - 36 * 3600;
  log(`${L}: importación completa desde ${url} (${mb(h.bytes)}, generado ${h.modified ?? "fecha desconocida"}). Se procesa en streaming: puede tardar varios minutos.`);
  const csvSrc: RecordSource = csvSource("CSV oficial", () => (async function* () { const o = await openLines(url, ua!); yield* progress(o.lines, "CSV"); })(), { file: "csv" });
  return { source: src, kind: "full", label: `CSV oficial de ${L} (filtrado a Argentina)`, url, watermark, sources: [csvSrc] };
}
async function deltaPlan(src: OffSource, watermark: number | null): Promise<Plan | { needFull: string }> {
  const L = SOURCE_INFO[src].label, idx = await fetch(deltaIndexUrl(src), { headers: { "User-Agent": ua! } }); if (!idx.ok) throw new Error(`No se pudo leer el índice delta de ${L} (HTTP ${idx.status}).`);
  const files = parseDeltaIndex(await idx.text(), deltaBaseUrl(src)), p = planDelta(files, watermark);
  if (p.needFull) return { needFull: p.reason ?? "los delta no alcanzan" };
  log(p.files.length ? `${L}: cambios diarios (${p.files.length} archivo(s) delta).` : `${L}: no hay archivos delta nuevos, el catálogo está al día.`);
  const sources = p.files.map((f) => jsonlSource(f.name, () => (async function* () { const o = await openLines(f.url, ua!); yield* o.lines; })(), { file: f.name, to: f.to }));
  return { source: src, kind: "delta", label: `Archivos delta de ${L} (${p.files.length})`, url: deltaIndexUrl(src), watermark: p.files.length ? Math.max(...p.files.map((f) => f.to)) : watermark, sources };
}

async function syncSource(store: ReturnType<typeof supabaseStore>, cmd: string, src: OffSource) {
  const deps = { store, cfg, notify: (k: any, m: string) => webhook(cfg, k, m) };
  let mode: "full" | "delta";
  if (cmd === "full" || cmd === "delta") mode = cmd;
  else { const d = decideMode({ completed: await store.latestRun("any", ["completed"], src), fullCompleted: await store.latestRun("full", ["completed"], src) }, Date.now(), cfg); log(`${SOURCE_INFO[src].label}: modo automático → ${d.mode === "full" ? "importación completa" : "cambios diarios"} (${d.reason}).`); mode = d.mode; }
  let plan: Plan | { needFull: string };
  if (mode === "delta") { const last = await store.latestRun("any", ["completed"], src); plan = await deltaPlan(src, last?.watermark_t ?? null); if ("needFull" in plan) { log(`${SOURCE_INFO[src].label}: no alcanza con los delta (${plan.needFull}): se hace una importación completa.`); plan = await fullPlan(src); } }
  else plan = await fullPlan(src);
  const run = await syncOnce(deps, plan as Plan);
  log(`✔ ${SOURCE_INFO[src].label}: completada. Procesados ${run.processed} · nuevos ${run.inserted} · actualizados ${run.updated} · sin cambios ${run.unchanged} · rechazados ${run.rejected} · errores ${run.errors}.`);
}
async function main() {
  const cmd = process.argv[2] ?? "auto", arg = (process.argv[3] ?? "all").toLowerCase();
  const sources: OffSource[] = arg === "all" ? cfg.sources : (OFF_SOURCES as readonly string[]).includes(arg) ? [arg as OffSource] : (() => { throw new Error(`Fuente desconocida: ${arg}. Usá ${OFF_SOURCES.join(", ")} o all.`); })();
  if (cmd === "check") return check(sources);
  if (!SB_URL || !SB_KEY) throw new Error("Faltan NEXT_PUBLIC_SUPABASE_URL (o SUPABASE_URL) y SUPABASE_SERVICE_ROLE_KEY.");
  const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } }), store = supabaseStore(sb);
  if (cmd === "status") {
    const c = await store.counts(); log(`Catálogo: ${c.total} productos (${c.argentina} asociados a Argentina).`);
    for (const s of OFF_SOURCES) log(`  ${SOURCE_INFO[s].label}: ${c.bySource[s].total} (${c.bySource[s].argentina} de Argentina)`);
    for (const r of ((await sb.from("off_import_runs").select("*").order("started_at", { ascending: false }).limit(8)).data as any[]) ?? []) log(`  ${r.started_at.slice(0, 16)} ${SOURCE_INFO[r.source as OffSource]?.label ?? r.source} ${r.kind} ${r.status} · nuevos ${r.inserted}, actualizados ${r.updated}, sin cambios ${r.unchanged}, rechazados ${r.rejected}${r.error_summary ? " · " + r.error_summary : ""}`);
    for (const a of ((await sb.from("off_alerts").select("*").is("resolved_at", null).order("created_at", { ascending: false }).limit(5)).data as any[]) ?? []) log(`  ⚠ ${a.kind}: ${a.message}`);
    return;
  }
  if (!ua) throw new Error(NO_CONTACT_MESSAGE);
  if (!["auto", "full", "delta"].includes(cmd)) throw new Error(`Comando desconocido: ${cmd}. Usá auto, full, delta, check o status.`);
  let failed = 0;
  for (const src of sources) {   // cada fuente por separado: si una falla, las demás siguen
    try { await syncSource(store, cmd, src); }
    catch (e: any) { if (e instanceof SyncBusyError) { log("⏸", e.message); return; } failed++; console.error(`✖ ${SOURCE_INFO[src].label}:`, e?.message ?? e); }
  }
  if (failed) { log(`${failed} de ${sources.length} fuentes fallaron.`); process.exit(1); }
}
main().catch((e) => { console.error("✖", e?.message ?? e); process.exit(1); });
