import Workspace, { type MenuItem } from "@/components/Workspace";
import type { SP } from "@/components/Shell";
import { startView, type View } from "@/lib/view";
import { acctCtx, acctPortal } from "@/lib/acct";
import Clients from "./_views/Clients";
import Agenda from "./_views/Agenda";
import Profile from "./_views/Profile";

export type AcctViewCtx = Awaited<ReturnType<typeof acctCtx>> & { P: Record<string, string | undefined> };
const VIEWS: Record<string, (c: AcctViewCtx) => Promise<View>> = { clients: Clients, agenda: Agenda, profile: Profile };
const NO_BADGES = { alerts: 0, requests: 0, incoming: 0, dispatch: 0 };
// Portal del contador: todas sus empresas desde una sola cuenta, su agenda de vencimientos y su perfil profesional.
export default async function AccountantHome({ searchParams }: { searchParams: SP }) {
  const P = await searchParams;
  const c = await acctCtx();
  const v = !c.profile ? "profile" : P.v && VIEWS[P.v] ? P.v : "clients";
  const view = startView(VIEWS[v]({ ...c, P }));
  const items: MenuItem[] = [{ key: "clients", label: "Mis clientes", icon: "partners" }, { key: "agenda", label: "Agenda y vencimientos", icon: "summary" }, { key: "profile", label: "Perfil profesional", icon: "users" }];
  return <Workspace base="/contador" items={items} active={v} org={c.profile?.full_name ?? c.user.email ?? ""} params={P} badges={NO_BADGES} view={view} portal={acctPortal(c.hasOrg)} />;
}
