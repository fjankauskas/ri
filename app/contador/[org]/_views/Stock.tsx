import Alert from "@/components/Alert";
import { Empty } from "@/components/ui";
import { dateRange } from "@/lib/acct";
import { money, n, when, TYPES } from "@/lib/format";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";
import Period from "./Period";

export default async function StockView({ sb, client: c, P, base }: ClientCtx): Promise<View> {
  const { from, to } = dateRange(P), movs = P.mov === "1";
  const [{ data, error }, mv] = await Promise.all([sb.rpc("acct_stock", { p_org: c.org_id }), movs ? sb.rpc("acct_movements", { p_org: c.org_id, p_from: from, p_to: to }) : Promise.resolve({ data: null, error: null })]);
  const S = (data as any[]) ?? [], M = ((mv as any).data as any[]) ?? [], total = S.reduce((a, r) => a + Number(r.value), 0), noCost = S.filter((r) => r.avg_cost == null).length;
  const main = (
    <div className="grid gap-6">
      {error && <Alert tone="danger" title="No se pudo leer el stock">{error.message.replace(/^[A-Z_]+: /, "")}</Alert>}
      <div className="flex flex-wrap items-center gap-4">
        <div className="rounded-xl border border-line bg-card p-5"><p className="text-sm text-mute">Valor del stock a costo promedio</p><p className="mt-2 text-2xl font-light">{money(total)}</p>{noCost > 0 && <p className="mt-1 text-xs text-mute">{noCost} productos sin costo cargado (valen $0)</p>}</div>
        <a href={`/api/accounting/export?org=${c.org_id}&report=stock`} className="btn btn-teal no-underline">Descargar CSV</a>
      </div>
      <div className="tw"><table>
        <thead><tr><th>Producto</th><th className="n">Cantidad</th><th className="n">Costo promedio</th><th className="n">Valor</th></tr></thead>
        <tbody>{S.map((r) => <tr key={r.product_id}><td className="k">{r.name}<span className="block text-xs font-normal text-mute">{r.sku}</span></td><td className="n">{n(r.qty)} {r.unit}</td><td className="n">{money(r.avg_cost)}</td><td className="n">{money(r.value)}</td></tr>)}
          {!S.length && !error && <Empty cols={4}>No hay stock.</Empty>}</tbody>
      </table></div>
      <div>
        <h2 className="mb-3">Movimientos</h2>
        {movs ? (<>
          <Period base={base} v="stock" from={from} to={to} />
          <div className="tw"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Producto</th><th className="n">Cantidad</th><th>Desde → hacia</th></tr></thead>
            <tbody>{M.map((m, i) => <tr key={i}><td className="whitespace-nowrap">{when(m.occurred_at)}</td><td>{TYPES[m.event_type] ?? m.event_type}</td><td className="k">{m.product}<span className="block text-xs font-normal text-mute">Lote {m.lot}</span></td><td className="n">{n(m.qty)} {m.unit}</td><td className="text-sm">{m.from_wh ?? "—"} → {m.to_wh ?? "—"}</td></tr>)}
              {!M.length && <Empty cols={5}>Sin movimientos en el período.</Empty>}</tbody></table></div>
          {M.length >= 500 && <p className="mt-2 text-sm text-mute">Se muestran los últimos 500.</p>}
        </>) : <a href={`${base}?v=stock&mov=1`} className="btn btn-gray no-underline">Ver movimientos de stock</a>}
      </div>
    </div>
  );
  return { title: "Stock valorizado", intro: "Existencias actuales valorizadas al costo promedio ponderado de compra.", main };
}
