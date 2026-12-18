// Formatos de proveedor: se reconocen por sus encabezados (sin importar mayúsculas, acentos ni orden).
import { headerSignature } from "./read";
export type ProfileLike = { id: string; name: string; headers: string[] };
/** Perfil cuyo conjunto de encabezados más se parece al del archivo (al menos 75 % en común). */
export function bestProfile<T extends ProfileLike>(headers: string[], profiles: T[]): T | null {
  const sig = new Set(headerSignature(headers));
  let best: T | null = null, score = 0;
  for (const p of profiles) {
    const ph = new Set(p.headers);
    const inter = [...sig].filter((h) => ph.has(h)).length;
    const union = new Set([...sig, ...ph]).size;
    const j = union ? inter / union : 0;
    if (j >= 0.75 && j > score) { best = p; score = j; }
  }
  return best;
}
