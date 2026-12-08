import ThemeToggle from "./ThemeToggle";
import Alert from "./Alert";
// Marco de las pantallas sin sesión (ingresar, crear cuenta, recuperar contraseña).
export default function AuthFrame({ title, intro, e, ok, errTitle = "No se pudo completar", children }: { title: string; intro?: React.ReactNode; e?: string; ok?: string; errTitle?: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-md px-5 pb-20 pt-24">
      <div className="fixed right-5 top-5"><ThemeToggle /></div>
      <h1 className="mb-4 text-5xl">{title}</h1>{intro && <p className="mu">{intro}</p>}
      {(e || ok) && <div className="mt-6 grid gap-3">{e && <Alert tone="danger" title={errTitle}>{e}</Alert>}{ok && <Alert tone="success" title="Listo">{ok}</Alert>}</div>}
      <div className="mt-6 rounded-xl border border-line bg-card p-6">{children}</div>
    </main>
  );
}
