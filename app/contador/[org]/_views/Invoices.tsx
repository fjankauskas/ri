import Alert from "@/components/Alert";
import { Pill, Empty, FilterMenu } from "@/components/ui";
import { ReviewForm, reviewPill } from "@/components/accounting/Shared";
import { CBTE, cbteNumber } from "@/lib/billing";
import { dateRange } from "@/lib/acct";
import { money, day } from "@/lib/format";
import { mk } from "@/lib/url";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";
import Period from "./Period";

const DIR: [string, string][] = [["all", "Emitidas y recibidas"], ["OUT", "Emitidas"], ["IN", "Recibidas"]];
const REV: [string, string][] = [["all", "Todas"], ["RECEIVED", "Sin revisar"], ["REVIEWED", "Revisadas"], ["OBSERVED", "Observadas"]];
export default async function InvoicesView({ sb, client: c, P, base }: ClientCtx): Promise<View> {
  const { from, to } = dateRange(P), dir = ["IN", "OUT"].includes(P.dir ?? "") ? P.dir! : "all", rev = REV.some(([k]) => k === P.rev) ? P.rev! : "all", tests = P.test === "1";
  const { data, error } = await sb.rpc("acct_invoices", { p_org: c.org_id, p_from: from, p_to: to });
  const all = ((data as any[]) ?? []).filter((r) => tests || r.environment !== "homologacion");
  const rows = all.filter((r) => (dir === "all" || r.dir === dir) && (rev === "all" || (r.review_status ?? "RECEIVED") === rev));
  const L = (patch: Record<string, string | null>) => mk(base, { ...P, v: "invoices", from, to }, patch), back = L({});
  const sum = (d: string, k: string) => all.filter((r) => r.dir === d).reduce((a, r) => a + Number(r[k]), 0);
  const main = (
    <div>
      {error && <Alert tone="danger" title="No se pudieron leer los comprobantes">{error.message.replace(/^[A-Z_]+: /, "")}</Alert>}
      <Period base={base} v="invoices" from={from} to={to} csv={`/api/accounting/export?org=${c.org_id}&report=invoices&from=${from}&to=${to}`} />
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {([["Emitido (total)", money(sum("OUT", "total"))], ["IVA débito", money(sum("OUT", "iva"))], ["Recibido (total)", money(sum("IN", "total"))], ["IVA crédito", money(sum("IN", "iva"))]] as [string, string][]).map(([l, v]) => (
          <div key={l} className="rounded-xl border border-line bg-card p-5"><p className="text-sm text-mute">{l}</p><p className="mt-2 text-2xl font-light">{v}</p></div>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <FilterMenu label="Sentido" value={dir} options={DIR.map(([key, label]) => ({ key, label, href: L({ dir: key === "all" ? null : key }) }))} />
        <FilterMenu label="Revisión" value={rev} options={REV.map(([key, label]) => ({ key, label, href: L({ rev: key === "all" ? null : key }) }))} />
        <a href={L({ test: tests ? null : "1" })} className="text-sm">{tests ? "Ocultar comprobantes de prueba" : "Mostrar comprobantes de prueba"}</a>
      </div>
      <div className="tw"><table>
        <thead><tr><th>Fecha</th><th>Comprobante</th><th>Cliente / Proveedor</th><th className="n">Neto</th><th className="n">IVA</th><th className="n">Total</th><th>Revisión</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.dir}:${r.id}`}>
              <td>{day(r.doc_date)}</td>
              <td className="k"><Pill tone={r.dir === "OUT" ? "blue" : "amber"}>{r.dir === "OUT" ? "Emitida" : "Recibida"}</Pill> {r.dir === "OUT" ? CBTE[Number(r.letter)] ?? r.letter : `Factura ${r.letter}`} {cbteNumber(r.pto_vta, r.number)}
                <span className="block text-xs font-normal text-mute">{r.cae ? `CAE ${r.cae}` : "Sin CAE"}{r.environment === "homologacion" ? " · Prueba" : ""}{r.dir === "IN" && !r.linked ? " · sin recepción de mercadería" : ""}</span></td>
              <td>{r.party}<span className="block text-xs text-mute">{r.party_doc ?? ""}</span></td>
              <td className="n">{money(r.net)}</td><td className="n">{money(r.iva)}</td><td className={`n ${Number(r.total) < 0 ? "out" : ""}`}>{money(r.total)}</td>
              <td><ReviewForm org={c.org_id} kind={r.dir === "OUT" ? "INVOICE" : "SUPPLIER_INVOICE"} id={r.id} status={r.review_status} note={r.review_note} back={back} /></td>
            </tr>
          ))}
          {!rows.length && !error && <Empty cols={7}>No hay comprobantes en el período.</Empty>}
        </tbody>
      </table></div>
      <p className="mt-2 text-sm text-mute">Las observaciones las ve la empresa en su pantalla «Contador». {rows.length > 0 && <>Estado actual: {reviewPill(null)} = sin revisar.</>}</p>
    </div>
  );
  return { title: "Comprobantes", intro: "Facturas emitidas por ARCA y facturas de proveedores registradas por la empresa. Marcá cada una como revisada u observada.", main };
}
