import { cache } from "react";
// Listas que usan a la vez los globitos de aviso y algunas pantallas (pedidos, envíos, alertas).
// Dentro de una misma carga de pantalla se piden una sola vez a Supabase y se comparten.
export const sharedRpc = cache(async (sb: any, name: "my_purchase_requests" | "my_shipments" | "my_orders" | "my_alerts" | "my_connections") => await sb.rpc(name));
