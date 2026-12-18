import Alert from "@/components/Alert";
import { ArcaPanel } from "@/components/accounting/ArcaPanel";
import { myPerms } from "@/lib/perms-server";
import type { View, ViewCtx } from "@/lib/view";
export default async function ArcaView({ sb, org, role, P }: ViewCtx): Promise<View> {
  const perms = await myPerms(sb, org.id, role);
  if (!perms.can("accounting", "view") && !perms.can("purchases", "view")) return { title: "Comprobantes ARCA", main: <Alert tone="info" title="Sin permiso">Tu rol no permite ver estos comprobantes.</Alert> };
  const { main, aside } = await ArcaPanel({ sb, org: org.id, side: "company", base: "/accounting", P, canRegister: perms.can("purchases", "create") });
  return { title: "Comprobantes ARCA", intro: "Lo que figura en ARCA (Mis Comprobantes) comparado con lo registrado. Registrá con un clic las facturas de proveedor que falten.", main, aside: perms.can("accounting", "create") ? aside : undefined };
}
