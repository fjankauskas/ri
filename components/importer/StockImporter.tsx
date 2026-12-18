"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Pill, type PillTone } from "@/components/ui";
import { readFile, prepareSheet, MAX_FILE_MB, MAX_ROWS, type RawSheet, type FileKind } from "@/lib/importer/read";
import { autoMapSheets, FIELDS, FIELD_LABEL, targetLabel, type Match, type Target, type StdField } from "@/lib/importer/columns";
import { analyze, importable, STATUS_LABEL, type Dictionary, type CatalogProduct, type Warehouse, type Options, type RowResult, type RowStatus } from "@/lib/importer/engine";
import { CANON, CANON_BY, DIM_LABEL, describeCanon, type UnitChoice } from "@/lib/importer/units";
import { NUMFMT_LABEL, CURRENCIES, type NumFmt } from "@/lib/importer/numbers";
import { bestProfile } from "@/lib/importer/profiles";
import { sheetsToWire } from "@/lib/importer/wire";
import { problemsCsv } from "@/lib/importer/csvout";
import { cellText, key, fmt } from "@/lib/importer/text";
import type { ImportSettings, Profile } from "@/lib/importer/context";
import { saveDictEntries, type DictEntry } from "@/app/import-actions";

type Props = { dict: Dictionary; settings: ImportSettings; catalog: CatalogProduct[]; warehouses: Warehouse[]; profiles: Profile[]; suppliers: { id: string; name: string }[]; canEditDict: boolean };
type Loaded = { name: string; kind: FileKind; raw: RawSheet[] };
const STEPS = ["Subir archivo", "Interpretar columnas", "Normalizar unidades", "Validar e importar"];
const TONE: Record<RowStatus, PillTone> = { ok: "green", warning: "amber", review: "blue", duplicate: "blue", error: "red", excluded: "gray" };
const CONF: Record<Match["confidence"], [string, PillTone]> = { empresa: ["diccionario de la empresa", "green"], proveedor: ["formato del proveedor", "green"], exacto: ["reconocida", "green"], aproximado: ["sugerida: revisala", "amber"], ninguna: ["sin reconocer", "gray"] };
const EDITABLE: StdField[] = ["name", "sku", "barcode", "qty", "unit", "price", "currency", "lot", "expires", "location", "category"];
const PAGE = 50;

export default function StockImporter(p: Props) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [file, setFile] = useState<Loaded | null>(null);
  const [reading, setReading] = useState(false), [readError, setReadError] = useState("");
  const [sheetOn, setSheetOn] = useState<Record<string, boolean>>({});
  const [headerAt, setHeaderAt] = useState<Record<string, number>>({});
  const [mapping, setMapping] = useState<Record<string, Target>>({});
  const [match, setMatch] = useState<Record<string, Match>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [localCustom, setLocalCustom] = useState<{ key: string; label: string }[]>([]);
  const [profileId, setProfileId] = useState("");
  const [unitChoices, setUnitChoices] = useState<Record<string, UnitChoice>>({});
  const [numberFormat, setNumberFormat] = useState<NumFmt>(p.settings.numberFormat);
  const [warehouseId, setWarehouseId] = useState(p.warehouses[0]?.id ?? "");
  const [lot, setLot] = useState(p.settings.defaultLot);
  const [currency, setCurrency] = useState(p.settings.defaultCurrency);
  const [createMissing, setCreateMissing] = useState(true), [updatePrices, setUpdatePrices] = useState(false);
  const [edits, setEdits] = useState<Options["edits"]>({});
  const [excluded, setExcluded] = useState<string[]>([]), [included, setIncluded] = useState<string[]>([]);
  const [saveProfile, setSaveProfile] = useState(true), [profileName, setProfileName] = useState(""), [supplierId, setSupplierId] = useState("");
  const [filter, setFilter] = useState<RowStatus | "all" | "todo">("all"), [page, setPage] = useState(0);
  const [editing, setEditing] = useState(""), [detail, setDetail] = useState("");
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [importError, setImportError] = useState("");
  const [result, setResult] = useState<{ batch_id: string; imported: number; rejected: number; excluded: number; products_created: number; note: string } | null>(null);
  const [dictMsg, setDictMsg] = useState(""), [saving, startSaving] = useTransition();
  const [saveUnit, setSaveUnit] = useState<Record<string, boolean>>({});

  const custom = useMemo(() => [...p.dict.customFields, ...localCustom.filter((c) => !p.dict.customFields.some((d) => d.key === c.key))], [p.dict.customFields, localCustom]);
  const dict = useMemo(() => ({ ...p.dict, customFields: custom }), [p.dict, custom]);
  const prepared = useMemo(() => (file ? file.raw.map((r) => prepareSheet(r, p.dict.columns, headerAt[r.name])) : []), [file, headerAt, p.dict.columns]);
  const sheets = useMemo(() => prepared.filter((s) => sheetOn[s.name] && s.headers.length), [prepared, sheetOn]);
  const headers = useMemo(() => [...new Set(sheets.flatMap((s) => s.headers))], [sheets]);
  const options: Options = { mapping, unitChoices, numberFormat, warehouseId, lot, currency, createMissing, updatePrices, edits, excluded, included };
  const a = useMemo(() => (sheets.length ? analyze(sheets, dict, p.catalog, p.warehouses, options) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheets, dict, p.catalog, p.warehouses, mapping, unitChoices, numberFormat, warehouseId, lot, currency, createMissing, updatePrices, edits, excluded, included]);

  // ---------- paso 1: archivo ----------
  function applyMapping(hs: string[][], prof: Profile | null) {
    const m = autoMapSheets(hs, p.dict.columns, prof?.mapping);
    setMatch(m); setMapping(Object.fromEntries(Object.entries(m).map(([h, x]) => [h, x.target]))); setTouched({});
    setProfileId(prof?.id ?? "");
    if (prof) {
      setUnitChoices(prof.unit_choices ?? {}); setNumberFormat(prof.number_format ?? p.settings.numberFormat);
      if (prof.default_lot) setLot(prof.default_lot);
      if (prof.default_currency) setCurrency(prof.default_currency);
      if (prof.warehouse_id && p.warehouses.some((w) => w.id === prof.warehouse_id)) setWarehouseId(prof.warehouse_id);
      setProfileName(prof.name); setSupplierId(prof.supplier_id ?? "");
    } else { setUnitChoices({}); setNumberFormat(p.settings.numberFormat); }
  }
  async function onFile(f: File | undefined) {
    setReadError(""); setResult(null); setImportError("");
    if (!f) return;
    if (f.size > MAX_FILE_MB * 1024 * 1024) return setReadError(`El archivo pesa más de ${MAX_FILE_MB} MB. Dividilo en partes.`);
    setReading(true);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const { kind, sheets: raw } = await readFile(f.name, bytes);
      const prep = raw.map((r) => prepareSheet(r, p.dict.columns));
      const on: Record<string, boolean> = {}; prep.forEach((s) => (on[s.name] = s.rows.length > 0 && s.headers.length > 0 && !s.hidden));
      if (!Object.values(on).some(Boolean)) prep.forEach((s) => (on[s.name] = s.rows.length > 0 && s.headers.length > 0));
      const hs = prep.filter((s) => on[s.name]).map((s) => s.headers);
      setFile({ name: f.name, kind, raw }); setSheetOn(on); setHeaderAt({});
      setEdits({}); setExcluded([]); setIncluded([]); setFilter("all"); setPage(0); setEditing(""); setDetail(""); setLocalCustom([]); setSaveUnit({});
      setProfileName(f.name.replace(/\.[^.]+$/, "")); setSupplierId("");
      applyMapping(hs, bestProfile(hs.flat(), p.profiles));
    } catch (e: any) { setFile(null); setReadError(e?.message ?? "No se pudo leer el archivo"); }
    setReading(false);
  }
  const reMap = (nextOn: Record<string, boolean>, nextHeaderAt = headerAt) => {
    const hs = file!.raw.map((r) => prepareSheet(r, p.dict.columns, nextHeaderAt[r.name])).filter((s) => nextOn[s.name] && s.headers.length).map((s) => s.headers);
    const prof = p.profiles.find((x) => x.id === profileId) ?? null;
    const m = autoMapSheets(hs, p.dict.columns, prof?.mapping);
    // conserva lo que el usuario ya corrigió a mano
    for (const h of hs.flat()) if (touched[h] && h in mapping) m[h] = { target: mapping[h], confidence: "empresa", score: 999 };
    setMatch(m); setMapping(Object.fromEntries(Object.entries(m).map(([h, x]) => [h, x.target])));
  };

  // ---------- paso 2: columnas ----------
  const setTarget = (h: string, t: Target) => {
    const next = { ...mapping };
    if (t && !t.startsWith("custom:")) for (const k of Object.keys(next)) if (next[k] === t && k !== h && sheets.some((s) => s.headers.includes(k) && s.headers.includes(h))) next[k] = "";
    next[h] = t; setMapping(next); setTouched({ ...touched, [h]: true });
  };
  const [newField, setNewField] = useState<{ header: string; label: string } | null>(null);
  const examples = (h: string) => { const out: string[] = []; for (const s of sheets) { const i = s.headers.indexOf(h); if (i < 0) continue; for (const r of s.rows) { const v = cellText(r.cells[i]); if (v && !out.includes(v)) out.push(v); if (out.length >= 3) return out; } } return out; };
  const sheetsOf = (h: string) => sheets.filter((s) => s.headers.includes(h)).map((s) => s.name);
  const mapErrors = a?.globalErrors.filter((e) => !/depósito|filas y el máximo/.test(e)) ?? [];
  function saveSynonyms() {
    const entries: DictEntry[] = [];
    for (const h of headers) if (touched[h] && mapping[h]) entries.push({ kind: "column", alias: h, value: mapping[h] });
    for (const c of localCustom) entries.push({ kind: "custom_field", alias: c.key, value: c.label });
    if (!entries.length) return setDictMsg("No hay asignaciones nuevas para guardar (solo se guardan las que cambiaste a mano).");
    startSaving(async () => { const r = await saveDictEntries(entries); setDictMsg(r.ok ? `Guardado en el diccionario: ${r.saved} equivalencia${r.saved === 1 ? "" : "s"}. La próxima vez se reconocen solas.` : `No se pudo guardar: ${r.error}`); if (r.ok) router.refresh(); });
  }

  // ---------- paso 3: unidades ----------
  const choose = (token: string, v: string, factor?: number) => {
    const next = { ...unitChoices };
    if (v === "") delete next[token];
    else if (v === "__skip") next[token] = { skip: true };
    else next[token] = { unit: v, factor: factor ?? ((unitChoices[token] as any)?.factor ?? 1) };
    setUnitChoices(next);
  };
  function saveUnits() {
    const entries: DictEntry[] = [];
    for (const u of a?.units ?? []) { const c = unitChoices[u.token]; if (saveUnit[u.token] && u.token && c && !("skip" in c)) entries.push({ kind: "unit", alias: u.example, value: c.unit, factor: c.factor }); }
    if (!entries.length) return setDictMsg("Marcá «Guardar» en las decisiones que querés recordar para siempre.");
    startSaving(async () => { const r = await saveDictEntries(entries); setDictMsg(r.ok ? `Guardado en el diccionario de unidades: ${r.saved}.` : `No se pudo guardar: ${r.error}`); if (r.ok) { setSaveUnit({}); router.refresh(); } });
  }

  // ---------- paso 4: validar e importar ----------
  const rows = useMemo(() => (a ? a.rows.filter((r) => filter === "all" || (filter === "todo" ? !importable(r) && r.status !== "excluded" : r.status === filter)) : []), [a, filter]);
  const pageRows = rows.slice(page * PAGE, page * PAGE + PAGE);
  const toggle = (list: string[], set: (x: string[]) => void, id: string, on: boolean) => set(on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
  function download() {
    if (!a) return;
    const blob = new Blob([problemsCsv(a.rows, headers)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = `${file!.name.replace(/\.[^.]+$/, "")}-a-corregir.csv`; link.click(); URL.revokeObjectURL(url);
  }
  async function doImport() {
    if (!a || !file) return;
    setBusy(true); setImportError("");
    try {
      const payload = {
        fileName: file.name, fileKind: file.kind, sheets: sheetsToWire(sheets), options,
        expected: a.rows.filter(importable).map((r) => r.id),
        profile: { save: saveProfile && p.canEditDict, id: profileId || null, name: profileName.trim(), supplierId: supplierId || null },
      };
      const body = JSON.stringify(payload);
      if (body.length > 4_400_000) throw new Error("El archivo es demasiado grande para enviarlo de una vez (más de 4 MB). Dividilo en partes o quitá columnas que no uses.");
      const res = await fetch("/api/stock-import", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      let out: any = null; try { out = await res.json(); } catch { throw new Error(res.redirected || res.status === 401 ? "Tu sesión expiró: volvé a ingresar." : `El servidor respondió ${res.status}.`); }
      if (!res.ok || !out?.ok) { if (res.status === 409) router.refresh(); throw new Error(out?.error ?? `Error ${res.status}`); }
      setResult({ ...out.result, note: out.note ?? "" }); setConfirm(false); router.refresh();
    } catch (e: any) { setImportError(e?.message ?? "No se pudo importar"); setConfirm(false); }
    setBusy(false);
  }

  const canNext = (n: number) => !!a && (n <= 2 || !mapErrors.length);
  const wh = p.warehouses.find((w) => w.id === warehouseId);

  if (result) return (
    <div className="grid gap-4">
      <div className="rounded-xl border border-line bg-surface p-5" role="status">
        <h2>Importación terminada</h2>
        <p className="mt-2">Se {result.imported === 1 ? "importó" : "importaron"} <b>{result.imported}</b> {result.imported === 1 ? "fila" : "filas"}{result.products_created ? <> y se {result.products_created === 1 ? "creó" : "crearon"} <b>{result.products_created}</b> {result.products_created === 1 ? "producto nuevo" : "productos nuevos"}</> : null}. {result.rejected ? <>{result.rejected === 1 ? "Quedó" : "Quedaron"} <b>{result.rejected}</b> {result.rejected === 1 ? "fila separada" : "filas separadas"} para corregir. </> : null}{result.excluded ? <>{result.excluded} {result.excluded === 1 ? "excluida" : "excluidas"}. </> : null}</p>
        {result.note && <p className="mt-1 text-sm text-mute">{result.note}</p>}
        <div className="mt-4 flex flex-wrap gap-3">
          <Link className="btn btn-green" href={`/inventory?v=import&t=history&batch=${result.batch_id}`}>Ver el detalle de la importación</Link>
          {result.rejected > 0 && <a className="btn btn-gray no-underline" href={`/api/stock-import/rejected?batch=${result.batch_id}`}>Descargar filas a corregir (CSV)</a>}
          <Link className="btn btn-gray no-underline" href="/inventory?v=products">Ver el stock</Link>
          <button onClick={() => { setResult(null); setFile(null); setStep(1); }}>Importar otro archivo</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="grid gap-6">
      <ol className="grid gap-2 sm:grid-cols-4" aria-label="Pasos">
        {STEPS.map((t, i) => {
          const n = i + 1, on = n === step, ok = !!file && canNext(n);
          return (
            <li key={t}>
              <button type="button" disabled={!ok && n !== 1} onClick={() => setStep(n)} aria-current={on ? "step" : undefined}
                className={`w-full justify-start text-left ${on ? "border-accent bg-surface text-accent" : ""}`}>
                <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-surface-2 text-xs">{n}</span>{t}
              </button>
            </li>
          );
        })}
      </ol>

      {step === 1 && (
        <section className="grid gap-4">
          <label className="rounded-xl border-2 border-dashed border-fline p-6 text-center">
            <span className="text-base">Elegí el archivo de stock: Excel (.xlsx), JSON o CSV</span>
            <span className="text-sm font-normal text-mute">No hace falta modificarlo: se reconocen las columnas, las hojas y las unidades. Máximo {MAX_FILE_MB} MB y {MAX_ROWS.toLocaleString("es-AR")} filas.</span>
            <input type="file" accept=".xlsx,.json,.csv,.txt,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => onFile(e.target.files?.[0])} className="mx-auto mt-3 max-w-md" />
          </label>
          {reading && <p role="status">Leyendo el archivo…</p>}
          {readError && <p role="alert" className="text-bad">{readError}</p>}
          {file && (
            <>
              <div className="rounded-xl border border-line p-4">
                <h3>{file.name} <span className="text-sm font-normal text-mute">· {file.kind.toUpperCase()} · {prepared.length} {prepared.length === 1 ? "hoja" : "hojas"}</span></h3>
                <div className="tw mt-3"><table>
                  <thead><tr><th>Importar</th><th>Hoja</th><th className="n">Filas</th><th>Encabezados en la fila</th><th>Columnas</th></tr></thead>
                  <tbody>{prepared.map((s) => {
                    const raw = file.raw.find((r) => r.name === s.name)!;
                    return (
                      <tr key={s.name}>
                        <td><input type="checkbox" checked={!!sheetOn[s.name]} disabled={!s.headers.length} onChange={(e) => { const on = { ...sheetOn, [s.name]: e.target.checked }; setSheetOn(on); reMap(on); }} aria-label={`Importar la hoja ${s.name}`} /></td>
                        <td className="k">{s.name}{s.hidden && <span className="ml-2 text-xs text-mute">(oculta)</span>}</td>
                        <td className="n">{s.rows.filter((r) => r.cells.some((c) => cellText(c))).length}</td>
                        <td>{raw.fixedHeader ? <span className="text-mute">claves del JSON</span> : s.note ? <span className="text-mute">{s.note}</span> : (
                          <select value={s.headerLine} onChange={(e) => { const h = { ...headerAt, [s.name]: Number(e.target.value) - 1 }; setHeaderAt(h); reMap(sheetOn, h); }} aria-label="Fila de encabezados" className="max-w-24">
                            {raw.rows.slice(0, 30).map((r, i) => (r.some((c) => cellText(c)) ? <option key={i} value={i + 1}>{i + 1}</option> : null))}
                          </select>)}</td>
                        <td className="max-w-md truncate text-mute" title={s.headers.join(" · ")}>{s.headers.join(" · ") || "—"}</td>
                      </tr>
                    );
                  })}</tbody>
                </table></div>
              </div>
              <div className="rounded-xl border border-line p-4">
                <h3>Formato del proveedor</h3>
                <p className="mt-1 text-sm text-mute">{profileId ? <>Formato reconocido: <b className="text-ink">{p.profiles.find((x) => x.id === profileId)?.name}</b>. Se aplicaron sus columnas, unidades y opciones; podés corregirlas en los pasos siguientes.</> : p.profiles.length ? "No coincide con ningún formato guardado. Al importar podés guardarlo para la próxima vez." : "Todavía no hay formatos guardados. Al importar podés guardar este para la próxima vez."}</p>
                {p.profiles.length > 0 && (
                  <label className="mt-3 max-w-sm">Usar otro formato guardado<select value={profileId} onChange={(e) => applyMapping(sheets.map((x) => x.headers), p.profiles.find((x) => x.id === e.target.value) ?? null)}>
                    <option value="">— Ninguno (reconocimiento automático) —</option>
                    {p.profiles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select></label>
                )}
              </div>
              <div className="fgrid rounded-xl border border-line p-4">
                <label>Depósito donde se carga el stock<select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>{p.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
                  <span className="text-xs font-normal text-mute">Si una fila trae una ubicación que coincide con el nombre de otro depósito, va a ese.</span></label>
                <label>Lote para las filas sin lote<input value={lot} maxLength={60} onChange={(e) => setLot(e.target.value)} /></label>
                <label>Moneda cuando el archivo no la indica<select value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
                <div className="grid content-start gap-2 text-sm">
                  <label className="flex items-center gap-2 font-normal"><input type="checkbox" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} /> Crear los productos que no existan</label>
                  <label className="flex items-center gap-2 font-normal"><input type="checkbox" checked={updatePrices} onChange={(e) => setUpdatePrices(e.target.checked)} /> Actualizar el precio de los productos existentes (solo en pesos)</label>
                </div>
              </div>
              {!p.warehouses.length && <p role="alert" className="text-bad">No hay depósitos. Creá uno en <Link href="/inventory?v=products&modal=warehouse">Productos y stock</Link>.</p>}
              <div><button className="btn btn-green" disabled={!sheets.length} onClick={() => setStep(2)}>Siguiente: interpretar columnas</button></div>
            </>
          )}
        </section>
      )}

      {step === 2 && a && (
        <section className="grid gap-4">
          <p className="text-mute">Cada columna del archivo se asignó a un campo de la plataforma. Revisá las marcadas como «sugerida» o «sin reconocer» y corregí lo que haga falta. Las columnas en «Ignorar» igual quedan guardadas en el registro de la importación.</p>
          {mapErrors.map((e) => <p key={e} role="alert" className="text-bad">{e}</p>)}
          <div className="tw"><table>
            <thead><tr><th>Columna del archivo</th><th>Ejemplos</th><th>Campo en la plataforma</th><th>Reconocimiento</th></tr></thead>
            <tbody>{headers.map((h) => {
              const m = match[h], c = touched[h] ? (["cambiada a mano", "blue"] as [string, PillTone]) : CONF[m?.confidence ?? "ninguna"];
              return (
                <tr key={h}>
                  <td className="k">{h}{sheets.length > 1 && <div className="text-xs font-normal text-mute">{sheetsOf(h).join(", ")}</div>}</td>
                  <td className="max-w-xs truncate text-mute">{examples(h).join(" · ") || "—"}</td>
                  <td>
                    {newField?.header === h ? (
                      <div className="flex gap-2">
                        <input autoFocus placeholder="Nombre del campo" value={newField.label} onChange={(e) => setNewField({ header: h, label: e.target.value })} aria-label="Nombre del campo personalizado" />
                        <button type="button" className="btn btn-green btn-sm" onClick={() => {
                          const k = key(newField.label).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
                          if (!k) return;
                          if (!custom.some((x) => x.key === k)) setLocalCustom([...localCustom, { key: k, label: newField.label.trim() }]);
                          setTarget(h, `custom:${k}`); setNewField(null);
                        }}>Crear</button>
                        <button type="button" className="btn-sm" onClick={() => setNewField(null)}>Cancelar</button>
                      </div>
                    ) : (
                      <select value={mapping[h] ?? ""} onChange={(e) => (e.target.value === "__new" ? setNewField({ header: h, label: h }) : setTarget(h, e.target.value as Target))} aria-label={`Campo para ${h}`}>
                        <option value="">Ignorar</option>
                        <optgroup label="Campos estándar">{FIELDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>
                        <optgroup label="Campos personalizados">{custom.map((x) => <option key={x.key} value={`custom:${x.key}`}>{x.label}</option>)}<option value="__new">+ Nuevo campo personalizado…</option></optgroup>
                      </select>
                    )}
                  </td>
                  <td>{mapping[h] ? <Pill tone={c[1]}>{c[0]}</Pill> : <span className="text-sm text-mute">se ignora</span>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
          {p.canEditDict && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={saving} onClick={saveSynonyms}>Guardar mis correcciones como sinónimos de la empresa</button>
              {dictMsg && <span className="text-sm text-mute" role="status">{dictMsg}</span>}
            </div>
          )}
          <div className="flex gap-3"><button onClick={() => setStep(1)}>Volver</button><button className="btn btn-green" disabled={!!mapErrors.length} onClick={() => { setDictMsg(""); setStep(3); }}>Siguiente: normalizar unidades</button></div>
        </section>
      )}

      {step === 3 && a && (
        <section className="grid gap-4">
          <div className="rounded-xl border border-line p-4">
            <h3>Formato de los números</h3>
            <div className="mt-2 flex flex-wrap items-end gap-4">
              <label className="max-w-xs">Cómo se escriben los decimales<select value={numberFormat} onChange={(e) => setNumberFormat(e.target.value as NumFmt)}>{(Object.keys(NUMFMT_LABEL) as NumFmt[]).map((k) => <option key={k} value={k}>{NUMFMT_LABEL[k]}</option>)}</select></label>
              <p className="text-sm text-mute">{a.numberReason}.{a.ambiguousNumbers > 0 && <span className="text-bad"> {a.ambiguousNumbers} valor{a.ambiguousNumbers === 1 ? "" : "es"} como «1.500» no se pueden interpretar sin elegir el formato.</span>} Las celdas numéricas de Excel no dependen de esto.</p>
            </div>
          </div>
          <p className="text-mute">Unidades encontradas en el archivo. Las reconocidas se convierten solas; las ambiguas o desconocidas no se importan hasta que elijas a qué equivalen. Los productos nuevos se crean en la unidad estándar (kg, l, m o u) y los existentes reciben la cantidad convertida a su propia unidad.</p>
          {!a.units.length && <p className="text-sm text-mute">No hay unidades para revisar: todas las filas usan la unidad de su producto.</p>}
          {a.units.length > 0 && <div className="tw"><table>
            <thead><tr><th>Recibida</th><th className="n">Filas</th><th>Interpretación</th><th>Decisión</th>{p.canEditDict && <th>Guardar</th>}</tr></thead>
            <tbody>{a.units.map((u) => {
              const r = u.resolution, ch = unitChoices[u.token];
              const state: [string, PillTone] = r.kind === "ok" ? [r.source === "decision" ? "confirmada" : r.source === "empresa" ? "diccionario de la empresa" : "reconocida", "green"] : r.kind === "ambiguous" ? ["ambigua", "amber"] : r.kind === "skip" ? ["no se importa", "gray"] : r.kind === "empty" ? ["sin unidad", "amber"] : ["desconocida", "red"];
              const cands = r.kind === "ambiguous" ? r.candidates : [];
              return (
                <tr key={u.token || "(vacía)"}>
                  <td className="k">{u.token === "" ? "(sin unidad)" : u.example}</td>
                  <td className="n">{u.rows}</td>
                  <td><Pill tone={state[1]}>{state[0]}</Pill>
                    <div className="mt-1 text-xs text-mute">{r.kind === "ok" ? `= ${r.factor === 1 ? "" : fmt(r.factor) + " "}${describeCanon(r.canon.code)}${u.targets.length ? ` → se carga en ${u.targets.join(", ")}` : ""}` : r.kind === "ambiguous" ? r.why : r.kind === "unknown" ? "No está en el diccionario maestro ni en el de la empresa" : r.kind === "empty" ? "Productos nuevos sin unidad" : ""}</div></td>
                  <td>
                    <div className="flex flex-wrap items-center gap-2">
                      <select value={ch ? ("skip" in ch ? "__skip" : ch.unit) : ""} onChange={(e) => choose(u.token, e.target.value)} aria-label={`Decisión para ${u.example}`} className="max-w-60">
                        <option value="">{r.kind === "ok" && r.source !== "decision" ? "Automático (como se reconoció)" : "— Elegí —"}</option>
                        {cands.length > 0 && <optgroup label="Posibles significados">{cands.map((c) => <option key={c} value={c}>{describeCanon(c)}</option>)}</optgroup>}
                        {(Object.keys(DIM_LABEL) as (keyof typeof DIM_LABEL)[]).map((d) => <optgroup key={d} label={DIM_LABEL[d]}>{CANON.filter((c) => c.dim === d).map((c) => <option key={c.code} value={c.code}>{describeCanon(c.code)}</option>)}</optgroup>)}
                        <option value="__skip">No importar estas filas</option>
                      </select>
                      {ch && !("skip" in ch) && (
                        <label className="flex items-center gap-1 text-xs font-normal">1 {u.token === "" ? "unidad" : u.example} =
                          <input type="number" min="0" step="any" className="w-24" value={ch.factor} onChange={(e) => choose(u.token, ch.unit, Number(e.target.value) > 0 ? Number(e.target.value) : 1)} aria-label="Equivalencia" /> {CANON_BY.get(ch.unit)?.code}</label>
                      )}
                    </div>
                  </td>
                  {p.canEditDict && <td>{u.token !== "" && ch && !("skip" in ch) ? <input type="checkbox" checked={!!saveUnit[u.token]} onChange={(e) => setSaveUnit({ ...saveUnit, [u.token]: e.target.checked })} aria-label="Guardar en el diccionario" /> : null}</td>}
                </tr>
              );
            })}</tbody>
          </table></div>}
          {p.canEditDict && a.units.some((u) => saveUnit[u.token]) && (
            <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={saving} onClick={saveUnits}>Guardar las decisiones marcadas en el diccionario de la empresa</button></div>
          )}
          {dictMsg && <p className="text-sm text-mute" role="status">{dictMsg}</p>}
          <div className="flex gap-3"><button onClick={() => setStep(2)}>Volver</button><button className="btn btn-green" onClick={() => { setDictMsg(""); setStep(4); }}>Siguiente: validar e importar</button></div>
        </section>
      )}

      {step === 4 && a && (
        <section className="grid gap-4">
          {a.globalErrors.map((e) => <p key={e} role="alert" className="text-bad">{e}</p>)}
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filtrar filas">
            {([["all", "Todas", a.counts.total], ["ok", "Válidos", a.counts.ok], ["warning", "Con advertencias", a.counts.warning], ["review", "A revisar", a.counts.review], ["duplicate", "Duplicados", a.counts.duplicate], ["error", "Errores", a.counts.error], ["excluded", "Excluidos", a.counts.excluded]] as [typeof filter, string, number][]).map(([k, l, n]) => (
              <button key={k} role="tab" aria-selected={filter === k} className={`btn-sm ${filter === k ? "border-accent text-accent" : ""}`} onClick={() => { setFilter(k); setPage(0); }}>{l} <b>{n}</b></button>
            ))}
          </div>
          <p className="text-sm text-mute">Se van a importar <b className="text-ink">{a.counts.importable}</b> {a.counts.importable === 1 ? "fila" : "filas"} (válidas y con advertencias){a.counts.newProducts ? `, creando ${a.counts.newProducts} ${a.counts.newProducts === 1 ? "producto nuevo" : "productos nuevos"}` : ""}. Las filas a revisar, duplicadas o con errores quedan separadas: corregilas acá o descargalas para corregir el archivo.{a.counts.empty ? ` Se ignoraron ${a.counts.empty} ${a.counts.empty === 1 ? "fila vacía" : "filas vacías"}.` : ""}</p>
          <div className="tw"><table>
            <thead><tr><th>Fila</th><th>Estado</th><th>Producto</th><th className="n">Cantidad</th><th className="n">Precio</th><th>Depósito · lote</th><th>Mensajes</th><th></th></tr></thead>
            <tbody>{pageRows.map((r) => <RowView key={r.id} r={r} headers={headers} editing={editing === r.id} detail={detail === r.id}
              onEdit={() => setEditing(editing === r.id ? "" : r.id)} onDetail={() => setDetail(detail === r.id ? "" : r.id)}
              onSave={(v) => { setEdits({ ...edits, [r.id]: v }); setEditing(""); }} onReset={() => { const n = { ...edits }; delete n[r.id]; setEdits(n); setEditing(""); }} edited={!!edits[r.id]}
              onExclude={(on) => toggle(excluded, setExcluded, r.id, on)} onInclude={(on) => toggle(included, setIncluded, r.id, on)} isIncluded={included.includes(r.id)} isExcluded={excluded.includes(r.id)} />)}
              {!pageRows.length && <tr><td colSpan={8} className="text-mute">No hay filas con este filtro.</td></tr>}
            </tbody>
          </table></div>
          {rows.length > PAGE && (
            <div className="flex items-center gap-3 text-sm"><button className="btn-sm" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button><span>Página {page + 1} de {Math.ceil(rows.length / PAGE)}</span><button className="btn-sm" disabled={(page + 1) * PAGE >= rows.length} onClick={() => setPage(page + 1)}>Siguiente</button></div>
          )}
          <div className="grid gap-4 rounded-xl border border-line p-4">
            {p.canEditDict ? (
              <div className="grid gap-3 sm:grid-cols-[auto_1fr_1fr] sm:items-end">
                <label className="flex items-center gap-2 font-normal"><input type="checkbox" checked={saveProfile} onChange={(e) => setSaveProfile(e.target.checked)} /> Recordar este formato</label>
                <label>Nombre del formato<input value={profileName} maxLength={120} disabled={!saveProfile} onChange={(e) => setProfileName(e.target.value)} /></label>
                <label>Proveedor (opcional)<select value={supplierId} disabled={!saveProfile} onChange={(e) => setSupplierId(e.target.value)}><option value="">—</option>{p.suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              </div>
            ) : <p className="text-sm text-mute">Tu rol no permite guardar formatos de proveedor; la importación funciona igual.</p>}
            {importError && <p role="alert" className="text-bad">{importError}</p>}
            {!confirm ? (
              <div className="flex flex-wrap gap-3">
                <button onClick={() => setStep(3)}>Volver</button>
                <button className="btn btn-green" disabled={!a.counts.importable || !!a.globalErrors.length || busy} onClick={() => setConfirm(true)}>Importar {a.counts.importable} {a.counts.importable === 1 ? "registro aprobado" : "registros aprobados"}</button>
                {a.rows.some((r) => !importable(r)) && <button type="button" onClick={download}>Descargar filas a corregir (CSV)</button>}
              </div>
            ) : (
              <div className="rounded-lg border border-accent bg-surface p-4" role="alertdialog" aria-label="Confirmar importación">
                <p>Se van a cargar <b>{a.counts.importable}</b> {a.counts.importable === 1 ? "fila" : "filas"} (depósito principal: <b>{wh?.name}</b>){a.counts.newProducts ? <> y se van a crear <b>{a.counts.newProducts}</b> {a.counts.newProducts === 1 ? "producto" : "productos"}</> : null}. {a.counts.total - a.counts.importable > 0 ? `${a.counts.total - a.counts.importable} ${a.counts.total - a.counts.importable === 1 ? "fila no se importa y queda registrada" : "filas no se importan y quedan registradas"} para corregir.` : ""} Es una sola operación: si algo falla, no se carga nada.</p>
                <div className="mt-3 flex gap-3"><button className="btn btn-green" disabled={busy} onClick={doImport}>{busy ? "Importando…" : "Confirmar e importar"}</button><button disabled={busy} onClick={() => setConfirm(false)}>Cancelar</button></div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function RowView({ r, headers, editing, detail, edited, isIncluded, isExcluded, onEdit, onDetail, onSave, onReset, onExclude, onInclude }: {
  r: RowResult; headers: string[]; editing: boolean; detail: boolean; edited: boolean; isIncluded: boolean; isExcluded: boolean;
  onEdit: () => void; onDetail: () => void; onSave: (v: Partial<Record<StdField, string>>) => void; onReset: () => void; onExclude: (on: boolean) => void; onInclude: (on: boolean) => void;
}) {
  const q = r.conversions.find((c) => c.campo === "cantidad");
  const msgs = r.messages.filter((m) => m.level !== "info" || r.status === "excluded");
  const [vals, setVals] = useState<Partial<Record<StdField, string>>>({});
  const startEdit = () => { setVals(Object.fromEntries(EDITABLE.map((f) => [f, r.values[f] ?? ""]))); onEdit(); };
  const canInclude = r.status === "duplicate" || (r.status === "excluded" && r.messages.some((m) => /totales/.test(m.text)));
  return (
    <>
      <tr>
        <td className="whitespace-nowrap text-xs text-mute">{r.sheet}!{r.line}</td>
        <td><Pill tone={TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill>{edited && <div className="text-xs text-mute">corregida</div>}</td>
        <td className="k">{r.record.producto || <span className="text-mute">(sin nombre)</span>}<div className="text-xs font-normal text-mute">{r.product.sku || "sin SKU"}{r.product.isNew && r.product.sku ? " · nuevo" : ""}{r.record.categoria ? ` · ${r.record.categoria}` : ""}</div></td>
        <td className="n whitespace-nowrap">{r.qty != null ? `${fmt(r.qty)} ${r.record.unidad ?? ""}` : "—"}{q && <div className="text-xs text-mute" title={q.regla}>de {q.original}</div>}</td>
        <td className="n whitespace-nowrap">{r.record.precio_unitario != null ? `${r.record.moneda} ${fmt(r.record.precio_unitario)}` : "—"}{r.setPrice != null && <div className="text-xs text-mute">se aplica</div>}</td>
        <td className="text-sm">{r.record.deposito ?? "—"}<div className="text-xs text-mute">{r.record.lote}{r.record.vencimiento ? ` · vence ${r.record.vencimiento.split("-").reverse().join("/")}` : ""}</div></td>
        <td className="min-w-64 text-sm">{msgs.length ? <ul className="grid gap-1">{msgs.map((m, i) => <li key={i} className={m.level === "error" ? "text-bad" : m.level === "warning" ? "text-amber-700 dark:text-amber-300" : m.level === "review" ? "text-blue-700 dark:text-blue-300" : "text-mute"}>{m.text}</li>)}</ul> : <span className="text-mute">—</span>}</td>
        <td className="whitespace-nowrap text-sm">
          <div className="grid justify-items-start gap-1">
            <button type="button" className="btn-sm" onClick={editing ? onEdit : startEdit}>{editing ? "Cerrar" : "Corregir"}</button>
            <button type="button" className="btn-sm" onClick={onDetail}>{detail ? "Ocultar" : "Detalle"}</button>
            {isExcluded ? <button type="button" className="btn-sm" onClick={() => onExclude(false)}>Incluir</button> : r.status !== "excluded" ? <button type="button" className="btn-sm" onClick={() => onExclude(true)}>Excluir</button> : null}
            {!isExcluded && (isIncluded ? <button type="button" className="btn-sm" onClick={() => onInclude(false)}>No incluir</button> : canInclude ? <button type="button" className="btn-sm" onClick={() => onInclude(true)}>Incluir igual</button> : null)}
          </div>
        </td>
      </tr>
      {editing && (
        <tr><td colSpan={8} className="bg-surface">
          <form className="grid gap-3" data-no-progress onSubmit={(e) => { e.preventDefault(); const v: Partial<Record<StdField, string>> = {}; for (const f of EDITABLE) if ((vals[f] ?? "") !== (r.values[f] ?? "")) v[f] = vals[f] ?? ""; onSave(v); }}>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {EDITABLE.map((f) => <label key={f}>{FIELD_LABEL[f]}<input value={vals[f] ?? ""} onChange={(e) => setVals({ ...vals, [f]: e.target.value })} /></label>)}
            </div>
            <p className="text-xs text-mute">La corrección se usa solo en esta importación; el archivo original queda registrado tal como vino. Cantidad y precio se escriben como en el archivo (por ejemplo 1.500,5).</p>
            <div className="flex gap-2"><button className="btn btn-green btn-sm">Aplicar corrección</button>{edited && <button type="button" className="btn-sm" onClick={onReset}>Volver al valor del archivo</button>}</div>
          </form>
        </td></tr>
      )}
      {detail && (
        <tr><td colSpan={8} className="bg-surface text-sm">
          <div className="grid gap-4 lg:grid-cols-3">
            <div><h3 className="text-sm">Dato original</h3><dl className="mt-1 grid gap-0.5">{headers.filter((h) => h in r.original).map((h) => <div key={h}><dt className="inline text-mute">{h}: </dt><dd className="inline">{cellText(r.original[h])}</dd></div>)}</dl></div>
            <div><h3 className="text-sm">Estructura estándar</h3><pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-xs">{JSON.stringify(r.record, null, 2)}</pre></div>
            <div><h3 className="text-sm">Reglas aplicadas</h3>{r.conversions.length ? <ul className="mt-1 grid gap-1">{r.conversions.map((c, i) => <li key={i}><b>{c.campo}</b>: {c.original || "(vacío)"} → {String(c.normalizado)}<div className="text-xs text-mute">{c.regla}</div></li>)}</ul> : <p className="mt-1 text-mute">Sin conversiones: los valores se usaron tal cual.</p>}</div>
          </div>
        </td></tr>
      )}
    </>
  );
}
