// Formato con que el navegador envía el archivo ya leído al servidor, y filas que recibe la función SQL import_legacy_stock.
import { z } from "zod";
import type { Cell, Sheet } from "./read";
import { importable, type Analysis, type Options, type RowResult } from "./engine";

type WireCell = string | number | boolean | null | { $d: string };
export const toWire = (c: Cell): WireCell => (c instanceof Date ? { $d: c.toISOString() } : c);
export const fromWire = (c: WireCell): Cell => (c && typeof c === "object" ? new Date(c.$d) : c);

const cell = z.union([z.string().max(5000), z.number(), z.boolean(), z.null(), z.object({ $d: z.string().max(40) })]);
const unitChoice = z.union([z.object({ unit: z.string().max(20), factor: z.number().positive().finite() }), z.object({ skip: z.literal(true) })]);
export const PayloadSchema = z.object({
  fileName: z.string().max(255),
  fileKind: z.enum(["xlsx", "json", "csv"]),
  sheets: z.array(z.object({
    name: z.string().max(200),
    headers: z.array(z.string().max(300)).max(300),
    headerLine: z.number().int().min(0),
    rows: z.array(z.tuple([z.number().int().min(0), z.array(cell).max(300)])).max(10000),
  })).min(1).max(50),
  options: z.object({
    mapping: z.record(z.string().max(300), z.string().max(140)),
    unitChoices: z.record(z.string().max(120), unitChoice),
    numberFormat: z.enum(["auto", "es", "en"]),
    warehouseId: z.string().uuid(),
    lot: z.string().max(60),
    currency: z.string().regex(/^[A-Z]{3}$/),
    createMissing: z.boolean(),
    updatePrices: z.boolean(),
    edits: z.record(z.string().max(260), z.record(z.string().max(20), z.string().max(5000))),
    excluded: z.array(z.string().max(260)).max(10000),
    included: z.array(z.string().max(260)).max(10000),
  }),
  expected: z.array(z.string().max(260)).max(10000),
  profile: z.object({ save: z.boolean(), id: z.string().uuid().nullable(), name: z.string().max(120), supplierId: z.string().uuid().nullable() }),
});
export type Payload = z.infer<typeof PayloadSchema>;

export function sheetsToWire(sheets: Sheet[]): Payload["sheets"] {
  return sheets.map((s) => ({ name: s.name, headers: s.headers, headerLine: s.headerLine, rows: s.rows.map((r) => [r.line, r.cells.map(toWire)] as [number, WireCell[]]) }));
}
export function sheetsFromWire(w: Payload["sheets"]): Sheet[] {
  return w.map((s) => ({ name: s.name, headers: s.headers, headerLine: s.headerLine, rows: s.rows.map(([line, cells]) => ({ line, cells: cells.map(fromWire) })) }));
}
export const optionsFromWire = (o: Payload["options"]): Options => o as Options;

/** Filas para import_legacy_stock: las aprobadas con todo lo necesario y las demás solo como registro para corregirlas. */
export function rpcRows(a: Analysis) {
  return a.rows.map((r: RowResult) => {
    const base = { ref: r.id, sheet: r.sheet, line: r.line, original: r.original, normalized: r.record, conversions: r.conversions, messages: r.messages };
    if (!importable(r)) return { ...base, status: r.status === "excluded" ? "excluded" : "rejected" };
    const rec = r.record;
    return {
      ...base, status: "import",
      product_id: r.product.id, sku: r.product.sku, name: r.product.name, unit: r.product.unit,
      gtin: r.product.isNew ? r.product.gtin : null, set_price: r.setPrice,
      category: rec.categoria, subcategory: rec.subcategoria, description: rec.descripcion, attributes: rec.campos_personalizados,
      qty: r.qty ?? 0, lot: rec.lote, expires: rec.vencimiento, warehouse_id: r.warehouseId,
    };
  });
}
/** Diferencias entre lo que el usuario vio y lo que calcula el servidor con los datos actuales. */
export function diffExpected(a: Analysis, expected: string[]): string[] {
  const now = new Set(a.rows.filter(importable).map((r) => r.id)), was = new Set(expected);
  return [...[...was].filter((id) => !now.has(id)), ...[...now].filter((id) => !was.has(id))];
}
