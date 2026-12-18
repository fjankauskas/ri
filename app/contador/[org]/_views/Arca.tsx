import { ArcaPanel } from "@/components/accounting/ArcaPanel";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";
export default async function ArcaView({ sb, client: c, base, P }: ClientCtx): Promise<View> {
  const { main, aside } = await ArcaPanel({ sb, org: c.org_id, side: "accountant", base, P, canRegister: false });
  return { title: "Importar de ARCA", intro: "Cruzá lo que figura en ARCA con lo que la empresa registró. Los que falten aparecen también en «Controles» y la empresa los puede registrar con un clic.", main, aside };
}
