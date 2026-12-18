"use client";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// v17 · Respuesta inmediata a cada clic:
//  - una barra fina arriba de todo mientras carga la pantalla siguiente;
//  - el botón que envió un formulario muestra un círculo girando y se desactiva hasta que llega la respuesta
//    (así no se guarda dos veces lo mismo por un doble clic).
// No cambia qué hace ningún enlace ni formulario: solo los observa.
const DONE_EVENT = "ri:rendered";
const MAX_MS = 20000; // por las dudas: si algo no avisa que terminó, todo vuelve a la normalidad solo
const SHOW_AFTER_MS = 120; // si carga más rápido que esto, no se muestra nada (evita parpadeos)

function skipForm(form: HTMLFormElement): boolean {
  if (form.hasAttribute("data-no-progress")) return true;
  const target = form.getAttribute("target");
  if (target && target !== "_self") return true; // se abre en otra pestaña (impresión)
  const action = form.getAttribute("action") ?? "";
  if (action.startsWith("/api/")) return true; // descargas: no cambian de pantalla
  return false;
}

export default function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const bar = useRef<HTMLDivElement>(null);
  const timers = useRef<{ show?: number; max?: number }>({});
  const busy = useRef<Map<HTMLButtonElement | HTMLInputElement, boolean>>(new Map());
  const sending = useRef<Set<HTMLFormElement>>(new Set());

  useEffect(() => {
    const el = bar.current;
    const clear = () => { window.clearTimeout(timers.current.show); window.clearTimeout(timers.current.max); timers.current = {}; };
    const done = () => {
      clear();
      if (el && el.dataset.state === "loading") { el.dataset.state = "done"; }
      busy.current.forEach((wasDisabled, btn) => { btn.removeAttribute("aria-busy"); btn.disabled = wasDisabled; });
      busy.current.clear();
      sending.current.clear();
    };
    const start = () => {
      clear();
      timers.current.show = window.setTimeout(() => { if (el) { el.dataset.state = "idle"; void el.offsetWidth; el.dataset.state = "loading"; } }, SHOW_AFTER_MS);
      timers.current.max = window.setTimeout(done, MAX_MS);
    };
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || a.hasAttribute("download")) return;
      const target = a.getAttribute("target");
      if (target && target !== "_self") return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === location.pathname && url.search === location.search) return; // mismo lugar o solo un #ancla
      start();
    };
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement | null;
      if (!form || skipForm(form)) return;
      const btn = e.submitter as HTMLButtonElement | HTMLInputElement | null;
      // Formularios que guardan datos (POST): si ya se están enviando, el segundo envío se descarta (doble clic).
      const isJs = (v: string | null | undefined) => !!v && v.trim().toLowerCase().startsWith("javascript:");
      const saves = form.method === "post" || (btn as HTMLButtonElement | null)?.formMethod === "post" // formulario con acción del servidor
        || isJs(form.getAttribute("action")) || isJs(btn?.getAttribute("formaction")) || !!form.querySelector('input[name^="$ACTION_"]');
      if (saves) {
        if (sending.current.has(form)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
        sending.current.add(form);
      }
      start();
      if (!btn) return;
      // Se desactiva recién después de que el formulario tomó sus datos (no cambia lo que se envía).
      window.setTimeout(() => {
        if (!btn.isConnected || busy.current.has(btn)) return;
        busy.current.set(btn, btn.disabled);
        btn.setAttribute("aria-busy", "true");
        btn.disabled = true;
      }, 0);
    };
    const onShow = () => done();
    document.addEventListener("click", onClick, true);
    window.addEventListener("submit", onSubmit, true);
    window.addEventListener(DONE_EVENT, done);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("submit", onSubmit, true);
      window.removeEventListener(DONE_EVENT, done);
      window.removeEventListener("pageshow", onShow);
      clear();
    };
  }, []);

  // Cambió la dirección: la pantalla nueva ya está.
  useEffect(() => { window.dispatchEvent(new Event(DONE_EVENT)); }, [pathname, search]);

  return <div ref={bar} className="navbar" data-state="idle" aria-hidden="true" />;
}

/** Va dentro de cada pantalla: avisa que el servidor terminó de responder (aunque la dirección no haya cambiado,
 *  por ejemplo al guardar dos veces seguidas el mismo formulario). */
export function RenderedSignal({ stamp }: { stamp: string }) {
  useEffect(() => { window.dispatchEvent(new Event(DONE_EVENT)); }, [stamp]);
  return null;
}
