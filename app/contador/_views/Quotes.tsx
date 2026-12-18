import Alert from "@/components/Alert";
import { Card, Pill } from "@/components/ui";
import { answerQuote } from "@/app/accounting-actions";
import { QUOTE_STATUS } from "@/lib/acct";
import { money, day } from "@/lib/format";
import type { View } from "@/lib/view";
import type { AcctViewCtx } from "../page";

const IVA: Record<string, string> = { RI: "Responsable inscripto", MONO: "Monotributo", EXENTO: "Exento" };
export default async function QuotesView({ sb, profile }: AcctViewCtx): Promise<View> {
  const { data, error } = await sb.rpc("acct_quotes");
  const Q = (data as any[]) ?? [];
  const main = (
    <div className="grid gap-4">
      {error && <Alert tone="danger" title="No se pudieron leer los pedidos">{error.message}{/acct_quotes|schema cache/.test(error.message) ? " ¿Se ejecutó la migración 0019?" : ""}</Alert>}
      {!profile?.public_listing && <Alert tone="info" title="Tu perfil no está publicado">Para recibir pedidos de empresas nuevas, marcá «Aparecer en Buscar contador» en tu perfil profesional.</Alert>}
      {Q.map((q) => { const [st, tone] = QUOTE_STATUS[q.status]; const open = q.status === "REQUESTED" || q.status === "PROPOSED"; return (
        <Card key={q.id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-lg">{q.org_name}</h2><p className="text-sm text-mute">{[q.business_type, q.iva_condition && IVA[q.iva_condition], q.monthly_invoices != null && `${q.monthly_invoices} comprobantes por mes`, q.employees != null && `${q.employees} empleados`, q.address].filter(Boolean).join(" · ") || "Sin datos del negocio"}</p>
              <p className="mt-1 text-xs text-mute">Pedido el {day(q.created_at)}{q.proposed_at ? ` · propuesta enviada el ${day(q.proposed_at)}` : ""}</p></div>
            <Pill tone={tone}>{st}</Pill>
          </div>
          {q.message && <p className="mt-3 whitespace-pre-line rounded-lg bg-surface-2 p-3 text-sm">{q.message}</p>}
          {q.fee_monthly != null && <p className="mt-3 text-sm">Tu propuesta: <b>{money(q.fee_monthly)} por mes</b>{q.proposal ? ` · ${q.proposal}` : ""}</p>}
          {open && (
            <form action={answerQuote} className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-[12rem_1fr_auto_auto] sm:items-end"><input type="hidden" name="id" value={q.id} /><input type="hidden" name="org" value={q.organization_id} />
              <label>Honorarios por mes<input name="fee" inputMode="decimal" defaultValue={q.fee_monthly ?? ""} placeholder="Ej.: 85000" /></label>
              <label>Qué incluye<input name="proposal" maxLength={2000} defaultValue={q.proposal ?? ""} placeholder="Ej.: IVA, Ganancias, IIBB y sueldos hasta 3 empleados" /></label>
              <button className="btn btn-green">{q.status === "PROPOSED" ? "Actualizar propuesta" : "Enviar propuesta"}</button>
              <button name="decline" value="1" className="btn btn-gray">No puedo tomarlo</button>
            </form>
          )}
        </Card>); })}
      {!Q.length && !error && <p className="text-sm text-mute">Todavía no recibiste pedidos de presupuesto.</p>}
    </div>
  );
  return { title: "Pedidos de presupuesto", intro: "Empresas que te encontraron en «Buscar contador». Si aceptan tu propuesta, te llega la invitación a «Mis clientes».", main };
}
