// Contrato v1 del ecosistema: otras apps (hoy, la App Hospital) consultan y descuentan stock por API. Ver ECOSISTEMA.md.
// Este archivo solo corre en el servidor. Las reglas están en la base (0018_ecosistema.sql).
import { createHash, randomBytes, randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdmin, hasServiceKey } from "./supabase/admin";

export const sha = (v: string) => createHash("sha256").update(v).digest("hex");
export const CAPABILITIES = ["stock", "alerts", "consumptions"];
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sin letras ni números que se confunden
export const newCode = () => "RI-" + Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? "-" : "") + ALPHABET[randomInt(ALPHABET.length)]).join("");
export const newKey = () => `eco_ri_${randomBytes(32).toString("base64url")}`;
export const hubUrl = () => (process.env.ECOSYSTEM_HUB_URL ?? "").trim().replace(/\/+$/, "") || null;
export const panelUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
/** Lo que se hace sólo en Ri. La otra app muestra estos accesos para no copiar las pantallas. */
const SECTIONS = [["Comprar a proveedores", "/commerce?v=purchases"], ["Vender", "/commerce?v=sales"], ["Facturas con ARCA", "/commerce?v=invoices"], ["Productos y stock", "/inventory?v=products"], ["Trazar un lote", "/inventory?v=trace"], ["Códigos y etiquetas GS1", "/gs1?v=labels"], ["Pedidos a la red", "/network?v=orders"], ["Reportes", "/reports"]] as const;
export const links = () => SECTIONS.map(([label, path]) => ({ label, url: panelUrl() + path }));
export const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status });

const STATUS: Record<string, number> = { UNAUTHORIZED: 401, AUTHORIZER_LOST_PERMISSION: 403, FORBIDDEN: 403, NOT_FOUND: 404, INSUFFICIENT_STOCK: 409, KEY_REUSED: 409 };
/** Llama a una función de la base y traduce sus errores («CODIGO: mensaje») a la respuesta de la API. */
export async function call(fn: string, args: Record<string, unknown>): Promise<NextResponse> {
  const { data, error } = await createAdmin().rpc(fn, args);
  if (!error) return NextResponse.json(data ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
  const m = /^([A-Z_]{4,})(?:: (.*))?$/s.exec(error.message);
  if (m) return fail(STATUS[m[1]] ?? 400, m[1].toLowerCase(), m[2] ?? "Ri no aceptó el pedido");
  console.error("ecosistema", fn, error.code, error.message);
  return fail(500, "internal", "Ri no pudo completar el pedido");
}
type Handler = (key: string, req: Request, params: Record<string, string>) => Promise<NextResponse>;
/** Exige la clave de la conexión. La empresa sale de la clave: nunca se lee del pedido. */
export const withKey = (h: Handler) => async (req: Request, c: { params: Promise<Record<string, string>> }) => {
  if (!hasServiceKey()) return fail(503, "not_configured", "Ri no tiene configurada la clave de servidor");
  const key = /^Bearer (eco_ri_[\w-]{20,})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!key) return fail(401, "unauthorized", "Falta la clave de la conexión");
  return h(sha(key), req, await c.params);
};
export async function body<T extends z.ZodType>(req: Request, schema: T): Promise<{ ok: true; data: z.output<T> } | { ok: false; res: NextResponse }> {
  const raw = await req.json().catch(() => null), r = schema.safeParse(raw);
  return r.success ? { ok: true, data: r.data } : { ok: false, res: fail(400, "invalid", r.error.issues[0]?.message ?? "El pedido no es válido") };
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string) => UUID.test(v);
/** Lista de identificadores separados por comas. `null` si no se indicó; `undefined` si alguno está mal escrito. */
export const uuids = (v: string | null) => { if (!v) return null; const l = v.split(",").filter(Boolean); return l.length <= 100 && l.every(isUuid) ? l : undefined; };

/** Las otras apps, con los textos que publica la App Hospital. Si no responde, la pantalla funciona igual sin esa parte. */
export type Sibling = { key: string; name: string; headline: string; body: string; cta: string; url: string };
export async function siblings(): Promise<Sibling[]> {
  const hub = hubUrl(); if (!hub) return [];
  try { const r = await fetch(`${hub}/api/v1/ecosystem/apps?for=ri`, { next: { revalidate: 600 }, signal: AbortSignal.timeout(3000) }); return r.ok ? ((await r.json()) as { apps: Sibling[] }).apps : []; } catch { return []; }
}
