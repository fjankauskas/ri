import Alert from "@/components/Alert";
import { MessagesPanel } from "@/components/accounting/Shared";
import { myPerms } from "@/lib/perms-server";
import type { View, ViewCtx } from "@/lib/view";

export default async function MessagesView({ sb, org, role }: ViewCtx): Promise<View> {
  const perms = await myPerms(sb, org.id, role);
  if (!perms.can("accounting", "view")) return { title: "Mensajes", main: <Alert tone="info" title="Sin permiso">Tu rol no permite ver los mensajes con el contador.</Alert> };
  const { main } = await MessagesPanel({ sb, org: org.id, side: "company", back: "/accounting?v=messages", canWrite: perms.can("accounting", "create") });
  return { title: "Mensajes", intro: "Conversación con tu estudio contable. La ven los contadores vinculados y los usuarios de la empresa con permiso.", main };
}
