import Form from "next/form";
import Alert from "@/components/Alert";
import { Card, Pill, Empty, FilterMenu } from "@/components/ui";
import { Hidden, type Side } from "./Shared";
import { importArca, registerArca } from "@/app/accounting-actions";
import { CBTE, cbteNumber } from "@/lib/billing";
import { MAX_FILE_MB, dateRange } from "@/lib/acct";
import { money, day } from "@/lib/format";
import { mk } from "@/lib/url";

// «Mis Comprobantes» de ARCA: importar el archivo y ver qué está registrado en el sistema y qué no. Lo usan la empresa y el contador.
const TIPO = (t: number) => CBTE[t] ?? ({ 4: "Recibo A", 9: "Recibo B", 15: "Recibo C", 51: "Factura M", 53: "Nota de Crédito M", 52: "Nota de Débito M" } as Record<number, string>)[t] ?? `Comprobante ${t}`;
export async function ArcaPanel({ sb, org, side, base, P, canRegister }: { sb: any; org: string; side: Side; base: string; P: Record<string, string | undefined>; canRegister: boolean }) {
  const dir = P.dir === "ISSUED" ? "ISSUED" : "RECEIVED", only = P.only === "missing", { from, to } = dateRange(P);
  const L = (patch: Record<string, string | null>) => mk(base, { ...P, v: "arca", from, to }, patch), back = L({});
  const { data, error } = await sb.rpc("list_arca_comprobantes", { p_org: org, p_direction: dir, p_from: from, p_to: to });
  const all = (data as any[]) ?? [], rows = only ? all.filter((r) => !r.matched) : all, missing = all.filter((r) => !r.matched);
  const pick = canRegister && dir === "RECEIVED";
  const main = (
    <div>
      {error && <Alert tone="danger" title="No se pudieron leer los comprobantes de ARCA">{error.message.replace(/^[A-Z_]+: /, "")}{/list_arca|schema cache/.test(error.message) ? " ¿Se ejecutó la migración 0019?" : ""}</Alert>}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Form action={base} className="flex flex-wrap items-end gap-3"><input type="hidden" name="v" value="arca" /><input type="hidden" name="dir" value={dir} />
          <label>Desde<input type="date" name="from" defaultValue={from} className="w-44!" /></label><label>Hasta<input type="date" name="to" defaultValue={to} className="w-44!" /></label><button className="btn btn-gray">Ver</button></Form>
        <FilterMenu label="Comprobantes" value={dir} options={[{ key: "RECEIVED", label: "Recibidos", href: L({ dir: null }) }, { key: "ISSUED", label: "Emitidos", href: L({ dir: "ISSUED" }) }]} />
        <FilterMenu label="Mostrar" value={only ? "missing" : "all"} options={[{ key: "all", label: "Todos", href: L({ only: null }) }, { key: "missing", label: dir === "RECEIVED" ? "Sin registrar" : "Emitidos fuera del sistema", href: L({ only: "missing" }) }]} />
      </div>
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        {([["En ARCA", String(all.length)], [dir === "RECEIVED" ? "Registrados en el sistema" : "Emitidos desde el sistema", String(all.length - missing.length)], [dir === "RECEIVED" ? "Sin registrar" : "Emitidos por fuera", String(missing.length)]] as [string, string][]).map(([l, v]) => (
          <div key={l} className="rounded-xl border border-line bg-card p-5"><p className="text-sm text-mute">{l}</p><p className="mt-2 text-2xl font-light">{v}</p></div>))}
      </div>
      <form action={registerArca}><input type="hidden" name="back" value={back} />
        <div className="tw"><table>
          <thead><tr>{pick && <th></th>}<th>Fecha</th><th>Comprobante</th><th>{dir === "RECEIVED" ? "Emisor" : "Receptor"}</th><th className="n">Neto</th><th className="n">IVA</th><th className="n">Total</th><th>En el sistema</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {pick && <td>{!r.matched && <input type="checkbox" name="id" value={r.id} aria-label="Registrar" />}</td>}
                <td>{day(r.issue_date)}</td><td className="k">{TIPO(r.cbte_tipo)} {cbteNumber(r.pto_vta, r.number)}<span className="block text-xs font-normal text-mute">{r.cae ? `CAE ${r.cae}` : ""}</span></td>
                <td>{r.counterpart_name ?? "—"}<span className="block text-xs text-mute">{r.counterpart_doc ?? ""}</span></td>
                <td className="n">{money(r.net)}</td><td className="n">{money(r.iva)}</td>
                <td className="n">{money(r.total_ars)}{r.currency !== "PES" && <span className="block text-xs text-mute">{r.currency} {r.total} × {r.exchange_rate}</span>}</td>
                <td>{r.matched ? <Pill tone="green">{dir === "RECEIVED" ? "Registrada" : "Emitida desde el sistema"}</Pill> : <Pill tone="amber">{dir === "RECEIVED" ? "Falta registrar" : "Emitida por fuera"}</Pill>}</td>
              </tr>
            ))}
            {!rows.length && !error && <Empty cols={pick ? 8 : 7}>No hay comprobantes importados en el período. Importá el archivo de «Mis Comprobantes».</Empty>}
          </tbody>
        </table></div>
        {pick && missing.length > 0 && <div className="mt-3 flex items-center gap-3"><button className="btn btn-green">Registrar seleccionadas como facturas de proveedor</button><span className="text-sm text-mute">Crea el proveedor por CUIT si no existe. Quedan «por pagar» y sin recepción vinculada.</span></div>}
      </form>
    </div>
  );
  const aside = (
    <Card title="Importar «Mis Comprobantes»" sub={`En la web de ARCA: Mis Comprobantes › Recibidos (o Emitidos) › elegí el período › Exportar CSV o Excel. Hasta ${MAX_FILE_MB} MB; lo repetido se ignora.`}>
      <form action={importArca} className="f"><Hidden org={org} side={side} back={back} />
        <label>Archivo<input type="file" name="file" required accept=".csv,.txt,.xlsx" /></label>
        <label>Tipo<select name="direction" defaultValue=""><option value="">Detectar automáticamente</option><option value="RECEIVED">Recibidos (compras)</option><option value="ISSUED">Emitidos (ventas)</option></select></label>
        <button className="btn btn-green">Importar</button>
      </form>
    </Card>
  );
  return { main, aside };
}
