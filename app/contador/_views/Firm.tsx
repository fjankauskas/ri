import Alert from "@/components/Alert";
import { Card, Pill } from "@/components/ui";
import { createFirm, inviteFirmMember, respondFirmInvite, setFirmRole, removeFirmMember } from "@/app/accounting-actions";
import { FIRM_ROLE } from "@/lib/acct";
import { day } from "@/lib/format";
import type { View } from "@/lib/view";
import type { AcctViewCtx } from "../page";

export default async function FirmView({ sb }: AcctViewCtx): Promise<View> {
  const [{ data: firms }, { data: members, error }, { data: invites }, { data: pending }] = await Promise.all([
    sb.from("accounting_firms").select("id, name, tax_id, created_at"), sb.rpc("list_firm_members"), sb.rpc("my_firm_invites"),
    sb.from("accounting_firm_invites").select("id, email, role, created_at").is("accepted_at", null),
  ]);
  const firm = (firms as any[] | null)?.[0], M = (members as any[]) ?? [], I = (invites as any[]) ?? [], me = M.find((m) => m.is_you), owner = me?.role === "OWNER";
  const P = ((pending as any[]) ?? []).filter(() => !!firm);
  const main = (
    <div className="grid gap-6">
      {error && /list_firm_members|schema cache/.test(error.message) && <Alert tone="danger" title="Falta la migración 0019">Pedile al administrador que ejecute 0019_contadores_estudios_marketplace_arca.sql.</Alert>}
      {I.map((i) => (
        <Card key={i.id}><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-medium">Te invitaron al estudio «{i.firm_name}»</p><p className="text-sm text-mute">Como {FIRM_ROLE[i.role].toLowerCase()} · {day(i.created_at)}{firm ? " · primero tenés que salir de tu estudio actual" : ""}</p></div>
          <div className="flex gap-2"><form action={respondFirmInvite}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="accept" value="1" /><button className="btn btn-green" disabled={!!firm}>Aceptar</button></form>
            <form action={respondFirmInvite}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="accept" value="0" /><button className="btn btn-gray">Rechazar</button></form></div></div></Card>
      ))}
      {firm ? (
        <>
          <Card title={firm.name} sub={`${firm.tax_id ? `CUIT ${firm.tax_id} · ` : ""}Las empresas que acepten a nombre del estudio las ven todos sus integrantes.`}>
            <div className="tw"><table><thead><tr><th>Persona</th><th>Rol</th><th>Desde</th><th></th></tr></thead>
              <tbody>{M.map((m) => (
                <tr key={m.user_id}><td className="k">{m.full_name ?? m.email}{m.is_you && <span className="ml-2 text-xs font-normal text-mute">(vos)</span>}<span className="block text-xs font-normal text-mute">{m.email}</span></td>
                  <td>{owner && !m.is_you ? (
                    <form action={setFirmRole} className="flex items-center gap-2"><input type="hidden" name="user" value={m.user_id} />
                      <select name="role" defaultValue={m.role} className="w-40!">{Object.entries(FIRM_ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><button className="btn btn-gray btn-sm">Cambiar</button></form>
                  ) : <Pill tone={m.role === "OWNER" ? "green" : m.role === "ACCOUNTANT" ? "blue" : "gray"}>{FIRM_ROLE[m.role]}</Pill>}</td>
                  <td>{day(m.joined_at)}</td>
                  <td className="n">{(owner || m.is_you) && <form action={removeFirmMember}><input type="hidden" name="user" value={m.user_id} /><button className="btn btn-gray btn-sm">{m.is_you ? "Salir del estudio" : "Quitar"}</button></form>}</td></tr>
              ))}</tbody></table></div>
          </Card>
          {P.length > 0 && <Card title="Invitaciones pendientes"><ul className="grid gap-1 text-sm">{P.map((p) => <li key={p.id}>{p.email} · {FIRM_ROLE[p.role]} · {day(p.created_at)}</li>)}</ul></Card>}
          <Card title="Qué puede hacer cada rol"><ul className="grid gap-2 text-sm">
            <li><b>Administrador:</b> suma y quita personas, acepta clientes para el estudio y puede terminar vínculos del estudio.</li>
            <li><b>Contador:</b> trabaja con todos los clientes del estudio y puede aceptar clientes a nombre del estudio.</li>
            <li><b>Asistente:</b> trabaja con los clientes del estudio (comprobantes, documentos, tareas) pero no ve la información financiera.</li>
          </ul></Card>
        </>
      ) : !I.length && <Alert tone="info" title="Todavía no tenés estudio">Si trabajás con otros contadores o asistentes, creá tu estudio: todos ven las empresas que se acepten a nombre del estudio, cada uno con su propia cuenta.</Alert>}
    </div>
  );
  const aside = firm ? (owner ? (
    <Card title="Sumar a alguien" sub="Por email. La persona acepta desde su Portal contable (si no tiene cuenta, la crea con ese email).">
      <form action={inviteFirmMember} className="f"><label>Email<input name="email" type="email" required /></label>
        <label>Rol<select name="role" defaultValue="ACCOUNTANT"><option value="ACCOUNTANT">Contador</option><option value="ASSISTANT">Asistente</option></select></label>
        <button className="btn btn-green">Invitar</button></form>
    </Card>) : undefined) : (
    <Card title="Crear estudio"><form action={createFirm} className="f"><label>Nombre del estudio<input name="name" required minLength={2} maxLength={120} /></label>
      <label>CUIT <span className="mu">(opcional)</span><input name="tax_id" inputMode="numeric" /></label><button className="btn btn-green">Crear estudio</button></form></Card>
  );
  return { title: "Mi estudio", intro: "Trabajá en equipo: varios contadores y asistentes comparten las empresas del estudio.", main, aside };
}
