import Alert from "@/components/Alert";
import { Empty } from "@/components/ui";
import { myPerms } from "@/lib/perms-server";
import { LOG_ACTION } from "@/lib/acct";
import { when } from "@/lib/format";
import type { View, ViewCtx } from "@/lib/view";

export default async function LogView({ sb, org, role }: ViewCtx): Promise<View> {
  const perms = await myPerms(sb, org.id, role);
  if (!perms.can("accounting", "view")) return { title: "Registro de accesos", main: <Alert tone="info" title="Sin permiso">Tu rol no permite ver el registro.</Alert> };
  const { data, error } = await sb.from("accounting_access_log").select("id, user_name, action, resource_type, resource_id, detail, created_at").eq("organization_id", org.id).order("created_at", { ascending: false }).limit(500);
  const L = (data as any[]) ?? [];
  const main = (
    <div className="grid gap-4">
      {error && <Alert tone="danger" title="No se pudo leer el registro">{error.message}</Alert>}
      <div className="tw"><table>
        <thead><tr><th>Cuándo</th><th>Quién</th><th>Qué hizo</th><th>Detalle</th></tr></thead>
        <tbody>
          {L.map((l) => <tr key={l.id}><td className="whitespace-nowrap">{when(l.created_at)}</td><td className="k">{l.user_name ?? "—"}</td><td>{LOG_ACTION[l.action] ?? l.action}</td>
            <td className="text-sm text-mute">{l.resource_type === "period" && l.resource_id ? l.resource_id.split("..").map((d: string) => d.split("-").reverse().join("/")).join(" a ") : l.detail ?? ""}</td></tr>)}
          {!L.length && !error && <Empty cols={4}>Sin registros todavía.</Empty>}
        </tbody>
      </table></div>
      <p className="text-sm text-mute">Se muestran los últimos 500 movimientos. Queda registrado cada vez que un contador consulta facturas, stock o reportes, descarga un documento o cambia algo.</p>
    </div>
  );
  return { title: "Registro de accesos", intro: "Quién vio o hizo qué con la información de tu empresa.", main };
}
