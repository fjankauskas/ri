import assert from "node:assert/strict";
import { lookupCatalogWith, resetCatalogCooldown, toSuggestion, type CatalogDeps, type Gs1Outcome } from "../lib/catalog/core";
import { normalizeProduct } from "../lib/gs1ar/normalize";
import type { OffResult } from "../lib/off/lookup";
import type { OffRow } from "../lib/off/store";
// Búsqueda de un GTIN: primero GS1 Argentina; ante cualquier problema, Open Food Facts, sin cortar la búsqueda.
// Ejecutar: npx tsx tests/catalog.test.ts
let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { resetCatalogCooldown(); try { await fn(); passed++; console.log("  ✔", name); } catch (e: any) { console.error("  ✖", name, "\n   ", e?.message ?? e); process.exitCode = 1; } };
const G = "7798419930133";
const gs1Product = normalizeProduct({ GTIN: G, Descripcion: "Cartera", Marca: "La Yuca", Variedad: "Rosa", ContenidoNeto: 500, UnidadMedida: "(GR) GRAMOS", RazonSocial: "AUGE VIVIANA", ESTADO: "Activo" });
const offRow: OffRow = { source: "off", code: G, gtin14: "0" + G, gtin_kind: "GTIN-13", product_name: "Galletitas", generic_name: null, brands: "Marca A, Otra", quantity: "300 g", countries_tags: ["en:argentina"], in_argentina: true, off_last_modified_at: "2026-01-01T00:00:00Z", origin: "bulk" };
const gs1Found: Gs1Outcome = { ok: true, found: true, product: gs1Product, cached: false, fetchedAt: "2026-11-07T12:00:00Z" };
const offFound: OffResult = { status: "local", product: offRow };
let clock = 1_000_000;
function deps(gs1: Gs1Outcome | "throw" | ((o: any) => Promise<Gs1Outcome>), off: OffResult | "throw") {
  const calls = { gs1: 0, off: 0, gs1Opts: [] as any[], offOpts: [] as any[] };
  const d: CatalogDeps = {
    now: () => clock,
    gs1: async (_g, o) => { calls.gs1++; calls.gs1Opts.push(o); if (gs1 === "throw") throw new Error("kaboom GS1"); return typeof gs1 === "function" ? gs1(o) : gs1; },
    off: async (_g, o) => { calls.off++; calls.offOpts.push(o); if (off === "throw") throw new Error("kaboom OFF"); return off; },
  };
  return { d, calls };
}
const err = (code: string, message: string): Gs1Outcome => ({ ok: false, code, message });

(async () => {
  await test("GS1 tiene el producto: se usa GS1 y no se consulta a Open Food Facts", async () => {
    const { d, calls } = deps(gs1Found, offFound); const r = await lookupCatalogWith(d, "org", G);
    assert.equal(r.source, "gs1ar"); assert.equal(r.gs1.status, "found"); assert.equal(calls.off, 0); assert.equal(r.notice, null); assert.equal(r.gs1Product?.marca, "La Yuca");
  });
  await test("GS1 no está conectado: la búsqueda sigue con Open Food Facts y avisa cómo conectar", async () => {
    const { d, calls } = deps(err("NO_ACCOUNT", "Todavía no configuraste tu usuario de GS1 Argentina."), offFound); const r = await lookupCatalogWith(d, "org", G);
    assert.equal(r.source, "off"); assert.equal(r.gs1.status, "not_configured"); assert.equal(calls.off, 1); assert.equal(r.offProduct?.product_name, "Galletitas");
    assert.match(r.notice!, /GS1 Argentina todavía no está conectado.*Open Food Facts.*GS1 → Configuración/);
  });
  await test("GS1 falla (credenciales, deuda, sin conexión): se usa Open Food Facts y el aviso dice por qué", async () => {
    for (const [code, msg] of [["AUTH", "GS1 Argentina rechazó el ingreso"], ["DEBT", "GS1 Argentina informa que la empresa tiene deuda"], ["NETWORK", "No se pudo conectar con GS1 Argentina."]] as const) {
      resetCatalogCooldown(); const { d } = deps(err(code, msg), offFound); const r = await lookupCatalogWith(d, "org", G);
      assert.equal(r.source, "off"); assert.equal(r.gs1.status, "error"); assert.equal(r.gs1.code, code); assert.ok(r.notice!.includes(msg.replace(/\.$/, "")), r.notice!);
    }
  });
  await test("GS1 lanza una excepción inesperada: no corta la búsqueda", async () => {
    const { d } = deps("throw", offFound); const r = await lookupCatalogWith(d, "org", G);
    assert.equal(r.source, "off"); assert.equal(r.gs1.status, "error"); assert.match(r.gs1.message!, /kaboom GS1/);
  });
  await test("GS1 no tiene el producto: se busca en Open Food Facts", async () => {
    const { d } = deps({ ok: true, found: false, message: "GS1 Argentina no tiene registrado este producto.", cached: false }, offFound); const r = await lookupCatalogWith(d, "org", G);
    assert.equal(r.source, "off"); assert.equal(r.gs1.status, "not_found"); assert.match(r.notice!, /GS1 Argentina no tiene este producto: se usaron los datos de Open Food Facts/);
  });
  await test("no hay datos en ninguna fuente: se informa con claridad y no se lanza ningún error", async () => {
    const a = await lookupCatalogWith(deps(err("NO_ACCOUNT", "x"), { status: "not_found", cached: false }).d, "org", G);
    assert.equal(a.source, null); assert.match(a.message!, /GS1 Argentina todavía no está conectado\. Los catálogos abiertos \(Open Food Facts y afines\) no tienen este producto/);
    const b = await lookupCatalogWith(deps(err("DEBT", "tiene deuda"), { status: "unavailable", message: "No se pudo conectar con Open Food Facts." }).d, "org2", G);
    assert.equal(b.source, null); assert.match(b.message!, /GS1 Argentina no está disponible \(tiene deuda\)\. No se pudo conectar con Open Food Facts\./);
    const c = await lookupCatalogWith(deps("throw", "throw").d, "org3", G); assert.equal(c.source, null); assert.equal(c.off?.status, "unavailable"); assert.ok(c.message);
  });
  await test("un GTIN inválido no consulta ninguna fuente", async () => {
    const { d, calls } = deps(gs1Found, offFound); const r = await lookupCatalogWith(d, "org", "7798419930134");
    assert.equal(r.source, null); assert.match(r.message!, /dígito de control/); assert.equal(calls.gs1 + calls.off, 0);
  });
  await test("tras una falla de GS1 no se insiste durante un minuto (no se espera el timeout en cada búsqueda), salvo que se fuerce", async () => {
    const { d, calls } = deps(err("NETWORK", "No se pudo conectar con GS1 Argentina."), offFound);
    await lookupCatalogWith(d, "org", G); assert.equal(calls.gs1, 1);
    const r2 = await lookupCatalogWith(d, "org", G); assert.equal(calls.gs1, 1); assert.equal(r2.gs1.status, "skipped"); assert.equal(r2.source, "off");
    await lookupCatalogWith(d, "org", G, { force: true }); assert.equal(calls.gs1, 2);
    clock += 61_000; await lookupCatalogWith(d, "org", G); assert.equal(calls.gs1, 3);
    await lookupCatalogWith(d, "otra-empresa", G); assert.equal(calls.gs1, 4);   // cada empresa tiene su propio estado
  });
  await test("que GS1 no tenga el producto o no esté conectado no activa la pausa", async () => {
    const a = deps({ ok: true, found: false, message: "no", cached: false }, offFound); await lookupCatalogWith(a.d, "o1", G); await lookupCatalogWith(a.d, "o1", G); assert.equal(a.calls.gs1, 2);
    const b = deps(err("NO_ACCOUNT", "no"), offFound); await lookupCatalogWith(b.d, "o2", G); await lookupCatalogWith(b.d, "o2", G); assert.equal(b.calls.gs1, 2);
  });
  await test("GS1 se consulta con un tope de espera corto y Open Food Facts puede limitarse al catálogo local", async () => {
    const { d, calls } = deps(err("AUTH", "x"), { status: "miss" }); await lookupCatalogWith(d, "org", G, { offLocalOnly: true });
    assert.equal(calls.gs1Opts[0].timeoutMs, 6000); assert.equal(calls.offOpts[0].localOnly, true);
    const x = deps(err("AUTH", "x"), offFound); await lookupCatalogWith(x.d, "org9", G, { gs1TimeoutMs: 2500 }); assert.equal(x.calls.gs1Opts[0].timeoutMs, 2500);
  });
  await test("datos para completar formularios, vengan de la fuente que vengan", async () => {
    const a = toSuggestion(await lookupCatalogWith(deps(gs1Found, offFound).d, "org", G))!;
    assert.deepEqual([a.source, a.sourceLabel, a.name, a.unit, a.brand, a.company], ["gs1ar", "GS1 Argentina", "Cartera La Yuca Rosa 500 gr", "g", "La Yuca", "AUGE VIVIANA"]);
    const b = toSuggestion(await lookupCatalogWith(deps(err("NO_ACCOUNT", "x"), offFound).d, "org2", G))!;
    assert.deepEqual([b.source, b.sourceLabel, b.name, b.unit, b.brand, b.quantity], ["off", "Open Food Facts", "Galletitas Marca A 300 g", "g", "Marca A", "300 g"]);
    assert.equal(toSuggestion(await lookupCatalogWith(deps(err("NO_ACCOUNT", "x"), { status: "not_found", cached: false }).d, "org3", G)), null);
  });
  await test("si el producto está en otro proyecto Open Facts (belleza), el aviso y los datos indican cuál", async () => {
    const obf: OffRow = { ...offRow, source: "obf", product_name: "Crema de manos", brands: "Marca B", quantity: "100 ml" };
    const { d } = deps(err("NO_ACCOUNT", "x"), { status: "found", product: obf }); const r = await lookupCatalogWith(d, "org", G);
    assert.equal(r.source, "off"); assert.match(r.notice!, /se usaron los datos de Open Beauty Facts/); const sg = toSuggestion(r)!; assert.deepEqual([sg.project, sg.sourceLabel, sg.unit], ["obf", "Open Beauty Facts", "ml"]);
  });
  await test("la categoría elegida se pasa a los catálogos abiertos y los mensajes nombran solo ese proyecto", async () => {
    const { d, calls } = deps(err("NO_ACCOUNT", "x"), { status: "not_found", cached: false }); const r = await lookupCatalogWith(d, "org", G, { category: "beauty" });
    assert.equal(calls.offOpts[0].category, "beauty"); assert.match(r.message!, /Open Beauty Facts no tiene este producto/); assert.doesNotMatch(r.message!, /Open Food Facts/);
  });
  console.log(`\n${passed} pruebas correctas${process.exitCode ? " — HAY FALLAS" : ""}`);
})();
