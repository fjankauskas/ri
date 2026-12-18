import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { getBadges } from "@/lib/badges";
import Shell, { type SP } from "@/components/Shell";
import Alert from "@/components/Alert";
import ThemeToggle from "@/components/ThemeToggle";
import { updateProfile, changeEmail, changePassword } from "@/app/account-actions";
import { signOut } from "@/app/actions";

const fmtCuit = (t?: string | null) => (t && t.length === 11 ? `${t.slice(0, 2)}-${t.slice(2, 10)}-${t.slice(10)}` : t ?? "");

// Mi cuenta: datos personales (nombre, CUIL/CUIT, teléfono), email y contraseña.
export default async function AccountPage({ searchParams }: { searchParams: SP }) {
  const { e, ok } = await searchParams;
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect("/login");
  const [{ data: profile }, { data: m }, { data: isAdmin }] = await Promise.all([
    sb.from("user_profiles").select("full_name, tax_id, phone").eq("user_id", user.id).maybeSingle(),
    sb.from("memberships").select("organizations(display_name)").limit(1).maybeSingle(),
    sb.rpc("am_platform_admin"), // sin la migración 0020 da error y queda en null
  ]);
  const org = (m as any)?.organizations?.display_name as string | undefined;
  const pendingEmail = (user as any).new_email as string | undefined;

  const card = "rounded-xl border border-line bg-card p-6";
  const body = (
    <div className="mx-auto grid max-w-3xl gap-6 px-5 py-10">
      <div><h1 className="mb-2 text-4xl">Mi cuenta</h1><p className="mu">{user.email}{org ? ` · ${org}` : ""}</p></div>
      {!profile?.tax_id && <Alert tone="warning" title="Falta tu CUIL/CUIT">Completalo abajo: identifica tu cuenta.</Alert>}

      <section className={card}>
        <h2 className="mb-4 text-xl">Datos personales</h2>
        <form className="fgrid" action={updateProfile}>
          <label className="full">Nombre y apellido<input name="full_name" required minLength={2} maxLength={120} defaultValue={profile?.full_name ?? ""} autoComplete="name" /></label>
          <label>CUIL / CUIT<input name="tax_id" required inputMode="numeric" pattern="[0-9\-\s]{11,13}" title="11 dígitos, con o sin guiones" defaultValue={fmtCuit(profile?.tax_id)} /></label>
          <label>Teléfono <span className="mu">(opcional)</span><input name="phone" type="tel" maxLength={40} defaultValue={profile?.phone ?? ""} autoComplete="tel" /></label>
          <div className="full"><button className="p">Guardar datos</button></div>
        </form>
      </section>

      <section className={card}>
        <h2 className="mb-1 text-xl">Email</h2>
        <p className="mu mb-4 text-sm">Te mandamos un link de confirmación; el cambio se aplica cuando lo abrís.{pendingEmail ? ` Cambio pendiente a ${pendingEmail}.` : ""}</p>
        <form className="f" action={changeEmail}>
          <label>Email nuevo<input name="email" type="email" required autoComplete="email" /></label>
          <div><button>Cambiar email</button></div>
        </form>
      </section>

      <section className={card}>
        <h2 className="mb-1 text-xl">Contraseña</h2>
        <p className="mu mb-4 text-sm">¿No te acordás de la actual? <Link href="/login/forgot">Recuperala por email</Link>.</p>
        <form className="fgrid" action={changePassword}>
          <label className="full">Contraseña actual<input name="current" type="password" required autoComplete="current-password" /></label>
          <label>Contraseña nueva<input name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
          <label>Repetir contraseña nueva<input name="password2" type="password" required minLength={8} autoComplete="new-password" /></label>
          <div className="full"><button>Cambiar contraseña</button></div>
        </form>
      </section>

      <section className={card}>
        <h2 className="mb-1 text-xl">Portal contable</h2>
        <p className="mu mb-4 text-sm">Si sos contador, desde ahí trabajás con todas las empresas que te autoricen, con esta misma cuenta.</p>
        <div className="flex flex-wrap gap-2">
          <Link href="/contador" className="btn btn-gray no-underline">Ir al portal contable</Link>
          <Link href="/contador?v=plan" className="btn btn-gray no-underline">Mi plan de contador</Link>
          {org && <Link href="/accounting?v=plan" className="btn btn-gray no-underline">Plan de la empresa</Link>}
        </div>
      </section>
      {isAdmin === true && (
        <section className={card}>
          <h2 className="mb-1 text-xl">Administración de la plataforma</h2>
          <p className="mu mb-4 text-sm">Métricas, planes y precios, suscripciones, comisiones y ajustes de cobro.</p>
          <Link href="/admin" className="btn btn-gray no-underline">Abrir administración</Link>
        </section>
      )}
    </div>
  );

  if (org) {
    const b = await getBadges(sb);
    return <Shell org={org} e={e} ok={ok} redBadge={b.requests + b.incoming + b.dispatch}>{body}</Shell>;
  }
  // Sin empresa todavía: misma pantalla sin el menú principal.
  return (
    <>
      <div className="fixed right-5 top-5 flex items-center gap-4"><Link href="/onboarding">Crear empresa</Link><Link href="/contador">Portal contable</Link><ThemeToggle /><form action={signOut}><button>Salir</button></form></div>
      {(e || ok) && <div className="mx-auto max-w-3xl px-5 pt-20">{e && <Alert tone="danger" title="No se pudo completar la acción">{e}</Alert>}{ok && <Alert tone="success" title="Listo">{ok}</Alert>}</div>}
      {body}
    </>
  );
}
