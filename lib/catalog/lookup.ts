import { lookupGtin as gs1Lookup } from "@/lib/gs1ar/service";
import { lookupOff } from "@/lib/off/service";
import { lookupCatalogWith, type CatalogLookup, type CatalogOpts } from "./core";
/** Búsqueda de un GTIN para una empresa: GS1 Argentina primero y, ante cualquier problema, el catálogo de Open Food Facts. */
export const lookupCatalog = (orgId: string, input: string, opts: CatalogOpts = {}): Promise<CatalogLookup> =>
  lookupCatalogWith({ gs1: (g, o) => gs1Lookup(orgId, g, o), off: (g, o) => lookupOff(g, o) }, orgId, input, opts);
export type { CatalogLookup };
