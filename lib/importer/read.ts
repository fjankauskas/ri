// Lectura de archivos de stock: Excel (.xlsx, todas las hojas), JSON (cualquier forma razonable) y CSV.
// Devuelve "hojas" con filas crudas; la detección de encabezados se hace después (prepareSheet).
import { cellText, key } from "./text";
import { detectHeaderRow, uniqueHeaders } from "./columns";

export type Cell = string | number | boolean | Date | null;
export type RawSheet = { name: string; rows: Cell[][]; fixedHeader?: boolean; hidden?: boolean; note?: string };
export type DataRow = { line: number; cells: Cell[] };
export type Sheet = { name: string; headers: string[]; headerLine: number; rows: DataRow[]; hidden?: boolean; note?: string };
export type FileKind = "xlsx" | "json" | "csv";
export const MAX_FILE_MB = 25;
export const MAX_ROWS = 10000;

export function kindOf(name: string, bytes: Uint8Array): FileKind | "xls" | null {
  const n = name.toLowerCase();
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return "xls";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return "xlsx";
  if (n.endsWith(".json")) return "json";
  if (n.endsWith(".csv") || n.endsWith(".txt") || n.endsWith(".tsv")) return "csv";
  const first = decodeText(bytes.slice(0, 200)).trimStart()[0];
  return first === "[" || first === "{" ? "json" : null;
}

/** UTF-8 si es válido; si no, Windows-1252 (los CSV que guarda Excel en Windows). */
export function decodeText(bytes: Uint8Array): string {
  let t: string;
  try { t = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { t = new TextDecoder("windows-1252").decode(bytes); }
  return t.replace(/^﻿/, "");
}

export async function readFile(name: string, bytes: Uint8Array): Promise<{ kind: FileKind; sheets: RawSheet[] }> {
  const kind = kindOf(name, bytes);
  if (kind === "xls") throw new Error("Es un Excel viejo (.xls). Abrilo en Excel y guardalo como «Libro de Excel (.xlsx)», o exportalo a CSV.");
  if (!kind) throw new Error("Formato no reconocido. Subí un Excel (.xlsx), un JSON o un CSV.");
  if (kind === "xlsx") return { kind, sheets: await readXlsx(bytes) };
  const text = decodeText(bytes);
  return { kind, sheets: kind === "json" ? readJson(text) : [{ name: "CSV", rows: readCsv(text) }] };
}

// ---------- Excel ----------
function excelValue(v: any): Cell {
  if (v == null) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if ("result" in v) return v.result === undefined ? null : excelValue(v.result);   // fórmula (también compartida)
    if ("formula" in v || "sharedFormula" in v) return null;                            // fórmula sin resultado guardado
    if (Array.isArray(v.richText)) return v.richText.map((r: any) => r.text ?? "").join("");
    if ("text" in v) return excelValue(v.text);                                         // hipervínculo
    if ("error" in v) return String(v.error);                                           // #N/A, #DIV/0!…
  }
  return String(v);
}
export async function readXlsx(bytes: Uint8Array): Promise<RawSheet[]> {
  const mod: any = await import("exceljs");
  const Excel = mod.default ?? mod;
  const wb = new Excel.Workbook();
  try { await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); }
  catch (e: any) { throw new Error(`No se pudo leer el Excel (¿está dañado o protegido con contraseña?): ${e?.message ?? e}`); }
  const out: RawSheet[] = [];
  wb.eachSheet((ws: any) => {
    const rows: Cell[][] = [];
    ws.eachRow({ includeEmpty: false }, (row: any, n: number) => {
      const cells: Cell[] = [];
      for (let c = 1; c <= row.cellCount; c++) cells.push(excelValue(row.getCell(c).value));
      rows[n - 1] = cells;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    out.push({ name: String(ws.name), rows, hidden: ws.state && ws.state !== "visible" });
  });
  return out;
}

// ---------- CSV ----------
/** CSV con ";", "," o tabulador; respeta comillas. Conserva las filas vacías para que el número de fila coincida con el archivo. */
export function readCsv(text: string): Cell[][] {
  const first = text.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const count = (c: string) => { let n = 0, q = false; for (const ch of first) { if (ch === '"') q = !q; else if (!q && ch === c) n++; } return n; };
  const d = ([";", "\t", ","] as const).map((c) => [c, count(c)] as const).sort((a, b) => b[1] - a[1])[0];
  const sep = d[1] > 0 ? d[0] : ",";
  const out: Cell[][] = []; let row: Cell[] = [], cell = "", q = false, quoted = false;
  const endCell = () => { row.push(quoted ? cell : cell.trim()); cell = ""; quoted = false; };
  const endRow = () => { endCell(); out.push(row.every((c) => c === "") ? [] : row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && cell.trim() === "") { q = true; quoted = true; cell = ""; }
    else if (ch === sep) endCell();
    else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  if (cell !== "" || row.length) endRow();
  while (out.length && !out[out.length - 1].length) out.pop();
  return out;
}

// ---------- JSON ----------
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
function flatten(o: Record<string, unknown>, prefix = "", out: Record<string, Cell> = {}): Record<string, Cell> {
  for (const [k, v] of Object.entries(o)) {
    const name = prefix ? `${prefix}.${k}` : k;
    if (isObj(v)) flatten(v, name, out);
    else if (Array.isArray(v)) out[name] = v.every((x) => x == null || typeof x !== "object") ? v.filter((x) => x != null).join("; ") : JSON.stringify(v);
    else out[name] = v as Cell;
  }
  return out;
}
function tableFromArray(arr: unknown[]): Cell[][] | null {
  if (!arr.length) return null;
  if (arr.every((x) => Array.isArray(x))) return (arr as unknown[][]).map((r) => r.map((c) => (c == null || typeof c !== "object" ? (c as Cell) : JSON.stringify(c))));
  if (!arr.some(isObj)) return null;
  const flat = arr.map((x) => (isObj(x) ? flatten(x) : {}));
  const headers: string[] = []; const seen = new Set<string>();
  for (const r of flat) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); headers.push(k); }
  return [headers, ...flat.map((r) => headers.map((h) => (h in r ? r[h] : null)))];
}
/** Busca listas de registros: [ {...} ], { "productos": [...] }, { "data": { "items": [...] } }. Cada lista es una "hoja". */
export function readJson(text: string): RawSheet[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch (e: any) { throw new Error(`El JSON no es válido: ${e?.message ?? e}`); }
  const sheets: RawSheet[] = [];
  const walk = (v: unknown, path: string, depth: number) => {
    if (Array.isArray(v)) { const t = tableFromArray(v); if (t) sheets.push({ name: path || "JSON", rows: t, fixedHeader: true }); return; }
    if (isObj(v) && depth < 4) for (const [k, x] of Object.entries(v)) if (Array.isArray(x) || isObj(x)) walk(x, path ? `${path}.${k}` : k, depth + 1);
  };
  walk(data, "", 0);
  if (!sheets.length && isObj(data)) { const t = tableFromArray([data]); if (t) sheets.push({ name: "JSON", rows: t, fixedHeader: true }); }
  if (!sheets.length) throw new Error("El JSON no tiene una lista de productos (se espera un arreglo de objetos, o un objeto que lo contenga).");
  return sheets;
}

// ---------- encabezados ----------
/** Detecta la fila de encabezados y separa los datos (con su número de fila real en el archivo). */
export function prepareSheet(s: RawSheet, org: { alias: string; field: string }[], forcedHeaderIndex?: number): Sheet {
  const idx = forcedHeaderIndex ?? (s.fixedHeader ? 0 : detectHeaderRow(s.rows, org));
  if (idx < 0) return { name: s.name, headers: [], headerLine: 0, rows: [], hidden: s.hidden, note: "No se encontraron encabezados" };
  const width = Math.max(0, ...s.rows.slice(idx).map((r) => r.length));
  const headRow = [...(s.rows[idx] ?? [])]; while (headRow.length < width) headRow.push(null);
  // se descartan columnas sin encabezado y sin datos
  const used = headRow.map((h, c) => !!cellText(h) || s.rows.slice(idx + 1).some((r) => cellText(r[c]) !== ""));
  const headers = uniqueHeaders(headRow).filter((_, c) => used[c]);
  const cols = headRow.map((_, c) => c).filter((c) => used[c]);
  const rows: DataRow[] = [];
  for (let i = idx + 1; i < s.rows.length; i++) {
    const r = s.rows[i] ?? [];
    rows.push({ line: s.fixedHeader ? i : i + 1, cells: cols.map((c) => (r[c] === undefined ? null : r[c])) });
  }
  return { name: s.name, headers, headerLine: s.fixedHeader ? 0 : idx + 1, rows, hidden: s.hidden };
}
export const headerSignature = (headers: string[]) => [...new Set(headers.map(key).filter((h) => !/^columna [a-z]+$/.test(h)))].sort();
