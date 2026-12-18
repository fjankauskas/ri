"use client";
import { useActionState, useState } from "react";
import { createEcoCode } from "@/app/ecosystem-actions";
/** Código de un solo uso para conectar otra app. */
export default function EcoCode({ again }: { again: boolean }) {
  const [st, act, busy] = useActionState(createEcoCode, {}), [copied, setCopied] = useState(false);
  return (
    <form action={act} className="grid gap-3">
      {st.code ? (
        <>
          <label className="text-sm">Código para conectar<input readOnly value={st.code} className="mt-1 font-mono" onFocus={(e) => e.currentTarget.select()} /></label>
          <button type="button" className="btn btn-gray" onClick={async () => { try { await navigator.clipboard.writeText(st.code!); setCopied(true); } catch { setCopied(false); } }}>{copied ? "Copiado" : "Copiar"}</button>
          <p className="text-sm text-mute">Pegalo en la App Hospital, en Ecosistema. Sirve una sola vez y vence a las {new Date(st.until!).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false })}.</p>
        </>
      ) : <button className="btn btn-green" disabled={busy}>{busy ? "Generando…" : again ? "Conectar de nuevo" : "Conectar con la App Hospital"}</button>}
      {st.error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{st.error}</p>}
    </form>
  );
}
