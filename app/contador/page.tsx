import Workspace, { type MenuItem } from "@/components/Workspace";
import type { SP } from "@/components/Shell";
import { startView, type View } from "@/lib/view";
import { acctCtx, acctPortal, portalBadges } from "@/lib/acct";
import Clients from "./_views/Clients";
import Agenda from "./_views/Agenda";
import Quotes from "./_views/Quotes";
import Firm from "./_views/Firm";
import Profile from "./_views/Profile";
import Plan from "./_views/Plan";

export type AcctViewCtx = Awaited<ReturnType<typeof acctCtx>> & { P: Record<string, string | undefined> };
const VIEWS: Record<string, (c: AcctViewCtx) => Promise<View>> = { clients: Clients, agenda: Agenda, quotes: Quotes, firm: Firm, profile: Profile, plan: Plan };
// Portal del contador: todas sus empresas desde una sola cuenta, su agenda, pedidos de presupuesto, su estudio y su perfil profesional.
export default async function AccountantHome({ searchParams }: { searchParams: SP }) {
  const P = await searchParams;
  const c = await acctCtx();
  const v = !c.profile ? "profile" : P.v && VIEWS[P.v] ? P.v : "clients";
  const view = startView(VIEWS[v]({ ...c, P }));
  const b = await portalBadges(c.sb);
  const items: MenuItem[] = [
    { key: "clients", label: "Mis clientes", icon: "partners", badge: b.invites }, { key: "agenda", label: "Agenda y vencimientos", icon: "summary" },
    { key: "quotes", label: "Pedidos de presupuesto", icon: "receipt", badge: b.quotes }, { key: "firm", label: "Mi estudio", icon: "users", badge: b.firm },
    { key: "profile", label: "Perfil profesional", icon: "shield" }, { key: "plan", label: "Mi plan", icon: "cog" },
  ];
  return <Workspace base="/contador" items={items} active={v} org={c.profile?.full_name ?? c.user.email ?? ""} params={P} badges={b.badges} view={view} portal={acctPortal(c.hasOrg)} />;
}
