import { NextResponse } from "next/server";
import { ctx } from "@/lib/ctx";
// CSV (para Excel en español: «;» y BOM) con las filas de una importación que no se cargaron, con sus datos originales y el motivo,
// para corregirlas y volver a subirlas. ?batch=<id>&all=1 descarga todas las filas con el dato original, el normalizado y la regla.
const q = (v: unknown) => { const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export async function GET(req: Request) {
  const { sb } = await ctx();
  const u = new URL(req.url), id = u.searchParams.get("batch") ?? "", all = u.searchParams.get("all") === "1";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Importación inválida" }, { status: 400 });
  const { data: b, error: be } = await sb.from("import_batches").select("file_name, settings").eq("id", id).maybeSingle();
  if (be || !b) return NextResponse.json({ error: be?.message ?? "No existe la importación o no tenés permiso para verla" }, { status: 404 });
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    let query = sb.from("import_batch_rows").select("sheet, line, status, original, normalized, conversions, messages").eq("batch_id", id).order("id").range(from, from + 999);
    if (!all) query = query.neq("status", "imported");
    const { data, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  const heads: string[] = []; const seen = new Set<string>();
  for (const x of (((b as any).settings?.headers ?? []) as { headers: string[] }[])) for (const h of x.headers) if (!seen.has(h)) { seen.add(h); heads.push(h); }
  for (const r of rows) for (const k of Object.keys(r.original ?? {})) if (!seen.has(k)) { seen.add(k); heads.push(k); }
  const ST: Record<string, string> = { imported: "Importada", rejected: "No importada", excluded: "Excluida" };
  const msg = (r: any) => ((r.messages ?? []) as { level: string; text: string }[]).filter((m) => m.level !== "info" || r.status === "excluded").map((m) => m.text).join(" | ");
  const head = ["Hoja", "Fila", "Estado", "Motivo", ...heads, ...(all ? ["Normalizado", "Conversiones aplicadas"] : [])];
  const lines = rows.map((r) => [r.sheet, r.line, ST[r.status] ?? r.status, msg(r), ...heads.map((h) => r.original?.[h] ?? ""),
    ...(all ? [r.normalized, ((r.conversions ?? []) as any[]).map((c) => `${c.campo}: ${c.original || "(vacío)"} → ${c.normalizado} [${c.regla}]`).join(" | ")] : [])]);
  const csv = "﻿" + [head, ...lines].map((l) => l.map(q).join(";")).join("\r\n") + "\r\n";
  const name = `${String(b.file_name).replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_").slice(0, 60)}-${all ? "detalle" : "a-corregir"}.csv`;
  return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
}
