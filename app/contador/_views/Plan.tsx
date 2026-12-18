import Alert from "@/components/Alert";
import PlanPanel, { loadBilling } from "@/components/billing/PlanPanel";
import type { View } from "@/lib/view";
import type { AcctViewCtx } from "../page";

export default async function PlanView({ sb }: AcctViewCtx): Promise<View> {
  const { rows, plans, enforce, missing } = await loadBilling(sb, null);
  const R = rows.filter((r) => r.subject_type !== "ORG");
  const main = missing ? <Alert tone="danger" title="Falta la migración 0020">Pedile al administrador de la plataforma que ejecute 0020_planes_cobro.sql.</Alert> : (
    <div className="grid gap-8">
      {R.map((r) => <PlanPanel key={r.subject_type} row={r} plans={plans} back="/contador?v=plan" enforce={enforce} />)}
      <Alert tone="info" title="¿Cuál plan cuenta?">Las empresas que aceptás a tu nombre usan tu plan de contador; las que aceptás a nombre del estudio usan el plan del estudio.</Alert>
    </div>
  );
  return { title: "Mi plan", intro: "La cuenta gratuita te deja recibir clientes desde el buscador. Los planes pagos suman empresas, integrantes y te destacan en «Buscar contador».", main };
}
