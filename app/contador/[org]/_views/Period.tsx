import Form from "next/form";
// Filtro de período (desde / hasta) para las vistas del contador, más un botón para descargar el CSV.
export default function Period({ base, v, from, to, csv }: { base: string; v: string; from: string; to: string; csv?: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <Form action={base} className="flex flex-wrap items-end gap-3"><input type="hidden" name="v" value={v} />
        <label>Desde<input type="date" name="from" defaultValue={from} className="w-44!" /></label>
        <label>Hasta<input type="date" name="to" defaultValue={to} className="w-44!" /></label>
        <button className="btn btn-gray">Ver</button>
      </Form>
      {csv && <a href={csv} className="btn btn-teal no-underline">Descargar CSV</a>}
    </div>
  );
}
