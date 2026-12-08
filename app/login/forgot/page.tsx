import Link from "next/link";
import { requestPasswordReset } from "@/app/account-actions";
import AuthFrame from "@/components/AuthFrame";
export default async function Forgot({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { e } = await searchParams;
  return (
    <AuthFrame title="Recuperar contraseña" intro="Te mandamos un link por email para que elijas una contraseña nueva." e={e}>
      <form className="f" action={requestPasswordReset}>
        <label>Email de tu cuenta<input name="email" type="email" required autoComplete="email" /></label>
        <button className="p">Enviar link</button>
      </form>
      <p className="mu mt-6 border-t border-line pt-4 text-center text-sm"><Link href="/login">Volver a ingresar</Link></p>
    </AuthFrame>
  );
}
