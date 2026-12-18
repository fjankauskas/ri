"use client";
import { useCallback, useEffect, useRef } from "react";
import Form from "next/form";
import type { Params } from "@/lib/url";

const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Buscador. Mientras escribís, filtra al instante las filas de la tabla de abajo (sin esperar al servidor);
 *  con Enter o «Buscar» hace la búsqueda completa como siempre. `keep` son los parámetros que se conservan al buscar. */
export default function SearchBar({ action, keep, q, placeholder }: { action: string; keep: Params; q?: string; placeholder: string }) {
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const table = useCallback((): HTMLTableElement | null => {
    const f = form.current;
    if (!f) return null;
    for (let el: HTMLElement | null = f.parentElement; el; el = el.parentElement) {
      const t = Array.from(el.querySelectorAll("table")).find((x) => f.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (t) return t;
      if (el.tagName === "MAIN") break;
    }
    return null;
  }, []);

  const apply = useCallback(() => {
    const t = table();
    if (!t) return;
    const terms = norm(input.current?.value ?? "").split(/\s+/).filter(Boolean);
    for (const tr of Array.from(t.tBodies).flatMap((b) => Array.from(b.rows))) {
      const isEmptyRow = tr.cells.length === 1 && tr.cells[0].colSpan > 1; // fila «no hay datos»
      const hide = !isEmptyRow && terms.length > 0 && !terms.every((w) => norm(tr.textContent ?? "").includes(w));
      if (hide) tr.setAttribute("data-filtered", ""); else tr.removeAttribute("data-filtered");
    }
  }, [table]);

  // Si la tabla cambia (llegaron datos nuevos del servidor), se vuelve a aplicar el filtro escrito.
  useEffect(() => {
    apply();
    const t = table();
    if (!t) return;
    const mo = new MutationObserver(() => apply());
    mo.observe(t, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [apply, table, q]);

  return (
    <Form ref={form} action={action} prefetch={false} className="flex min-w-[min(100%,18rem)] flex-1 gap-2" role="search">
      {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <input key={q ?? ""} ref={input} name="q" type="search" defaultValue={q} placeholder={placeholder} aria-label="Buscar" autoComplete="off" onInput={apply} />
      <button className="btn btn-green shrink-0">Buscar</button>
    </Form>
  );
}
