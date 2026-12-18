import Link from "next/link";
import Alert from "@/components/Alert";
import { Card, Pill } from "@/components/ui";
import { decideQuote } from "@/app/accounting-actions";
import { myPerms } from "@/lib/perms-server";
import { QUOTE_STATUS } from "@/lib/acct";
import { money, day } from "@/lib/format";
import type { View, ViewCtx } from "@/lib/view";

export default async function QuotesView({ sb, org, role }: ViewCtx): Promise<View> {
  const perms = await myPerms(sb, org.id, role);
  if (!perms.can("accounting", "view")) return { title: "Presupuestos", main: <Alert tone="info" title="Sin permiso">Tu rol no permite ver los presupuestos de contadores.</Alert> };
  const canApprove = perms.can("accounting", "approve");
  const { data, error } = await sb.rpc("list_org_quotes", { p_org: org.id });
  const Q = (data as any[]) ?? [];
  const main = (
    <div className="grid gap-4">
      {error && <Alert tone="danger" title="No se pudieron leer los presupuestos">{error.message.replace(/^[A-Z_]+: /, "")}{/list_org_quotes|schema cache/.test(error.message) ? " ¿Ejecutaste la migración 0019?" : ""}</Alert>}
      {Q.map((q) => { const [st, tone] = QUOTE_STATUS[q.status]; return (
        <Card key={q.id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-lg">{q.full_name ?? "Contador"}</h2><p className="text-sm text-mute">{[q.firm_name, q.verified ? "Matrícula verificada" : "Matrícula sin verificar"].filter(Boolean).join(" · ")}</p>
              <p className="mt-1 text-xs text-mute">Pedido el {day(q.created_at)}{q.proposed_at ? ` · respondió el ${day(q.proposed_at)}` : ""}</p></div>
            <Pill tone={tone}>{st}</Pill>
          </div>
          {q.fee_monthly != null && <p className="mt-3 text-xl font-light">{money(q.fee_monthly)} <span className="text-sm text-mute">por mes</span></p>}
          {q.proposal && <p className="mt-2 whitespace-pre-line text-sm">{q.proposal}</p>}
          {canApprove && (q.status === "PROPOSED" || q.status === "REQUESTED") && (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
              {q.status === "PROPOSED" && <form action={decideQuote}><input type="hidden" name="back" value="/accounting?v=quotes" /><input type="hidden" name="id" value={q.id} /><input type="hidden" name="user" value={q.accountant_user_id} /><input type="hidden" name="accept" value="1" /><button className="btn btn-green">Aceptar e invitar</button></form>}
              <form action={decideQuote}><input type="hidden" name="back" value="/accounting?v=quotes" /><input type="hidden" name="id" value={q.id} /><input type="hidden" name="user" value={q.accountant_user_id} /><input type="hidden" name="accept" value="0" /><button className="btn btn-gray">{q.status === "PROPOSED" ? "Rechazar" : "Cancelar pedido"}</button></form>
            </div>
          )}
        </Card>); })}
      {!Q.length && !error && <Alert tone="info" title="Todavía no pediste presupuestos">Buscá contadores en <Link href="/accounting?v=accountants&buscar=1">Mis contadores › Buscar contador</Link> y pedile una propuesta de honorarios al que te interese.</Alert>}
    </div>
  );
  return { title: "Presupuestos", intro: "Propuestas de honorarios de los contadores a los que les pediste presupuesto. Al aceptar, el contador queda invitado con permisos de facturas, documentos y tareas (los podés cambiar después).", main };
}
