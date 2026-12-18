import Alert from "@/components/Alert";
import PlanPanel, { loadBilling } from "@/components/billing/PlanPanel";
import type { View, ViewCtx } from "@/lib/view";

export default async function PlanView({ sb, org }: ViewCtx): Promise<View> {
  const { rows, plans, enforce, missing } = await loadBilling(sb, org.id);
  const row = rows.find((r) => r.subject_type === "ORG");
  const main = missing ? <Alert tone="danger" title="Falta la migración 0020">Pedile al administrador que ejecute 0020_planes_cobro.sql en Supabase.</Alert>
    : row ? <PlanPanel row={row} plans={plans} back="/accounting?v=plan" enforce={enforce} /> : <Alert tone="info" title="Sin datos">No pudimos leer el plan de tu empresa.</Alert>;
  return {
    title: "Plan de la empresa",
    intro: "Gestión de stock y facturación, o Gestión + módulo contable. El pago es mensual con Mercado Pago y se cancela cuando quieras.",
    main,
  };
}
