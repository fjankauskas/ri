import { readFile, type Cell } from "@/lib/importer/read";

// Lector del archivo que se baja de ARCA › «Mis Comprobantes» (Recibidos o Emitidos), en CSV o Excel.
// ARCA cambió las columnas varias veces (p. ej. agregó IVA por alícuota en 2024), así que se buscan por nombre y no por posición.
export type ArcaRow = {
  issue_date: string; cbte_tipo: number; pto_vta: number; number: number; cae: string | null;
  counterpart_doc: string | null; counterpart_name: string | null; currency: string; exchange_rate: number;
  net_taxed: number; net_untaxed: number; exempt: number; iva: number; other_taxes: number; total: number;
};
export type ArcaParse = { direction: "RECEIVED" | "ISSUED" | null; rows: ArcaRow[]; skipped: { line: number; reason: string }[] };

const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// Cada campo: palabras que tiene que tener el encabezado (todas) y palabras que no.
const FIELDS: Record<string, [string[], string[]?][]> = {
  date: [[["fecha"]]],
  tipo: [[["tipo", "comprobante"]], [["tipo"], ["doc", "cambio"]]],
  pto: [[["punto", "venta"]], [["pto", "vta"]]],
  number: [[["numero", "desde"]], [["nro", "desde"]], [["numero"], ["doc", "hasta", "receptor", "emisor"]]],
  cae: [[["autorizacion"]], [["cae"]]],
  docEmisor: [[["nro", "doc", "emisor"]], [["numero", "doc", "emisor"]]],
  nameEmisor: [[["denominacion", "emisor"]]],
  docReceptor: [[["nro", "doc", "receptor"]], [["numero", "doc", "receptor"]]],
  nameReceptor: [[["denominacion", "receptor"]]],
  rate: [[["tipo", "cambio"]]],
  currency: [[["moneda"]]],
  netTaxed: [[["neto", "gravado"], ["no", "iva"]], [["total", "neto", "gravado"]]],
  netUntaxed: [[["neto", "no", "gravado"]]],
  exempt: [[["exentas"]], [["exento"]]],
  otherTaxes: [[["otros", "tributos"]]],
  iva: [[["total", "iva"]], [["iva"], ["neto", "gravado", "alicuota", "105", "21", "27", "25", "5", "0"]]],
  total: [[["imp", "total"]], [["importe", "total"]], [["total"], ["iva", "neto", "gravado"]]],
};
function findHeader(rows: Cell[][]): { at: number; map: Record<string, number> } | null {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = (rows[i] ?? []).map((c) => norm(c).split(" "));
    const map: Record<string, number> = {};
    for (const [field, alts] of Object.entries(FIELDS)) {
      for (const [must, not = []] of alts) {
        const j = h.findIndex((w, k) => !Object.values(map).includes(k) && must.every((m) => w.includes(m)) && !not.some((n) => w.includes(n)));
        if (j >= 0) { map[field] = j; break; }
      }
    }
    if (map.date !== undefined && map.tipo !== undefined && map.pto !== undefined && map.number !== undefined && map.total !== undefined) return { at: i, map };
  }
  return null;
}
/** Número argentino o inglés: "1.234,56", "1234.56", "1,234.56", 1234.56. */
export function num(v: Cell): number {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v;
  let s = String(v).replace(/[^\d,.-]/g, "");
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(",", ".");
  const n = Number(s); return Number.isFinite(n) ? n : NaN;
}
function day(v: Cell): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10);  // fecha serial de Excel
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}
const lead = (v: Cell) => { const m = String(v ?? "").match(/\d+/); return m ? Number(m[0]) : NaN; };

export function parseArcaRows(rows: Cell[][], fileName = ""): ArcaParse {
  const h = findHeader(rows);
  if (!h) throw new Error("No parece un archivo de «Mis Comprobantes» de ARCA: no encontré las columnas Fecha, Tipo, Punto de Venta, Número y Total.");
  const m = h.map;
  const fromName = /recibid/i.test(fileName) ? "RECEIVED" : /emitid/i.test(fileName) ? "ISSUED" : null;
  const direction = m.nameEmisor !== undefined || m.docEmisor !== undefined ? "RECEIVED" : m.nameReceptor !== undefined || m.docReceptor !== undefined ? "ISSUED" : fromName;
  const out: ArcaRow[] = [], skipped: ArcaParse["skipped"] = [];
  const get = (r: Cell[], k: string) => (m[k] === undefined ? null : r[m[k]]);
  for (let i = h.at + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    if (!r.some((c) => c != null && String(c).trim() !== "")) continue;
    const d = day(get(r, "date")), tipo = lead(get(r, "tipo")), pto = lead(get(r, "pto")), nro = lead(get(r, "number")), total = num(get(r, "total"));
    if (!d || !Number.isFinite(tipo) || !Number.isFinite(pto) || !Number.isFinite(nro) || !Number.isFinite(total)) { skipped.push({ line: i + 1, reason: "faltan fecha, tipo, punto de venta, número o total" }); continue; }
    const doc = direction === "ISSUED" ? get(r, "docReceptor") : get(r, "docEmisor"), name = direction === "ISSUED" ? get(r, "nameReceptor") : get(r, "nameEmisor");
    const cur = String(get(r, "currency") ?? "").trim().toUpperCase(), rate = num(get(r, "rate"));
    out.push({
      issue_date: d, cbte_tipo: tipo, pto_vta: pto, number: nro, cae: String(get(r, "cae") ?? "").replace(/\D/g, "") || null,
      counterpart_doc: String(doc ?? "").replace(/\D/g, "") || null, counterpart_name: String(name ?? "").trim() || null,
      currency: !cur || cur === "$" || cur === "ARS" ? "PES" : cur, exchange_rate: rate > 0 ? rate : 1,
      net_taxed: num(get(r, "netTaxed")) || 0, net_untaxed: num(get(r, "netUntaxed")) || 0, exempt: num(get(r, "exempt")) || 0,
      iva: num(get(r, "iva")) || 0, other_taxes: num(get(r, "otherTaxes")) || 0, total,
    });
  }
  return { direction, rows: out, skipped };
}
export async function parseArcaFile(name: string, bytes: Uint8Array): Promise<ArcaParse> {
  const { sheets } = await readFile(name, bytes);
  const sheet = sheets.find((s) => !s.hidden && findHeader(s.rows)) ?? sheets[0];
  if (!sheet) throw new Error("El archivo está vacío");
  return parseArcaRows(sheet.rows, name);
}
