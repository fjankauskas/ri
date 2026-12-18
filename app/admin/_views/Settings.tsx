import Alert from "@/components/Alert";
import { Card } from "@/components/ui";
import { adminSaveSettings } from "@/app/billing-actions";
import { mpConfigured } from "@/lib/billing/mercadopago";
import type { View } from "@/lib/view";
import type { AdminCtx } from "../page";

export default async function SettingsView({ sb }: AdminCtx): Promise<View> {
  const { data: st } = await sb.from("billing_settings").select("*").maybeSingle();
  const main = (
    <div className="grid gap-6">
      <Card title="Cobro y límites">
        <form action={adminSaveSettings} className="f">
          <label className="full flex items-center gap-2"><input type="checkbox" name="enforce" defaultChecked={!!st?.enforce} /> Aplicar los límites de cada plan</label>
          <p className="full -mt-2 text-sm text-mute">Mientras esté apagado nadie queda bloqueado: se muestran los planes y se puede pagar, pero no se frena ninguna acción. Lo que ya existe nunca se borra al activarlo; solo se frenan altas nuevas por encima del límite.</p>
          <label>Comisión del marketplace (%)<input name="pct" inputMode="decimal" defaultValue={st?.commission_pct ?? 10} required /></label>
          <label>Días de prueba gratis al contratar<input name="trial" inputMode="numeric" defaultValue={st?.trial_days ?? 0} /></label>
          <div className="full"><button className="btn btn-green">Guardar</button></div>
        </form>
      </Card>
      <Card title="Mercado Pago">
        {mpConfigured() ? <Alert tone="success" title="Configurado">Las contrataciones van al checkout de Mercado Pago.</Alert>
          : <Alert tone="warning" title="Falta configurar">Cargá MP_ACCESS_TOKEN (credencial de producción) y MP_WEBHOOK_SECRET en las variables de entorno de Vercel.</Alert>}
        <ol className="mt-3 grid list-decimal gap-1 pl-5 text-sm">
          <li>En Mercado Pago › Tus integraciones, creá una aplicación y copiá el Access Token de producción a MP_ACCESS_TOKEN.</li>
          <li>En Webhooks, configurá la URL <code>{(process.env.NEXT_PUBLIC_SITE_URL ?? "https://tu-dominio").replace(/\/$/, "")}/api/billing/webhook</code> con los eventos de «Planes y suscripciones», y copiá la clave secreta a MP_WEBHOOK_SECRET.</li>
          <li>Definí NEXT_PUBLIC_SITE_URL con la dirección pública de la app (para la vuelta desde el pago).</li>
        </ol>
      </Card>
    </div>
  );
  return { title: "Ajustes de cobro", main };
}
