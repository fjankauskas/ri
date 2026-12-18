"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ctx } from "@/lib/ctx";
import { supabaseServer } from "@/lib/supabase/server";
import { createAdmin, hasServiceKey } from "@/lib/supabase/admin";
import { ACCT_PERMS, MAX_FILE_MB } from "@/lib/acct";
import { notifyOrg, notifyPerson } from "@/lib/notify";
import { parseArcaFile } from "@/lib/arca/mis-comprobantes";

// Acciones del módulo de contadores. Las de la empresa usan la empresa de la sesión (ctx); las del contador reciben la
// empresa del formulario y la base verifica en cada llamada que tenga un vínculo activo con el permiso que corresponde.
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (f: FormData, k: string) => { const v = s(f, k); if (!UUID.test(v)) throw new Error("Falta un dato del formulario. Recargá la pantalla."); return v; };
const back = (f: FormData, def: string) => (/^\/(accounting|contador)(\/[0-9a-f-]{36})?(\?[\w=&%.|\-]*)?$/i.test(s(f, "back")) ? s(f, "back") : def);
const withParam = (path: string, k: string, v: string) => `${path}${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(v)}`;
const clean = (e: any) => String(e?.message ?? "Error inesperado").replace(/^[A-Z_]+: /, "");
async function run(path: string, fn: () => Promise<string | void>, ok: string) {
  let err = "", out: string | void = undefined;
  try { out = await fn(); } catch (e: any) { err = /accountant|accounting|acct_/.test(String(e?.message)) && /does not exist|Could not find/.test(String(e?.message)) ? "Falta ejecutar la migración 0018_contadores.sql en Supabase." : clean(e); }
  revalidatePath("/", "layout");
  redirect(err ? withParam(path, "e", err) : withParam(path, "ok", out || ok));
}
const rpc = async (sb: any, fn: string, args: Record<string, unknown>) => { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };
const permsOf = (f: FormData) => Object.fromEntries(ACCT_PERMS.map(([k]) => [k, f.get(`perm_${k}`) === "on"]));
const meEmail = async (sb: any) => (await sb.auth.getUser()).data.user?.email as string | undefined;
const other = (side: "COMPANY" | "ACCOUNTANT") => (side === "COMPANY" ? "ACCOUNTANT" : "COMPANY");
const dateOrNull = (f: FormData, k: string) => { const v = s(f, k); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error("La fecha no es válida"); return v || null; };

// ---------------- Empresa ----------------
export async function inviteAccountant(f: FormData) {
  const { sb, org } = await ctx();
  await run(back(f, "/accounting?v=accountants"), async () => {
    const user = s(f, "user");
    const r = await rpc(sb, "invite_accountant", { p_org: org.id, p_email: s(f, "email") || null, p_user: UUID.test(user) ? user : null, p_perms: permsOf(f), p_valid_until: dateOrNull(f, "valid_until") });
    await notifyPerson({ email: s(f, "email") || null, user: UUID.test(user) ? user : null }, `${org.display_name} te invitó como contador`,
      `${org.display_name} te invitó a ver su información contable en Red de Inventario. Ingresá (o creá tu cuenta con este email) y aceptá la invitación en el Portal contable.`, "/contador");
    return r === "INVITED_NEW"
      ? "Invitación creada. Cuando el contador se registre con ese email y acepte, va a ver tu empresa en su portal."
      : "Invitación enviada. El contador la ve en su portal y, cuando la acepte, empieza a ver lo que autorizaste.";
  }, "Listo");
}
export async function setAccountantAccess(f: FormData) {
  const { sb } = await ctx();
  await run(back(f, "/accounting?v=accountants"), async () => { await rpc(sb, "set_accountant_access", { p_link: id(f, "link"), p_perms: permsOf(f), p_valid_until: dateOrNull(f, "valid_until") }); }, "Permisos del contador actualizados");
}
export async function revokeAccountant(f: FormData) {
  const { sb } = await ctx();
  await run(back(f, "/accounting?v=accountants"), async () => { await rpc(sb, "revoke_accountant", { p_link: id(f, "link") }); }, "Acceso revocado. El contador ya no puede ver nada de tu empresa.");
}

// ---------------- Contador: perfil e invitaciones ----------------
export async function saveAccountantProfile(f: FormData) {
  const sb = await supabaseServer();
  await run(back(f, "/contador?v=profile"), async () => {
    const keys = ["full_name", "firm_name", "license_number", "professional_registry", "province", "city", "specialties", "bio", "phone", "contact_email"];
    await rpc(sb, "save_accountant_profile", { p: { ...Object.fromEntries(keys.map((k) => [k, s(f, k)])), public_listing: f.get("public_listing") === "on" } });
  }, "Perfil profesional guardado");
}
export async function respondInvite(f: FormData) {
  const sb = await supabaseServer(), accept = s(f, "accept") === "1", firm = s(f, "firm") === "1";
  await run(back(f, "/contador"), async () => {
    await rpc(sb, "acct_respond", { p_link: id(f, "link"), p_accept: accept, p_for_firm: firm });
    if (UUID.test(s(f, "org"))) await notifyOrg(s(f, "org"), "COMPANY", accept ? "Tu contador aceptó la invitación" : "Tu contador rechazó la invitación", accept ? "El contador ya puede ver lo que le autorizaste. Podés cambiar los permisos o revocarlo en «Contador › Mis contadores»." : "El contador rechazó la invitación.");
  }, accept ? (firm ? "Invitación aceptada para el estudio: todo el estudio ve la empresa" : "Invitación aceptada: la empresa ya aparece en tus clientes") : "Invitación rechazada");
}
export async function leaveClient(f: FormData) {
  const sb = await supabaseServer();
  await run("/contador", async () => { await rpc(sb, "acct_leave", { p_link: id(f, "link") }); }, "Dejaste de atender a esa empresa");
}
export async function reviewDoc(f: FormData) {
  const sb = await supabaseServer(), st = s(f, "status");
  await run(back(f, "/contador"), async () => {
    await rpc(sb, "acct_review", { p_org: id(f, "org"), p_kind: s(f, "kind"), p_id: id(f, "id"), p_status: st === "RECEIVED" ? null : st, p_note: s(f, "note") || null });
    if (st === "OBSERVED") await notifyOrg(id(f, "org"), "COMPANY", "Tu contador hizo una observación", `Observación: ${s(f, "note")}\nLa ves en «Contador › Documentación».`);
  }, st === "OBSERVED" ? "Observación guardada: la empresa la ve en su pantalla «Contador»" : "Estado de revisión actualizado");
}

// ---------------- Compartidas (empresa o contador) ----------------
/** La empresa trabaja siempre con la suya (ctx); el contador manda la empresa en el formulario. */
async function target(f: FormData): Promise<{ sb: any; org: string; side: "COMPANY" | "ACCOUNTANT" }> {
  if (s(f, "side") === "accountant") return { sb: await supabaseServer(), org: id(f, "org"), side: "ACCOUNTANT" };
  const { sb, org } = await ctx(); return { sb, org: org.id, side: "COMPANY" };
}
export async function uploadDocument(f: FormData) {
  const { sb, org, side } = await target(f);
  await run(back(f, "/accounting?v=documents"), async () => {
    const file = f.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("Elegí un archivo");
    if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`El archivo pesa más de ${MAX_FILE_MB} MB. Comprimilo o dividilo.`);
    if (!hasServiceKey()) throw new Error("Para guardar archivos falta SUPABASE_SERVICE_ROLE_KEY en las variables de entorno del servidor.");
    const period = s(f, "period"); if (period && !/^\d{4}-\d{2}$/.test(period)) throw new Error("El período debe ser mes y año");
    const rows = await rpc(sb, "add_accounting_document", { p_org: org, p_title: s(f, "title") || file.name, p_type: s(f, "doc_type") || "OTRO", p_period: period || null, p_note: s(f, "note") || null,
      p_file_name: file.name, p_mime: file.type || "application/octet-stream", p_size: file.size });
    const doc = (rows as { id: string; file_path: string }[])[0];
    const { error } = await createAdmin().storage.from("accounting").upload(doc.file_path, file, { contentType: file.type || "application/octet-stream", upsert: false });
    if (error) {
      await sb.rpc("delete_accounting_document", { p_id: doc.id });
      throw new Error(/bucket/i.test(error.message) ? "No existe el bucket «accounting» en Supabase Storage. Crealo (privado) o ejecutá la migración 0018 de nuevo." : `No se pudo guardar el archivo: ${error.message}`);
    }
    await notifyOrg(org, other(side), side === "COMPANY" ? "La empresa subió un documento" : "Tu contador te dejó un documento", `Documento: ${s(f, "title") || file.name}`, await meEmail(sb));
  }, "Documento subido");
}
export async function deleteDocument(f: FormData) {
  const { sb } = await target(f);
  await run(back(f, "/accounting?v=documents"), async () => {
    const path = await rpc(sb, "delete_accounting_document", { p_id: id(f, "id") });
    if (path && hasServiceKey()) await createAdmin().storage.from("accounting").remove([String(path)]);
  }, "Documento borrado");
}
export async function saveTask(f: FormData) {
  const { sb, org, side } = await target(f), tid = s(f, "id");
  await run(back(f, "/accounting?v=tasks"), async () => {
    await rpc(sb, "save_accounting_task", { p_org: org, p_id: UUID.test(tid) ? tid : null, p_title: s(f, "title"), p_detail: s(f, "detail") || null, p_due: dateOrNull(f, "due_date"), p_assigned: s(f, "assigned_side") });
    if (!UUID.test(tid) && s(f, "assigned_side") !== side) await notifyOrg(org, other(side), "Tenés una tarea nueva", `${s(f, "title")}${s(f, "due_date") ? ` (vence el ${s(f, "due_date").split("-").reverse().join("/")})` : ""}`, await meEmail(sb));
  }, UUID.test(tid) ? "Tarea actualizada" : "Tarea creada");
}
export async function setTaskStatus(f: FormData) {
  const { sb } = await target(f);
  await run(back(f, "/accounting?v=tasks"), async () => { await rpc(sb, "set_accounting_task_status", { p_id: id(f, "id"), p_status: s(f, "status") }); }, "Tarea actualizada");
}
export async function postMessage(f: FormData) {
  const { sb, org, side } = await target(f);
  await run(back(f, "/accounting?v=messages"), async () => {
    await rpc(sb, "post_accounting_message", { p_org: org, p_body: s(f, "body") });
    await notifyOrg(org, other(side), side === "COMPANY" ? "Mensaje nuevo de la empresa" : "Mensaje nuevo de tu contador", s(f, "body").slice(0, 500), await meEmail(sb));
  }, "Mensaje enviado");
}

// ---------------- Estudio contable ----------------
export async function createFirm(f: FormData) {
  const sb = await supabaseServer();
  await run("/contador?v=firm", async () => { await rpc(sb, "create_firm", { p_name: s(f, "name"), p_tax_id: s(f, "tax_id") || null }); }, "Estudio creado. Ahora sumá a tu equipo.");
}
export async function inviteFirmMember(f: FormData) {
  const sb = await supabaseServer();
  await run("/contador?v=firm", async () => {
    await rpc(sb, "invite_firm_member", { p_email: s(f, "email"), p_role: s(f, "role") });
    await notifyPerson({ email: s(f, "email") }, "Te sumaron a un estudio contable", "Te invitaron a un estudio contable en Red de Inventario. Ingresá (o creá tu cuenta con este email), completá tu perfil y aceptá en Portal contable › Mi estudio.", "/contador?v=firm");
  }, "Invitación creada. La persona la acepta desde su portal (con ese email).");
}
export async function respondFirmInvite(f: FormData) {
  const sb = await supabaseServer(), accept = s(f, "accept") === "1";
  await run("/contador?v=firm", async () => { await rpc(sb, "respond_firm_invite", { p_id: id(f, "id"), p_accept: accept }); }, accept ? "Ya sos parte del estudio" : "Invitación rechazada");
}
export async function setFirmRole(f: FormData) {
  const sb = await supabaseServer();
  await run("/contador?v=firm", async () => { await rpc(sb, "set_firm_member_role", { p_user: id(f, "user"), p_role: s(f, "role") }); }, "Rol actualizado");
}
export async function removeFirmMember(f: FormData) {
  const sb = await supabaseServer();
  await run("/contador?v=firm", async () => { await rpc(sb, "remove_firm_member", { p_user: id(f, "user") }); }, "Listo");
}

// ---------------- Marketplace ----------------
export async function requestQuote(f: FormData) {
  const { sb, org } = await ctx();
  await run(back(f, "/accounting?v=quotes"), async () => {
    const user = id(f, "user");
    await rpc(sb, "request_accountant_quote", { p_org: org.id, p_user: user, p: { business_type: s(f, "business_type"), iva_condition: s(f, "iva_condition"), monthly_invoices: s(f, "monthly_invoices"), employees: s(f, "employees"), message: s(f, "message") } });
    await notifyPerson({ user }, `${org.display_name} te pidió un presupuesto`, `${org.display_name} quiere conocer tus honorarios.${s(f, "message") ? `\n\n«${s(f, "message")}»` : ""}\n\nRespondé desde Portal contable › Pedidos de presupuesto.`, "/contador?v=quotes");
  }, "Pedido enviado. Cuando el contador responda, ves su propuesta en «Presupuestos».");
}
export async function answerQuote(f: FormData) {
  const sb = await supabaseServer(), decline = s(f, "decline") === "1";
  await run("/contador?v=quotes", async () => {
    const fee = s(f, "fee") ? Number(s(f, "fee").replace(/\./g, "").replace(",", ".")) : null;
    if (!decline && !(fee != null && fee >= 0)) throw new Error("Escribí los honorarios mensuales");
    await rpc(sb, "acct_answer_quote", { p_id: id(f, "id"), p_fee: fee, p_proposal: s(f, "proposal") || null, p_decline: decline });
    if (UUID.test(s(f, "org"))) await notifyOrg(s(f, "org"), "COMPANY", decline ? "Un contador no puede tomar tu pedido" : "Recibiste una propuesta de honorarios", decline ? "El contador respondió que no puede tomar el trabajo." : "Mirala y decidí en «Contador › Presupuestos».");
  }, decline ? "Pedido rechazado" : "Propuesta enviada");
}
export async function decideQuote(f: FormData) {
  const { sb, org } = await ctx(), accept = s(f, "accept") === "1";
  await run(back(f, "/accounting?v=quotes"), async () => {
    await rpc(sb, "decide_accountant_quote", { p_id: id(f, "id"), p_accept: accept });
    if (UUID.test(s(f, "user"))) await notifyPerson({ user: s(f, "user") }, accept ? `${org.display_name} aceptó tu propuesta` : `${org.display_name} cerró el pedido de presupuesto`,
      accept ? "Te llegó la invitación para ver su información: aceptala en Portal contable › Mis clientes." : "La empresa decidió no avanzar.", accept ? "/contador" : "/contador?v=quotes");
  }, accept ? "Propuesta aceptada: el contador quedó invitado con permisos de facturas, documentos y tareas" : "Pedido cerrado");
}
export async function rateAccountant(f: FormData) {
  const { sb, org } = await ctx();
  await run(back(f, "/accounting?v=accountants"), async () => { await rpc(sb, "rate_accountant", { p_org: org.id, p_user: id(f, "user"), p_rating: Number(s(f, "rating")), p_comment: s(f, "comment") || null }); }, "¡Gracias! Tu calificación ayuda a otras empresas.");
}

// ---------------- Mis Comprobantes de ARCA ----------------
export async function importArca(f: FormData) {
  const { sb, org, side } = await target(f);
  await run(back(f, "/accounting?v=arca"), async () => {
    const file = f.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("Elegí el archivo que bajaste de «Mis Comprobantes»");
    if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`El archivo pesa más de ${MAX_FILE_MB} MB: bajalo por períodos más cortos.`);
    const p = await parseArcaFile(file.name, new Uint8Array(await file.arrayBuffer()));
    const dir = s(f, "direction") === "ISSUED" ? "ISSUED" : s(f, "direction") === "RECEIVED" ? "RECEIVED" : p.direction;
    if (!dir) throw new Error("No pude saber si son comprobantes recibidos o emitidos: elegilo en el formulario.");
    if (p.direction && s(f, "direction") && p.direction !== dir) throw new Error(`El archivo parece de comprobantes ${p.direction === "RECEIVED" ? "recibidos" : "emitidos"}, pero elegiste ${dir === "RECEIVED" ? "recibidos" : "emitidos"}.`);
    if (!p.rows.length) throw new Error("El archivo no tiene comprobantes para importar.");
    let ins = 0, dup = 0;
    for (let i = 0; i < p.rows.length; i += 2000) {
      const r = (await rpc(sb, "import_arca_comprobantes", { p_org: org, p_direction: dir, p_rows: p.rows.slice(i, i + 2000) })) as { inserted: number; duplicates: number }[];
      ins += r[0]?.inserted ?? 0; dup += r[0]?.duplicates ?? 0;
    }
    if (ins > 0 && side === "ACCOUNTANT" && dir === "RECEIVED") await notifyOrg(org, "COMPANY", "Tu contador importó tus comprobantes de ARCA", `Se importaron ${ins} comprobantes recibidos. Revisá en «Contador › Comprobantes ARCA» los que faltan registrar.`, await meEmail(sb));
    return `Importados ${ins} comprobantes ${dir === "RECEIVED" ? "recibidos" : "emitidos"}${dup ? ` (${dup} ya estaban)` : ""}${p.skipped.length ? `. ${p.skipped.length} filas no se pudieron leer (por ejemplo la ${p.skipped[0].line}: ${p.skipped[0].reason})` : ""}.`;
  }, "Listo");
}
export async function registerArca(f: FormData) {
  const { sb } = await ctx();
  await run(back(f, "/accounting?v=arca"), async () => {
    const ids = f.getAll("id").map(String).filter((x) => UUID.test(x));
    if (!ids.length) throw new Error("Elegí al menos un comprobante");
    let ok = 0; const errs: string[] = [];
    for (const x of ids.slice(0, 200)) { const { error } = await sb.rpc("register_arca_received", { p_id: x }); if (error) errs.push(clean(error)); else ok++; }
    if (!ok && errs.length) throw new Error(errs[0]);
    return `Registradas ${ok} facturas de proveedor${errs.length ? `. ${errs.length} no se pudieron registrar (${errs[0]})` : ""}.`;
  }, "Listo");
}
