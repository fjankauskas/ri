"use client";
import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { ErrorPanel } from "@/components/ViewError";
// Pantalla de error general (si falla algo fuera del área de contenido).
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <ErrorPanel digest={error.digest} onRetry={() => startTransition(() => { router.refresh(); reset(); })} />
    </main>
  );
}
