import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { toCsv } from "@/lib/reports";
import { CBTE, cbteNumber } from "@/lib/billing";
// CSV para el contador: ?org=…&report=invoices|iva|stock&from=AAAA-MM-DD&to=AAAA-MM-DD. La base controla el permiso y deja registro.
const ok = (d: string | null) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
export async function GET(req: Request) {
  const u = new URL(req.url), org = u.searchParams.get("org") ?? "", report = u.searchParams.get("report") ?? "invoices", from = u.searchParams.get("from"), to = u.searchParams.get("to");
  if (!/^[0-9a-f-]{36}$/i.test(org) || (report !== "stock" && (!ok(from) || !ok(to)))) return NextResponse.json({ error: "Parámetros inválidos" }, { status: 400 });
  const sb = await supabaseServer();
  const done = (name: string, body: string) => new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` } });
  const fail = (m: string) => NextResponse.json({ error: m.replace(/^[A-Z_]+: /, "") }, { status: 403 });
  if (report === "stock") {
    const { data, error } = await sb.rpc("acct_stock", { p_org: org }); if (error) return fail(error.message);
    return done("stock-valorizado", toCsv(["SKU", "Producto", "Unidad", "Cantidad", "Costo promedio", "Valor"], ((data as any[]) ?? []).map((r) => [r.sku, r.name, r.unit, r.qty, r.avg_cost ?? "", r.value])));
  }
  if (report === "iva") {
    const { data, error } = await sb.rpc("acct_iva_summary", { p_org: org, p_from: from, p_to: to }); if (error) return fail(error.message);
    return done(`resumen-iva-${from}-${to}`, toCsv(["Mes", "Ventas neto", "IVA débito", "Ventas total", "Comprobantes emitidos", "Compras neto", "IVA crédito", "Compras total", "Comprobantes recibidos", "Saldo IVA"],
      ((data as any[]) ?? []).map((r) => [r.month, r.sales_net, r.sales_iva, r.sales_total, r.sales_count, r.purchases_net, r.purchases_iva, r.purchases_total, r.purchases_count, (Number(r.sales_iva) - Number(r.purchases_iva)).toFixed(2)])));
  }
  const { data, error } = await sb.rpc("acct_invoices", { p_org: org, p_from: from, p_to: to }); if (error) return fail(error.message);
  return done(`comprobantes-${from}-${to}`, toCsv(["Sentido", "Fecha", "Comprobante", "Número", "Cliente / Proveedor", "CUIT / Doc.", "Neto", "IVA", "Total", "CAE", "Ambiente", "Revisión", "Observación"],
    ((data as any[]) ?? []).map((r) => [r.dir === "OUT" ? "Emitida" : "Recibida", r.doc_date, r.dir === "OUT" ? CBTE[Number(r.letter)] ?? r.letter : `Factura ${r.letter}`, cbteNumber(r.pto_vta, r.number), r.party, r.party_doc ?? "",
      r.net, r.iva, r.total, r.cae ?? "", r.environment === "homologacion" ? "Prueba" : "Producción", r.review_status === "REVIEWED" ? "Revisado" : r.review_status === "OBSERVED" ? "Observado" : "Recibido", r.review_note ?? ""])));
}
