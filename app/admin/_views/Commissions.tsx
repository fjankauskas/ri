import { Pill, type PillTone } from "@/components/ui";
import { adminSetCommission } from "@/app/billing-actions";
import { day, money } from "@/lib/format";
import type { View } from "@/lib/view";
import type { AdminCtx } from "../page";

const ST: Record<string, [string, PillTone]> = { PENDING: ["A facturar", "amber"], INVOICED: ["Facturada", "blue"], PAID: ["Cobrada", "green"], WAIVED: ["Bonificada", "gray"] };
export default async function CommissionsView({ sb }: AdminCtx): Promise<View> {
  const { data, error } = await sb.rpc("admin_commissions");
  const main = (
    <div className="tw"><table><thead><tr><th>Fecha</th><th>Empresa</th><th>Contador</th><th className="n">Honorario mensual</th><th className="n">Comisión</th><th>Estado</th></tr></thead>
      <tbody>{error ? <tr><td colSpan={6}>{error.message}</td></tr> : ((data as any[]) ?? []).map((c) => (
        <tr key={c.id}><td>{day(c.created_at)}</td><td className="k">{c.org_name}</td><td>{c.accountant_name ?? "—"}</td><td className="n">{money(c.base_ars)}</td>
          <td className="n">{money(c.amount_ars)} <span className="text-xs text-mute">({Number(c.pct)}%)</span></td>
          <td><form action={adminSetCommission} className="flex items-center gap-2"><input type="hidden" name="id" value={c.id} />
            <Pill tone={ST[c.status][1]}>{ST[c.status][0]}</Pill>
            <select name="status" defaultValue={c.status} className="w-36!">{Object.entries(ST).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
            <button className="btn btn-gray btn-sm">Cambiar</button></form></td></tr>
      ))}</tbody></table></div>
  );
  return { title: "Comisiones del marketplace", intro: "Se generan solas cuando una empresa acepta el presupuesto de un contador que encontró en el buscador: un porcentaje del primer mes de honorarios.", main };
}
