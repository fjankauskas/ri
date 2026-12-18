import { Card, Pill } from "@/components/ui";
import { adminSavePlan } from "@/app/billing-actions";
import { SUBJECT } from "@/components/billing/PlanPanel";
import type { View } from "@/lib/view";
import type { AdminCtx } from "../page";

export default async function PlansView({ sb }: AdminCtx): Promise<View> {
  const { data } = await sb.from("billing_plans").select("*").order("audience").order("sort");
  const main = (
    <div className="grid gap-4 md:grid-cols-2">
      {((data as any[]) ?? []).map((p) => (
        <Card key={p.code} title={`${p.name}`} sub={`${SUBJECT[p.audience]} · ${p.code}`}>
          <form action={adminSavePlan} className="f">
            <input type="hidden" name="code" value={p.code} />
            <p className="full text-sm text-mute">{p.description}</p>
            <label>Precio por mes (ARS)<input name="price" inputMode="decimal" defaultValue={p.price_ars} required /></label>
            {p.audience === "ORG" && <label>Máx. contadores <span className="mu">(vacío = sin límite)</span><input name="max_accountants" inputMode="numeric" defaultValue={p.max_accountants ?? ""} /></label>}
            {p.audience !== "ORG" && <label>Máx. empresas <span className="mu">(vacío = sin límite)</span><input name="max_clients" inputMode="numeric" defaultValue={p.max_clients ?? ""} /></label>}
            {p.audience === "FIRM" && <label>Máx. integrantes<input name="max_members" inputMode="numeric" defaultValue={p.max_members ?? ""} /></label>}
            <label className="full flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={p.active} disabled={p.is_default} /> Se puede contratar {p.is_default && <Pill tone="blue">Plan gratuito por defecto</Pill>}</label>
            <div className="full"><button className="btn btn-green btn-sm">Guardar</button></div>
          </form>
        </Card>
      ))}
    </div>
  );
  return { title: "Planes y precios", intro: "Un cambio de precio vale para las nuevas contrataciones; las suscripciones ya creadas en Mercado Pago siguen con su monto.", main };
}
