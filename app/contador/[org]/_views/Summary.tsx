import Link from "next/link";
import { Card, Pill } from "@/components/ui";
import { leaveClient } from "@/app/accounting-actions";
import { ACCT_PERMS, fmtCuit } from "@/lib/acct";
import { day } from "@/lib/format";
import type { View } from "@/lib/view";
import type { ClientCtx } from "../page";

const IVA: Record<string, string> = { RI: "Responsable inscripto", MONO: "Monotributo", EXENTO: "Exento" };
export default async function SummaryView({ sb, client: c, base }: ClientCtx): Promise<View> {
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: tasks }, { data: links }] = await Promise.all([
    sb.from("accounting_tasks").select("id, title, due_date, assigned_side, status").eq("organization_id", c.org_id).neq("status", "DONE").order("due_date", { ascending: true, nullsFirst: false }).limit(8),
    sb.rpc("acct_my_links"),
  ]);
  const link = ((links as any[]) ?? []).find((l) => l.organization_id === c.org_id && l.status === "ACTIVE"), T = (tasks as any[]) ?? [];
  const main = (
    <div className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        {([["Tareas abiertas", String(link?.open_tasks ?? T.length), `${link?.overdue_tasks ?? 0} vencidas`], ["Documentos sin revisar", c.can_documents ? String(link?.docs_to_review ?? 0) : "—", "Subidos por la empresa"], ["Acceso", c.valid_until ? `Hasta ${day(c.valid_until)}` : "Sin vencimiento", "Lo define la empresa"]] as [string, string, string][]).map(([l, v, h]) => (
          <div key={l} className="rounded-xl border border-line bg-card p-5"><p className="text-sm text-mute">{l}</p><p className="mt-2 text-2xl font-light">{v}</p><p className="mt-1 text-xs text-mute">{h}</p></div>
        ))}
      </div>
      <Card title="Próximas tareas">
        {T.length ? <ul className="grid gap-2 text-sm">{T.map((t) => <li key={t.id} className="flex justify-between gap-3"><span>{t.title} <span className="text-mute">({t.assigned_side === "COMPANY" ? "la empresa" : "el estudio"})</span></span><span className={t.due_date && t.due_date < today ? "text-bad" : "text-mute"}>{day(t.due_date)}</span></li>)}</ul> : <p className="text-sm text-mute">No hay tareas abiertas.</p>}
        <p className="mt-3 text-sm"><Link href={`${base}?v=tasks`}>Ver todas las tareas →</Link></p>
      </Card>
    </div>
  );
  const aside = (
    <>
      <Card title="Datos fiscales">
        <dl className="grid gap-2 text-sm">
          {([["Razón social", c.legal_name], ["CUIT", fmtCuit(c.tax_id)], ["Condición IVA", c.iva_condition ? IVA[c.iva_condition] ?? c.iva_condition : "Sin configurar ARCA"], ["Domicilio", c.address ?? "—"]] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-mute">{k}</dt><dd className="text-right">{v}</dd></div>)}
        </dl>
      </Card>
      <Card title="Qué te autorizó la empresa">
        <ul className="grid gap-2 text-sm">{ACCT_PERMS.map(([k, l]) => <li key={k} className="flex items-center justify-between gap-2">{l}{(c as any)[`can_${k}`] ? <Pill tone="green">Sí</Pill> : <Pill tone="gray">No</Pill>}</li>)}</ul>
      </Card>
      {link && <Card title="Dejar de atender"><p className="mb-3 text-sm text-mute">Terminás el vínculo con esta empresa y dejás de ver su información.</p>
        <form action={leaveClient}><input type="hidden" name="link" value={link.id} /><button className="btn btn-gray btn-sm">Terminar vínculo</button></form></Card>}
    </>
  );
  return { title: c.org_name, intro: "Resumen de la empresa y lo que está pendiente.", main, aside };
}
