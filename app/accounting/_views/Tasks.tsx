import Alert from "@/components/Alert";
import { TasksPanel } from "@/components/accounting/Shared";
import { myPerms } from "@/lib/perms-server";
import type { View, ViewCtx } from "@/lib/view";

export default async function TasksView({ sb, org, role, P }: ViewCtx): Promise<View> {
  const perms = await myPerms(sb, org.id, role);
  if (!perms.can("accounting", "view")) return { title: "Tareas y vencimientos", main: <Alert tone="info" title="Sin permiso">Tu rol no permite ver las tareas contables.</Alert> };
  const { main, aside } = await TasksPanel({ sb, org: org.id, side: "company", back: "/accounting?v=tasks", canCreate: perms.can("accounting", "create"), canEdit: perms.can("accounting", "edit"), editId: P.edit });
  return { title: "Tareas y vencimientos", intro: "Lo que tu contador te pide (información faltante) y lo que tiene que hacer el estudio, con su vencimiento.", main, aside };
}
