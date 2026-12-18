import { Suspense } from "react";
import Link from "next/link";
import Shell, { type Portal } from "./Shell";
import ViewError from "./ViewError";
import Icon, { type IconName } from "./Icons";
import type { Badges, View } from "@/lib/view";
import type { Params } from "@/lib/url";

export type MenuItem = { key: string; label: string; icon: IconName; badge?: number; group?: string };
// Disposición de todas las pantallas: submenús a la izquierda · información en el medio · acciones a la derecha (solo si hay).
// El encabezado y el submenú se muestran enseguida; el contenido de la vista llega apenas está listo
// (mientras tanto se ve un esqueleto de carga, así la pantalla nunca queda congelada).
export default function Workspace({ base, items, active, org, params, badges, view, portal }: {
  base: string; items: MenuItem[]; active: string; org: string; params: Params; badges: Badges; view: Promise<View>; portal?: Portal;
}) {
  const redBadge = badges.requests + badges.incoming + badges.dispatch;
  return (
    <Shell org={org} e={params.e} ok={params.ok} redBadge={redBadge} portal={portal} navBadges={{ "/accounting": badges.accounting ?? 0, "/contador": badges.portal ?? 0 }}>
      <div className="mx-auto grid max-w-[1440px] gap-6 px-5 pb-20 pt-8 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Submenús" className="flex gap-2 overflow-x-auto lg:flex-col lg:self-start lg:overflow-visible lg:sticky lg:top-24">
          {items.map((it) => {
            const on = it.key === active;
            return (
              <div key={it.key} className="contents">
              {it.group && <p className="hidden px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-mute lg:block">{it.group}</p>}
              <Link href={`${base}${base.includes("?") ? "&" : "?"}v=${it.key}`} aria-current={on ? "page" : undefined}
                className={`flex items-center gap-3 whitespace-nowrap rounded-lg px-4 py-3 text-sm no-underline hover:no-underline ${on ? "bg-surface font-medium text-accent" : "text-ink hover:bg-card"}`}>
                <Icon name={it.icon} />
                <span>{it.label}</span>
                {!!it.badge && <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-bold text-white" aria-label={`${it.badge} pendientes`}>{it.badge}</span>}
              </Link>
              </div>
            );
          })}
        </nav>
        <ViewError resetKey={new URLSearchParams(Object.entries(params).filter(([k, v]) => v && k !== "e" && k !== "ok") as [string, string][]).toString()}>
          <Suspense key={active} fallback={<ViewSkeleton label={items.find((i) => i.key === active)?.label} />}>
            <ViewBody view={view} />
          </Suspense>
        </ViewError>
      </div>
    </Shell>
  );
}

async function ViewBody({ view }: { view: Promise<View> }) {
  const { title, intro, main, aside } = await view;
  return (
    <div className={`grid min-w-0 content-start gap-6 ${aside ? "xl:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
      <div className="min-w-0">
        <header className="mb-6">
          <h1>{title}</h1>
          {intro && <p className="mt-2 max-w-2xl text-mute">{intro}</p>}
        </header>
        {main}
      </div>
      {aside && <aside aria-label="Acciones" className="grid content-start gap-4 xl:sticky xl:top-24 xl:self-start">{aside}</aside>}
    </div>
  );
}

/** Esqueleto de carga: la forma de la pantalla (título, filtros, tabla) mientras llegan los datos. */
export function ViewSkeleton({ label }: { label?: string }) {
  return (
    <div className="min-w-0" role="status" aria-live="polite">
      <span className="sr-only">Cargando{label ? ` «${label}»` : ""}…</span>
      <div aria-hidden="true" className="sk-wrap">
        {label ? <h1 className="text-mute">{label}</h1> : <div className="sk h-10 w-64" />}
        <div className="sk mt-3 h-4 w-full max-w-xl" />
        <div className="mt-8 flex gap-3"><div className="sk h-10 flex-1" /><div className="sk h-10 w-28" /></div>
        <div className="mt-4 grid gap-2">{Array.from({ length: 7 }, (_, i) => <div key={i} className="sk h-11" style={{ opacity: 1 - i * 0.11 }} />)}</div>
      </div>
    </div>
  );
}
