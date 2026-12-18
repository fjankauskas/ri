import { cache } from "react";
import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";
import type { Portal } from "@/components/Shell";
import type { PillTone } from "@/components/ui";

// Módulo de contadores: textos y ayudantes compartidos por la pantalla «Contador» de la empresa y el portal del contador.

export type AcctPerm = "invoices" | "documents" | "stock" | "reports" | "tasks";
export const ACCT_PERMS: [AcctPerm, string, string][] = [
  ["invoices", "Ver facturas", "Facturas emitidas y recibidas, resumen de IVA y controles de compras"],
  ["documents", "Documentación", "Ver, descargar y subir documentos"],
  ["stock", "Ver stock", "Stock valorizado y movimientos de inventario"],
  ["reports", "Información financiera", "Ventas, costos y margen por producto"],
  ["tasks", "Gestionar tareas", "Crear y actualizar tareas y vencimientos"],
];
export const LINK_STATUS: Record<string, [string, PillTone]> = {
  INVITED: ["Invitación pendiente", "amber"], ACTIVE: ["Con acceso", "green"], REVOKED: ["Acceso revocado", "gray"], REJECTED: ["Rechazada", "gray"],
};
export const VERIFICATION: Record<string, [string, PillTone]> = {
  VERIFIED: ["Matrícula verificada", "green"], PENDING: ["Matrícula en verificación", "amber"], UNVERIFIED: ["Sin matrícula cargada", "gray"], REJECTED: ["Matrícula rechazada", "red"],
};
export const DOC_TYPES: [string, string][] = [["COMPROBANTE", "Comprobante"], ["EXTRACTO", "Extracto bancario"], ["IMPUESTO", "Impuestos (DDJJ, VEP)"], ["SUELDOS", "Sueldos"], ["CONTRATO", "Contrato"], ["BALANCE", "Balance"], ["OTRO", "Otro"]];
export const DOC_TYPE: Record<string, string> = Object.fromEntries(DOC_TYPES);
export const REVIEW: Record<string, [string, PillTone]> = { REVIEWED: ["Revisado", "green"], OBSERVED: ["Observado", "red"] };
export const RECEIVED: [string, PillTone] = ["Recibido", "blue"];
export const TASK_STATUS: Record<string, [string, PillTone]> = { PENDING: ["Pendiente", "amber"], IN_PROGRESS: ["En curso", "blue"], DONE: ["Hecha", "green"] };
export const SIDE: Record<string, string> = { ACCOUNTANT: "Estudio contable", COMPANY: "Empresa" };
export const LOG_ACTION: Record<string, string> = {
  "accountant.invited": "Invitó a un contador", "accountant.accepted": "Aceptó la invitación", "accountant.rejected": "Rechazó la invitación",
  "accountant.permissions_changed": "Cambió los permisos del contador", "accountant.access_revoked": "Revocó el acceso del contador", "accountant.left": "Dejó de atender a la empresa",
  "invoices.viewed": "Consultó facturas", "iva_summary.viewed": "Consultó el resumen de IVA", "controls.viewed": "Consultó los controles de compras",
  "stock.viewed": "Consultó el stock valorizado", "movements.viewed": "Consultó movimientos de stock", "reports.viewed": "Consultó ventas y margen",
  "review.reviewed": "Marcó como revisado", "review.observed": "Hizo una observación", "review.cleared": "Volvió a «Recibido»",
  "document.uploaded": "Subió un documento", "document.downloaded": "Descargó un documento", "document.deleted": "Borró un documento",
  "task.created": "Creó una tarea", "task.updated": "Editó una tarea", "task.pending": "Reabrió una tarea", "task.in_progress": "Puso una tarea en curso", "task.done": "Completó una tarea",
};
/** Tamaño máximo de archivo: Vercel no acepta envíos de más de 4,5 MB en una función. */
export const MAX_FILE_MB = 4;
export const fileSize = (b: number | null | undefined) => (b == null ? "—" : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);
export const fmtCuit = (t?: string | null) => (t && t.length === 11 ? `${t.slice(0, 2)}-${t.slice(2, 10)}-${t.slice(10)}` : t ?? "—");
export const period = (p: string | null | undefined) => (p ? `${p.slice(5, 7)}/${p.slice(0, 4)}` : "—");
/** Rango de fechas de los filtros (por defecto, los últimos 3 meses calendario). */
export function dateRange(P: Record<string, string | undefined>) {
  const ok = (d?: string) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const def = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), today = now.toISOString().slice(0, 10);
  return { from: ok(P.from) ? P.from! : def, to: ok(P.to) ? P.to! : today };
}

/** Sesión del contador: usuario, su perfil profesional (o null) y si además tiene una empresa propia. */
export const acctCtx = cache(async () => {
  const sb = await supabaseServer();
  const [{ data: { user } }, { data: profile }, { data: ms }] = await Promise.all([
    sb.auth.getUser(),
    sb.from("accountant_profiles").select("*").maybeSingle(),
    sb.from("memberships").select("user_id").limit(1),
  ]);
  if (!user) redirect("/login");
  return { sb, user, profile: profile as any | null, hasOrg: ((ms as any[]) ?? []).length > 0 };
});
export function acctPortal(hasOrg: boolean): Portal {
  return { home: "/contador", title: "Portal contable", nav: [["/contador", "Mis clientes"], ...(hasOrg ? [["/inventory", "Mi empresa"] as const] : [])] };
}

/** Globitos del portal: invitaciones de empresas, del estudio y pedidos de presupuesto sin responder. */
export const portalBadges = cache(async (sb: any) => {
  const { data: { user } } = await sb.auth.getUser();
  const [l, f, q] = await Promise.all([sb.rpc("acct_my_links"), sb.rpc("my_firm_invites"), sb.from("accountant_quote_requests").select("id").eq("status", "REQUESTED").eq("accountant_user_id", user?.id ?? "")]);
  const invites = ((l.data as any[]) ?? []).filter((x) => x.status === "INVITED").length, firm = ((f.data as any[]) ?? []).length, quotes = ((q.data as any[]) ?? []).length;
  return { invites, firm, quotes, badges: { alerts: 0, requests: 0, incoming: 0, dispatch: 0, portal: invites + firm + quotes } };
});
export const FIRM_ROLE: Record<string, string> = { OWNER: "Administrador", ACCOUNTANT: "Contador", ASSISTANT: "Asistente" };
export const QUOTE_STATUS: Record<string, [string, PillTone]> = {
  REQUESTED: ["Esperando propuesta", "amber"], PROPOSED: ["Propuesta recibida", "blue"], ACCEPTED: ["Aceptada", "green"], DECLINED: ["El contador no puede", "gray"], CANCELLED: ["Cerrada", "gray"],
};
export const stars = (n: number | null | undefined) => (n == null ? "Sin calificaciones" : `${"★".repeat(Math.round(Number(n)))}${"☆".repeat(5 - Math.round(Number(n)))} ${String(n).replace(".", ",")}`);
