import { notFound, redirect } from "next/navigation";
import Workspace, { type MenuItem } from "@/components/Workspace";
import type { SP } from "@/components/Shell";
import { startView, type View } from "@/lib/view";
import { acctCtx, acctPortal, portalBadges } from "@/lib/acct";
import Summary from "./_views/Summary";
import Invoices from "./_views/Invoices";
import Iva from "./_views/Iva";
import Arca from "./_views/Arca";
import Controls from "./_views/Controls";
import Documents from "./_views/Documents";
import Stock from "./_views/Stock";
import Reports from "./_views/Reports";
import Tasks from "./_views/Tasks";
import Messages from "./_views/Messages";

export type Client = { org_id: string; org_name: string; legal_name: string; tax_id: string | null; iva_condition: string | null; address: string | null;
  can_invoices: boolean; can_documents: boolean; can_stock: boolean; can_reports: boolean; can_tasks: boolean; valid_until: string | null };
export type ClientCtx = { sb: any; client: Client; P: Record<string, string | undefined>; base: string };
// Espacio de trabajo del contador para una empresa: solo aparecen las secciones que la empresa autorizó.
export default async function ClientPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: SP }) {
  const [{ org }, P] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(org)) notFound();
  const c = await acctCtx();
  if (!c.profile) redirect("/contador?v=profile");
  const { data, error } = await c.sb.rpc("acct_client", { p_org: org });
  const client = (data as Client[] | null)?.[0];
  if (error || !client) redirect("/contador?e=" + encodeURIComponent("No tenés acceso vigente a esa empresa (puede que lo hayan revocado o vencido)."));
  const VIEWS: [string, string, MenuItem["icon"], boolean, (x: ClientCtx) => Promise<View>, string?][] = [
    ["summary", "Resumen", "summary", true, Summary],
    ["invoices", "Comprobantes", "receipt", client.can_invoices, Invoices, "Facturación"], ["iva", "Resumen de IVA", "summary", client.can_invoices, Iva], ["arca", "Importar de ARCA", "upload", client.can_invoices, Arca], ["controls", "Controles", "shield", client.can_invoices, Controls],
    ["documents", "Documentación", "orders", client.can_documents, Documents, "Trabajo"], ["tasks", "Tareas", "summary", true, Tasks], ["messages", "Mensajes", "receipt", true, Messages],
    ["stock", "Stock valorizado", "box", client.can_stock, Stock, "Información"], ["reports", "Ventas y margen", "summary", client.can_reports, Reports],
  ];
  const allowed = VIEWS.filter((x) => x[3]);
  const v = allowed.find((x) => x[0] === P.v) ?? allowed[0], base = `/contador/${org}`;
  const view = startView(v[4]({ sb: c.sb, client, P, base }));
  const b = await portalBadges(c.sb);
  const items: MenuItem[] = [];
  let lastGroup: string | undefined;
  for (const [key, label, icon, , , group] of allowed) { items.push({ key, label, icon, ...(group && group !== lastGroup ? { group } : {}) }); if (group) lastGroup = group; }
  return <Workspace base={base} items={items} active={v[0]} org={`${client.org_name} · ${c.profile.full_name}`} params={P} badges={b.badges} view={view} portal={acctPortal(c.hasOrg)} />;
}
