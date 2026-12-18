import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { ctx } from "@/lib/ctx";
import { analyze } from "@/lib/importer/engine";
import { loadImportContext } from "@/lib/importer/context";
import { headerSignature } from "@/lib/importer/read";
import { PayloadSchema, sheetsFromWire, optionsFromWire, rpcRows, diffExpected } from "@/lib/importer/wire";
export const runtime = "nodejs";
export const maxDuration = 60;
const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });

// Importación de stock antiguo. El navegador manda el archivo ya leído y las decisiones de la vista previa;
// el servidor vuelve a analizar todo con los datos actuales de la base y solo importa si coincide con lo que el usuario aprobó.
export async function POST(req: Request) {
  const { sb, org } = await ctx();
  let body: unknown;
  try { body = await req.json(); } catch { return fail("No se pudo leer el pedido (¿el archivo es demasiado grande?)."); }
  const parsed = PayloadSchema.safeParse(body);
  if (!parsed.success) return fail(`Datos inválidos: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
  const p = parsed.data;

  const { data: can, error: permErr } = await sb.rpc("has_perm", { p_org: org.id, p_module: "inventory", p_action: "create" });
  if (permErr) return fail(permErr.message, 500);
  if (!can) return fail("Tu rol no permite cargar stock en «Inventario».", 403);

  const c = await loadImportContext(sb, org.id).catch((e: Error) => ({ error: e.message }) as const);
  if ("error" in c) return fail(c.error, 500);
  if (!c.ready) return fail(c.problem ?? "Falta la migración 0016.", 500);
  const sheets = sheetsFromWire(p.sheets), options = optionsFromWire(p.options);
  const a = analyze(sheets, c.dict, c.catalog, c.warehouses, options);
  if (a.globalErrors.length) return fail(a.globalErrors.join(" "));
  const diff = diffExpected(a, p.expected);
  if (diff.length) return fail(`Los datos cambiaron desde la vista previa (${diff.length} fila${diff.length === 1 ? "" : "s"} cambi${diff.length === 1 ? "ó" : "aron"} de estado, por ejemplo ${diff.slice(0, 3).join(", ")}). Revisá la vista previa actualizada e importá de nuevo.`, 409, { changed: diff.slice(0, 50) });
  if (!a.counts.importable) return fail("No hay filas aprobadas para importar.");

  // Recordar el formato del proveedor (si se pidió). Si el rol no puede editar diccionarios, se importa igual y se avisa.
  let profileId: string | null = p.profile.id, profileNote = "";
  if (p.profile.save) {
    const name = p.profile.name.trim();
    if (!name) return fail("Poné un nombre para recordar el formato.");
    const row = {
      organization_id: org.id, name, supplier_id: p.profile.supplierId,
      headers: headerSignature(sheets.flatMap((s) => s.headers)),
      mapping: options.mapping, unit_choices: options.unitChoices,
      number_format: a.numberFormat === "auto" ? options.numberFormat : a.numberFormat,
      default_lot: options.lot || null, default_currency: options.currency, warehouse_id: options.warehouseId, updated_at: new Date().toISOString(),
    };
    // mismo nombre que el formato aplicado o que otro guardado → se actualiza; nombre nuevo → formato nuevo
    const same = (x: { name: string }) => x.name.trim().toLowerCase() === name.toLowerCase();
    const loaded = profileId ? c.profiles.find((x) => x.id === profileId) : undefined;
    const existing = loaded && same(loaded) ? loaded : c.profiles.find(same);
    const res = existing
      ? await sb.from("import_profiles").update(row).eq("id", existing.id).select("id").maybeSingle()
      : await sb.from("import_profiles").insert(row).select("id").maybeSingle();
    if (res.error || !res.data) profileNote = ` No se pudo guardar el formato del proveedor: ${res.error?.message ?? "tu rol no permite editar"}.`;
    else { profileId = res.data.id; profileNote = ` Formato «${name}» guardado.`; }
  }

  const { data, error } = await sb.rpc("import_legacy_stock", {
    p_org: org.id,
    p_batch: { file_name: p.fileName, file_kind: p.fileKind, profile_id: profileId, settings: { ...options, edits: undefined, excluded: undefined, included: undefined, numberFormatUsed: a.numberFormat, sheets: sheets.map((s) => s.name), headers: sheets.map((s) => ({ sheet: s.name, headers: s.headers })) } },
    p_rows: rpcRows(a),
  });
  if (error) {
    const m = error.message.replace(/^[A-Z_]+: /, "");
    return fail(/products_org_gtin_unique|GTIN_TAKEN/.test(error.message) ? `Un código de barras ya está asignado a otro producto. No se importó nada. (${m})` : `No se importó nada: ${m}`, 400);
  }
  revalidatePath("/", "layout");
  return NextResponse.json({ ok: true, result: data, note: profileNote.trim() });
}
