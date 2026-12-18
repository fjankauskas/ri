import Link from "next/link";
import StockImporter from "@/components/importer/StockImporterLazy"; // se descarga solo al abrir esta pestaña
import { Card, Pill, Empty } from "@/components/ui";
import { myPerms } from "@/lib/perms-server";
import { loadImportContext } from "@/lib/importer/context";
import { CANON, describeCanon, MASTER_TABLE, MASTER_AMBIGUOUS_TABLE, DIM_LABEL } from "@/lib/importer/units";
import { FIELDS, BUILTIN_SYNONYMS, targetLabel } from "@/lib/importer/columns";
import { CURRENCIES, NUMFMT_LABEL, type NumFmt } from "@/lib/importer/numbers";
import { saveDictEntry, deleteDictEntry, saveImportSettings, deleteProfile, renameProfile } from "@/app/import-actions";
import { when } from "@/lib/format";
import { mk } from "@/lib/url";
import { fmt } from "@/lib/importer/text";
import type { View, ViewCtx } from "@/lib/view";

const TABS: [string, string][] = [["upload", "Importar archivo"], ["history", "Historial"], ["dict", "Diccionarios"], ["formats", "Formatos de proveedores"]];
const DICTS: [string, string][] = [["unit", "Unidades"], ["column", "Sinónimos de columnas"], ["category", "Categorías"], ["currency", "Monedas"], ["custom_field", "Campos personalizados"], ["settings", "Formatos numéricos y valores por defecto"], ["master", "Diccionario maestro"]];
const ROW_ST: Record<string, [string, "green" | "red" | "gray"]> = { imported: ["Importada", "green"], rejected: ["No importada", "red"], excluded: ["Excluida", "gray"] };

// Inventario › Cargar stock antiguo: importador inteligente (Excel, JSON, CSV), historial con trazabilidad y diccionarios editables.
export default async function ImportView({ sb, org, role, P }: ViewCtx): Promise<View> {
  const perms = await myPerms(sb, org.id, role);
  const canCreate = perms.can("inventory", "create"), canEdit = perms.can("inventory", "edit"), canDelete = perms.can("inventory", "delete");
  const t = TABS.some(([k]) => k === P.t) && (P.t !== "upload" || canCreate) ? P.t! : canCreate ? "upload" : "history";
  const L = (patch: Record<string, string | null>) => mk("/inventory", { v: "import" }, patch);
  const nav = (
    <nav className="mb-6 flex flex-wrap gap-2" aria-label="Secciones del importador">
      {TABS.filter(([k]) => k !== "upload" || canCreate).map(([k, l]) => <Link key={k} href={L({ t: k })} aria-current={t === k ? "page" : undefined} className={`rounded-lg border px-4 py-2 text-sm no-underline hover:no-underline ${t === k ? "border-accent bg-surface text-accent" : "border-line text-ink hover:bg-card"}`}>{l}</Link>)}
    </nav>
  );
  const intro = "Subí el stock que ya tenías en Excel, JSON o CSV, tal como lo tengas: se interpretan las columnas, se normalizan las unidades y se valida todo antes de cargar.";

  if (t === "upload") {
    const c = await loadImportContext(sb, org.id);
    return { title: "Cargar stock antiguo", intro, main: (
      <div>{nav}{!c.ready ? <p role="alert" className="text-bad">{c.problem}</p> :
        <StockImporter dict={c.dict} settings={c.settings} catalog={c.catalog} warehouses={c.warehouses} profiles={c.profiles} suppliers={c.suppliers} canEditDict={canEdit} />}</div>
    ) };
  }

  if (t === "history") {
    if (P.batch) {
      const st = ["imported", "rejected", "excluded"].includes(P.st ?? "") ? P.st! : "all", pg = Math.max(0, Number(P.pg) || 0), size = 100;
      const { data: b } = await sb.from("import_batches").select("id, file_name, file_kind, created_at, total_rows, imported_rows, rejected_rows, excluded_rows, products_created, transaction_id, settings, import_profiles(name)").eq("id", P.batch).maybeSingle();
      let q = sb.from("import_batch_rows").select("id, sheet, line, status, original, normalized, conversions, messages", { count: "exact" }).eq("batch_id", P.batch).order("id").range(pg * size, pg * size + size - 1);
      if (st !== "all") q = q.eq("status", st);
      const { data: rows, count } = await q;
      const R = (rows as any[]) ?? [];
      // la base no conserva el orden de las claves: se muestran en el orden de las columnas del archivo
      const order = new Map<string, string[]>((((b as any)?.settings?.headers ?? []) as { sheet: string; headers: string[] }[]).map((x) => [x.sheet, x.headers]));
      const sorted = (r: any) => { const o = r.original ?? {}, hs = order.get(r.sheet) ?? []; return [...hs.filter((h) => h in o), ...Object.keys(o).filter((k) => !hs.includes(k))].map((k) => [k, o[k]] as [string, unknown]); };
      return { title: "Cargar stock antiguo", intro, main: (
        <div>{nav}
          {!b ? <p className="text-bad">No existe esa importación o tu rol no permite verla.</p> : (<>
            <p className="mb-2"><Link href={L({ t: "history" })}>← Todas las importaciones</Link></p>
            <h2>{(b as any).file_name}</h2>
            <p className="mt-1 text-sm text-mute">{when((b as any).created_at)} · {(b as any).total_rows} filas · {(b as any).imported_rows} importadas · {(b as any).rejected_rows} no importadas (errores, a revisar o duplicadas) · {(b as any).excluded_rows} excluidas · {(b as any).products_created} productos creados{(b as any).import_profiles?.name ? ` · formato «${(b as any).import_profiles.name}»` : ""}</p>
            <div className="my-4 flex flex-wrap gap-2">
              {[["all", "Todas"], ["imported", "Importadas"], ["rejected", "Con errores"], ["excluded", "Excluidas"]].map(([k, l]) => <Link key={k} href={L({ t: "history", batch: P.batch!, st: k === "all" ? null : k })} className={`rounded-lg border px-3 py-1.5 text-sm no-underline ${st === k ? "border-accent text-accent" : "border-line text-ink"}`}>{l}</Link>)}
              <a className="btn btn-gray btn-sm no-underline" href={`/api/stock-import/rejected?batch=${P.batch}`}>Descargar filas a corregir (CSV)</a>
              <a className="btn btn-gray btn-sm no-underline" href={`/api/stock-import/rejected?batch=${P.batch}&all=1`}>Descargar detalle completo (CSV)</a>
            </div>
            <div className="tw"><table>
              <thead><tr><th>Fila</th><th>Estado</th><th>Dato original</th><th>Normalizado</th><th>Regla aplicada</th><th>Mensajes</th></tr></thead>
              <tbody>
                {R.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap text-xs text-mute">{r.sheet}!{r.line}</td>
                    <td><Pill tone={ROW_ST[r.status]?.[1] ?? "gray"}>{ROW_ST[r.status]?.[0] ?? r.status}</Pill></td>
                    <td className="max-w-xs text-xs">{sorted(r).map(([k, v]) => <div key={k}><span className="text-mute">{k}:</span> {String(v)}</div>)}</td>
                    <td className="text-sm">{r.normalized?.producto ?? "—"}<div className="text-xs text-mute">{r.normalized?.sku}{r.normalized?.cantidad != null ? ` · ${fmt(Number(r.normalized.cantidad))} ${r.normalized.unidad ?? ""}` : ""}{r.normalized?.lote ? ` · lote ${r.normalized.lote}` : ""}{r.normalized?.precio_unitario != null ? ` · ${r.normalized.moneda} ${fmt(Number(r.normalized.precio_unitario))}` : ""}</div></td>
                    <td className="text-xs">{((r.conversions ?? []) as any[]).map((c, i) => <div key={i}><b>{c.campo}</b>: {c.original || "(vacío)"} → {String(c.normalizado)} <span className="text-mute">[{c.regla}]</span></div>)}</td>
                    <td className="text-xs">{((r.messages ?? []) as any[]).filter((m) => m.level !== "info" || r.status !== "imported").map((m, i) => <div key={i} className={m.level === "error" ? "text-bad" : ""}>{m.text}</div>)}</td>
                  </tr>
                ))}
                {!R.length && <Empty cols={6}>No hay filas con este filtro.</Empty>}
              </tbody>
            </table></div>
            {(count ?? 0) > size && <div className="mt-3 flex items-center gap-3 text-sm">
              {pg > 0 && <Link href={L({ t: "history", batch: P.batch!, st: st === "all" ? null : st, pg: String(pg - 1) })}>← Anterior</Link>}
              <span>Página {pg + 1} de {Math.ceil((count ?? 0) / size)}</span>
              {(pg + 1) * size < (count ?? 0) && <Link href={L({ t: "history", batch: P.batch!, st: st === "all" ? null : st, pg: String(pg + 1) })}>Siguiente →</Link>}
            </div>}
          </>)}
        </div>
      ) };
    }
    const { data, error } = await sb.from("import_batches").select("id, file_name, created_at, total_rows, imported_rows, rejected_rows, excluded_rows, products_created, import_profiles(name)").order("created_at", { ascending: false }).limit(100);
    const B = (data as any[]) ?? [];
    return { title: "Cargar stock antiguo", intro, main: (
      <div>{nav}
        {error && <p role="alert" className="text-bad">No se pudo leer el historial: {error.message}. ¿Ejecutaste la migración 0016?</p>}
        <div className="tw"><table>
          <thead><tr><th>Fecha</th><th>Archivo</th><th>Formato</th><th className="n">Filas</th><th className="n">Importadas</th><th className="n">No importadas</th><th className="n">Productos nuevos</th><th></th></tr></thead>
          <tbody>
            {B.map((b) => (
              <tr key={b.id}>
                <td className="whitespace-nowrap">{when(b.created_at)}</td><td className="k">{b.file_name}</td><td>{b.import_profiles?.name ?? "—"}</td>
                <td className="n">{b.total_rows}</td><td className="n">{b.imported_rows}</td><td className="n">{b.rejected_rows ? <span className="text-bad">{b.rejected_rows}</span> : 0}</td><td className="n">{b.products_created}</td>
                <td className="n"><Link href={L({ t: "history", batch: b.id })}>Ver detalle</Link></td>
              </tr>
            ))}
            {!B.length && <Empty cols={8}>Todavía no hay importaciones.</Empty>}
          </tbody>
        </table></div>
      </div>
    ) };
  }

  if (t === "formats") {
    const [{ data }, { data: sups }] = await Promise.all([
      sb.from("import_profiles").select("id, name, supplier_id, headers, mapping, unit_choices, number_format, times_used, last_used_at, suppliers(name)").eq("organization_id", org.id).order("name"),
      sb.from("suppliers").select("id, name").eq("organization_id", org.id).eq("is_active", true).order("name"),
    ]);
    const F = (data as any[]) ?? [], S = (sups as any[]) ?? [];
    return { title: "Cargar stock antiguo", intro, main: (
      <div>{nav}
        <p className="mb-4 text-mute">Cada formato recuerda cómo leer los archivos de un proveedor: qué columna es cada dato, qué significan sus unidades y cómo escribe los números. Se reconoce solo cuando el archivo nuevo tiene los mismos encabezados. Para crear uno, importá un archivo con «Recordar este formato» marcado.</p>
        <div className="grid gap-4">
          {F.map((f) => (
            <Card key={f.id} title={f.name} sub={`${f.suppliers?.name ? `Proveedor: ${f.suppliers.name} · ` : ""}usado ${f.times_used} ${f.times_used === 1 ? "vez" : "veces"}${f.last_used_at ? ` · última: ${when(f.last_used_at)}` : ""} · números: ${NUMFMT_LABEL[f.number_format as NumFmt] ?? f.number_format}`}>
              <div className="text-sm"><b>Columnas:</b> {Object.entries(f.mapping ?? {}).map(([h, v]) => `${h} → ${targetLabel(String(v))}`).join(" · ") || "—"}</div>
              {Object.keys(f.unit_choices ?? {}).length > 0 && <div className="mt-1 text-sm"><b>Unidades:</b> {Object.entries(f.unit_choices).map(([u, c]: [string, any]) => `${u || "(sin unidad)"} → ${c.skip ? "no importar" : `${c.factor === 1 ? "" : fmt(c.factor) + " "}${c.unit}`}`).join(" · ")}</div>}
              {(canEdit || canDelete) && <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
                {canEdit && <form action={renameProfile} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={f.id} />
                  <label>Nombre<input name="name" defaultValue={f.name} required maxLength={120} /></label>
                  <label>Proveedor<select name="supplier_id" defaultValue={f.supplier_id ?? ""}><option value="">—</option>{S.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                  <button className="btn-sm">Guardar</button>
                </form>}
                {canDelete && <form action={deleteProfile}><input type="hidden" name="id" value={f.id} /><button className="btn btn-red btn-sm">Eliminar formato</button></form>}
              </div>}
            </Card>
          ))}
          {!F.length && <p className="text-mute">Todavía no hay formatos guardados.</p>}
        </div>
      </div>
    ) };
  }

  // Diccionarios
  const k = DICTS.some(([x]) => x === P.k) ? P.k! : "unit";
  const [{ data: D }, { data: st }] = await Promise.all([
    sb.from("import_dictionary").select("id, kind, alias, value, factor").eq("organization_id", org.id).order("alias"),
    sb.from("import_settings").select("default_currency, number_format, default_lot").eq("organization_id", org.id).maybeSingle(),
  ]);
  const all = (D as any[]) ?? [], list = all.filter((d) => d.kind === k);
  const customs = all.filter((d) => d.kind === "custom_field").map((d) => ({ key: d.alias, label: d.value }));
  const S = (st as any) ?? { default_currency: "ARS", number_format: "auto", default_lot: "INICIAL" };
  const del = (d: any) => canEdit ? <form action={deleteDictEntry}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="kind" value={k} /><button className="btn-sm">Quitar</button></form> : null;
  const head: Record<string, [string, string]> = { unit: ["Recibida", "Equivale a"], column: ["Encabezado del archivo", "Campo de la plataforma"], category: ["Categoría recibida", "Categoría estándar"], currency: ["Texto recibido", "Moneda"], custom_field: ["Clave", "Nombre visible"] };
  const show = (d: any) => k === "unit" ? `${Number(d.factor) === 1 ? "" : fmt(Number(d.factor)) + " "}${describeCanon(d.value)}` : k === "column" ? targetLabel(d.value, customs) : d.value;
  return { title: "Cargar stock antiguo", intro, main: (
    <div>{nav}
      <div className="mb-5 flex flex-wrap gap-2">{DICTS.map(([x, l]) => <Link key={x} href={L({ t: "dict", k: x })} className={`rounded-lg border px-3 py-1.5 text-sm no-underline ${k === x ? "border-accent text-accent" : "border-line text-ink"}`}>{l}</Link>)}</div>
      {!canEdit && k !== "master" && <p className="mb-4 text-sm text-mute">Tu rol puede consultar los diccionarios pero no modificarlos.</p>}
      {k === "settings" ? (
        <form action={saveImportSettings} className="f max-w-xl">
          <label>Formato de los números<select name="number_format" defaultValue={S.number_format} disabled={!canEdit}>{(Object.keys(NUMFMT_LABEL) as NumFmt[]).map((x) => <option key={x} value={x}>{NUMFMT_LABEL[x]}</option>)}</select>
            <span className="text-xs font-normal text-mute">«Automático» lo deduce de cada archivo y, si no puede (por ejemplo «1.500» solo), pregunta antes de importar.</span></label>
          <label>Moneda por defecto (también es el significado de «$»)<select name="default_currency" defaultValue={S.default_currency} disabled={!canEdit}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>Lote para las filas sin lote<input name="default_lot" defaultValue={S.default_lot} maxLength={60} required disabled={!canEdit} /></label>
          {canEdit && <button className="btn btn-green justify-self-start">Guardar</button>}
        </form>
      ) : k === "master" ? (
        <div className="grid gap-6">
          <p className="text-mute">Equivalencias incorporadas. Las de tu empresa (pestaña Unidades) tienen prioridad, por ejemplo para definir que «K» es kg. Los productos nuevos se crean en la unidad estándar de cada magnitud.</p>
          <div className="tw"><table>
            <thead><tr><th>Unidad</th><th>Magnitud</th><th className="n">Conversión</th><th>Se escribe como</th></tr></thead>
            <tbody>{CANON.map((c) => <tr key={c.code}><td className="k">{describeCanon(c.code)}</td><td>{DIM_LABEL[c.dim]}</td><td className="n">{c.dim === "caja" || c.dim === "pack" || c.dim === "bolsa" ? "sin conversión" : `1 ${c.code} = ${fmt(c.toBase)} ${({ mass: "kg", volume: "l", length: "m", count: "u" } as Record<string, string>)[c.dim]}`}</td><td className="text-sm text-mute">{MASTER_TABLE().filter((m) => m.code === c.code).map((m) => m.alias).join(", ")}</td></tr>)}</tbody>
          </table></div>
          <div><h3>Abreviaturas ambiguas (siempre se pide confirmación)</h3>
            <ul className="mt-2 grid gap-1 text-sm">{MASTER_AMBIGUOUS_TABLE().map((a) => <li key={a.alias}><b>{a.alias}</b>: {a.why} ({a.candidates.map(describeCanon).join(" o ")})</li>)}</ul></div>
          <div><h3>Sinónimos de columnas incorporados</h3>
            <p className="mt-2 text-sm text-mute">{FIELDS.map(([f, l]) => `${l}: ${BUILTIN_SYNONYMS().filter((s) => s.field === f).map((s) => s.alias).join(", ")}`).join(" · ")}</p></div>
        </div>
      ) : (
        <div className="grid gap-6">
          {canEdit && (
            <form action={saveDictEntry} className="grid items-end gap-3 rounded-xl border border-line p-4 sm:grid-cols-[1fr_auto_1fr_auto]">
              <input type="hidden" name="kind" value={k} />
              <label>{k === "custom_field" ? "Nombre del campo" : head[k][0]}<input name="alias" required maxLength={120} placeholder={({ unit: "Kil", column: "Cant. disp.", category: "Almacén", currency: "verdes", custom_field: "Color" } as Record<string, string>)[k]} /></label>
              {k === "unit" ? <label>Cantidad<input name="factor" defaultValue="1" inputMode="decimal" className="w-24" /></label> : <span className="hidden sm:block" />}
              {k === "unit" ? <label>{head[k][1]}<select name="value" required defaultValue="kg">{(Object.keys(DIM_LABEL) as (keyof typeof DIM_LABEL)[]).map((d) => <optgroup key={d} label={DIM_LABEL[d]}>{CANON.filter((c) => c.dim === d).map((c) => <option key={c.code} value={c.code}>{describeCanon(c.code)}</option>)}</optgroup>)}</select></label>
                : k === "column" ? <label>{head[k][1]}<select name="value" required>{FIELDS.map(([f, l]) => <option key={f} value={f}>{l}</option>)}{customs.map((c) => <option key={c.key} value={`custom:${c.key}`}>{c.label} (personalizado)</option>)}</select></label>
                : k === "currency" ? <label>{head[k][1]}<select name="value" required>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
                : k === "custom_field" ? <label>Descripción visible (opcional)<input name="value" maxLength={120} /></label>
                : <label>{head[k][1]}<input name="value" required maxLength={120} placeholder="Alimentos" /></label>}
              <button className="btn btn-green">Agregar</button>
              {k === "unit" && <p className="text-xs text-mute sm:col-span-4">Ejemplos: «K» = 1 kg · «Unid» = 1 u · «Bolsa25» = 25 kg · «Bidón 5» = 5 l. Si ya existe, se reemplaza.</p>}
              {k === "column" && <p className="text-xs text-mute sm:col-span-4">El encabezado se compara sin mayúsculas ni acentos. Tiene prioridad sobre los sinónimos incorporados.</p>}
            </form>
          )}
          <div className="tw"><table>
            <thead><tr><th>{head[k][0]}</th><th>{head[k][1]}</th><th></th></tr></thead>
            <tbody>
              {list.map((d) => <tr key={d.id}><td className="k">{d.alias}</td><td>{show(d)}</td><td className="n">{del(d)}</td></tr>)}
              {!list.length && <Empty cols={3}>Sin equivalencias propias todavía.{k === "column" ? ` También se reconocen solos los sinónimos incorporados (ver «Diccionario maestro»).` : ""}</Empty>}
            </tbody>
          </table></div>
        </div>
      )}
    </div>
  ) };
}
