"use client";
import { Component, startTransition } from "react";
import { useRouter } from "next/navigation";

// v17 · Si una pantalla falla (por ejemplo, Supabase no respondió), se muestra un aviso con «Reintentar»
// dentro del área de contenido: el encabezado y el menú siguen funcionando.
type Props = { resetKey: string; children: React.ReactNode };
type State = { error: (Error & { digest?: string }) | null; key: string };

const isNextSignal = (e: any) => typeof e?.digest === "string" && /^NEXT_(REDIRECT|HTTP_ERROR_FALLBACK|NOT_FOUND)/.test(e.digest);

class Boundary extends Component<Props & { retry: () => void }, State> {
  state: State = { error: null, key: this.props.resetKey };
  static getDerivedStateFromError(error: Error) { return { error }; }
  static getDerivedStateFromProps(p: Props, s: State): Partial<State> | null { return p.resetKey !== s.key ? { error: null, key: p.resetKey } : null; }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (isNextSignal(error)) throw error; // redirecciones y «no encontrado» las maneja Next
    return <ErrorPanel digest={error.digest} onRetry={() => { this.props.retry(); this.setState({ error: null }); }} />;
  }
}

export function ErrorPanel({ digest, onRetry }: { digest?: string; onRetry: () => void }) {
  return (
    <div role="alert" className="min-w-0 rounded-xl border border-red-300 bg-red-50 p-6 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
      <h2 className="text-lg">No se pudo cargar esta pantalla</h2>
      <p className="mt-2 text-sm">Puede ser un problema de conexión con la base de datos. Tus datos no se modificaron. Probá de nuevo en unos segundos.</p>
      {digest && <p className="mt-2 text-xs opacity-70">Código para soporte: {digest}</p>}
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className="btn btn-green" onClick={onRetry}>Reintentar</button>
        <a href="/inventory" className="btn btn-gray no-underline">Ir al inicio</a>
      </div>
    </div>
  );
}

export default function ViewError({ resetKey, children }: Props) {
  const router = useRouter();
  return <Boundary resetKey={resetKey} retry={() => startTransition(() => router.refresh())}>{children}</Boundary>;
}
