import Alert from "@/components/Alert";
import { Card, Pill } from "@/components/ui";
import { DocumentsPanel } from "@/components/accounting/Shared";
import { myPerms } from "@/lib/perms-server";
import { CBTE, cbteNumber } from "@/lib/billing";
import { money, day, when } from "@/lib/format";
import type { View, ViewCtx } from "@/lib/view";

/** Comprobantes que el estudio marcó como observados: la empresa los ve acá para corregirlos. */
async function Observations({ sb, org }: { sb: any; org: string }) {
  const { data } = await sb.from("accounting_reviews").select("doc_kind, doc_id, note, reviewer_name, reviewed_at").eq("organization_id", org).eq("status", "OBSERVED").in("doc_kind", ["INVOICE", "SUPPLIER_INVOICE"]).order("reviewed_at", { ascending: false }).limit(100);
  const R = (data as any[]) ?? [];
  if (!R.length) return null;
  const ids = (k: string) => R.filter((r) => r.doc_kind === k).map((r) => r.doc_id);
  const [{ data: out }, { data: inn }] = await Promise.all([
    ids("INVOICE").length ? sb.from("invoices").select("id, cbte_tipo, pto_vta, cbte_nro, cbte_fch, receptor_nombre, imp_total").in("id", ids("INVOICE")) : Promise.resolve({ data: [] }),
    ids("SUPPLIER_INVOICE").length ? sb.from("supplier_invoices").select("id, doc_type, pto_vta, number, invoice_date, total, suppliers(name)").in("id", ids("SUPPLIER_INVOICE")) : Promise.resolve({ data: [] }),
  ]);
  const O = new Map(((out as any[]) ?? []).map((i) => [i.id, i])), I = new Map(((inn as any[]) ?? []).map((i) => [i.id, i]));
  return (
    <Card title={`Observaciones del estudio (${R.length})`} sub="Comprobantes que tu contador marcó para corregir o completar.">
      <div className="tw"><table><thead><tr><th>Comprobante</th><th className="n">Total</th><th>Observación</th></tr></thead>
        <tbody>{R.map((r) => { const o = O.get(r.doc_id), i = I.get(r.doc_id); return (
          <tr key={r.doc_id}>
            <td className="k">{o ? <><Pill tone="blue">Emitida</Pill> {CBTE[o.cbte_tipo] ?? ""} {cbteNumber(o.pto_vta, o.cbte_nro)}<span className="block text-xs font-normal text-mute">{day(o.cbte_fch)} · {o.receptor_nombre}</span></>
              : i ? <><Pill tone="amber">Recibida</Pill> Factura {i.doc_type} {cbteNumber(i.pto_vta, i.number)}<span className="block text-xs font-normal text-mute">{day(i.invoice_date)} · {i.suppliers?.name}</span></> : <span className="text-mute">Comprobante sin acceso</span>}</td>
            <td className="n">{money(o?.imp_total ?? i?.total)}</td>
            <td>{r.note}<span className="block text-xs text-mute">{r.reviewer_name} · {when(r.reviewed_at)}</span></td>
          </tr>); })}</tbody></table></div>
    </Card>
  );
}

export default async function DocumentsView({ sb, org, role }: ViewCtx): Promise<View> {
  const perms = await myPerms(sb, org.id, role);
  if (!perms.can("accounting", "view")) return { title: "Documentación", main: <Alert tone="info" title="Sin permiso">Tu rol no permite ver la documentación contable.</Alert> };
  const [{ main, aside }, obs] = await Promise.all([
    DocumentsPanel({ sb, org: org.id, side: "company", back: "/accounting?v=documents", canUpload: perms.can("accounting", "create"), canDeleteCompany: perms.can("accounting", "delete") }),
    Observations({ sb, org: org.id }),
  ]);
  return { title: "Documentación", intro: "Comprobantes, extractos y archivos que compartís con tu contador, y lo que el estudio te deja a vos (DDJJ, VEP, balances). Cada descarga queda registrada.", main: <div className="grid gap-6">{obs}{main}</div>, aside };
}
