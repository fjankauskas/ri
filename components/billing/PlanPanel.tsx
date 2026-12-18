import Alert from "@/components/Alert";
import { Card, Pill, type PillTone } from "@/components/ui";
import { cancelPlan, startPlan } from "@/app/billing-actions";
import { mpConfigured } from "@/lib/billing/mercadopago";
import { day, money } from "@/lib/format";

// Plan de una cuenta (empresa, contador o estudio): plan vigente, uso contra los límites y los planes disponibles.
export const SUB_STATUS: Record<string, [string, PillTone]> = {
  ACTIVE: ["Activa", "green"], PAUSED: ["Pausada (cobro rechazado)", "amber"], PENDING: ["Esperando el pago", "amber"], CANCELLED: ["Cancelada", "gray"],
};
export const SUBJECT: Record<string, string> = { ORG: "Empresa", ACCOUNTANT: "Contador", FIRM: "Estudio" };
const limit = (used: number | null, max: number | null, what: string) =>
  max == null ? `${used ?? 0} ${what} · sin límite` : `${used ?? 0} de ${max} ${what}`;

export type BillingRow = {
  subject_type: string; subject_id: string; subject_name: string; can_manage: boolean; plan_code: string; plan_name: string; price_ars: number;
  max_accountants: number | null; max_clients: number | null; max_members: number | null; arca_import: boolean;
  used_accountants: number | null; used_clients: number | null; used_members: number | null;
  status: string | null; current_period_end: string | null; provider: string | null; subscription_id: string | null; pending_url: string | null;
};

export function usageLines(r: BillingRow) {
  return [
    r.subject_type === "ORG" && limit(r.used_accountants, r.max_accountants, "contadores vinculados o invitados"),
    r.subject_type === "ORG" && (r.arca_import ? "Importación de Mis Comprobantes de ARCA incluida" : "Sin importación de Mis Comprobantes de ARCA"),
    r.subject_type !== "ORG" && limit(r.used_clients, r.max_clients, "empresas atendidas"),
    r.subject_type === "FIRM" && limit(r.used_members, r.max_members, "integrantes"),
  ].filter(Boolean) as string[];
}

export default function PlanPanel({ row, plans, back, enforce }: { row: BillingRow; plans: any[]; back: string; enforce: boolean }) {
  const options = plans.filter((p) => p.audience === row.subject_type);
  const paid = row.status && row.subscription_id;
  const over = [[row.used_accountants, row.max_accountants], [row.used_clients, row.max_clients], [row.used_members, row.max_members]]
    .some(([u, m]) => m != null && (u ?? 0) >= m);
  return (
    <div className="grid gap-4">
      <Card title={`${SUBJECT[row.subject_type]}: ${row.subject_name}`} sub={`Plan actual: ${row.plan_name}${row.price_ars > 0 ? ` · ${money(row.price_ars)} por mes` : " · gratis"}`}>
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {paid ? <Pill tone={SUB_STATUS[row.status!]?.[1] ?? "gray"}>{SUB_STATUS[row.status!]?.[0] ?? row.status}</Pill> : <Pill tone="blue">Plan gratuito</Pill>}
            {row.provider === "MANUAL" && <Pill tone="gray">Asignado por la administración</Pill>}
            {row.current_period_end && <span className="text-sm text-mute">{row.provider === "MANUAL" ? "Vence el" : "Próximo cobro"} {day(row.current_period_end)}</span>}
          </div>
          <ul className="grid gap-1 text-sm">{usageLines(row).map((l) => <li key={l}>{l}</li>)}</ul>
          {over && enforce && <Alert tone="warning" title="Llegaste al límite de tu plan">Para sumar más, pasate a un plan superior.</Alert>}
          {row.pending_url && !paid && <Alert tone="info" title="Tenés un pago empezado">Si no lo terminaste, <a href={row.pending_url}>seguí en Mercado Pago</a>.</Alert>}
          {paid && row.can_manage && row.provider === "MERCADOPAGO" && (
            <form action={cancelPlan}><input type="hidden" name="id" value={row.subscription_id!} /><input type="hidden" name="back" value={back} />
              <button className="btn btn-gray btn-sm">Cancelar suscripción</button></form>
          )}
        </div>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        {options.map((p) => {
          const current = p.code === row.plan_code;
          return (
            <Card key={p.code} title={p.name} sub={p.price_ars > 0 ? `${money(p.price_ars)} por mes` : "Gratis"}>
              <p className="mb-3 text-sm">{p.description}</p>
              {current ? <Pill tone="green">Tu plan</Pill> : p.price_ars > 0 && row.can_manage ? (
                <form action={startPlan}>
                  <input type="hidden" name="type" value={row.subject_type} /><input type="hidden" name="subject" value={row.subject_id} />
                  <input type="hidden" name="plan" value={p.code} /><input type="hidden" name="back" value={back} />
                  <button className="btn btn-green" disabled={!mpConfigured()}>Contratar con Mercado Pago</button>
                </form>
              ) : p.price_ars > 0 ? <p className="text-xs text-mute">Lo contrata quien administra esta cuenta.</p> : null}
            </Card>
          );
        })}
      </div>
      {!mpConfigured() && <Alert tone="info" title="Cobro todavía no habilitado">El pago con Mercado Pago no está configurado en este servidor. La administración puede asignarte un plan a mano.</Alert>}
    </div>
  );
}

/** Carga los datos que necesita PlanPanel. */
export async function loadBilling(sb: any, org: string | null) {
  const [{ data: rows, error }, { data: plans }, { data: st }] = await Promise.all([
    sb.rpc("my_billing", { p_org: org }), sb.from("billing_plans").select("*").eq("active", true).order("sort"), sb.from("billing_settings").select("enforce").maybeSingle(),
  ]);
  return { rows: ((rows as BillingRow[]) ?? []), plans: (plans as any[]) ?? [], enforce: !!st?.enforce, missing: !!error && /my_billing|schema cache|does not exist/.test(error.message) };
}
