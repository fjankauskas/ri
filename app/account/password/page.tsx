import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { setNewPassword } from "@/app/account-actions";
import { RESET_COOKIE } from "@/lib/auth";
import AuthFrame from "@/components/AuthFrame";
// Se llega desde el link de «Recuperar contraseña» (pasa por /auth/confirm, que abre la sesión y marca la cookie).
export default async function NewPassword({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { e } = await searchParams;
  if (!(await cookies()).get(RESET_COOKIE)) redirect("/account");
  return (
    <AuthFrame title="Contraseña nueva" intro="Elegí tu nueva contraseña (mínimo 8 caracteres)." e={e}>
      <form className="f" action={setNewPassword}>
        <label>Contraseña nueva<input name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
        <label>Repetir contraseña<input name="password2" type="password" required minLength={8} autoComplete="new-password" /></label>
        <button className="p">Guardar contraseña</button>
      </form>
    </AuthFrame>
  );
}
