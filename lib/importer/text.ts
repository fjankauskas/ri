// Utilidades de texto del importador: claves normalizadas para comparar encabezados, unidades y nombres.
/** "Código de Barras." → "codigo de barras" (sin acentos, minúsculas, sin puntuación de borde, espacios simples). */
export function key(x: unknown): string {
  return String(x ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[_\-./\\:;,|]+/g, " ")
    .replace(/[()[\]{}"'`´º°ª#*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
/** Clave de unidad: como key() pero conserva números ("m3", "cm3") y quita puntos ("c.c." → "cc", "kg." → "kg"). */
export function unitKey(x: unknown): string {
  return String(x ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[³]/g, "3")
    .replace(/\./g, "")
    .replace(/[_\-/\\:;,|()[\]{}"'`´º°ª#*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
/** Texto visible de una celda (números sin notación científica ni ".0"). */
export function cellText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? (Number.isInteger(v) ? BigInt(v).toString() : String(v)) : "";
  if (typeof v === "boolean") return v ? "sí" : "no";
  if (v instanceof Date) return isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  return String(v).trim();
}
export const isBlank = (v: unknown) => cellText(v) === "";
/** Distancia de edición (para sugerir columnas con errores de tipeo). */
export function lev(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/** Número con coma decimal para mostrar reglas ("0,001"). */
export const fmt = (x: number) => x.toLocaleString("es-AR", { maximumFractionDigits: 10 });
