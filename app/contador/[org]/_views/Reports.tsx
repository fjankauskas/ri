import Alert from "@/components/Alert";
import { Empty } from "@/components/ui";
import { dateRange } from "@/lib/acct";
import { money, n } from "@/lib/format";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";
import Period from "./Period";

export default async function ReportsView({ sb, client: c, P, base }: ClientCtx): Promise<View> {
  const { from, to } = dateRange(P);
  const { data, error } = await sb.rpc("acct_sales_report", { p_org: c.org_id, p_from: from, p_to: to });
  const R = (data as any[]) ?? [], rev = R.reduce((a, r) => a + Number(r.revenue), 0), cost = R.reduce((a, r) => a + Number(r.cost), 0);
  const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1).replace(".", ",")} %` : "—");
  const main = (
    <div>
      {error && <Alert tone="danger" title="No se pudo leer el reporte">{error.message.replace(/^[A-Z_]+: /, "")}</Alert>}
      <Period base={base} v="reports" from={from} to={to} />
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        {([["Ventas netas", money(rev)], ["Costo de lo vendido", money(cost)], ["Margen", `${money(rev - cost)} (${pct(rev - cost, rev)})`]] as [string, string][]).map(([l, v]) => <div key={l} className="rounded-xl border border-line bg-card p-5"><p className="text-sm text-mute">{l}</p><p className="mt-2 text-2xl font-light">{v}</p></div>)}
      </div>
      <div className="tw"><table>
        <thead><tr><th>Producto</th><th className="n">Unidades</th><th className="n">Venta neta</th><th className="n">Costo</th><th className="n">Margen</th></tr></thead>
        <tbody>{R.map((r) => <tr key={r.product_id}><td className="k">{r.name}<span className="block text-xs font-normal text-mute">{r.sku}</span></td><td className="n">{n(r.qty)} {r.unit}</td><td className="n">{money(r.revenue)}</td><td className="n">{money(r.cost)}</td><td className="n">{pct(Number(r.revenue) - Number(r.cost), Number(r.revenue))}</td></tr>)}
          {!R.length && !error && <Empty cols={5}>No hay ventas en el período.</Empty>}</tbody>
      </table></div>
      <p className="mt-2 text-sm text-mute">Ventas registradas en el sistema (neto, sin IVA). El costo usa el costo promedio actual de cada producto.</p>
    </div>
  );
  return { title: "Ventas y margen", intro: "Información financiera autorizada por la empresa.", main };
}
