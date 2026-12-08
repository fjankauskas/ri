import Link from "next/link";
import { signUp } from "@/app/account-actions";
import AuthFrame from "@/components/AuthFrame";
export default async function SignUp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { e, invite } = await searchParams;
  const q = invite ? "?invite=" + encodeURIComponent(invite) : "";
  return (
    <AuthFrame title="Crear cuenta" intro="Tu CUIL o CUIT identifica tu cuenta; no se puede registrar dos veces el mismo." e={e} errTitle="No se pudo crear la cuenta">
      <form className="f" action={signUp}><input type="hidden" name="invite" value={invite ?? ""} />
        <label>Nombre y apellido<input name="full_name" required minLength={2} maxLength={120} autoComplete="name" /></label>
        <label>CUIL / CUIT<input name="tax_id" required inputMode="numeric" pattern="[0-9\-\s]{11,13}" placeholder="20-12345678-9" title="11 dígitos, con o sin guiones" /></label>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Contraseña<input name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
        <label>Repetir contraseña<input name="password2" type="password" required minLength={8} autoComplete="new-password" /></label>
        <button className="p">Crear cuenta</button>
      </form>
      <p className="mu mt-6 border-t border-line pt-4 text-center text-sm">¿Ya tenés cuenta? <Link href={"/login" + q}>Ingresar</Link></p>
    </AuthFrame>
  );
}
