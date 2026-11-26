import { NextResponse } from "next/server";
import { ctx } from "@/lib/ctx";
import { mustCan } from "@/lib/perms-server";
import { lookupCatalog } from "@/lib/catalog/lookup";
import { toSuggestion } from "@/lib/catalog/core";
// Búsqueda de un GTIN: primero GS1 Argentina y, si no está conectado, falla o no lo tiene, Open Food Facts. ?gtin=…&force=1
export async function GET(req: Request) {
  const { org } = await ctx();
  try { await mustCan("gs1", "view"); } catch (e: any) { return NextResponse.json({ ok: false, suggestion: null, message: e.message }, { status: 403 }); }
  const u = new URL(req.url), r = await lookupCatalog(org.id, u.searchParams.get("gtin") ?? "", { force: u.searchParams.get("force") === "1", category: (u.searchParams.get("category") ?? "auto") as any }), s = toSuggestion(r);
  return NextResponse.json({ ok: !!s, source: r.source, suggestion: s, gs1: r.gs1, notice: r.notice, message: r.message });
}
