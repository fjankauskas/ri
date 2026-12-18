import Link from "next/link";
// Dirección que no existe.
export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <h1>No encontramos esta página</h1>
      <p className="mt-3 text-mute">Puede que el enlace esté mal escrito o que lo que buscabas ya no exista.</p>
      <p className="mt-6"><Link href="/inventory" className="btn btn-green no-underline">Ir al inventario</Link></p>
    </main>
  );
}
