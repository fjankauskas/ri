import { cache } from "react";
import type { Badges } from "./view";
import { sharedRpc } from "./shared-rpc";
// Contadores para los globitos de notificación: lo que está esperando una acción tuya.
export const getBadges = cache(async (sb: any): Promise<Badges> => {
  const [reqs, ships, ords, al] = await Promise.all([sharedRpc(sb, "my_purchase_requests"), sharedRpc(sb, "my_shipments"), sharedRpc(sb, "my_orders"), sharedRpc(sb, "my_alerts")]);
  const list = (r: any) => ((r.data as any[]) ?? []);
  return {
    requests: list(reqs).filter((r) => r.direction === "RECEIVED" && r.status === "REQUESTED").length,
    incoming: list(ships).filter((s) => s.direction === "IN" && s.status === "IN_TRANSIT").length,
    dispatch: list(ords).filter((o) => o.direction === "OUT" && o.status === "CONFIRMED").length,
    alerts: list(al).length,
  };
});
