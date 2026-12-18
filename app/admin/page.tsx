import { notFound, redirect } from "next/navigation";
import Workspace, { type MenuItem } from "@/components/Workspace";
import type { SP } from "@/components/Shell";
import { startView, type View } from "@/lib/view";
import { supabaseServer } from "@/lib/supabase/server";
import Metrics from "./_views/Metrics";
import Plans from "./_views/Plans";
import Subscriptions from "./_views/Subscriptions";
import Commissions from "./_views/Commissions";
import Settings from "./_views/Settings";

export type AdminCtx = { sb: any; P: Record<string, string | undefined> };
const VIEWS: Record<string, (c: AdminCtx) => Promise<View>> = { metrics: Metrics, plans: Plans, subscriptions: Subscriptions, commissions: Commissions, settings: Settings };
// Administración de la plataforma (solo personas en platform_admins): métricas, planes y precios, suscripciones, comisiones y ajustes.
export default async function AdminPage({ searchParams }: { searchParams: SP }) {
  const P = await searchParams;
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect("/login");
  const { data: ok } = await sb.rpc("am_platform_admin");
  if (ok !== true) notFound();
  const v = P.v && VIEWS[P.v] ? P.v : "metrics";
  const view = startView(VIEWS[v]({ sb, P }));
  const items: MenuItem[] = [
    { key: "metrics", label: "Métricas", icon: "summary" }, { key: "subscriptions", label: "Suscripciones", icon: "users" },
    { key: "plans", label: "Planes y precios", icon: "receipt" }, { key: "commissions", label: "Comisiones", icon: "market" }, { key: "settings", label: "Ajustes", icon: "cog" },
  ];
  return <Workspace base="/admin" items={items} active={v} org="Administración" params={P} badges={{ alerts: 0, requests: 0, incoming: 0, dispatch: 0 }} view={view}
    portal={{ home: "/admin", title: "Administración de la plataforma", nav: [["/admin", "Administración"], ["/account", "Mi cuenta"]] }} />;
}
