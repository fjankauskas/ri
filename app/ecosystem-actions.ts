"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ctx } from "@/lib/ctx";
import { newCode, sha } from "@/lib/ecosystem";
import { hasServiceKey } from "@/lib/supabase/admin";
const clean = (m: string) => m.replace(/^[A-Z_]+: /, "");
export type CodeState = { code?: string; until?: string; error?: string };
/** Genera el código para conectar otra app. Se muestra una vez en pantalla; en la base queda solo el hash. */
export async function createEcoCode(_prev: CodeState): Promise<CodeState> {
  if (!hasServiceKey()) return { error: "Falta SUPABASE_SERVICE_ROLE_KEY en la configuración del servidor." };
  const { sb, org } = await ctx(), code = newCode(), { data, error } = await sb.rpc("eco_create_code", { p_org: org.id, p_code_hash: sha(code) });
  return error ? { error: clean(error.message) } : { code, until: data as string };
}
export async function revokeEco(f: FormData) {
  const { sb, org } = await ctx(), { error } = await sb.rpc("eco_revoke", { p_org: org.id, p_id: String(f.get("id") ?? "") });
  revalidatePath("/network"); redirect(`/network?v=apps&${error ? `e=${encodeURIComponent(clean(error.message))}` : `ok=${encodeURIComponent("La app quedó desconectada")}`}`);
}
