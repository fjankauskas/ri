import { ctx } from "@/lib/ctx";
import Workspace, { type MenuItem } from "@/components/Workspace";
import { getBadges } from "@/lib/badges";
import type { SP } from "@/components/Shell";
import { startView, type View, type ViewCtx } from "@/lib/view";
import Summary from "./_views/Summary";
import Products from "./_views/Products";
import Production from "./_views/Production";
import Trace from "./_views/Trace";
import ImportView from "./_views/Import";

const VIEWS: Record<string, (c: ViewCtx) => Promise<View>> = { summary: Summary, products: Products, production: Production, trace: Trace, import: ImportView };
// Inventario: Resumen, Productos y stock, Producción, Trazabilidad (incluye el escáner y la exportación EPCIS) y Cargar stock antiguo (importador).
export default async function Inventory({ searchParams }: { searchParams: SP }) {
  const P = await searchParams;
  const c = await ctx();
  const v = P.v && VIEWS[P.v] ? P.v : "summary";
  const view = startView(VIEWS[v]({ ...c, P })); // la vista arranca ya, en paralelo con los avisos del menú
  const badges = await getBadges(c.sb);
  const items: MenuItem[] = [
    { key: "summary", label: "Resumen", icon: "summary", badge: badges.alerts },
    { key: "products", label: "Productos y stock", icon: "box" },
    { key: "production", label: "Producción", icon: "factory" },
    { key: "trace", label: "Trazabilidad", icon: "route" },
    { key: "import", label: "Cargar stock antiguo", icon: "upload" },
  ];
  return <Workspace base="/inventory" items={items} active={v} org={c.org.display_name} params={P} badges={badges} view={view} />;
}
