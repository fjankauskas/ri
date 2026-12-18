import { DocumentsPanel } from "@/components/accounting/Shared";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";
export default async function DocumentsView({ sb, client: c, base }: ClientCtx): Promise<View> {
  const { main, aside } = await DocumentsPanel({ sb, org: c.org_id, side: "accountant", back: `${base}?v=documents`, canUpload: true, canDeleteCompany: false });
  return { title: "Documentación", intro: "Lo que sube la empresa (para revisar) y lo que le dejás vos: DDJJ, VEP, balances, liquidaciones.", main, aside };
}
