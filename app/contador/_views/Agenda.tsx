import Link from "next/link";
import Alert from "@/components/Alert";
import { Pill, Empty } from "@/components/ui";
import { SIDE, TASK_STATUS } from "@/lib/acct";
import { day } from "@/lib/format";
import type { View } from "@/lib/view";
import type { AcctViewCtx } from "../page";

export default async function AgendaView({ sb }: AcctViewCtx): Promise<View> {
  const { data, error } = await sb.rpc("acct_agenda");
  const T = (data as any[]) ?? [], today = new Date().toISOString().slice(0, 10);
  const main = (
    <div className="grid gap-4">
      {error && <Alert tone="danger" title="No se pudo leer la agenda">{error.message}</Alert>}
      <div className="tw"><table>
        <thead><tr><th>Vence</th><th>Empresa</th><th>Tarea</th><th>La hace</th><th>Estado</th></tr></thead>
        <tbody>
          {T.map((t) => { const late = t.due_date && t.due_date < today; return (
            <tr key={t.id}><td className={late ? "font-medium text-bad" : ""}>{day(t.due_date)}{late && <span className="block text-xs">Vencida</span>}</td>
              <td><Link href={`/contador/${t.organization_id}?v=tasks`}>{t.org_name}</Link></td><td className="k">{t.title}</td><td>{SIDE[t.assigned_side]}</td>
              <td><Pill tone={TASK_STATUS[t.status][1]}>{TASK_STATUS[t.status][0]}</Pill></td></tr>); })}
          {!T.length && !error && <Empty cols={5}>No hay tareas abiertas en tus empresas.</Empty>}
        </tbody>
      </table></div>
    </div>
  );
  return { title: "Agenda y vencimientos", intro: "Tareas abiertas de todas tus empresas, ordenadas por vencimiento.", main };
}
