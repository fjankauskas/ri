import { NextResponse } from "next/server";
import { z } from "zod";
import { body, CAPABILITIES, fail, hubUrl, links, newKey, panelUrl, sha } from "@/lib/ecosystem";
import { createAdmin, hasServiceKey } from "@/lib/supabase/admin";
const schema = z.object({ code: z.string().max(40), partner: z.literal("hilo"), organization: z.object({ id: z.string().min(1).max(64), name: z.string().trim().min(2).max(120) }) });
/** Canjea el código que se generó en Ri por la clave de la conexión. La clave se entrega una sola vez. */
export async function POST(req: Request) {
  if (!hubUrl() || !hasServiceKey()) return fail(503, "not_configured", "Ri no tiene configurado el ecosistema");
  const b = await body(req, schema); if (!b.ok) return b.res;
  const apiKey = newKey(), { data, error } = await createAdmin().rpc("eco_connect", { p_code_hash: sha(b.data.code.trim().toUpperCase()), p_partner: b.data.partner, p_partner_org: b.data.organization.id, p_partner_name: b.data.organization.name, p_key_hash: sha(apiKey) });
  if (error) { console.error("ecosistema", error.code, error.message); return fail(500, "internal", "Ri no pudo completar la conexión. ¿Está aplicada la migración 0018?"); }
  if (!data) return fail(404, "invalid_code", "El código no es válido o ya venció. Generá uno nuevo en Ri.");
  return NextResponse.json({ ...data, apiKey, signingSecret: null, capabilities: CAPABILITIES, panelUrl: panelUrl(), links: links() }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
