import { redirect } from "next/navigation";
// Se resuelve en cada visita (no como página estática): así la redirección después de ingresar funciona también en producción.
export const dynamic = "force-dynamic";
export default function Home() { redirect("/inventory"); }
