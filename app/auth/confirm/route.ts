import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase/server";
import { RESET_COOKIE, RESET_MAX_AGE, safeNext } from "@/lib/auth";
// Destino de los links que manda Supabase por email (confirmar cuenta, recuperar contraseña, cambiar email).
// Acepta los dos formatos: ?code=… (PKCE, el de por defecto) y ?token_hash=…&type=… (plantillas de email personalizadas).
export async function GET(req: NextRequest) {
  const u = req.nextUrl, code = u.searchParams.get("code"), tokenHash = u.searchParams.get("token_hash");
  const type = u.searchParams.get("type") as EmailOtpType | null;
  const next = safeNext(u.searchParams.get("next"), type === "recovery" ? "/account/password" : "/");
  const sb = await supabaseServer();
  let error: { message: string } | null = null;
  if (code) ({ error } = await sb.auth.exchangeCodeForSession(code));
  else if (tokenHash && type) ({ error } = await sb.auth.verifyOtp({ type, token_hash: tokenHash }));
  else error = { message: u.searchParams.get("error_description") ?? "Link incompleto" };

  if (error) {
    const recovery = type === "recovery" || next.startsWith("/account/password");
    const msg = recovery ? "El link de recuperación es inválido o venció. Pedí uno nuevo (y abrilo en el mismo navegador)." : "El link es inválido o venció. Probá ingresar o pedí uno nuevo.";
    return NextResponse.redirect(new URL((recovery ? "/login/forgot" : "/login") + "?e=" + encodeURIComponent(msg), req.url));
  }
  if (!next.startsWith("/account")) await sb.rpc("claim_member_invites");
  const res = NextResponse.redirect(new URL(next, req.url));
  if (next.startsWith("/account/password")) res.cookies.set(RESET_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: u.protocol === "https:", maxAge: RESET_MAX_AGE, path: "/" });
  return res;
}
