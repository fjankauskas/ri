import Alert from "@/components/Alert";
import { Card } from "@/components/ui";
import { money, day } from "@/lib/format";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";

const KINDS: [string, string, string][] = [
  ["INVOICE_NO_RECEIPT", "Facturas recibidas sin ingreso de mercadería", "La empresa cargó la factura pero no la vinculó a ninguna recepción (puede ser un servicio o faltar la recepción)."],
  ["RECEIPT_NO_INVOICE", "Ingresos de mercadería sin factura", "Entró mercadería de una orden de compra y todavía no hay factura del proveedor asociada."],
  ["AMOUNT_MISMATCH", "Diferencias entre lo facturado y lo recibido", "El neto de la factura no coincide con lo recibido valorizado a precio de la orden (más de 1 %)."],
  ["POSSIBLE_DUPLICATE", "Posibles comprobantes duplicados", "Mismo proveedor, misma fecha y mismo total con distinto número."],
  ["ARCA_NOT_REGISTERED", "En ARCA y sin registrar", "Comprobantes recibidos que figuran en «Mis Comprobantes» y la empresa no cargó. La empresa los registra con un clic en «Contador › Comprobantes ARCA»."],
  ["REGISTERED_NOT_IN_ARCA", "Registradas y no figuran en ARCA", "Facturas de proveedor cargadas en el sistema que no aparecen en lo importado de ARCA (dentro de las fechas importadas). Revisá número, CUIT o si el comprobante es válido."],
  ["ISSUED_OUTSIDE", "Emitidos por fuera del sistema", "Comprobantes emitidos que figuran en ARCA y no salieron de esta app (por ejemplo, desde el facturador de ARCA)."],
];
export default async function ControlsView({ sb, client: c }: ClientCtx): Promise<View> {
  const { data, error } = await sb.rpc("acct_controls", { p_org: c.org_id });
  const R = (data as any[]) ?? [];
  const main = (
    <div className="grid gap-6">
      {error && <Alert tone="danger" title="No se pudieron calcular los controles">{error.message.replace(/^[A-Z_]+: /, "")}</Alert>}
      {!error && !R.length && <Alert tone="success" title="Sin inconsistencias">No se encontraron diferencias entre compras, recepciones, facturas y ARCA.</Alert>}
      {KINDS.map(([k, title, help]) => { const rows = R.filter((r) => r.kind === k); return rows.length ? (
        <Card key={k} title={`${title} (${rows.length})`} sub={help}>
          <div className="tw"><table><thead><tr><th>Fecha</th><th>Comprobante</th><th>Proveedor</th><th className="n">Importe</th>{k === "AMOUNT_MISMATCH" && <th className="n">Recibido</th>}</tr></thead>
            <tbody>{rows.slice(0, 100).map((r) => <tr key={`${k}:${r.ref_id}`}><td>{day(r.ref_date)}</td><td className="k">{r.label}</td><td>{r.party}</td><td className="n">{money(r.amount)}</td>{k === "AMOUNT_MISMATCH" && <td className="n">{money(r.expected)}</td>}</tr>)}</tbody></table></div>
          {rows.length > 100 && <p className="mt-2 text-sm text-mute">Se muestran 100 de {rows.length}.</p>}
        </Card>) : null; })}
    </div>
  );
  return { title: "Controles", intro: "Cruce automático entre órdenes de compra, recepciones, facturas de proveedores y lo importado de ARCA.", main };
}
