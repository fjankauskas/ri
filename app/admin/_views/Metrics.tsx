import Alert from "@/components/Alert";
import { Card, FilterMenu } from "@/components/ui";
import { day, money } from "@/lib/format";
import type { View } from "@/lib/view";
import type { AdminCtx } from "../page";

// Lo que propone medir la sección 8 de la propuesta para validar el negocio.
export default async function MetricsView({ sb, P }: AdminCtx): Promise<View> {
  const days = [7, 30, 90, 365].includes(Number(P.d)) ? Number(P.d) : 30;
  const { data: m, error } = await sb.rpc("platform_metrics", { p_days: days });
  if (error) return { title: "Métricas", main: <Alert tone="danger" title="No se pudieron leer las métricas">{error.message}</Alert> };
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const tile = (label: string, value: React.ReactNode, help?: string) => (
    <div className="rounded-lg border border-line p-4"><p className="text-sm text-mute">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p>{help && <p className="mt-1 text-xs text-mute">{help}</p>}</div>
  );
  const main = (
    <div className="grid gap-6">
      <FilterMenu label="Período" value={String(days)} options={[7, 30, 90, 365].map((d) => ({ key: String(d), label: `Últimos ${d} días`, href: `/admin?v=metrics&d=${d}` }))} />
      <Card title="Adopción">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tile("Empresas con contador vinculado", `${m.orgs_with_accountant} de ${m.orgs}`, pct(m.orgs_with_accountant, m.orgs))}
          {tile("Contadores activos", m.active_accountants, `De ${m.accountants} con perfil · usaron el portal en el período`)}
          {tile("Revisiones por contador activo", m.reviews_per_active_accountant ?? "—", `${m.reviews} comprobantes revisados u observados`)}
          {tile("Estudios contables", m.firms)}
        </div>
      </Card>
      <Card title="Marketplace">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tile("Contadores en el buscador", m.accountants_listed)}
          {tile("Pedidos de presupuesto", m.quotes)}
          {tile("Presupuestos aceptados", m.quotes_accepted, pct(m.quotes_accepted, m.quotes) + " de conversión")}
          {tile("Comisiones a cobrar", money(m.commissions_pending_ars))}
        </div>
      </Card>
      <Card title="Ingresos">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tile("Suscripciones pagas activas", m.paid_subscriptions)}
          {tile("Ingreso mensual (Mercado Pago)", money(m.mrr_ars))}
          {tile("Empresas con módulo contable", m.orgs_paid_accounting)}
          {tile("Documentos y tareas", `${m.documents} · ${m.tasks_done}`, "Documentos subidos · tareas completadas")}
        </div>
      </Card>
      <Card title="Contadores con más empresas">
        <div className="tw"><table><thead><tr><th>Contador</th><th className="n">Empresas</th><th className="n">Revisiones</th><th>Último uso</th></tr></thead>
          <tbody>{(m.top_accountants as any[]).map((t, i) => <tr key={i}><td className="k">{t.name}</td><td className="n">{t.clients}</td><td className="n">{t.reviews}</td><td>{day(t.last_seen)}</td></tr>)}</tbody></table></div>
      </Card>
    </div>
  );
  return { title: "Métricas de la plataforma", intro: "Cuántas empresas vinculan a su contador, cuánto lo usan los contadores, el marketplace y los ingresos.", main };
}
