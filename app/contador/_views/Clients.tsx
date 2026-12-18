import Link from "next/link";
import Alert from "@/components/Alert";
import { Card, Pill, Empty } from "@/components/ui";
import { respondInvite } from "@/app/accounting-actions";
import { ACCT_PERMS, fmtCuit } from "@/lib/acct";
import { day } from "@/lib/format";
import type { View } from "@/lib/view";
import type { AcctViewCtx } from "../page";

export default async function ClientsView({ sb }: AcctViewCtx): Promise<View> {
  const [{ data, error }, { data: mem }] = await Promise.all([sb.rpc("acct_my_links"), sb.rpc("list_firm_members")]);
  const me = ((mem as any[]) ?? []).find((m) => m.is_you), canFirm = me && me.role !== "ASSISTANT";
  const L = (data as any[]) ?? [], inv = L.filter((l) => l.status === "INVITED"), act = L.filter((l) => l.status === "ACTIVE");
  const permList = (l: any) => ACCT_PERMS.filter(([k]) => l[`can_${k}`]).map(([, label]) => label).join(" · ") || "Sin permisos";
  const main = (
    <div className="grid gap-6">
      {error && <Alert tone="danger" title="No se pudieron leer tus clientes">{error.message}{/acct_my_links|schema cache/.test(error.message) ? " ¿Se ejecutó la migración 0018_contadores.sql?" : ""}</Alert>}
      {inv.length > 0 && (
        <div className="grid gap-3">
          <h2>Invitaciones</h2>
          {inv.map((l) => (
            <Card key={l.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><p className="font-medium">{l.org_name}</p><p className="text-sm text-mute">CUIT {fmtCuit(l.tax_id)} · te invitó el {day(l.created_at)}{l.valid_until ? ` · acceso hasta el ${day(l.valid_until)}` : ""}</p><p className="mt-1 text-sm">Te autoriza a: {permList(l)}</p></div>
                <div className="flex gap-2">
                  <form action={respondInvite}><input type="hidden" name="back" value="/contador" /><input type="hidden" name="link" value={l.id} /><input type="hidden" name="org" value={l.organization_id} /><input type="hidden" name="accept" value="1" /><button className="btn btn-green">Aceptar</button>
                    {canFirm && <button name="firm" value="1" className="btn btn-teal ml-2">Aceptar para el estudio</button>}</form>
                  <form action={respondInvite}><input type="hidden" name="back" value="/contador" /><input type="hidden" name="link" value={l.id} /><input type="hidden" name="org" value={l.organization_id} /><input type="hidden" name="accept" value="0" /><button className="btn btn-gray">Rechazar</button></form>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <div className="tw"><table>
        <thead><tr><th>Empresa</th><th>Permisos</th><th className="n">Tareas abiertas</th><th className="n">Documentos sin revisar</th><th></th></tr></thead>
        <tbody>
          {act.map((l) => (
            <tr key={l.id}>
              <td className="k"><Link href={`/contador/${l.organization_id}`}>{l.org_name}</Link><span className="block text-xs font-normal text-mute">CUIT {fmtCuit(l.tax_id)}{l.valid_until ? ` · hasta ${day(l.valid_until)}` : ""}{l.via_firm ? ` · del estudio (aceptó ${l.owner_name ?? "otro integrante"})` : ""}</span>{l.expired && <Pill tone="red">Acceso vencido</Pill>}</td>
              <td className="text-sm">{permList(l)}</td>
              <td className="n">{l.open_tasks ?? 0}{l.overdue_tasks > 0 && <span className="ml-2"><Pill tone="red">{l.overdue_tasks} vencidas</Pill></span>}</td>
              <td className="n">{l.can_documents ? (l.docs_to_review ?? 0) : "—"}</td>
              <td className="n">{!l.expired && <Link href={`/contador/${l.organization_id}`} className="text-sm">Abrir</Link>}</td>
            </tr>
          ))}
          {!act.length && !error && <Empty cols={5}>Todavía no tenés empresas. Pediles a tus clientes que te inviten desde «Contador › Mis contadores» con tu email, o publicá tu perfil para que te encuentren.</Empty>}
        </tbody>
      </table></div>
    </div>
  );
  return { title: "Mis clientes", intro: "Las empresas que te autorizaron. Cada una decide qué podés ver y puede revocar el acceso; todo lo que consultás queda registrado para la empresa.", main };
}
