import Link from "next/link";
import { signOut } from "@/app/actions";
import { SiteNav } from "./SiteNav";
import ThemeToggle from "./ThemeToggle";
import Alert from "./Alert";
import { RenderedSignal } from "./NavProgress";
export type SP = Promise<Record<string, string | undefined>>;
// Encabezado fijo + avisos de resultado (e = error, ok = éxito). El contenido de cada pantalla lo arma Workspace.
export type Portal = { home: string; title: string; nav: readonly (readonly [string, string])[] };
export default function Shell({ org, e, ok, redBadge, children, portal, navBadges }: { org: string; e?: string; ok?: string; redBadge: number; children: React.ReactNode; portal?: Portal; navBadges?: Record<string, number> }) {
  const stamp = `${Date.now()}-${Math.random()}`; // cambia en cada respuesta del servidor
  return (
    <>
      <RenderedSignal stamp={stamp} />
      {/* En celulares el encabezado no queda fijo: así no tapa media pantalla al hacer scroll. */}
      <header className="relative top-0 z-40 border-b border-line bg-bg/95 backdrop-blur sm:sticky">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-10 gap-y-3 px-5 py-4">
          <Link href={portal?.home ?? "/inventory"} className="flex items-center gap-3 text-lg font-light tracking-wide text-ink no-underline hover:no-underline">
            <span aria-hidden="true" className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-accent"><span className="h-2 w-2 rounded-sm bg-accent" /></span>
            {portal?.title ?? "Red de Inventario"}
          </Link>
          <SiteNav redBadge={redBadge} items={portal?.nav} badges={navBadges} />
          <div className="ml-auto flex items-center gap-4">
            <span className="hidden text-sm text-mute sm:inline">{org}</span>
            <Link href="/account" className="text-sm">Mi cuenta</Link>
            <ThemeToggle />
            <form action={signOut}><button>Salir</button></form>
          </div>
        </div>
      </header>
      <main>
        {(e || ok) && (
          <div className="mx-auto max-w-[1440px] px-5 pt-6">
            {e && <Alert key={`e-${stamp}`} tone="danger" title="No se pudo completar la acción">{e}</Alert>}
            {ok && <Alert key={`ok-${stamp}`} tone="success" title="Listo" autoHideMs={8000}>{ok}</Alert>}
          </div>
        )}
        {children}
      </main>
    </>
  );
}
