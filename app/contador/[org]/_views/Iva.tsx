import Alert from "@/components/Alert";
import { Empty } from "@/components/ui";
import { dateRange } from "@/lib/acct";
import { money } from "@/lib/format";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";
import Period from "./Period";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export default async function IvaView({ sb, client: c, P, base }: ClientCtx): Promise<View> {
  const { from, to } = dateRange(P);
  const { data, error } = await sb.rpc("acct_iva_summary", { p_org: c.org_id, p_from: from, p_to: to });
  const R = (data as any[]) ?? [];
  const main = (
    <div>
      {error && <Alert tone="danger" title="No se pudo calcular el resumen">{error.message.replace(/^[A-Z_]+: /, "")}</Alert>}
      <Period base={base} v="iva" from={from} to={to} csv={`/api/accounting/export?org=${c.org_id}&report=iva&from=${from}&to=${to}`} />
      <div className="tw"><table>
        <thead><tr><th>Mes</th><th className="n">Ventas neto</th><th className="n">IVA débito</th><th className="n">Compras neto</th><th className="n">IVA crédito</th><th className="n">Saldo</th></tr></thead>
        <tbody>
          {R.map((r) => { const bal = Number(r.sales_iva) - Number(r.purchases_iva); return (
            <tr key={r.month}><td className="k capitalize">{MONTHS[Number(r.month.slice(5)) - 1]} {r.month.slice(0, 4)}</td>
              <td className="n">{money(r.sales_net)}<span className="block text-xs text-mute">{r.sales_count} comp.</span></td><td className="n">{money(r.sales_iva)}</td>
              <td className="n">{money(r.purchases_net)}<span className="block text-xs text-mute">{r.purchases_count} comp.</span></td><td className="n">{money(r.purchases_iva)}</td>
              <td className={`n font-medium ${bal < 0 ? "text-good" : ""}`}>{money(bal)}<span className="block text-xs font-normal text-mute">{bal >= 0 ? "a pagar" : "a favor"}</span></td></tr>); })}
          {!R.length && !error && <Empty cols={6}>No hay comprobantes en el período.</Empty>}
        </tbody>
      </table></div>
      <p className="mt-2 text-sm text-mute">Estimación a partir de lo registrado en el sistema: ventas facturadas en producción (las notas de crédito restan) y facturas de proveedores cargadas por la empresa. No reemplaza los libros de ARCA ni incluye percepciones o retenciones.</p>
    </div>
  );
  return { title: "Resumen de IVA", intro: "Débito y crédito fiscal por mes.", main };
}
