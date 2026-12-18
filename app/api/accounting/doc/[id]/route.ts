import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { createAdmin, hasServiceKey } from "@/lib/supabase/admin";
// Descarga de un documento contable: la base verifica que quien pide tenga acceso (empresa o contador vinculado) y deja registro;
// recién entonces el servidor genera un link firmado de un minuto al archivo privado.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Documento inválido" }, { status: 400 });
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("open_accounting_document", { p_id: id });
  const doc = (data as { file_path: string; file_name: string }[] | null)?.[0];
  if (error || !doc) return NextResponse.json({ error: error?.message.replace(/^[A-Z_]+: /, "") ?? "No encontrado" }, { status: 403 });
  if (!hasServiceKey()) return NextResponse.json({ error: "Falta SUPABASE_SERVICE_ROLE_KEY en el servidor" }, { status: 500 });
  const { data: signed, error: e2 } = await createAdmin().storage.from("accounting").createSignedUrl(doc.file_path, 60, { download: doc.file_name });
  if (e2 || !signed) return NextResponse.json({ error: e2?.message ?? "No se pudo abrir el archivo" }, { status: 500 });
  return NextResponse.redirect(signed.signedUrl);
}
