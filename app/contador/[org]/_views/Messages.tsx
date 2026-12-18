import { MessagesPanel } from "@/components/accounting/Shared";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";
export default async function MessagesView({ sb, client: c, base }: ClientCtx): Promise<View> {
  const { main } = await MessagesPanel({ sb, org: c.org_id, side: "accountant", back: `${base}?v=messages`, canWrite: true });
  return { title: "Mensajes", intro: `Conversación con ${c.org_name}.`, main };
}
