import Form from "next/form";
import Alert from "@/components/Alert";
import { Card, Pill } from "@/components/ui";
import { inviteAccountant, setAccountantAccess, revokeAccountant } from "@/app/accounting-actions";
import { myPerms } from "@/lib/perms-server";
import { ACCT_PERMS, LINK_STATUS, VERIFICATION } from "@/lib/acct";
import { day } from "@/lib/format";
import type { View, ViewCtx } from "@/lib/view";

const BACK = "/accounting?v=accountants";
function PermBoxes({ values, disabled }: { values?: Record<string, boolean>; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled} className="grid gap-2">
      {ACCT_PERMS.map(([k, l, help]) => (
        <label key={k} className="flex! flex-row! items-start gap-2 text-sm"><input type="checkbox" name={`perm_${k}`} defaultChecked={values ? values[k] : ["invoices", "documents", "tasks"].includes(k)} className="mt-1 shrink-0" />
          <span><b className="font-medium">{l}</b><span className="block text-xs text-mute">{help}</span></span></label>
      ))}
    </fieldset>
  );
}

export default async function AccountantsView({ sb, org, role, P }: ViewCtx): Promise<View> {
  const perms = await myPerms(sb, org.id, role);
  if (!perms.can("accounting", "view")) return { title: "Mis contadores", main: <Alert tone="info" title="Sin permiso">Tu rol no permite ver los contadores de la empresa. Pedile a un administrador el permiso «Contador y documentación».</Alert> };
  const canApprove = perms.can("accounting", "approve"), q = (P.q ?? "").trim();
  const [{ data, error }, search] = await Promise.all([
    sb.rpc("list_org_accountants", { p_org: org.id }),
    canApprove && P.buscar ? sb.rpc("search_accountants", { p_q: q || null }) : Promise.resolve({ data: null }),
  ]);
  const A = (data as any[]) ?? [], open = A.filter((a) => a.status === "ACTIVE" || a.status === "INVITED"), past = A.filter((a) => !open.includes(a));
  const S = ((search as any).data as any[] | null) ?? null;
  const today = new Date().toISOString().slice(0, 10);

  const main = (
    <div className="grid gap-6">
      {error && <Alert tone="danger" title="No se pudieron leer los contadores">{error.message.replace(/^[A-Z_]+: /, "")}{/list_org_accountants|schema cache/.test(error.message) ? " ¿Ejecutaste la migración 0018_contadores.sql?" : ""}</Alert>}
      {!error && !open.length && (
        <Alert tone="info" title="Todavía no vinculaste a tu contador">Invitalo con su email (panel de la derecha). Tu contador entra con su propia cuenta, sin usar tu contraseña, y ve solo lo que vos autorices. Podés revocar el acceso cuando quieras.</Alert>
      )}
      {open.map((a) => {
        const [st, tone] = LINK_STATUS[a.status], [vt, vtone] = VERIFICATION[a.verification] ?? VERIFICATION.UNVERIFIED, expired = a.valid_until && a.valid_until < today;
        return (
          <Card key={a.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg">{a.full_name ?? a.email}</h2>
                <p className="text-sm text-mute">{[a.firm_name, a.email, a.phone].filter(Boolean).join(" · ")}</p>
                {a.license_number && <p className="text-sm text-mute">Matrícula {a.license_number}{a.professional_registry ? ` · ${a.professional_registry}` : ""}</p>}
              </div>
              <div className="flex flex-wrap gap-2"><Pill tone={expired ? "red" : tone}>{expired ? "Acceso vencido" : st}</Pill>{a.full_name && <Pill tone={vtone}>{vt}</Pill>}</div>
            </div>
            <p className="mt-2 text-xs text-mute">Invitado el {day(a.created_at)}{a.accepted_at ? ` · aceptó el ${day(a.accepted_at)}` : " · todavía no aceptó"}{a.valid_until ? ` · acceso hasta el ${day(a.valid_until)}` : ""}</p>
            <form action={setAccountantAccess} className="mt-4 grid gap-4 border-t border-line pt-4"><input type="hidden" name="back" value={BACK} /><input type="hidden" name="link" value={a.id} />
              <PermBoxes values={{ invoices: a.can_invoices, documents: a.can_documents, stock: a.can_stock, reports: a.can_reports, tasks: a.can_tasks }} disabled={!canApprove} />
              {canApprove && (
                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-sm">Acceso hasta <span className="mu">(vacío = sin vencimiento)</span><input type="date" name="valid_until" defaultValue={a.valid_until ?? ""} min={today} className="w-48!" /></label>
                  <button className="btn btn-green">Guardar permisos</button>
                  <button formAction={revokeAccountant} className="btn btn-red">{a.status === "INVITED" ? "Cancelar invitación" : "Revocar acceso"}</button>
                </div>
              )}
            </form>
          </Card>
        );
      })}
      {past.length > 0 && (
        <details><summary className="cursor-pointer text-sm text-mute">Vínculos anteriores ({past.length})</summary>
          <div className="tw mt-3"><table><thead><tr><th>Contador</th><th>Estado</th><th>Desde</th><th>Hasta</th></tr></thead>
            <tbody>{past.map((a) => <tr key={a.id}><td className="k">{a.full_name ?? a.email}<span className="block text-xs font-normal text-mute">{a.email}</span></td><td><Pill tone={LINK_STATUS[a.status][1]}>{LINK_STATUS[a.status][0]}</Pill></td><td>{day(a.accepted_at ?? a.created_at)}</td><td>{day(a.ended_at)}</td></tr>)}</tbody>
          </table></div>
        </details>
      )}
      {S && (
        <div>
          <h2 className="mb-3">Contadores en la plataforma{q ? ` · «${q}»` : ""}</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {S.map((c) => (
              <Card key={c.user_id}>
                <div className="flex items-start justify-between gap-2"><div><h3 className="font-medium">{c.full_name}</h3><p className="text-sm text-mute">{[c.firm_name, [c.city, c.province].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}</p></div>{c.verified ? <Pill tone="green">Matrícula verificada</Pill> : <Pill tone="gray">Sin verificar</Pill>}</div>
                {c.specialties && <p className="mt-2 text-sm"><span className="text-mute">Atiende:</span> {c.specialties}</p>}
                {c.bio && <p className="mt-2 text-sm text-mute">{c.bio}</p>}
                <form action={inviteAccountant} className="mt-3"><input type="hidden" name="back" value={BACK} /><input type="hidden" name="user" value={c.user_id} />
                  {["invoices", "documents", "tasks"].map((k) => <input key={k} type="hidden" name={`perm_${k}`} value="on" />)}
                  <button className="btn btn-green btn-sm">Invitar (facturas, documentos y tareas)</button></form>
              </Card>
            ))}
          </div>
          {!S.length && <p className="text-sm text-mute">No hay contadores publicados que coincidan. Si ya tenés contador, invitalo por email.</p>}
        </div>
      )}
    </div>
  );
  const aside = canApprove ? (
    <>
      <Card title="Invitar a mi contador" sub="Por email. Si ya tiene cuenta lo ve en su portal al instante; si no, cuando se registre con ese email.">
        <form action={inviteAccountant} className="f"><input type="hidden" name="back" value={BACK} />
          <label>Email del contador<input name="email" type="email" required /></label>
          <div><p className="mb-2 text-sm">Qué puede ver y hacer</p><PermBoxes /></div>
          <label>Acceso hasta <span className="mu">(opcional)</span><input type="date" name="valid_until" min={today} /></label>
          <button className="btn btn-green">Invitar</button>
        </form>
      </Card>
      <Card title="Buscar contador" sub="Profesionales que publicaron su perfil en la plataforma.">
        <Form action="/accounting" className="f"><input type="hidden" name="v" value="accountants" /><input type="hidden" name="buscar" value="1" />
          <label>Zona, especialidad o nombre<input name="q" defaultValue={q} placeholder="Ej.: Córdoba, monotributo, gastronomía" /></label>
          <button className="btn btn-gray">Buscar</button>
        </Form>
      </Card>
    </>
  ) : <Card title="Solo lectura"><p className="text-sm text-mute">Para invitar contadores o cambiar sus permisos hace falta el permiso «Autorizar» en «Contador y documentación».</p></Card>;
  return { title: "Mis contadores", intro: "Tu contador trabaja con su propia cuenta y ve solo lo que autorices acá. Los permisos son de esta empresa y podés revocarlos en cualquier momento.", main, aside };
}
