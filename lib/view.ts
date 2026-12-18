import type { Params } from "./url";
export type Badges = { alerts: number; requests: number; incoming: number; dispatch: number; accounting?: number; portal?: number };
export type ViewCtx = { sb: any; org: { id: string; display_name: string }; role: string; P: Params };
export type View = { title: string; intro?: string; main: React.ReactNode; aside?: React.ReactNode };
/** Arranca la carga de una vista sin esperarla, para que corra en paralelo con el menú y los avisos.
 *  Si falla, el error se muestra igual cuando la pantalla la espera (pantalla de error amable). */
export function startView(p: Promise<View>): Promise<View> {
  p.catch(() => {});
  return p;
}
