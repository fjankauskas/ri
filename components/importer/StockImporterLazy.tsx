"use client";
import dynamic from "next/dynamic";
// El importador es grande: se descarga solo cuando se abre su pestaña, así el resto de Inventario carga más liviano.
const StockImporterLazy = dynamic(() => import("./StockImporter"), {
  loading: () => (
    <div role="status" className="grid gap-3"><span className="sr-only">Cargando el importador…</span>
      <div aria-hidden="true" className="sk h-24" /><div aria-hidden="true" className="sk h-48" /></div>
  ),
});
export default StockImporterLazy;
