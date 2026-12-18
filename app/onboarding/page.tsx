import { createOrg } from "../actions";
import ThemeToggle from "@/components/ThemeToggle";
import Alert from "@/components/Alert";
export default async function Onboarding({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { e, invite } = await searchParams;
  return (
    <main className="mx-auto max-w-md px-5 pb-20 pt-24">
      <div className="fixed right-5 top-5 flex items-center gap-4"><a href="/account">Mi cuenta</a><ThemeToggle /></div>
      <h1 className="mb-4 text-5xl">Creá tu empresa</h1><p className="mu">El CUIT permite que otras empresas te encuentren para conectarse con vos. Se crea un depósito principal.</p>
      <div className="mt-6 grid gap-3">{e && <Alert tone="danger" title="No se pudo crear la empresa">{e}</Alert>}</div>
      <div className="mt-6 rounded-xl border border-line bg-card p-6"><form className="f" action={createOrg}><input type="hidden" name="invite" value={invite ?? ""} />
        <label>Nombre de la empresa<input name="name" required /></label>
        <label>CUIT (sin guiones)<input name="tax_id" inputMode="numeric" /></label>
        <button className="p">Crear empresa</button>
      </form></div>
      <p className="mt-6 text-sm mu">¿Sos contador y no tenés empresa propia? <a href="/contador?v=profile">Entrá al portal contable</a>: las empresas te invitan con tu email.</p>
    </main>
  );
}
