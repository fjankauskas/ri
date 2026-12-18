// Campos estándar de la plataforma y reconocimiento automático de columnas (encabezados distintos para el mismo dato).
import { key, lev, cellText } from "./text";

export const FIELDS = [
  ["name", "Nombre del producto"],
  ["category", "Categoría"],
  ["subcategory", "Subcategoría"],
  ["description", "Descripción"],
  ["qty", "Cantidad disponible"],
  ["unit", "Unidad de medida"],
  ["price", "Precio unitario"],
  ["currency", "Moneda"],
  ["location", "Ubicación / depósito"],
  ["sku", "Código SKU"],
  ["barcode", "Código de barras"],
  ["status", "Estado del producto"],
  ["updated_at", "Fecha de actualización"],
  ["lot", "Lote"],
  ["expires", "Vencimiento"],
] as const;
export type StdField = (typeof FIELDS)[number][0];
/** Destino de una columna: un campo estándar, un campo personalizado ("custom:clave") o "" (ignorar). */
export type Target = StdField | `custom:${string}` | "";
export const FIELD_LABEL: Record<string, string> = Object.fromEntries(FIELDS);
export const isStd = (t: string): t is StdField => t in FIELD_LABEL;
export const targetLabel = (t: string, custom: { key: string; label: string }[] = []) =>
  !t ? "Ignorar" : isStd(t) ? FIELD_LABEL[t] : `${custom.find((c) => `custom:${c.key}` === t)?.label ?? t.slice(7)} (personalizado)`;

/** Sinónimos incorporados. El peso ordena cuando dos columnas compiten por el mismo campo. */
const SYN: Record<StdField, [string, number][]> = {
  name: [["producto", 10], ["nombre", 10], ["nombre del producto", 10], ["nombre producto", 10], ["articulo", 9], ["product", 9], ["product name", 10], ["name", 9], ["item", 6], ["mercaderia", 8], ["denominacion", 8], ["titulo", 6], ["insumo", 7], ["material", 6], ["detalle", 6], ["descripcion del producto", 9], ["descripcion articulo", 8]],
  description: [["descripcion", 8], ["description", 8], ["descripcion larga", 9], ["observaciones", 5], ["detalle largo", 7], ["notas", 4]],
  category: [["categoria", 10], ["category", 10], ["rubro", 9], ["familia", 8], ["grupo", 6], ["linea", 6], ["seccion", 6], ["tipo de producto", 7], ["tipo", 4]],
  subcategory: [["subcategoria", 10], ["sub categoria", 10], ["subcategory", 10], ["subrubro", 9], ["sub rubro", 9], ["subfamilia", 8], ["subgrupo", 7]],
  qty: [["cantidad", 10], ["cantidad disponible", 10], ["stock", 10], ["stock actual", 10], ["stock disponible", 10], ["existencia", 10], ["existencias", 10], ["existencia actual", 10], ["disponible", 9], ["saldo", 7], ["qty", 9], ["quantity", 9], ["cant", 9], ["unidades", 6], ["inventario", 6], ["on hand", 8], ["stock fisico", 9]],
  unit: [["unidad", 10], ["unidad de medida", 10], ["um", 10], ["u m", 10], ["udm", 9], ["medida", 9], ["unit", 9], ["uom", 9], ["unidad medida", 10], ["u medida", 9], ["unid medida", 9], ["presentacion", 4]],
  price: [["precio", 10], ["precio unitario", 10], ["precio unit", 10], ["valor unitario", 9], ["valor", 7], ["price", 9], ["unit price", 9], ["precio de venta", 8], ["precio venta", 8], ["pvp", 7], ["importe", 5], ["costo", 5], ["costo unitario", 6], ["precio lista", 7], ["precio de lista", 7]],
  currency: [["moneda", 10], ["divisa", 9], ["currency", 9], ["mon", 6], ["tipo de moneda", 9]],
  location: [["ubicacion", 10], ["deposito", 10], ["almacen", 9], ["sucursal", 8], ["location", 9], ["warehouse", 9], ["bodega", 8], ["local", 5]],
  sku: [["sku", 10], ["codigo", 9], ["cod", 8], ["codigo interno", 10], ["cod interno", 10], ["codigo articulo", 9], ["cod articulo", 9], ["codigo producto", 9], ["codigo de producto", 9], ["referencia", 7], ["ref", 7], ["id producto", 7], ["item code", 8], ["code", 7], ["art", 5], ["nro articulo", 8]],
  barcode: [["codigo de barras", 10], ["cod barras", 10], ["cod de barras", 10], ["codigo barras", 10], ["barcode", 10], ["ean", 10], ["ean13", 10], ["ean 13", 10], ["gtin", 10], ["upc", 9], ["codigo ean", 10]],
  status: [["estado", 10], ["status", 9], ["situacion", 7], ["activo", 6], ["condicion", 5]],
  updated_at: [["fecha de actualizacion", 10], ["fecha actualizacion", 10], ["actualizado", 8], ["ultima actualizacion", 10], ["updated at", 9], ["fecha modificacion", 9], ["fecha", 5], ["fecha stock", 8]],
  lot: [["lote", 10], ["lot", 9], ["batch", 9], ["nro lote", 10], ["numero de lote", 10], ["n lote", 10], ["partida", 7]],
  expires: [["vencimiento", 10], ["vence", 9], ["fecha de vencimiento", 10], ["fecha vencimiento", 10], ["fecha venc", 9], ["venc", 8], ["caducidad", 9], ["expira", 8], ["expiration", 9], ["fecha de caducidad", 9]],
};
const SYN_INDEX = new Map<string, { field: StdField; w: number }>();
for (const [f, list] of Object.entries(SYN) as [StdField, [string, number][]][]) for (const [s, w] of list) {
  const k = key(s); const cur = SYN_INDEX.get(k); if (!cur || cur.w < w) SYN_INDEX.set(k, { field: f, w });
}
export const BUILTIN_SYNONYMS = () => [...SYN_INDEX.entries()].map(([alias, v]) => ({ alias, field: v.field })).sort((a, b) => a.field.localeCompare(b.field));

/** Unidad o moneda indicada en el encabezado: "Stock (kg)", "Precio en USD", "Cantidad [u]". */
export function headerHint(h: string): string {
  const m = h.match(/[([]\s*([^)\]]+?)\s*[)\]]\s*$/) ?? h.match(/\s(?:en|x|por)\s+([a-zA-Z$€]{1,12})\s*$/i);
  return m ? m[1].trim() : "";
}
const stripHint = (h: string) => { const hint = headerHint(h); return hint ? h.replace(/[([]\s*[^)\]]+?\s*[)\]]\s*$/, "").replace(/\s(?:en|x|por)\s+[a-zA-Z$€]{1,12}\s*$/i, "").trim() : h; };

export type Match = { target: Target; confidence: "empresa" | "proveedor" | "exacto" | "aproximado" | "ninguna"; score: number };
/** Qué campo parece ser un encabezado. Primero el diccionario de la empresa, después los sinónimos incorporados (exacto, contenido, tipeo). */
export function matchHeader(header: string, org: { alias: string; field: string }[]): Match {
  const k = key(header), k2 = key(stripHint(header));
  const o = org.find((a) => key(a.alias) === k || key(a.alias) === k2);
  if (o) return { target: o.field as Target, confidence: "empresa", score: 100 };
  for (const kk of [k, k2]) { const s = SYN_INDEX.get(kk); if (s) return { target: s.field, confidence: "exacto", score: 50 + s.w }; }
  // claves anidadas de JSON ("precio.moneda", "stock/actual"): manda el último tramo
  const parts = header.split(/[./]/).map((x) => key(x)).filter(Boolean);
  if (parts.length > 1) for (let i = parts.length - 1; i >= 0; i--) { const s = SYN_INDEX.get(parts.slice(i).join(" ")) ?? SYN_INDEX.get(parts[i]); if (s) return { target: s.field, confidence: "exacto", score: 45 + s.w }; }
  // el encabezado contiene un sinónimo completo ("stock actual deposito" contiene "stock actual")
  let best: { field: StdField; w: number; len: number; pos: number } | null = null;
  const words = ` ${k2} `;
  for (const [s, v] of SYN_INDEX) {
    const pos = words.lastIndexOf(` ${s} `);
    if (s.length < 3 || pos < 0) continue;
    if (!best || s.length > best.len || (s.length === best.len && (pos > best.pos || (pos === best.pos && v.w > best.w)))) best = { field: v.field, w: v.w, len: s.length, pos };
  }
  if (best) return { target: best.field, confidence: "aproximado", score: 20 + best.w };
  // error de tipeo ("cantida", "precioo")
  for (const [s, v] of SYN_INDEX) if (s.length >= 5 && lev(k2, s) === 1) return { target: v.field, confidence: "aproximado", score: 10 + v.w };
  return { target: "", confidence: "ninguna", score: 0 };
}

/** Asigna columnas a campos: cada campo estándar a una sola columna (la de mayor puntaje). */
export function autoMap(headers: string[], org: { alias: string; field: string }[], saved?: Record<string, string>): Record<string, Match> {
  const out: Record<string, Match> = {};
  const cand = headers.map((h) => {
    if (saved && h in saved) return { h, m: { target: saved[h] as Target, confidence: "proveedor", score: 200 } as Match };
    return { h, m: matchHeader(h, org) };
  });
  const taken = new Map<string, string>();
  for (const { h, m } of [...cand].sort((a, b) => b.m.score - a.m.score)) {
    if (m.target && isStd(m.target) && taken.has(m.target)) { out[h] = { target: "", confidence: "ninguna", score: 0 }; continue; }
    if (m.target) taken.set(m.target, h);
    out[h] = m;
  }
  // "Descripción" sola hace de nombre si no hay columna de nombre
  if (!taken.has("name") && taken.has("description")) { const h = taken.get("description")!; out[h] = { ...out[h], target: "name" }; }
  return out;
}

/** Igual que autoMap pero hoja por hoja: cada hoja puede tener su propia columna de cantidad, nombre, etc. */
export function autoMapSheets(sheets: string[][], org: { alias: string; field: string }[], saved?: Record<string, string>): Record<string, Match> {
  const out: Record<string, Match> = {};
  for (const hs of sheets) { const m = autoMap(hs, org, saved); for (const [h, x] of Object.entries(m)) if (!(h in out) || (!out[h].target && x.target)) out[h] = x; }
  return out;
}

/** Fila de encabezados: la que más se parece a encabezados conocidos entre las primeras 30. */
export function detectHeaderRow(rows: unknown[][], org: { alias: string; field: string }[]): number {
  let best = -1, bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const r = rows[i] ?? [];
    const texts = r.map(cellText).filter(Boolean);
    if (texts.length < 2) continue;
    const textual = r.filter((c) => typeof c === "string" && c.trim() && !/^[\d.,\s$-]+$/.test(c)).length;
    const known = texts.filter((t) => matchHeader(t, org).target).length;
    const score = known * 10 + textual;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

/** Encabezados únicos y legibles: vacíos → "Columna C", repetidos → "Precio (2)". */
export function uniqueHeaders(raw: unknown[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((c, i) => {
    let h = cellText(c) || `Columna ${colName(i)}`;
    const k = key(h); const n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
    if (n > 1) h = `${h} (${n})`;
    return h;
  });
}
export function colName(i: number): string { let s = ""; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; }
