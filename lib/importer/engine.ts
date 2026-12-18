// Motor de homologación de stock: toma las filas crudas de cualquier archivo, las mapea a los campos estándar,
// normaliza unidades/números/monedas/fechas, valida y decide qué filas se pueden importar. Es código puro:
// lo usa la vista previa en el navegador y lo vuelve a ejecutar el servidor antes de importar (misma lógica, mismos resultados).
import { validateGtin } from "@/lib/gs1/check";
import { cellText, isBlank, key, unitKey, fmt } from "./text";
import { FIELD_LABEL, headerHint, isStd, type StdField, type Target } from "./columns";
import { parseNumber, parsePrice, parseDateCell, formatEvidence, resolveCurrency, type NumFmt, type NumParse } from "./numbers";
import { resolveUnit, convert, BASE, CANON_BY, APP_UNITS, isCountLike, describeCanon, type UnitAlias, type UnitChoice, type UnitResolution } from "./units";
import type { Cell, Sheet } from "./read";
import { MAX_ROWS } from "./read";

export type Dictionary = {
  units: UnitAlias[];
  columns: { alias: string; field: string }[];
  categories: { alias: string; value: string }[];
  currencies: { alias: string; code: string }[];
  customFields: { key: string; label: string }[];
};
export const EMPTY_DICT: Dictionary = { units: [], columns: [], categories: [], currencies: [], customFields: [] };
export type CatalogProduct = { id: string; sku: string; name: string; unit: string; gtin: string | null; is_active: boolean };
export type Warehouse = { id: string; name: string };
export type Options = {
  mapping: Record<string, Target>;
  unitChoices: Record<string, UnitChoice>;
  numberFormat: NumFmt;
  warehouseId: string;
  lot: string;
  currency: string;
  createMissing: boolean;
  updatePrices: boolean;
  edits: Record<string, Partial<Record<StdField, string>>>;
  excluded: string[];
  included: string[];
};
export type Msg = { level: "error" | "review" | "warning" | "info"; text: string; field?: StdField };
export type Conversion = { campo: string; original: string; normalizado: string | number | null; regla: string };
export type RowStatus = "ok" | "warning" | "review" | "duplicate" | "error" | "excluded";
export type StdRecord = {
  producto: string; categoria: string | null; subcategoria: string | null; descripcion: string | null;
  cantidad: number | null; unidad: string | null; precio_unitario: number | null; moneda: string | null;
  sku: string; codigo_barras: string | null; ubicacion: string | null; deposito: string | null;
  lote: string; vencimiento: string | null; estado: string | null; fecha_actualizacion: string | null;
  disponible: boolean; campos_personalizados: Record<string, string>;
};
export type RowResult = {
  id: string; sheet: string; line: number; status: RowStatus; messages: Msg[];
  original: Record<string, Cell>;
  values: Partial<Record<StdField, string>>;
  record: StdRecord;
  conversions: Conversion[];
  product: { id: string | null; sku: string; name: string; unit: string | null; gtin: string | null; isNew: boolean; matchedBy?: "sku" | "barcode" | "name" };
  warehouseId: string | null; qty: number | null; setPrice: number | null; unitToken: string | null; unitRes: UnitResolution | null;
};
export type UnitSummary = { token: string; example: string; rows: number; resolution: UnitResolution | { kind: "empty" }; targets: string[] };
export type Analysis = {
  rows: RowResult[];
  units: UnitSummary[];
  numberFormat: "es" | "en" | "auto"; numberReason: string; ambiguousNumbers: number;
  globalErrors: string[];
  counts: Record<RowStatus, number> & { total: number; empty: number; importable: number; newProducts: number };
};

const INACTIVE = ["inactivo", "inactiva", "discontinuado", "discontinuada", "baja", "dado de baja", "no disponible", "sin stock", "agotado", "bloqueado", "suspendido", "no"];
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const r2 = (x: number) => Math.round(x * 100) / 100;
const gtin14 = (g: string) => g.padStart(14, "0");
const slug = (name: string) => key(name).toUpperCase().replace(/[^A-Z0-9 ]/g, "").trim().split(" ").filter(Boolean).join("-").slice(0, 24).replace(/-+$/, "") || "PRODUCTO";

/** Cuál es el formato numérico del archivo, según los números escritos como texto en las columnas de cantidad y precio. */
function decideFormat(sheets: Sheet[], cols: (sheet: Sheet) => number[], requested: NumFmt): { fmt: "es" | "en" | "auto"; reason: string } {
  if (requested !== "auto") return { fmt: requested, reason: requested === "es" ? "elegido: 1.234,56" : "elegido: 1,234.56" };
  let es = 0, en = 0;
  for (const s of sheets) { const cs = cols(s); for (const r of s.rows) for (const c of cs) { const e = formatEvidence(r.cells[c]); if (e === "es") es++; else if (e === "en") en++; } }
  if (es && !en) return { fmt: "es", reason: `detectado: coma decimal (${es} valores como «2,5» o «1.234,56»)` };
  if (en && !es) return { fmt: "en", reason: `detectado: punto decimal (${en} valores como «2.5» o «1,234.56»)` };
  if (es && en) return { fmt: "auto", reason: `el archivo mezcla formatos (${es} con coma decimal y ${en} con punto decimal)` };
  return { fmt: "auto", reason: "no hay números con decimales que permitan deducirlo" };
}

export function analyze(sheets: Sheet[], dict: Dictionary, catalog: CatalogProduct[], warehouses: Warehouse[], o: Options): Analysis {
  const globalErrors: string[] = [];
  // --- mapeo de columnas ---
  const usedTargets = new Map<string, string[]>();
  for (const s of sheets) for (const h of s.headers) { const t = o.mapping[h]; if (t) usedTargets.set(t, [...new Set([...(usedTargets.get(t) ?? []), h])]); }
  for (const [t, hs] of usedTargets) if (hs.length > 1 && isStd(t)) {
    // dos columnas al mismo campo solo es problema si están en la misma hoja
    for (const s of sheets) { const inSheet = s.headers.filter((h) => o.mapping[h] === t); if (inSheet.length > 1) globalErrors.push(`En «${s.name}» hay dos columnas asignadas a «${FIELD_LABEL[t]}»: ${inSheet.join(" y ")}. Dejá una sola.`); }
  }
  if (!usedTargets.has("qty")) globalErrors.push("Falta asignar la columna de «Cantidad disponible».");
  if (!usedTargets.has("name") && !usedTargets.has("sku") && !usedTargets.has("barcode")) globalErrors.push("Asigná al menos una columna que identifique el producto: nombre, SKU o código de barras.");
  if (!warehouses.length) globalErrors.push("No hay depósitos: creá uno en «Productos y stock» antes de importar.");
  else if (!warehouses.some((w) => w.id === o.warehouseId)) globalErrors.push("Elegí el depósito donde se carga el stock.");
  const total = sheets.reduce((a, s) => a + s.rows.length, 0);
  if (total > MAX_ROWS) globalErrors.push(`El archivo tiene ${total} filas y el máximo por importación es ${MAX_ROWS}. Dividilo en partes.`);

  const colOf = (s: Sheet, t: string) => s.headers.findIndex((h) => o.mapping[h] === t);
  const { fmt: numFmt, reason } = decideFormat(sheets, (s) => ["qty", "price"].map((t) => colOf(s, t)).filter((c) => c >= 0), o.numberFormat);

  // --- índices del catálogo ---
  const bySku = new Map<string, CatalogProduct>(), byGtin = new Map<string, CatalogProduct>(), byName = new Map<string, CatalogProduct[]>();
  for (const p of catalog) {
    bySku.set(p.sku.toLowerCase(), p);
    if (!p.is_active) continue;
    if (p.gtin) byGtin.set(gtin14(p.gtin), p);
    const k = key(p.name); byName.set(k, [...(byName.get(k) ?? []), p]);
  }
  const whByName = new Map(warehouses.map((w) => [key(w.name), w]));
  const defWh = warehouses.find((w) => w.id === o.warehouseId) ?? null;
  const takenSkus = new Set(catalog.map((p) => p.sku.toLowerCase()));
  const genByName = new Map<string, string>();
  const excluded = new Set(o.excluded), included = new Set(o.included);
  const lot0 = o.lot.trim() || "INICIAL";

  const rows: RowResult[] = [];
  let empty = 0, ambiguousNumbers = 0;
  for (const s of sheets) {
    const col: Partial<Record<StdField, number>> = {};
    const custom: [string, number][] = [];
    s.headers.forEach((h, i) => { const t = o.mapping[h]; if (!t) return; if (isStd(t)) { if (col[t] === undefined) col[t] = i; } else if (t.startsWith("custom:")) custom.push([t.slice(7), i]); });
    const qtyHint = col.qty !== undefined ? headerHint(s.headers[col.qty]) : "";
    const priceHint = col.price !== undefined ? headerHint(s.headers[col.price]) : "";

    for (const dr of s.rows) {
      const id = `${s.name}!${dr.line}`;
      if (dr.cells.every(isBlank) && !o.edits[id]) { empty++; continue; }
      const ed = o.edits[id] ?? {};
      const raw = (f: StdField): Cell => (f in ed ? (ed[f] ?? "") : col[f] !== undefined ? dr.cells[col[f]!] : null);
      const txt = (f: StdField) => cellText(raw(f));
      const msgs: Msg[] = [];
      const err = (text: string, field?: StdField) => msgs.push({ level: "error", text, field });
      const rev = (text: string, field?: StdField) => msgs.push({ level: "review", text, field });
      const warn = (text: string, field?: StdField) => msgs.push({ level: "warning", text, field });
      const info = (text: string, field?: StdField) => msgs.push({ level: "info", text, field });
      const conv: Conversion[] = [];
      const original: Record<string, Cell> = {};
      s.headers.forEach((h, i) => { const v = dr.cells[i]; if (!isBlank(v)) original[h] = v instanceof Date ? cellText(v) : v; });
      for (const f of Object.keys(ed) as StdField[]) {
        const before = col[f] !== undefined ? cellText(dr.cells[col[f]!]) : "";
        if ((ed[f] ?? "") !== before) conv.push({ campo: FIELD_LABEL[f] ?? f, original: before, normalizado: ed[f] ?? "", regla: "corregido a mano en la vista previa" });
      }
      const values: Partial<Record<StdField, string>> = {};
      for (const f of Object.keys(FIELD_LABEL) as StdField[]) { const v = txt(f); if (v) values[f] = v; }

      // fila de totales: texto "Total…" sin código
      let status: RowStatus | null = null;
      const firstText = dr.cells.map(cellText).find(Boolean) ?? "";
      if (/^(sub)?total(es)?\b/i.test(firstText) && !txt("sku") && !txt("barcode") && !included.has(id) && !o.edits[id]) { status = "excluded"; info("Parece una fila de totales: no se importa (podés incluirla si es un producto)."); }

      // --- identificación del producto ---
      const name = txt("name").replace(/\s+/g, " ");
      let sku = txt("sku");
      const barcodeRaw = txt("barcode").replace(/[\s-]/g, "");
      let gtin: string | null = null;
      if (barcodeRaw) {
        const g = validateGtin(barcodeRaw);
        if (g.ok) gtin = barcodeRaw; else warn(`Código de barras «${txt("barcode")}» inválido (${g.error}): no se guarda como GTIN.`, "barcode");
      }
      if (sku.length > 64) err("El SKU tiene más de 64 caracteres.", "sku");
      if (name.length > 200) err("El nombre tiene más de 200 caracteres.", "name");
      let p: CatalogProduct | undefined = sku ? bySku.get(sku.toLowerCase()) : undefined;
      let matchedBy: "sku" | "barcode" | "name" | undefined = p ? "sku" : undefined;
      if (p && !p.is_active) { err(`El SKU ${p.sku} es de un producto dado de baja («${p.name}»).`, "sku"); p = undefined; matchedBy = undefined; }
      const g14 = gtin ? gtin14(gtin) : null;
      const owner = g14 ? byGtin.get(g14) : undefined;
      if (p && owner && owner.id !== p.id) err(`El código de barras ${gtin} ya es del producto «${owner.name}» (SKU ${owner.sku}).`, "barcode");
      else if (p && gtin && p.gtin && gtin14(p.gtin) !== g14) warn(`El producto ya tiene el GTIN ${p.gtin}; no se cambia.`, "barcode");
      if (!p && !sku && owner) { p = owner; matchedBy = "barcode"; info(`Producto encontrado por código de barras: SKU ${owner.sku}.`, "barcode"); }
      else if (!p && sku && owner) err(`El código de barras ${gtin} ya es del producto «${owner.name}» (SKU ${owner.sku}), no del SKU ${sku}.`, "barcode");
      if (!p && !sku && !gtin && name && !msgs.some((m) => m.level === "error")) {
        const same = byName.get(key(name)) ?? [];
        if (same.length === 1) { p = same[0]; matchedBy = "name"; warn(`Sin SKU: se vinculó por nombre al producto existente SKU ${p.sku}. Verificá que sea el mismo.`, "name"); }
        else if (same.length > 1) err(`Hay ${same.length} productos llamados «${name}»: indicá el SKU.`, "sku");
      }
      if (!p && sku && name) { const same = (byName.get(key(name)) ?? []).filter((x) => x.sku.toLowerCase() !== sku.toLowerCase()); if (same.length) warn(`Posible duplicado: ya existe «${same[0].name}» con SKU ${same[0].sku}. Si es el mismo producto, corregí el SKU.`, "sku"); }
      const isNew = !p;
      if (isNew) {
        if (!name) err(sku || gtin ? "El producto no existe en tu catálogo y la fila no tiene nombre para crearlo." : "Producto sin nombre ni código.", "name");
        else if (!o.createMissing) err("El producto no existe en tu catálogo. Activá «Crear los productos que no existan» o cargalo antes.", "sku");
        if (!sku && name) {
          const nk = key(name);
          sku = genByName.get(nk) ?? "";
          if (!sku) { const base = slug(name); let c = base, i = 2; while (takenSkus.has(c.toLowerCase())) c = `${base}-${i++}`; sku = c; takenSkus.add(c.toLowerCase()); genByName.set(nk, c); }
          warn(`Sin SKU: se crea con el SKU ${sku}.`, "sku");
          conv.push({ campo: "sku", original: "", normalizado: sku, regla: "SKU generado a partir del nombre" });
        }
      } else if (name && key(name) !== key(p!.name)) info(`En tu catálogo se llama «${p!.name}»; el nombre no se cambia.`, "name");

      // --- cantidad y unidad ---
      let qty: number | null = null, targetUnit: string | null = p?.unit ?? null, mult = 1, unitToken: string | null = null, unitRes: UnitResolution | null = null;
      const qRaw = raw("qty");
      let qNum: number | null = null, embedded = "";
      if (isBlank(qRaw)) err("Falta la cantidad.", "qty");
      else {
        const q: NumParse = parseNumber(qRaw, numFmt);
        if (q.ok) { qNum = q.value; embedded = q.rest; if (q.how) warn(`Cantidad «${cellText(qRaw)}»: ${q.how}.`, "qty"); }
        else if (q.ambiguous) { ambiguousNumbers++; rev(`«${q.raw}» puede ser ${fmt(q.asEs)} o ${fmt(q.asEn)}: elegí el formato numérico del archivo.`, "qty"); embedded = q.rest; }
        else err(`Cantidad inválida: ${q.error}.`, "qty");
      }
      if (qNum !== null && qNum < 0) { err("Cantidad negativa: la carga de stock antiguo no admite negativos (para descontar usá un ajuste).", "qty"); qNum = null; }
      const colUnit = txt("unit");
      if (embedded && colUnit && unitKey(embedded) !== unitKey(colUnit)) {
        const a = resolveUnit(embedded, dict.units, o.unitChoices), b = resolveUnit(colUnit, dict.units, o.unitChoices);
        const same = a.kind === "ok" && b.kind === "ok" && a.canon.code === b.canon.code && a.factor === b.factor;
        if (!same) err(`La cantidad dice «${embedded}» y la columna de unidad «${colUnit}».`, "unit");
      }
      let unitRaw = colUnit || embedded;
      let unitFrom = colUnit ? "" : embedded ? "tomada de la celda de cantidad" : "";
      if (!unitRaw && qtyHint && resolveUnit(qtyHint, dict.units, o.unitChoices).kind !== "unknown") { unitRaw = qtyHint; unitFrom = `tomada del encabezado «${s.headers[col.qty!]}»`; }
      if (!unitRaw) {
        unitToken = "";
        const ch = o.unitChoices[""];
        if (ch && "skip" in ch) { unitRes = { kind: "skip", token: "" }; status = status ?? "excluded"; info("Fila sin unidad: marcaste no importar las filas sin unidad."); }
        else if (!isNew && !ch) { warn(`Sin unidad: se usa la del producto (${p!.unit}).`, "unit"); if (qNum !== null) { qty = qNum; conv.push({ campo: "unidad", original: "", normalizado: p!.unit, regla: "sin unidad en el archivo: se usó la del producto" }); } }
        else if (ch) unitRaw = "\u0000";   // decisión para "(sin unidad)"
        else rev("Sin unidad: elegí en el paso 3 qué unidad tienen las filas sin unidad.", "unit");
      }
      if (unitRaw) {
        const sameOdd = !isNew && !CANON_BY.has(p!.unit) && unitRaw !== "\u0000" && unitKey(unitRaw) === unitKey(p!.unit);
        const res: UnitResolution = sameOdd ? { kind: "ok", canon: { code: p!.unit, label: p!.unit, dim: "count", toBase: 1 }, factor: 1, source: "maestro", token: unitKey(unitRaw) } : unitRaw === "\u0000" ? (() => { const ch = o.unitChoices[""] as { unit: string; factor: number }; const c = CANON_BY.get(ch.unit); return c ? ({ kind: "ok", canon: c, factor: ch.factor, source: "decision", token: "" } as UnitResolution) : ({ kind: "unknown", token: "" } as UnitResolution); })() : resolveUnit(unitRaw, dict.units, o.unitChoices);
        unitToken = res.token; unitRes = res;
        const shown = unitRaw === "\u0000" ? "(sin unidad)" : unitRaw;
        if (res.kind === "ambiguous") rev(`Unidad ambigua «${shown}»: ${res.why}. Confirmala en el paso 3.`, "unit");
        else if (res.kind === "unknown") rev(`Unidad desconocida «${shown}»: indicá a qué equivale en el paso 3.`, "unit");
        else if (res.kind === "skip") { status = status ?? "excluded"; info(`Marcaste no importar las filas con unidad «${shown}».`, "unit"); }
        else {
          const srcLabel = unitRaw === "\u0000" ? "(sin unidad)" : unitRaw.trim();
          if (!isNew && !CANON_BY.has(p!.unit)) {
            if (sameOdd) { targetUnit = p!.unit; mult = 1; if (qNum !== null) qty = qNum; }
            else err(`El producto se mide en «${p!.unit}» (no estándar) y el archivo dice «${shown}»: cargá la cantidad en ${p!.unit}.`, "unit");
          } else {
            targetUnit = isNew ? BASE[res.canon.dim] : p!.unit;
            const c = convert(1, res.canon, res.factor, targetUnit, srcLabel);
            if (!c.ok) err(`Inconsistencia entre unidad y producto: ${c.error}${isNew ? "" : ` (el producto «${p!.name}» se mide en ${p!.unit})`}.`, "unit");
            else {
              mult = c.mult;
              const src = res.source === "maestro" ? "diccionario maestro" : res.source === "empresa" ? "diccionario de la empresa" : "confirmado en la importación";
              if (qNum !== null) {
                qty = Number((qNum * mult).toPrecision(12));
                conv.push({ campo: "cantidad", original: embedded ? cellText(qRaw) : `${cellText(qRaw)} ${srcLabel}`, normalizado: `${fmt(r4(qty))} ${targetUnit}`, regla: `${c.rule} · ${src}${unitFrom ? ` · unidad ${unitFrom}` : ""}` });
              }
              if (!APP_UNITS.includes(targetUnit) && isNew) err(`La unidad ${targetUnit} no se puede usar en un producto.`, "unit");
            }
          }
        }
      }
      if (qty !== null) {
        const q4 = r4(qty);
        if (q4 === 0 && qty > 0) { err(`Cantidad demasiado chica: ${fmt(qty)} ${targetUnit} se redondea a 0 (la app guarda 4 decimales).`, "qty"); qty = null; }
        else {
          if (Math.abs(q4 - qty) > 1e-9) warn(`Se redondeó la cantidad a 4 decimales: ${fmt(q4)} ${targetUnit}.`, "qty");
          qty = q4;
          if (qty >= 1e13) { err("Cantidad demasiado grande.", "qty"); qty = null; }
          else if (qty === 0) warn(isNew ? "Cantidad 0: se crea el producto sin stock." : "Cantidad 0: no se carga stock.", "qty");
          else if (targetUnit && isCountLike(targetUnit) && !Number.isInteger(qty)) warn(`Cantidad con decimales (${fmt(qty)}) en una unidad que se cuenta (${targetUnit}). Revisá que la unidad sea correcta.`, "qty");
        }
      }

      // --- precio y moneda ---
      let price: number | null = null, currency: string | null = null, setPrice: number | null = null;
      const curCol = txt("currency");
      const pRaw = raw("price");
      let curSym = "";
      if (!isBlank(pRaw)) {
        const pp = parsePrice(pRaw, numFmt); curSym = pp.currency;
        if (pp.num.ok) price = pp.num.value;
        else if (pp.num.ambiguous) { ambiguousNumbers++; rev(`Precio «${pp.num.raw}» puede ser ${fmt(pp.num.asEs)} o ${fmt(pp.num.asEn)}: elegí el formato numérico del archivo.`, "price"); }
        else err(`Precio con formato incorrecto: ${pp.num.error}.`, "price");
        if (price !== null && price < 0) { err("Precio negativo.", "price"); price = null; }
      }
      const curs: { from: string; r: ReturnType<typeof resolveCurrency> }[] = [];
      if (curSym) curs.push({ from: `símbolo «${curSym}»`, r: resolveCurrency(curSym, dict.currencies, o.currency) });
      if (curCol) curs.push({ from: `columna moneda «${curCol}»`, r: resolveCurrency(curCol, dict.currencies, o.currency) });
      if (!curSym && !curCol && priceHint && resolveCurrency(priceHint, dict.currencies, o.currency).ok) curs.push({ from: `encabezado «${s.headers[col.price!]}»`, r: resolveCurrency(priceHint, dict.currencies, o.currency) });
      for (const c of curs) if (!c.r.ok) (isBlank(pRaw) ? warn : err)(`Moneda inválida: ${c.r.error}.`, "currency");
      const okCurs = curs.filter((c) => c.r.ok) as { from: string; r: { ok: true; code: string; rule?: string } }[];
      if (okCurs.length > 1 && okCurs[0].r.code !== okCurs[1].r.code) err(`Moneda inconsistente: ${okCurs[0].from} = ${okCurs[0].r.code} y ${okCurs[1].from} = ${okCurs[1].r.code}.`, "currency");
      if (price !== null) {
        currency = okCurs[0]?.r.code ?? o.currency;
        const cr = okCurs[0]?.r.rule; if (cr) conv.push({ campo: "moneda", original: okCurs[0].from, normalizado: currency, regla: cr });
        if (mult !== 1 && targetUnit) {
          const per = price / mult;
          conv.push({ campo: "precio_unitario", original: `${cellText(pRaw)} por ${unitRaw && unitRaw !== "\u0000" ? unitRaw.trim() : "unidad del archivo"}`, normalizado: `${fmt(r2(per))} por ${targetUnit}`, regla: `precio ÷ ${fmt(mult)} (misma conversión que la cantidad)` });
          price = per;
        }
        if (Math.abs(r2(price) - price) > 1e-9) warn(`Precio redondeado a 2 decimales: ${fmt(r2(price))}.`, "price");
        price = r2(price);
        if (price >= 1e14) { err("Precio demasiado grande.", "price"); price = null; }
        else if (currency !== "ARS") warn(`Precio en ${currency}: queda registrado en la importación pero no se aplica al producto (los precios de la app están en pesos).`, "price");
        else if (isNew || o.updatePrices) setPrice = price;
        else info("El precio del producto existente no se modifica (activá «Actualizar precios» para hacerlo).", "price");
      }

      // --- lote, vencimiento, depósito, fechas y textos ---
      const lot = (txt("lot") || lot0).slice(0, 200);
      if (lot.length > 60) err("El lote tiene más de 60 caracteres.", "lot");
      if (!txt("lot")) conv.push({ campo: "lote", original: "", normalizado: lot, regla: "sin lote en el archivo: lote por defecto" });
      let expires: string | null = null;
      const ex = parseDateCell(raw("expires"));
      if (!ex.ok) err(`Vencimiento inválido: ${ex.error}.`, "expires");
      else { expires = ex.value; if (ex.rule) conv.push({ campo: "vencimiento", original: cellText(raw("expires")), normalizado: expires, regla: ex.rule }); if (expires && expires < new Date().toISOString().slice(0, 10)) warn(`El lote está vencido (${expires}).`, "expires"); }
      let updatedAt: string | null = null;
      const up = parseDateCell(raw("updated_at"));
      if (!up.ok) warn(`Fecha de actualización ignorada: ${up.error}.`, "updated_at"); else updatedAt = up.value;
      const loc = txt("location");
      let wh = defWh;
      if (loc) {
        const w = whByName.get(key(loc));
        if (w) wh = w;
        else if (defWh) warn(`La ubicación «${loc}» no es un depósito: se carga en «${defWh.name}» y la ubicación queda registrada.`, "location");
      }
      let category = txt("category") || null;
      if (category) { const c = dict.categories.find((a) => key(a.alias) === key(category!)); if (c && c.value !== category) { conv.push({ campo: "categoria", original: category, normalizado: c.value, regla: "diccionario de categorías" }); category = c.value; } }
      const estado = txt("status") || null;
      const inactive = !!estado && INACTIVE.includes(key(estado));
      if (inactive) warn(`El archivo marca el producto como «${estado}».`, "status");
      const customVals: Record<string, string> = {};
      for (const [k, i] of custom) { const v = cellText(dr.cells[i]); if (v) customVals[k] = v; }

      const totals = status === "excluded" && msgs[0]?.text.startsWith("Parece una fila de totales");
      if (totals) { msgs.splice(1); conv.length = 0; }
      const errors = msgs.some((m) => m.level === "error"), reviews = msgs.some((m) => m.level === "review");
      if (excluded.has(id)) status = "excluded";
      else if (included.has(id) && status === "excluded") status = null;
      if (!status) status = errors ? "error" : reviews ? "review" : msgs.some((m) => m.level === "warning") ? "warning" : "ok";
      const prodName = p?.name ?? name;
      rows.push({
        id, sheet: s.name, line: dr.line, status, messages: msgs, original, values,
        record: {
          producto: prodName, categoria: category, subcategoria: txt("subcategory") || null, descripcion: txt("description") || null,
          cantidad: qty, unidad: targetUnit, precio_unitario: price, moneda: price !== null ? currency : null,
          sku: p?.sku ?? sku, codigo_barras: gtin ?? (barcodeRaw || null), ubicacion: loc || (wh?.name ?? null), deposito: wh?.name ?? null,
          lote: lot, vencimiento: expires, estado, fecha_actualizacion: updatedAt,
          disponible: (qty ?? 0) > 0 && !inactive, campos_personalizados: customVals,
        },
        conversions: conv,
        product: { id: p?.id ?? null, sku: p?.sku ?? sku, name: prodName, unit: targetUnit, gtin: isNew ? gtin : p!.gtin, isNew, matchedBy },
        warehouseId: wh?.id ?? null, qty, setPrice, unitToken, unitRes,
      });
    }
  }

  // --- coherencia entre filas: productos nuevos repetidos, duplicados y códigos repetidos ---
  const live = (r: RowResult) => r.status !== "error" && r.status !== "excluded";
  const newRef = new Map<string, RowResult>();
  for (const r of rows) {
    if (!r.product.isNew || !live(r)) continue;
    const k = r.product.sku.toLowerCase(), ref = newRef.get(k);
    if (!ref) { newRef.set(k, r); continue; }
    if (ref.product.unit && r.product.unit && ref.product.unit !== r.product.unit) { r.messages.push({ level: "error", text: `El SKU ${r.product.sku} aparece con otra unidad en la fila ${ref.sheet}!${ref.line} (${ref.product.unit} y ${r.product.unit}).`, field: "unit" }); r.status = "error"; }
    else if (key(ref.product.name) !== key(r.product.name)) { r.messages.push({ level: "warning", text: `El SKU ${r.product.sku} tiene otro nombre en la fila ${ref.sheet}!${ref.line}: se crea como «${ref.product.name}».`, field: "name" }); if (r.status === "ok") r.status = "warning"; r.product.name = ref.product.name; r.record.producto = ref.product.name; }
    if (ref.product.gtin && r.product.gtin && ref.product.gtin !== r.product.gtin) { r.messages.push({ level: "error", text: `El SKU ${r.product.sku} tiene otro código de barras en la fila ${ref.sheet}!${ref.line}.`, field: "barcode" }); r.status = "error"; }
    r.product.gtin = ref.product.gtin ?? r.product.gtin;
    if (!ref.product.gtin && r.product.gtin) ref.product.gtin = r.product.gtin;
  }
  const seenGtin = new Map<string, RowResult>();
  for (const r of rows) {
    if (!live(r) || !r.product.isNew || !r.product.gtin) continue;
    const g = gtin14(r.product.gtin), prev = seenGtin.get(g);
    if (prev && prev.product.sku.toLowerCase() !== r.product.sku.toLowerCase()) { r.messages.push({ level: "error", text: `El código de barras ${r.product.gtin} ya está en la fila ${prev.sheet}!${prev.line} con otro SKU (${prev.product.sku}).`, field: "barcode" }); r.status = "error"; }
    else if (!prev) seenGtin.set(g, r);
  }
  const seen = new Map<string, RowResult>(), seenName = new Map<string, RowResult>();
  for (const r of rows) {
    if (!live(r)) continue;
    const pk = r.product.id ?? `new:${r.product.sku.toLowerCase()}`;
    const dk = `${pk}|${r.record.lote.toLowerCase()}|${r.warehouseId}`;
    const prev = seen.get(dk);
    if (prev) {
      if (included.has(r.id)) { r.messages.push({ level: "warning", text: `Repite producto, lote y depósito de la fila ${prev.sheet}!${prev.line}: incluida, las cantidades se suman.` }); if (r.status === "ok") r.status = "warning"; }
      else { r.messages.push({ level: "review", text: `Duplicado: repite producto, lote y depósito de la fila ${prev.sheet}!${prev.line}. No se importa salvo que la incluyas (se sumarían las cantidades).` }); r.status = "duplicate"; }
    } else seen.set(dk, r);
    const nk = key(r.product.name), pn = seenName.get(nk);
    if (pn && pn.product.sku.toLowerCase() !== r.product.sku.toLowerCase()) { r.messages.push({ level: "warning", text: `Posible duplicado: mismo nombre que la fila ${pn.sheet}!${pn.line} con otro SKU (${pn.product.sku}).`, field: "name" }); if (r.status === "ok") r.status = "warning"; }
    else if (!pn) seenName.set(nk, r);
  }

  // --- resumen de unidades ---
  const units = new Map<string, UnitSummary>();
  for (const r of rows) {
    if (r.unitToken === null || (r.status === "excluded" && r.unitRes?.kind !== "skip")) continue;
    if (r.unitToken === "" && !r.product.isNew && !o.unitChoices[""]) continue;   // sin unidad pero el producto ya la tiene
    const tok = r.unitToken;
    const u = units.get(tok) ?? { token: tok, example: tok === "" ? "(sin unidad)" : (r.values.unit ?? r.record.unidad ?? tok), rows: 0, resolution: r.unitRes ?? { kind: "empty" as const }, targets: [] };
    if (tok !== "" && r.values.unit) u.example = r.values.unit;
    u.rows++;
    if (r.record.unidad && !u.targets.includes(r.record.unidad)) u.targets.push(r.record.unidad);
    units.set(tok, u);
  }

  const counts = { ok: 0, warning: 0, review: 0, duplicate: 0, error: 0, excluded: 0, total: rows.length, empty, importable: 0, newProducts: 0 };
  const newSkus = new Set<string>();
  for (const r of rows) {
    counts[r.status]++;
    if (importable(r)) { counts.importable++; if (r.product.isNew) newSkus.add(r.product.sku.toLowerCase()); }
  }
  counts.newProducts = newSkus.size;
  return { rows, units: [...units.values()].sort((a, b) => b.rows - a.rows), numberFormat: numFmt, numberReason: reason, ambiguousNumbers, globalErrors, counts };
}
export const importable = (r: RowResult) => r.status === "ok" || r.status === "warning";
export const STATUS_LABEL: Record<RowStatus, string> = { ok: "Válido", warning: "Con advertencias", review: "A revisar", duplicate: "Duplicado", error: "Error", excluded: "Excluido" };
export { describeCanon };
