import { ctx } from "@/lib/ctx";
import Workspace, { type MenuItem } from "@/components/Workspace";
import { getBadges } from "@/lib/badges";
import type { SP } from "@/components/Shell";
import { startView, type View, type ViewCtx } from "@/lib/view";
import Orders from "./_views/Orders";
import Partners from "./_views/Partners";
import Market from "./_views/Market";
import Shipments from "./_views/Shipments";
import Apps from "./_views/Apps";

const VIEWS: Record<string, (c: ViewCtx) => Promise<View>> = { orders: Orders, partners: Partners, market: Market, shipments: Shipments, apps: Apps };
// Red: Pedidos, Empresas conectadas, Stock de la red (con publicación propia) y Envíos.
export default async function Network({ searchParams }: { searchParams: SP }) {
  const P = await searchParams;
  const c = await ctx();
  const v = P.v && VIEWS[P.v] ? P.v : "orders";
  const view = startView(VIEWS[v]({ ...c, P })); // la vista arranca ya, en paralelo con los avisos del menú
  const badges = await getBadges(c.sb);
  const items: MenuItem[] = [
    { key: "orders", label: "Pedidos", icon: "orders", badge: badges.requests + badges.dispatch },
    { key: "partners", label: "Empresas conectadas", icon: "partners" },
    { key: "market", label: "Stock de la red", icon: "market" },
    { key: "shipments", label: "Envíos", icon: "truck", badge: badges.incoming },
    { key: "apps", label: "Otras apps", icon: "swap" },
  ];
  return <Workspace base="/network" items={items} active={v} org={c.org.display_name} params={P} badges={badges} view={view} />;
}
