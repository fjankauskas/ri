import Alert from "@/components/Alert";
import EcoCode from "@/components/EcoCode";
import { Card, Empty, Pill } from "@/components/ui";
import { revokeEco } from "@/app/ecosystem-actions";
import { hubUrl, siblings } from "@/lib/ecosystem";
import { day } from "@/lib/format";
import { myPerms } from "@/lib/perms-server";
import type { View, ViewCtx } from "@/lib/view";

type Row = { id: string; partner: string; partner_org_name: string; created_at: string; last_seen_at: string | null; authorized_by: string; works: boolean };
// Otras apps: quién puede consultar y descontar stock por API, y las apps que trabajan junto con Ri.
export default async function AppsView({ sb, org, role }: ViewCtx): Promise<View> {
  const [{ data, error }, perms, apps] = await Promise.all([sb.rpc("eco_list", { p_org: org.id }), myPerms(sb, org.id, role), siblings()]);
  const C = (data as Row[]) ?? [], canEdit = perms.can("users", "edit") && perms.can("inventory", "edit"), ready = !!hubUrl();
  const main = (
    <div className="grid gap-6">
      {error && <Alert tone="danger" title="No se pudieron leer las conexiones">{/eco_list/.test(error.message) ? "¿Ejecutaste la migración 0018?" : error.message.replace(/^[A-Z_]+: /, "")}</Alert>}
      <div className="tw"><table>
        <thead><tr><th>App e institución</th><th>Conectada</th><th>Último uso</th><th></th></tr></thead>
        <tbody>
          {C.map((c) => (
            <tr key={c.id}>
              <td><span className="k block">App Hospital</span>{c.partner_org_name}</td><td>{day(c.created_at)}<span className="block text-sm text-mute">por {c.authorized_by}</span>{!c.works && <Pill tone="red">Ya no está en la empresa: hay que conectar de nuevo</Pill>}</td><td>{c.last_seen_at ? day(c.last_seen_at) : "Todavía no se usó"}</td>
              <td className="n">{perms.can("users", "edit") && <form action={revokeEco}><input type="hidden" name="id" value={c.id} /><button className="btn btn-gray btn-sm">Desconectar</button></form>}</td>
            </tr>
          ))}
          {!C.length && !error && <Empty cols={4}>Todavía no hay apps conectadas.</Empty>}
        </tbody>
      </table></div>
      {apps.length > 0 && (
        <section><h2 className="mb-3">Trabajan con Red de Inventario</h2>
          <ul className="grid gap-4 md:grid-cols-2">{apps.map((a) => (
            <li key={a.key} className="rounded-xl border border-line bg-card p-5"><h3 className="font-medium">{a.name}: {a.headline}</h3><p className="mt-1 text-sm text-mute">{a.body}</p><p className="mt-3 text-sm"><a href={a.url} target="_blank" rel="noopener noreferrer">{a.cta}</a></p></li>
          ))}</ul>
        </section>
      )}
    </div>
  );
  const aside = canEdit && ready ? (
    <>
      <Card title="App Hospital" sub="Consulta el stock y descuenta los insumos que se usan en cada atención. Compras, ventas, facturación y GS1 se siguen manejando acá."><EcoCode again={C.length > 0} /></Card>
      <Card title="Cómo funciona"><ul className="grid gap-2 text-sm text-mute"><li>La app ve productos, lotes y cantidades. No ve precios, clientes ni facturas.</li><li>Descuenta en tu nombre, con los permisos que tengas. Si dejás la empresa, la conexión se corta.</li><li>Cada descuento queda en la trazabilidad como un ajuste, con el nombre de la institución.</li></ul></Card>
    </>
  ) : undefined;
  return { title: "Otras apps", intro: ready ? "Apps que consultan o descuentan tu stock, y cuáles trabajan junto con esta." : "Para conectar otras apps hace falta configurar ECOSYSTEM_HUB_URL en el servidor.", main, aside };
}
