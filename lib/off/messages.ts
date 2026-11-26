import type { OffResult } from "./lookup";
/** Texto claro para cada resultado de la consulta (null si hay un producto para mostrar). `scope` nombra lo que se consultó. */
export type Scope = { label: string; plural?: boolean };
export const AUTO_SCOPE: Scope = { label: "Los catálogos abiertos (Open Food Facts y afines)", plural: true };
export function offStatusText(r: OffResult, scope: Scope = AUTO_SCOPE): string | null {
  switch (r.status) {
    case "local": case "found": return null;
    case "miss": return "Todavía no está en el catálogo local.";
    case "not_found": return `${scope.label} ${scope.plural ? "no tienen" : "no tiene"} este producto.`;
    case "rate_limited": return "Se alcanzó el límite de consultas a los catálogos abiertos. Probá de nuevo en un momento.";
    case "unavailable": return `${r.message} Tu catálogo y el resto de la app siguen funcionando.`;
    case "invalid_response": return `${r.message} No se pudo confirmar si el producto existe.`;
    case "invalid_gtin": return r.message;
    case "disabled": return r.message;
    case "pending": return "Otra consulta del mismo código está en curso. Recargá en unos segundos.";
  }
}
