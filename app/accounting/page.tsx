import { ctx } from "@/lib/ctx";
import Workspace, { type MenuItem } from "@/components/Workspace";
import { getBadges } from "@/lib/badges";
import type { SP } from "@/components/Shell";
import { startView, type View, type ViewCtx } from "@/lib/view";
import Accountants from "./_views/Accountants";
import Documents from "./_views/Documents";
import Tasks from "./_views/Tasks";
import Messages from "./_views/Messages";
import Log from "./_views/Log";
import Quotes from "./_views/Quotes";
import Arca from "./_views/Arca";
import Plan from "./_views/Plan";

const VIEWS: Record<string, (c: ViewCtx) => Promise<View>> = { accountants: Accountants, documents: Documents, tasks: Tasks, messages: Messages, log: Log, quotes: Quotes, arca: Arca, plan: Plan };
// Contador: la empresa vincula a su(s) contador(es), decide qué pueden ver, comparte documentación y sigue tareas y vencimientos.
export default async function AccountingPage({ searchParams }: { searchParams: SP }) {
  const P = await searchParams;
  const c = await ctx();
  const v = P.v && VIEWS[P.v] ? P.v : "accountants";
  const view = startView(VIEWS[v]({ ...c, P }));
  const badges = await getBadges(c.sb);
  const items: MenuItem[] = [
    { key: "accountants", label: "Mis contadores", icon: "users" }, { key: "quotes", label: "Presupuestos", icon: "receipt" }, { key: "documents", label: "Documentación", icon: "orders" },
    { key: "arca", label: "Comprobantes ARCA", icon: "upload" },
    { key: "tasks", label: "Tareas y vencimientos", icon: "summary" }, { key: "messages", label: "Mensajes", icon: "receipt" }, { key: "log", label: "Registro de accesos", icon: "shield" },
    { key: "plan", label: "Plan", icon: "cog" },
  ];
  return <Workspace base="/accounting" items={items} active={v} org={c.org.display_name} params={P} badges={badges} view={view} />;
}
