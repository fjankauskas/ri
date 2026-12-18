"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ctx } from "@/lib/ctx";
import { supabaseServer } from "@/lib/supabase/server";
import { createAdmin, hasServiceKey } from "@/lib/supabase/admin";
import { ACCT_PERMS, MAX_FILE_MB } from "@/lib/acct";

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
const dateOrNull = (f: FormData, k: string) => { const v = s(f, k); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error("La fecha no es válida"); return v || null; };

// ---------------- Empresa ----------------
export async function inviteAccountant(f: FormData) {
  const { sb, org } = await ctx();
  await run(back(f, "/accounting?v=accountants"), async () => {
    const user = s(f, "user");
    const r = await rpc(sb, "invite_accountant", { p_org: org.id, p_email: s(f, "email") || null, p_user: UUID.test(user) ? user : null, p_perms: permsOf(f), p_valid_until: dateOrNull(f, "valid_until") });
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
  const sb = await supabaseServer(), accept = s(f, "accept") === "1";
  await run(back(f, "/contador"), async () => { await rpc(sb, "acct_respond", { p_link: id(f, "link"), p_accept: accept }); }, accept ? "Invitación aceptada: la empresa ya aparece en tus clientes" : "Invitación rechazada");
}
export async function leaveClient(f: FormData) {
  const sb = await supabaseServer();
  await run("/contador", async () => { await rpc(sb, "acct_leave", { p_link: id(f, "link") }); }, "Dejaste de atender a esa empresa");
}
export async function reviewDoc(f: FormData) {
  const sb = await supabaseServer(), st = s(f, "status");
  await run(back(f, "/contador"), async () => {
    await rpc(sb, "acct_review", { p_org: id(f, "org"), p_kind: s(f, "kind"), p_id: id(f, "id"), p_status: st === "RECEIVED" ? null : st, p_note: s(f, "note") || null });
  }, st === "OBSERVED" ? "Observación guardada: la empresa la ve en su pantalla «Contador»" : "Estado de revisión actualizado");
}

// ---------------- Compartidas (empresa o contador) ----------------
/** La empresa trabaja siempre con la suya (ctx); el contador manda la empresa en el formulario. */
async function target(f: FormData) {
  if (s(f, "side") === "accountant") return { sb: await supabaseServer(), org: id(f, "org") };
  const { sb, org } = await ctx(); return { sb, org: org.id };
}
export async function uploadDocument(f: FormData) {
  const { sb, org } = await target(f);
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
  const { sb, org } = await target(f), tid = s(f, "id");
  await run(back(f, "/accounting?v=tasks"), async () => {
    await rpc(sb, "save_accounting_task", { p_org: org, p_id: UUID.test(tid) ? tid : null, p_title: s(f, "title"), p_detail: s(f, "detail") || null, p_due: dateOrNull(f, "due_date"), p_assigned: s(f, "assigned_side") });
  }, UUID.test(tid) ? "Tarea actualizada" : "Tarea creada");
}
export async function setTaskStatus(f: FormData) {
  const { sb } = await target(f);
  await run(back(f, "/accounting?v=tasks"), async () => { await rpc(sb, "set_accounting_task_status", { p_id: id(f, "id"), p_status: s(f, "status") }); }, "Tarea actualizada");
}
export async function postMessage(f: FormData) {
  const { sb, org } = await target(f);
  await run(back(f, "/accounting?v=messages"), async () => { await rpc(sb, "post_accounting_message", { p_org: org, p_body: s(f, "body") }); }, "Mensaje enviado");
}
