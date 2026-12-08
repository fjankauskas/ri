import Link from "next/link";
import { signIn } from "../actions";
import AuthFrame from "@/components/AuthFrame";
export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { e, ok, invite } = await searchParams;
  const q = invite ? "?invite=" + encodeURIComponent(invite) : "";
  return (
    <AuthFrame title="Red de Inventario" intro="Ingresá o creá tu cuenta para conectar tu inventario con proveedores y clientes." e={e} ok={ok} errTitle="No se pudo ingresar">
      <form className="f" action={signIn}><input type="hidden" name="invite" value={invite ?? ""} />
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Contraseña<input name="password" type="password" required autoComplete="current-password" /></label>
        <div className="-mt-2 text-right text-sm"><Link href="/login/forgot">¿Olvidaste tu contraseña?</Link></div>
        <button className="p">Ingresar</button>
      </form>
      <p className="mu mt-6 border-t border-line pt-4 text-center text-sm">¿No tenés cuenta? <Link href={"/login/signup" + q}>Crear cuenta</Link></p>
    </AuthFrame>
  );
}
