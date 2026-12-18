import assert from "node:assert/strict";
import { parseNumber, parsePrice, parseDateCell, resolveCurrency, formatEvidence } from "../lib/importer/numbers";
import { resolveUnit, convert, CANON_BY } from "../lib/importer/units";
import { autoMap, autoMapSheets, detectHeaderRow, matchHeader } from "../lib/importer/columns";
import { readCsv, readJson, readXlsx, prepareSheet, decodeText, kindOf, headerSignature, type RawSheet } from "../lib/importer/read";
import { analyze, EMPTY_DICT, importable, type Options, type CatalogProduct, type Dictionary } from "../lib/importer/engine";
import { bestProfile } from "../lib/importer/profiles";
import { rpcRows, diffExpected, sheetsToWire, sheetsFromWire, PayloadSchema } from "../lib/importer/wire";
// Importador de stock antiguo: lectura, mapeo, normalización y validación.
// Ejecutar: npx tsx tests/importer.test.ts
let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { try { await fn(); passed++; console.log("  ✔", name); } catch (e: any) { console.error("  ✖", name, "\n   ", e?.stack ?? e); process.exitCode = 1; } };
const num = (raw: unknown, f: "auto" | "es" | "en" = "auto") => { const r = parseNumber(raw, f); return r.ok ? r.value : r.ambiguous ? "AMB" : "ERR"; };

const WH = [{ id: "w1", name: "Central" }, { id: "w2", name: "Sucursal Norte" }];
const CAT: CatalogProduct[] = [
  { id: "p1", sku: "HAR", name: "Harina 000", unit: "kg", gtin: "7790001234568", is_active: true },
  { id: "p2", sku: "ACE", name: "Aceite girasol", unit: "l", gtin: null, is_active: true },
  { id: "p3", sku: "SAL", name: "Sal fina", unit: "g", gtin: null, is_active: true },
  { id: "p4", sku: "VIEJO", name: "Producto viejo", unit: "u", gtin: null, is_active: false },
  { id: "p5", sku: "LAT", name: "Tomate lata", unit: "lata", gtin: null, is_active: true },
];
const opts = (o: Partial<Options> = {}): Options => ({ mapping: {}, unitChoices: {}, numberFormat: "auto", warehouseId: "w1", lot: "INICIAL", currency: "ARS", createMissing: true, updatePrices: false, edits: {}, excluded: [], included: [], ...o });
/** Arma una hoja con encabezados y filas, mapea automáticamente y analiza. */
function run(headers: string[], rows: unknown[][], o: Partial<Options> = {}, dict: Dictionary = EMPTY_DICT, cat = CAT) {
  const sheet = prepareSheet({ name: "H", rows: [headers, ...rows] as any }, dict.columns);
  const m = autoMap(sheet.headers, dict.columns);
  const mapping = Object.fromEntries(Object.entries(m).map(([h, x]) => [h, x.target]));
  return analyze([sheet], dict, cat, WH, opts({ mapping, ...o }));
}
const row = (a: ReturnType<typeof run>, line: number) => { const r = a.rows.find((x) => x.line === line); if (!r) throw new Error(`no hay fila ${line}`); return r; };
const has = (r: { messages: { text: string }[] }, re: RegExp) => assert.ok(r.messages.some((m) => re.test(m.text)), `esperaba mensaje ${re}; hay: ${r.messages.map((m) => m.text).join(" | ")}`);

(async () => {
  console.log("Números, precios, monedas y fechas");
  await test("números en formato argentino, inglés y ambiguos", () => {
    assert.equal(num("1.234,56"), 1234.56); assert.equal(num("1,234.56"), 1234.56);
    assert.equal(num("1.500"), "AMB"); assert.equal(num("1,500"), "AMB");
    assert.equal(num("1.500", "es"), 1500); assert.equal(num("1.500", "en"), 1.5);
    assert.equal(num("1,500", "es"), 1.5); assert.equal(num("1,500", "en"), 1500);
    assert.equal(num("0,500"), 0.5); assert.equal(num("2,5"), 2.5); assert.equal(num("2.5"), 2.5);
    assert.equal(num("1.234.567"), 1234567); assert.equal(num("1,234,567"), 1234567);
    assert.equal(num("(100)"), -100); assert.equal(num("-3"), -3); assert.equal(num("1 234,5"), 1234.5);
    assert.equal(num("abc"), "ERR"); assert.equal(num("1.2.3"), "ERR"); assert.equal(num("1,234.56", "es"), "ERR");
    assert.equal(num(1.5), 1.5); assert.equal(num(""), "ERR");
    const r = parseNumber("5.000 g", "es"); assert.ok(r.ok && r.value === 5000 && r.rest === "g");
    const r2 = parseNumber("25kg", "auto"); assert.ok(r2.ok && r2.value === 25 && r2.rest === "kg");
  });
  await test("pistas de formato numérico", () => {
    assert.equal(formatEvidence("2,5"), "es"); assert.equal(formatEvidence("1.234,5"), "es"); assert.equal(formatEvidence("2.5"), "en");
    assert.equal(formatEvidence("$ 3,5"), "es"); assert.equal(formatEvidence("USD 3.5"), "en");
    assert.equal(formatEvidence("1.500"), null); assert.equal(formatEvidence("1.234.567"), "es"); assert.equal(formatEvidence(3), null);
  });
  await test("precios con símbolo o código de moneda", () => {
    let p = parsePrice("$ 1.200,50", "es"); assert.ok(p.num.ok && p.num.value === 1200.5); assert.equal(p.currency, "$");
    p = parsePrice("USD 3.5", "auto"); assert.ok(p.num.ok && p.num.value === 3.5); assert.equal(p.currency, "USD");
    p = parsePrice("1200 ARS", "auto"); assert.ok(p.num.ok && p.num.value === 1200); assert.equal(p.currency, "ARS");
    p = parsePrice("U$S 10", "auto"); assert.ok(p.num.ok && p.num.value === 10); assert.equal(p.currency, "U$S");
    p = parsePrice("12 x caja", "auto"); assert.ok(!p.num.ok);
  });
  await test("monedas: «$» es la moneda por defecto; alias y códigos", () => {
    assert.deepEqual(resolveCurrency("$", [], "ARS").ok && (resolveCurrency("$", [], "ARS") as any).code, "ARS");
    assert.equal((resolveCurrency("U$S", [], "ARS") as any).code, "USD");
    assert.equal((resolveCurrency("dólares", [], "ARS") as any).code, "USD");
    assert.equal((resolveCurrency("eur", [], "ARS") as any).code, "EUR");
    assert.equal(resolveCurrency("XYZ", [], "ARS").ok, false);
    assert.equal((resolveCurrency("verde", [{ alias: "verde", code: "USD" }], "ARS") as any).code, "USD");
  });
  await test("fechas: día/mes/año, ISO, Excel y mes/año", () => {
    const d = (x: unknown) => { const r = parseDateCell(x); return r.ok ? r.value : "ERR"; };
    assert.equal(d("05/03/2027"), "2027-03-05"); assert.equal(d("2027-03-05"), "2027-03-05"); assert.equal(d("5-3-27"), "2027-03-05");
    assert.equal(d("31/02/2027"), "ERR"); assert.equal(d(new Date(Date.UTC(2027, 0, 15))), "2027-01-15");
    assert.equal(d(46000), "2025-12-09"); assert.equal(d("03/2027"), "2027-03-31"); assert.equal(d(""), null); assert.equal(d("mañana"), "ERR");
    assert.equal(d("2027-03-05T10:00:00"), "2027-03-05");
  });

  console.log("Unidades");
  await test("diccionario maestro: equivalencias del pedido", () => {
    const u = (x: string) => { const r = resolveUnit(x, [], {}); return r.kind === "ok" ? r.canon.code : r.kind; };
    for (const [a, b] of [["Kilogramo", "kg"], ["Kilo", "kg"], ["kg.", "kg"], ["KGS", "kg"], ["Gramo", "g"], ["Gramos", "g"], ["Litro", "l"], ["Litros", "l"], ["Unidad", "u"], ["Unidades", "u"], ["Unid", "u"], ["U", "u"], ["un", "u"], ["Metro", "m"], ["Metros", "m"], ["Tonelada", "t"], ["c.c.", "ml"], ["cm³", "ml"], ["Docenas", "docena"], ["Cajas", "caja"], ["paquete", "pack"]]) assert.equal(u(a), b, a);
    assert.equal(u("K"), "ambiguous"); assert.equal(u("oz"), "ambiguous"); assert.equal(u("gal"), "ambiguous");
    assert.equal(u("Kil"), "unknown"); assert.equal(u("bto"), "unknown");
  });
  await test("diccionario de la empresa y decisiones tienen prioridad; K = kg configurable", () => {
    const org = [{ alias: "K", unit: "kg", factor: 1 }, { alias: "Kil", unit: "kg", factor: 1 }, { alias: "bolsa25", unit: "kg", factor: 25 }];
    const r = resolveUnit("k", org, {}); assert.ok(r.kind === "ok" && r.canon.code === "kg" && r.source === "empresa");
    const b = resolveUnit("Bolsa25", org, {}); assert.ok(b.kind === "ok" && b.factor === 25);
    const c = resolveUnit("k", org, { k: { unit: "millar", factor: 1 } }); assert.ok(c.kind === "ok" && c.canon.code === "millar" && c.source === "decision");
    assert.equal(resolveUnit("x", [], { x: { skip: true } }).kind, "skip");
  });
  await test("conversiones reales con regla", () => {
    const c = (q: number, from: string, to: string, f = 1) => convert(q, CANON_BY.get(from)!, f, to);
    let r = c(5000, "g", "kg"); assert.ok(r.ok && r.value === 5 && r.rule === "1 g = 0,001 kg");
    r = c(1, "t", "kg"); assert.ok(r.ok && r.value === 1000);
    r = c(250, "ml", "l"); assert.ok(r.ok && r.value === 0.25);
    r = c(3, "docena", "u"); assert.ok(r.ok && r.value === 36);
    r = c(2, "kg", "g"); assert.ok(r.ok && r.value === 2000);
    r = c(0.3, "kg", "kg"); assert.ok(r.ok && r.value === 0.3 && r.rule === "kg (sin conversión)");
    r = c(2, "kg", "kg", 25); assert.ok(r.ok && r.value === 50);
    const bad = c(1, "kg", "l"); assert.ok(!bad.ok && /peso/.test(bad.error));
    const pk = c(1, "caja", "u"); assert.ok(!pk.ok);
  });

  console.log("Columnas");
  await test("reconoce encabezados distintos para el mismo dato", () => {
    const t = (hs: string[]) => Object.fromEntries(Object.entries(autoMap(hs, [])).map(([h, m]) => [h, m.target]));
    assert.deepEqual(t(["Artículo", "Existencia", "UM", "Valor"]), { "Artículo": "name", "Existencia": "qty", "UM": "unit", "Valor": "price" });
    assert.deepEqual(t(["Producto", "Descripción", "Stock", "Medida", "Valor unitario"]), { Producto: "name", "Descripción": "description", Stock: "qty", Medida: "unit", "Valor unitario": "price" });
    assert.deepEqual(t(["Descripción", "Disponible"]), { "Descripción": "name", Disponible: "qty" });
    assert.deepEqual(t(["Código", "Código de barras", "EAN"]), { "Código": "sku", "Código de barras": "barcode", EAN: "" });
    assert.deepEqual(t(["Precio", "Costo"]), { Precio: "price", Costo: "" });
    assert.equal(matchHeader("Stock (kg)", []).target, "qty");
    assert.equal(matchHeader("Cantida", []).target, "qty");
    assert.equal(matchHeader("Stock actual depósito", []).target, "qty");
    assert.equal(matchHeader("Cosa rara", []).target, "");
    assert.equal(matchHeader("precio.moneda", []).target, "currency"); assert.equal(matchHeader("precio.valor", []).target, "price");
    assert.equal(matchHeader("producto.codigo_barras", []).target, "barcode");
    assert.equal(matchHeader("Cosa rara", [{ alias: "cosa rara", field: "qty" }]).confidence, "empresa");
  });
  await test("varias hojas con encabezados distintos: cada una tiene su cantidad y su nombre", () => {
    const m = autoMapSheets([["Cód.", "Artículo", "Existencia", "UM"], ["SKU", "Producto", "Stock", "Unidad"]], []);
    assert.deepEqual(Object.fromEntries(Object.entries(m).map(([h, x]) => [h, x.target])), { "Cód.": "sku", "Artículo": "name", Existencia: "qty", UM: "unit", SKU: "sku", Producto: "name", Stock: "qty", Unidad: "unit" });
  });
  await test("JSON anidado: precio y moneda en el mismo objeto; moneda extranjera no se aplica", () => {
    const sh = readJson('[{"codigo":"Q1","descripcion":"Queso","stock":"3,250","unidad":"Kgs","precio":{"valor":"9.800","moneda":"U$S"}}]');
    const sheet = prepareSheet(sh[0], []);
    const m = Object.fromEntries(Object.entries(autoMap(sheet.headers, [])).map(([h, x]) => [h, x.target]));
    assert.equal(m["precio.moneda"], "currency"); assert.equal(m["precio.valor"], "price");
    const a = analyze([sheet], EMPTY_DICT, CAT, WH, opts({ mapping: m, numberFormat: "es" }));
    const r = a.rows[0];
    assert.equal(r.record.moneda, "USD"); assert.equal(r.setPrice, null); assert.equal(r.qty, 3.25); has(r, /no se aplica/);
  });
  await test("formato guardado del proveedor gana sobre el reconocimiento", () => {
    const m = autoMap(["Precio", "Cant"], [], { Precio: "", Cant: "qty" });
    assert.equal(m.Precio.target, ""); assert.equal(m.Cant.target, "qty"); assert.equal(m.Cant.confidence, "proveedor");
  });
  await test("detecta la fila de encabezados aunque haya títulos arriba", () => {
    const rows = [["Inventario al 30/11"], [], ["Proveedor: ACME", null], ["Código", "Artículo", "Stock", "UM"], ["A1", "Yerba", 10, "kg"]];
    assert.equal(detectHeaderRow(rows, []), 3);
    const s = prepareSheet({ name: "x", rows: rows as any }, []);
    assert.deepEqual(s.headers, ["Código", "Artículo", "Stock", "UM"]); assert.equal(s.rows[0].line, 5); assert.equal(s.headerLine, 4);
  });
  await test("perfil de proveedor: reconoce el mismo formato", () => {
    const profiles = [{ id: "a", name: "Prov A", headers: headerSignature(["Artículo", "Cantidad disponible", "UM", "Precio"]) }, { id: "b", name: "Prov B", headers: headerSignature(["SKU", "Stock"]) }];
    assert.equal(bestProfile(["Artículo", "Cantidad disponible", "UM", "Precio"], profiles)?.id, "a");
    assert.equal(bestProfile(["ARTICULO", "cantidad disponible", "um", "precio", "Obs"], profiles)?.id, "a");
    assert.equal(bestProfile(["Nada", "Que ver"], profiles), null);
  });

  console.log("Lectura de archivos");
  await test("CSV con punto y coma, comillas y filas vacías (número de fila real)", () => {
    const t = readCsv('sku;nombre;cantidad\r\nA;"Harina; 000";1,5\r\n\r\nB;"Dice ""hola""";2\r\n');
    assert.deepEqual(t[0], ["sku", "nombre", "cantidad"]); assert.deepEqual(t[1], ["A", "Harina; 000", "1,5"]); assert.deepEqual(t[2], []); assert.deepEqual(t[3], ["B", 'Dice "hola"', "2"]);
    const s = prepareSheet({ name: "CSV", rows: t }, []); assert.equal(s.rows[2].line, 4);
  });
  await test("CSV guardado por Excel en Windows (ANSI) se decodifica bien", () => {
    const bytes = new Uint8Array([0x41, 0x72, 0x74, 0xed, 0x63, 0x75, 0x6c, 0x6f]); // "Artículo" en Windows-1252
    assert.equal(decodeText(bytes), "Artículo");
    assert.equal(decodeText(new TextEncoder().encode("﻿Año")), "Año");
    assert.equal(kindOf("a.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), "xls");
    assert.equal(kindOf("datos", new TextEncoder().encode('  [{"a":1}]')), "json");
  });
  await test("JSON: arreglo, objeto con listas, anidado y campos anidados", () => {
    let s = readJson('[{"producto":"Yerba","stock":10,"precio":{"valor":5,"moneda":"USD"},"tags":["a","b"]}]');
    assert.equal(s.length, 1); assert.deepEqual(s[0].rows[0], ["producto", "stock", "precio.valor", "precio.moneda", "tags"]); assert.deepEqual(s[0].rows[1], ["Yerba", 10, 5, "USD", "a; b"]);
    s = readJson('{"proveedor":"X","productos":[{"a":1}],"servicios":[{"b":2}]}'); assert.deepEqual(s.map((x) => x.name), ["productos", "servicios"]);
    s = readJson('{"data":{"items":[{"a":1},{"a":2,"b":3}]}}'); assert.equal(s[0].name, "data.items"); assert.deepEqual(s[0].rows, [["a", "b"], [1, null], [2, 3]]);
    s = readJson('[["sku","qty"],["A",1]]'); assert.deepEqual(s[0].rows[1], ["A", 1]);
    const p = prepareSheet(s[0], []); assert.equal(p.rows[0].line, 1);
    assert.throws(() => readJson("{mal"), /no es válido/); assert.throws(() => readJson('{"a":1,"b":"x"}') && readJson("[1,2]"), /lista de productos/);
  });
  await test("Excel con varias hojas, títulos, fórmulas, fechas y textos enriquecidos", async () => {
    const mod: any = await import("exceljs"); const Excel = mod.default ?? mod;
    const wb = new Excel.Workbook();
    const a = wb.addWorksheet("Depósito");
    a.addRow(["Stock al 30/11/2026"]); a.addRow([]);
    a.addRow(["Código", "Artículo", "Existencia", "UM", "Valor", "Vence"]);
    a.addRow(["HAR", "Harina 000", 5000, "Gramos", { formula: "1+1", result: 2 }, new Date(Date.UTC(2027, 2, 1))]);
    a.addRow([1001, { richText: [{ text: "Yerba " }, { text: "mate" }] }, 3, "Kilo", 1500.5, null]);
    const b = wb.addWorksheet("Vacía");
    const c = wb.addWorksheet("Otra"); c.addRow(["sku", "stock"]); c.addRow(["ACE", 2]);
    const buf = new Uint8Array(await wb.xlsx.writeBuffer());
    const sheets = await readXlsx(buf);
    assert.deepEqual(sheets.map((s) => s.name), ["Depósito", "Vacía", "Otra"]);
    const s = prepareSheet(sheets[0], []);
    assert.deepEqual(s.headers, ["Código", "Artículo", "Existencia", "UM", "Valor", "Vence"]);
    assert.equal(s.rows[0].line, 4); assert.equal(s.rows[0].cells[4], 2); assert.ok(s.rows[0].cells[5] instanceof Date);
    assert.equal(s.rows[1].cells[0], 1001); assert.equal(s.rows[1].cells[1], "Yerba mate");
    void b; assert.equal(prepareSheet(sheets[1], []).rows.length, 0);
    const an = analyze([s, prepareSheet(sheets[2], [])], EMPTY_DICT, CAT, WH, opts({ mapping: { "Código": "sku", "Artículo": "name", "Existencia": "qty", UM: "unit", Valor: "price", Vence: "expires", sku: "sku", stock: "qty" } }));
    const h = an.rows.find((r) => r.sheet === "Depósito" && r.line === 4)!;
    assert.equal(h.qty, 5); assert.equal(h.record.unidad, "kg"); assert.equal(h.record.vencimiento, "2027-03-01"); assert.equal(h.record.precio_unitario, 2000);
    const y = an.rows.find((r) => r.line === 5)!; assert.equal(y.product.sku, "1001"); assert.equal(y.product.isNew, true); assert.equal(y.qty, 3);
    assert.equal(an.rows.find((r) => r.sheet === "Otra")!.qty, 2);
  });

  console.log("Normalización y validación");
  await test("5000 gramos se cargan como 5 kg conservando original, normalizado y regla", () => {
    const a = run(["SKU", "Producto", "Stock", "Unidad", "Precio"], [["HAR", "Harina 000", 5000, "Gramos", 2]]);
    const r = row(a, 2);
    assert.equal(r.status, "ok", JSON.stringify(r.messages)); assert.equal(r.qty, 5); assert.equal(r.record.unidad, "kg");
    const c = r.conversions.find((x) => x.campo === "cantidad")!; assert.equal(c.original, "5000 Gramos"); assert.equal(c.normalizado, "5 kg"); assert.match(c.regla, /1 Gramos = 0,001 kg · diccionario maestro/);
    assert.equal(r.record.precio_unitario, 2000); assert.equal(r.setPrice, null); has(r, /no se modifica/);
    assert.equal(r.original.Stock, 5000);
  });
  await test("producto existente medido en g recibe kg (×1000); actualizar precios lo aplica", () => {
    const a = run(["SKU", "Cantidad", "UM", "Precio"], [["SAL", "1,5", "kg", "$ 3.000"]], { updatePrices: true });
    const r = row(a, 2); assert.equal(r.qty, 1500); assert.equal(r.record.unidad, "g"); assert.equal(r.setPrice, 3); assert.equal(r.record.moneda, "ARS");
  });
  await test("producto nuevo en gramos se crea en kg; «Unid» → u; tonelada → kg", () => {
    const a = run(["Código", "Artículo", "Existencia", "UM"], [["N1", "Azúcar", "2.500,5", "gramos"], ["N2", "Tornillo", 100, "Unid"], ["N3", "Arena", 2, "Tonelada"]]);
    assert.equal(row(a, 2).qty, 2.5005); assert.equal(row(a, 2).product.unit, "kg"); assert.equal(row(a, 2).product.isNew, true);
    assert.equal(row(a, 3).product.unit, "u"); assert.equal(row(a, 3).qty, 100);
    assert.equal(row(a, 4).qty, 2000); assert.equal(row(a, 4).product.unit, "kg");
    assert.equal(a.counts.newProducts, 3);
  });
  await test("unidad ambigua «K» queda a revisar hasta confirmarla", () => {
    let a = run(["SKU", "Stock", "UM"], [["HAR", 3, "K"]]);
    assert.equal(row(a, 2).status, "review"); has(row(a, 2), /ambigua/); assert.equal(importable(row(a, 2)), false);
    assert.equal(a.units[0].resolution.kind, "ambiguous");
    a = run(["SKU", "Stock", "UM"], [["HAR", 3, "K"]], { unitChoices: { k: { unit: "kg", factor: 1 } } });
    assert.equal(row(a, 2).status, "ok"); assert.equal(row(a, 2).qty, 3); assert.match(row(a, 2).conversions[0].regla, /confirmado/);
  });
  await test("unidad desconocida a revisar; con diccionario de la empresa se convierte", () => {
    let a = run(["SKU", "Stock", "UM"], [["ACE", 4, "bidón5"]]);
    assert.equal(row(a, 2).status, "review"); has(row(a, 2), /desconocida/);
    a = run(["SKU", "Stock", "UM"], [["ACE", 4, "bidón5"]], {}, { ...EMPTY_DICT, units: [{ alias: "bidon5", unit: "l", factor: 5 }] });
    assert.equal(row(a, 2).status, "ok"); assert.equal(row(a, 2).qty, 20); assert.match(row(a, 2).conversions[0].regla, /1 bidón5 = 5 l · diccionario de la empresa/);
  });
  await test("filas marcadas «no importar» por unidad quedan excluidas", () => {
    const a = run(["SKU", "Stock", "UM"], [["ACE", 4, "bto"]], { unitChoices: { bto: { skip: true } } });
    assert.equal(row(a, 2).status, "excluded");
  });
  await test("«1.500» ambiguo se pregunta; si el archivo usa coma decimal en otras filas, se deduce", () => {
    let a = run(["SKU", "Stock", "UM"], [["HAR", "1.500", "kg"]]);
    assert.equal(row(a, 2).status, "review"); assert.equal(a.ambiguousNumbers, 1);
    a = run(["SKU", "Stock", "UM"], [["HAR", "1.500", "kg"], ["ACE", "2,5", "l"]]);
    assert.equal(a.numberFormat, "es"); assert.equal(row(a, 2).qty, 1500); assert.equal(row(a, 3).qty, 2.5);
    a = run(["SKU", "Stock", "UM"], [["HAR", "1.500", "kg"]], { numberFormat: "en" });
    assert.equal(row(a, 2).qty, 1.5);
    a = run(["SKU", "Stock", "UM"], [["HAR", "1.500", "kg"], ["ACE", "2,5", "l"], ["SAL", "3.25", "g"]]);
    assert.equal(a.numberFormat, "auto"); assert.equal(row(a, 2).status, "review"); assert.equal(row(a, 3).qty, 2.5); assert.equal(row(a, 4).qty, 3.25);
  });
  await test("errores críticos: negativa, sin cantidad, sin nombre, unidad incompatible, SKU dado de baja", () => {
    const a = run(["SKU", "Producto", "Stock", "UM"], [["HAR", "", -3, "kg"], ["ACE", "", "", "l"], ["NUEVO", "", 3, "u"], ["HAR", "", 2, "litros"], ["VIEJO", "", 1, "u"], ["", "", 5, "kg"]]);
    for (const l of [2, 3, 4, 5, 6, 7]) assert.equal(row(a, l).status, "error", `fila ${l}: ${row(a, l).messages.map((m) => m.text)}`);
    has(row(a, 2), /negativa/); has(row(a, 3), /Falta la cantidad/); has(row(a, 4), /no tiene nombre/); has(row(a, 5), /no se puede convertir volumen \(l\) a peso/); has(row(a, 6), /dado de baja/); has(row(a, 7), /sin nombre ni código/);
    assert.equal(a.counts.importable, 0);
  });
  await test("producto nuevo sin «crear productos» es error", () => {
    const a = run(["SKU", "Producto", "Stock", "UM"], [["Z9", "Nuevo", 1, "u"]], { createMissing: false });
    assert.equal(row(a, 2).status, "error"); has(row(a, 2), /no existe en tu catálogo/);
  });
  await test("duplicados por SKU+lote+depósito: no se importan salvo incluirlos", () => {
    let a = run(["SKU", "Stock", "UM", "Lote"], [["HAR", 1, "kg", "L1"], ["har", 2, "kg", "L1"], ["HAR", 3, "kg", "L2"]]);
    assert.equal(row(a, 2).status, "ok"); assert.equal(row(a, 3).status, "duplicate"); assert.equal(row(a, 4).status, "ok"); has(row(a, 3), /fila H!2/);
    a = run(["SKU", "Stock", "UM", "Lote"], [["HAR", 1, "kg", "L1"], ["har", 2, "kg", "L1"]], { included: ["H!3"] });
    assert.equal(row(a, 3).status, "warning"); assert.equal(a.counts.importable, 2);
  });
  await test("duplicado por código de barras y por nombre", () => {
    const a = run(["SKU", "Producto", "EAN", "Stock", "UM"], [["X1", "Galletitas", "7790001234568", 1, "u"], ["", "", "7790001234568", 2, "kg"], ["X2", "Harina 000", "", 1, "kg"], ["X3", "Yerba", "", 1, "kg"], ["X4", "Yerba", "", 1, "kg"]]);
    has(row(a, 2), /ya es del producto «Harina 000»/); assert.equal(row(a, 2).status, "error");
    assert.equal(row(a, 3).product.id, "p1"); assert.equal(row(a, 3).product.matchedBy, "barcode"); assert.equal(row(a, 3).qty, 2);
    has(row(a, 4), /Posible duplicado: ya existe «Harina 000»/);
    has(row(a, 6), /mismo nombre que la fila H!5/);
  });
  await test("sin SKU: vincula por nombre a un producto existente o genera SKU (una vez por nombre)", () => {
    const a = run(["Producto", "Stock", "UM", "Lote"], [["Aceite Girasol", 2, "l", "A"], ["Pimienta negra", 1, "kg", "A"], ["pimienta  NEGRA", 2, "kg", "B"]]);
    assert.equal(row(a, 2).product.id, "p2"); has(row(a, 2), /vinculó por nombre/);
    assert.equal(row(a, 3).product.sku, "PIMIENTA-NEGRA"); assert.equal(row(a, 4).product.sku, "PIMIENTA-NEGRA"); assert.equal(a.counts.newProducts, 1);
  });
  await test("mismo SKU nuevo con unidades incompatibles es error", () => {
    const a = run(["SKU", "Producto", "Stock", "UM", "Lote"], [["N1", "Cosa", 1, "kg", "A"], ["N1", "Cosa", 1, "l", "B"]]);
    assert.equal(row(a, 3).status, "error"); has(row(a, 3), /otra unidad/);
  });
  await test("inconsistencia cantidad/unidad: decimales en unidades que se cuentan", () => {
    const a = run(["SKU", "Producto", "Stock", "UM"], [["N5", "Tornillo", 2.5, "u"], ["N6", "Huevos", 1.5, "docena"]]);
    has(row(a, 2), /decimales/); assert.equal(row(a, 2).status, "warning");
    assert.equal(row(a, 3).qty, 18); assert.equal(row(a, 3).status, "ok");
  });
  await test("unidad dentro de la celda de cantidad y en el encabezado", () => {
    let a = run(["SKU", "Stock"], [["HAR", "250 g"]]); assert.equal(row(a, 2).qty, 0.25); assert.equal(row(a, 2).conversions[0].original, "250 g");
    a = run(["SKU", "Stock", "UM"], [["HAR", "250 g", "kg"]]); assert.equal(row(a, 2).status, "error"); has(row(a, 2), /La cantidad dice «g»/);
    a = run(["SKU", "Stock (g)"], [["HAR", 750]]); assert.equal(row(a, 2).qty, 0.75); assert.match(row(a, 2).conversions[0].regla, /encabezado/);
  });
  await test("sin unidad: producto existente usa la suya; nuevo se pregunta", () => {
    let a = run(["SKU", "Producto", "Stock"], [["HAR", "", 4], ["NN", "Nuevo", 4]]);
    assert.equal(row(a, 2).qty, 4); assert.equal(row(a, 2).status, "warning"); assert.equal(row(a, 3).status, "review");
    assert.equal(a.units.find((u) => u.token === "")?.resolution.kind, "empty");
    a = run(["SKU", "Producto", "Stock"], [["NN", "Nuevo", 4]], { unitChoices: { "": { unit: "u", factor: 1 } } });
    assert.equal(row(a, 2).status, "ok"); assert.equal(row(a, 2).product.unit, "u");
  });
  await test("producto con unidad no estándar («lata») acepta solo esa unidad", () => {
    const a = run(["SKU", "Stock", "UM"], [["LAT", 6, "lata"], ["LAT", 6, "kg"]]);
    assert.equal(row(a, 2).qty, 6); assert.equal(row(a, 2).status, "ok"); assert.equal(row(a, 3).status, "error");
  });
  await test("precios: formato incorrecto, moneda distinta, moneda inconsistente, USD no se aplica", () => {
    const a = run(["SKU", "Producto", "Stock", "UM", "Precio", "Moneda"], [["N7", "A", 1, "u", "doce", ""], ["N8", "B", 1, "u", "USD 10", ""], ["N9", "C", 1, "u", "USD 10", "ARS"], ["N10", "D", 1, "u", "100", "Peso"], ["N11", "E", 1, "u", "100", "XYZ"]]);
    assert.equal(row(a, 2).status, "error"); has(row(a, 2), /formato incorrecto/);
    assert.equal(row(a, 3).record.moneda, "USD"); assert.equal(row(a, 3).setPrice, null); has(row(a, 3), /no se aplica/);
    assert.equal(row(a, 4).status, "error"); has(row(a, 4), /inconsistente/);
    assert.equal(row(a, 5).setPrice, 100);
    assert.equal(row(a, 6).status, "error"); has(row(a, 6), /desconocida/);
  });
  await test("depósito por ubicación; ubicación desconocida usa el elegido y avisa", () => {
    const a = run(["SKU", "Stock", "UM", "Depósito"], [["HAR", 1, "kg", "sucursal norte"], ["ACE", 1, "l", "Galpón 3"]]);
    assert.equal(row(a, 2).warehouseId, "w2"); assert.equal(row(a, 3).warehouseId, "w1"); has(row(a, 3), /no es un depósito/); assert.equal(row(a, 3).record.ubicacion, "Galpón 3");
  });
  await test("vencimientos inválidos son error; vencidos avisan; lote por defecto", () => {
    const a = run(["SKU", "Stock", "UM", "Vencimiento"], [["HAR", 1, "kg", "31/02/2027"], ["ACE", 1, "l", "01/01/2020"]], { lot: "STOCK-2026" });
    assert.equal(row(a, 2).status, "error"); has(row(a, 3), /vencido/); assert.equal(row(a, 3).record.lote, "STOCK-2026");
  });
  await test("filas vacías se ignoran y las de totales se excluyen", () => {
    const a = run(["SKU", "Producto", "Stock", "UM"], [["HAR", "", 1, "kg"], [null, null, null, null], ["", "TOTAL GENERAL", 1, ""]]);
    assert.equal(a.counts.empty, 1); assert.equal(row(a, 4).status, "excluded"); assert.equal(a.counts.importable, 1);
    assert.equal(a.units.some((u) => u.token === ""), false, "la fila de totales no pide unidad");
    assert.equal(row(a, 4).messages.length, 1);
  });
  await test("ediciones de la vista previa reemplazan el valor del archivo; excluir manualmente", () => {
    let a = run(["SKU", "Stock", "UM"], [["HAR", -1, "kg"]], { edits: { "H!2": { qty: "7" } } });
    assert.equal(row(a, 2).status, "ok"); assert.equal(row(a, 2).qty, 7); assert.equal(row(a, 2).original.Stock, -1);
    assert.deepEqual(row(a, 2).conversions[0], { campo: "Cantidad disponible", original: "-1", normalizado: "7", regla: "corregido a mano en la vista previa" });
    a = run(["SKU", "Stock", "UM"], [["HAR", 1, "kg"]], { excluded: ["H!2"] }); assert.equal(row(a, 2).status, "excluded");
  });
  await test("errores generales: falta columna de cantidad o identificación; depósito inexistente", () => {
    let a = run(["Producto", "Precio"], [["A", 1]]); assert.ok(a.globalErrors.some((e) => /Cantidad/.test(e)));
    a = run(["Stock"], [[1]]); assert.ok(a.globalErrors.some((e) => /identifique/.test(e)));
    a = run(["SKU", "Stock"], [["HAR", 1]], { warehouseId: "zzz" }); assert.ok(a.globalErrors.some((e) => /depósito/.test(e)));
  });
  await test("categorías equivalentes, estado y campos personalizados en la estructura estándar", () => {
    const dict = { ...EMPTY_DICT, categories: [{ alias: "almacen", value: "Alimentos" }] };
    const sheet = prepareSheet({ name: "H", rows: [["SKU", "Producto", "Rubro", "Stock", "UM", "Estado", "Color"], ["N20", "Fideos", "Almacén", 3, "u", "Discontinuado", "rojo"]] as any }, []);
    const a = analyze([sheet], dict, CAT, WH, opts({ mapping: { SKU: "sku", Producto: "name", Rubro: "category", Stock: "qty", UM: "unit", Estado: "status", Color: "custom:color" } }));
    const r = a.rows[0];
    assert.equal(r.record.categoria, "Alimentos"); assert.equal(r.record.disponible, false); assert.deepEqual(r.record.campos_personalizados, { color: "rojo" });
    assert.deepEqual(Object.keys(r.record).slice(0, 8), ["producto", "categoria", "subcategoria", "descripcion", "cantidad", "unidad", "precio_unitario", "moneda"]);
  });
  await test("redondeos y límites", () => {
    const a = run(["SKU", "Producto", "Stock", "UM"], [["HAR", "", 1, "mg"], ["N30", "X", 0, "u"], ["ACE", "", "0,33333", "l"]]);
    assert.equal(row(a, 2).status, "error"); has(row(a, 2), /redondea a 0/);
    has(row(a, 3), /sin stock/); assert.equal(importable(row(a, 3)), true);
    has(row(a, 4), /4 decimales/); assert.equal(row(a, 4).qty, 0.3333);
  });
  await test("envío al servidor: fechas sobreviven, filas para SQL y control de cambios", () => {
    const sheet = prepareSheet({ name: "H", rows: [["SKU", "Producto", "Stock", "UM", "Vence"], ["HAR", "", 1, "kg", new Date(Date.UTC(2027, 0, 2))], ["NUEVO", "Nuevo", 2, "u", null], ["X", "", -1, "u", null]] as any }, []);
    const back = sheetsFromWire(JSON.parse(JSON.stringify(sheetsToWire([sheet]))));
    assert.ok(back[0].rows[0].cells[4] instanceof Date);
    const o = opts({ mapping: { SKU: "sku", Producto: "name", Stock: "qty", UM: "unit", Vence: "expires" } });
    const a = analyze(back, EMPTY_DICT, CAT, WH, o);
    const rr = rpcRows(a) as any[];
    assert.deepEqual(rr.map((r) => r.status), ["import", "import", "rejected"]);
    assert.equal(rr[0].product_id, "p1"); assert.equal(rr[0].expires, "2027-01-02"); assert.equal(rr[0].warehouse_id, "w1");
    assert.equal(rr[1].product_id, null); assert.equal(rr[1].unit, "u"); assert.equal(rr[1].sku, "NUEVO");
    assert.equal(rr[2].qty, undefined);
    assert.deepEqual(diffExpected(a, ["H!2", "H!3"]), []);
    assert.deepEqual(diffExpected(a, ["H!2"]), ["H!3"]);
    const payload = { fileName: "a.xlsx", fileKind: "xlsx", sheets: sheetsToWire([sheet]), options: o, expected: ["H!2", "H!3"], profile: { save: false, id: null, name: "", supplierId: null } };
    const w = { ...payload, options: { ...o, warehouseId: "00000000-0000-0000-0000-000000000001" } };
    assert.equal(PayloadSchema.safeParse(JSON.parse(JSON.stringify(w))).success, true);
  });
  await test("rendimiento: 10.000 filas en menos de 3 segundos", () => {
    const rows = Array.from({ length: 10000 }, (_, i) => [`S${i}`, `Producto ${i}`, String(i % 50 + 1).replace(".", ","), i % 2 ? "kg" : "Gramos", "1.234,5"]);
    const t0 = Date.now(); const a = run(["SKU", "Producto", "Stock", "UM", "Precio"], rows); const ms = Date.now() - t0;
    assert.equal(a.counts.importable, 10000); assert.ok(ms < 3000, `${ms} ms`);
  });

  console.log(`\n${passed} pruebas OK${process.exitCode ? " · HAY FALLAS" : ""}`);
})();
