import Alert from "@/components/Alert";
import { Card, Pill, Empty } from "@/components/ui";
import { uploadDocument, deleteDocument, saveTask, setTaskStatus, postMessage, reviewDoc } from "@/app/accounting-actions";
import { DOC_TYPE, DOC_TYPES, MAX_FILE_MB, RECEIVED, REVIEW, SIDE, TASK_STATUS, fileSize, period } from "@/lib/acct";
import { day, when } from "@/lib/format";

// Documentos, tareas y mensajes: las mismas pantallas para la empresa («Contador») y para el contador (portal), cambiando
// quién es «nosotros» y qué botones aparecen.
export type Side = "company" | "accountant";
type Base = { sb: any; org: string; side: Side; back: string };
const migrationHint = (m?: string) => (m && /accounting_|does not exist|schema cache/.test(m) ? " ¿Ejecutaste la migración 0018_contadores.sql?" : "");

/** Campos ocultos que dicen a la acción a qué empresa y a qué pantalla volver. */
export function Hidden({ org, side, back }: { org: string; side: Side; back: string }) {
  return <><input type="hidden" name="back" value={back} />{side === "accountant" && <><input type="hidden" name="side" value="accountant" /><input type="hidden" name="org" value={org} /></>}</>;
}

/** Selector de revisión (Recibido / Revisado / Observado) que usa el contador en comprobantes y documentos. */
export function ReviewForm({ org, kind, id, status, note, back }: { org: string; kind: "INVOICE" | "SUPPLIER_INVOICE" | "DOCUMENT"; id: string; status?: string | null; note?: string | null; back: string }) {
  return (
    <form action={reviewDoc} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="back" value={back} /><input type="hidden" name="org" value={org} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} />
      <select name="status" defaultValue={status ?? "RECEIVED"} className="w-36!" aria-label="Estado de revisión"><option value="RECEIVED">Recibido</option><option value="REVIEWED">Revisado</option><option value="OBSERVED">Observado</option></select>
      <input name="note" defaultValue={note ?? ""} placeholder="Observación" className="w-48!" aria-label="Observación" maxLength={1000} />
      <button className="btn btn-gray btn-sm">Guardar</button>
    </form>
  );
}
export const reviewPill = (st?: string | null) => { const [t, tone] = (st && REVIEW[st]) || RECEIVED; return <Pill tone={tone}>{t}</Pill>; };

export async function DocumentsPanel({ sb, org, side, back, canUpload, canDeleteCompany }: Base & { canUpload: boolean; canDeleteCompany: boolean }) {
  const [{ data, error }, { data: rv }] = await Promise.all([
    sb.from("accounting_documents").select("id, title, doc_type, period, note, file_name, size_bytes, uploaded_by, uploader_name, uploaded_side, created_at").eq("organization_id", org).order("created_at", { ascending: false }).limit(300),
    sb.from("accounting_reviews").select("doc_id, status, note, reviewer_name, reviewed_at").eq("organization_id", org).eq("doc_kind", "DOCUMENT"),
  ]);
  const { data: { user } } = await sb.auth.getUser();
  const D = (data as any[]) ?? [], R = new Map(((rv as any[]) ?? []).map((r) => [r.doc_id, r]));
  const mine = side === "company" ? "COMPANY" : "ACCOUNTANT";
  const main = (
    <div className="grid gap-4">
      {error && <Alert tone="danger" title="No se pudieron leer los documentos">{error.message}{migrationHint(error.message)}</Alert>}
      <div className="tw"><table>
        <thead><tr><th>Documento</th><th>Tipo</th><th>Período</th><th>Subido por</th><th>Revisión</th><th></th></tr></thead>
        <tbody>
          {D.map((d) => {
            const r = R.get(d.id), canDel = d.uploaded_side === "COMPANY" ? side === "company" && canDeleteCompany : side === "accountant" && d.uploaded_by === user?.id;
            return (
              <tr key={d.id}>
                <td className="k"><a href={`/api/accounting/doc/${d.id}`}>{d.title}</a><span className="block text-xs font-normal text-mute">{d.file_name} · {fileSize(d.size_bytes)}{d.note ? ` · ${d.note}` : ""}</span></td>
                <td>{DOC_TYPE[d.doc_type] ?? d.doc_type}</td><td>{period(d.period)}</td>
                <td>{d.uploader_name ?? "—"}<span className="block text-xs text-mute">{SIDE[d.uploaded_side]} · {when(d.created_at)}</span></td>
                <td>{d.uploaded_side === "ACCOUNTANT" ? <span className="text-sm text-mute">Del estudio</span> : side === "accountant" ? <ReviewForm org={org} kind="DOCUMENT" id={d.id} status={r?.status} note={r?.note} back={back} /> : (
                  <div>{reviewPill(r?.status)}{r?.note && <span className="mt-1 block text-xs text-mute">{r.note}</span>}</div>)}</td>
                <td className="n"><div className="flex items-center justify-end gap-3"><a href={`/api/accounting/doc/${d.id}`} className="text-sm">Descargar</a>
                  {canDel && <form action={deleteDocument}><Hidden org={org} side={side} back={back} /><input type="hidden" name="id" value={d.id} /><button className="btn btn-gray btn-sm">Borrar</button></form>}</div></td>
              </tr>
            );
          })}
          {!D.length && !error && <Empty cols={6}>Todavía no hay documentos compartidos.</Empty>}
        </tbody>
      </table></div>
      <p className="text-sm text-mute">«Recibido» = el estudio todavía no lo revisó. Los documentos que sube {mine === "COMPANY" ? "el estudio" : "la empresa"} también aparecen acá.</p>
    </div>
  );
  const aside = canUpload ? (
    <Card title="Subir documento" sub={`PDF, imagen, planilla o XML de hasta ${MAX_FILE_MB} MB. Lo ven ${side === "company" ? "los contadores con permiso de documentación" : "la empresa y su equipo"}.`}>
      <form action={uploadDocument} className="f"><Hidden org={org} side={side} back={back} />
        <label>Archivo<input type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.xml,.txt,.zip,.doc,.docx" /></label>
        <label>Título<input name="title" maxLength={160} placeholder="Ej.: Extracto Banco Nación noviembre" /></label>
        <label>Tipo<select name="doc_type" defaultValue={side === "company" ? "COMPROBANTE" : "IMPUESTO"}>{DOC_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Período <span className="mu">(opcional)</span><input type="month" name="period" /></label>
        <label>Nota <span className="mu">(opcional)</span><input name="note" maxLength={1000} /></label>
        <button className="btn btn-green">Subir</button>
      </form>
    </Card>
  ) : undefined;
  return { main, aside };
}

export async function TasksPanel({ sb, org, side, back, canCreate, canEdit, editId }: Base & { canCreate: boolean; canEdit: boolean; editId?: string }) {
  const { data, error } = await sb.from("accounting_tasks").select("id, title, detail, due_date, assigned_side, status, creator_name, created_side, created_at, done_at").eq("organization_id", org)
    .order("status", { ascending: true }).order("due_date", { ascending: true, nullsFirst: false }).limit(300);
  const T = ((data as any[]) ?? []).sort((a, b) => Number(a.status === "DONE") - Number(b.status === "DONE")), today = new Date().toISOString().slice(0, 10);
  const editing = editId ? T.find((t) => t.id === editId) : null;
  const canStatus = (t: any) => canEdit || (side === "company" && canCreate && t.assigned_side === "COMPANY");
  const sep = back.includes("?") ? "&" : "?";
  const main = (
    <div className="grid gap-4">
      {error && <Alert tone="danger" title="No se pudieron leer las tareas">{error.message}{migrationHint(error.message)}</Alert>}
      <div className="tw"><table>
        <thead><tr><th>Tarea</th><th>Vence</th><th>La hace</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          {T.map((t) => {
            const late = t.status !== "DONE" && t.due_date && t.due_date < today, [st, tone] = TASK_STATUS[t.status];
            return (
              <tr key={t.id} className={t.status === "DONE" ? "opacity-60" : ""}>
                <td className="k">{t.title}{t.detail && <span className="block whitespace-pre-line text-xs font-normal text-mute">{t.detail}</span>}<span className="block text-xs font-normal text-mute">Creada por {t.creator_name ?? "—"} ({SIDE[t.created_side]})</span></td>
                <td className={late ? "font-medium text-bad" : ""}>{day(t.due_date)}{late && <span className="block text-xs">Vencida</span>}</td>
                <td>{SIDE[t.assigned_side]}</td>
                <td>{canStatus(t) ? (
                  <form action={setTaskStatus} className="flex items-center gap-2"><Hidden org={org} side={side} back={back} /><input type="hidden" name="id" value={t.id} />
                    <select name="status" defaultValue={t.status} className="w-32!" aria-label="Estado">{Object.entries(TASK_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select><button className="btn btn-gray btn-sm">Cambiar</button></form>
                ) : <Pill tone={tone}>{st}</Pill>}</td>
                <td className="n">{canEdit && <a href={`${back}${sep}edit=${t.id}`} className="text-sm">Editar</a>}</td>
              </tr>
            );
          })}
          {!T.length && !error && <Empty cols={5}>No hay tareas. Usalas para pedir información faltante o para recordar vencimientos.</Empty>}
        </tbody>
      </table></div>
    </div>
  );
  const aside = (canCreate || (editing && canEdit)) ? (
    <Card title={editing ? "Editar tarea" : "Nueva tarea"} sub={editing ? undefined : side === "accountant" ? "Ej.: «Subir extracto bancario de noviembre» (la hace la empresa) o «Presentar IVA» (la hace el estudio)." : "Ej.: pedirle algo al estudio o anotar un vencimiento."}>
      <form action={saveTask} className="f" key={editing?.id ?? "new"}><Hidden org={org} side={side} back={back} />{editing && <input type="hidden" name="id" value={editing.id} />}
        <label>Tarea<input name="title" required minLength={2} maxLength={160} defaultValue={editing?.title ?? ""} /></label>
        <label>Detalle <span className="mu">(opcional)</span><textarea name="detail" rows={3} maxLength={2000} defaultValue={editing?.detail ?? ""} /></label>
        <label>Vence <span className="mu">(opcional)</span><input type="date" name="due_date" defaultValue={editing?.due_date ?? ""} /></label>
        <label>La hace<select name="assigned_side" defaultValue={editing?.assigned_side ?? (side === "accountant" ? "COMPANY" : "ACCOUNTANT")}><option value="ACCOUNTANT">El estudio contable</option><option value="COMPANY">La empresa</option></select></label>
        <div className="flex gap-3"><button className="btn btn-green">{editing ? "Guardar" : "Crear tarea"}</button>{editing && <a href={back} className="btn btn-gray no-underline">Cancelar</a>}</div>
      </form>
    </Card>
  ) : undefined;
  return { main, aside };
}

export async function MessagesPanel({ sb, org, side, back, canWrite }: Base & { canWrite: boolean }) {
  const { data, error } = await sb.from("accounting_messages").select("id, author_name, author_side, body, created_at").eq("organization_id", org).order("created_at", { ascending: false }).limit(200);
  const M = ((data as any[]) ?? []).reverse(), mine = side === "company" ? "COMPANY" : "ACCOUNTANT";
  const main = (
    <div className="grid gap-4">
      {error && <Alert tone="danger" title="No se pudieron leer los mensajes">{error.message}{migrationHint(error.message)}</Alert>}
      <div className="grid gap-3 rounded-xl border border-line bg-card p-4">
        {M.map((m) => (
          <div key={m.id} className={`max-w-[85%] rounded-lg px-4 py-3 ${m.author_side === mine ? "ml-auto bg-surface" : "bg-surface-2"}`}>
            <p className="text-xs text-mute">{m.author_name ?? "—"} · {SIDE[m.author_side]} · {when(m.created_at)}</p>
            <p className="mt-1 whitespace-pre-line text-sm">{m.body}</p>
          </div>
        ))}
        {!M.length && !error && <p className="text-sm text-mute">Todavía no hay mensajes.</p>}
        {canWrite && (
          <form action={postMessage} className="mt-2 flex flex-wrap items-end gap-3 border-t border-line pt-4"><Hidden org={org} side={side} back={back} />
            <label className="min-w-64 flex-1">Mensaje<textarea name="body" rows={2} required maxLength={4000} /></label>
            <button className="btn btn-green">Enviar</button>
          </form>
        )}
      </div>
    </div>
  );
  return { main };
}
