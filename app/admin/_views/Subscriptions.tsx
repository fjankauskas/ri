import { Card, Pill, SearchBar } from "@/components/ui";
import { adminAssignPlan } from "@/app/billing-actions";
import { SUB_STATUS, SUBJECT } from "@/components/billing/PlanPanel";
import { day, money } from "@/lib/format";
import type { View } from "@/lib/view";
import type { AdminCtx } from "../page";

export default async function SubscriptionsView({ sb, P }: AdminCtx): Promise<View> {
  const q = (P.q ?? "").trim();
  const [{ data: subs, error }, { data: plans }, found] = await Promise.all([
    sb.rpc("admin_subscriptions"), sb.from("billing_plans").select("code, name, audience").order("audience").order("sort"),
    q ? sb.rpc("admin_find_subjects", { p_q: q }) : Promise.resolve({ data: null }),
  ]);
  const F = ((found as any).data as any[] | null) ?? null;
  const main = (
    <div className="grid gap-6">
      {error && <p className="text-red-600">{error.message}</p>}
      <div className="tw"><table><thead><tr><th>Cuenta</th><th>Plan</th><th>Estado</th><th className="n">Precio</th><th>Próximo cobro / vence</th><th>Último pago</th></tr></thead>
        <tbody>{((subs as any[]) ?? []).map((s) => (
          <tr key={s.id}><td className="k">{s.subject_name}<span className="block text-xs font-normal text-mute">{SUBJECT[s.subject_type]}{s.payer_email ? ` · ${s.payer_email}` : ""}{s.note ? ` · ${s.note}` : ""}</span></td>
            <td>{s.plan_name}{s.provider === "MANUAL" && <span className="block text-xs text-mute">a mano</span>}</td>
            <td><Pill tone={SUB_STATUS[s.status]?.[1] ?? "gray"}>{SUB_STATUS[s.status]?.[0] ?? s.status}</Pill></td>
            <td className="n">{money(s.price_ars)}</td><td>{day(s.current_period_end)}</td><td>{day(s.last_payment)}</td></tr>
        ))}</tbody></table></div>
    </div>
  );
  const aside = (
    <Card title="Asignar un plan a mano" sub="Para convenios, pruebas o pagos por transferencia. Reemplaza el plan vigente de esa cuenta.">
      <SearchBar action="/admin" keep={{ v: "subscriptions" }} q={q} placeholder="Buscar empresa, contador o estudio" />
      {F && (F.length ? (
        <form action={adminAssignPlan} className="f mt-3">
          <input type="hidden" name="back" value={`/admin?v=subscriptions&q=${encodeURIComponent(q)}`} />
          <label>Cuenta<select name="subject" required>{F.map((x) => <option key={x.subject_type + x.subject_id} value={`${x.subject_type}:${x.subject_id}`}>{SUBJECT[x.subject_type]} · {x.name}{x.detail ? ` (${x.detail})` : ""} · hoy {x.plan_name}</option>)}</select></label>
          <label>Plan<select name="plan" required>{((plans as any[]) ?? []).map((p) => <option key={p.code} value={p.code}>{SUBJECT[p.audience]} · {p.name}</option>)}</select></label>
          <label>Vence <span className="mu">(opcional)</span><input name="until" type="date" /></label>
          <label>Nota <span className="mu">(opcional)</span><input name="note" maxLength={200} /></label>
          <button className="btn btn-green">Asignar</button>
        </form>
      ) : <p className="mt-3 text-sm text-mute">No encontramos cuentas con «{q}».</p>)}
    </Card>
  );
  return { title: "Suscripciones", intro: "Planes vigentes de empresas, contadores y estudios.", main, aside };
}
