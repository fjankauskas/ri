import { ctx } from "@/lib/ctx";
import Workspace, { type MenuItem } from "@/components/Workspace";
import { getBadges } from "@/lib/badges";
import type { SP } from "@/components/Shell";
import { startView, type View, type ViewCtx } from "@/lib/view";
import Sales from "./_views/Sales";
import Idle from "./_views/Idle";
import Margin from "./_views/Margin";
import Network from "./_views/Network";

const VIEWS: Record<string, (c: ViewCtx) => Promise<View>> = { sales: Sales, idle: Idle, margin: Margin, network: Network };
// Reportes: más y menos vendidos, productos sin movimiento, margen estimado y comercio con la red.
export default async function ReportsPage({ searchParams }: { searchParams: SP }) {
  const P = await searchParams;
  const c = await ctx();
  const v = P.v && VIEWS[P.v] ? P.v : "sales";
  const view = startView(VIEWS[v]({ ...c, P })); // la vista arranca ya, en paralelo con los avisos del menú
  const badges = await getBadges(c.sb);
  const items: MenuItem[] = [{ key: "sales", label: "Más y menos vendidos", icon: "summary" }, { key: "idle", label: "Sin movimiento", icon: "box" }, { key: "margin", label: "Margen estimado", icon: "receipt" }, { key: "network", label: "Comercio con la red", icon: "market" }];
  return <Workspace base="/reports" items={items} active={v} org={c.org.display_name} params={P} badges={badges} view={view} />;
}
