import { TasksPanel } from "@/components/accounting/Shared";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";
export default async function TasksView({ sb, client: c, base, P }: ClientCtx): Promise<View> {
  const { main, aside } = await TasksPanel({ sb, org: c.org_id, side: "accountant", back: `${base}?v=tasks`, canCreate: c.can_tasks, canEdit: c.can_tasks, editId: P.edit });
  return { title: "Tareas", intro: c.can_tasks ? "Pedile información a la empresa y anotá los vencimientos del estudio." : "La empresa no te autorizó a gestionar tareas: solo podés verlas.", main, aside };
}
