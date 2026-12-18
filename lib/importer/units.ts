// Diccionario maestro de unidades y conversiones del importador.
// Cada unidad canónica pertenece a una magnitud y tiene su factor a la unidad base de esa magnitud
// (masa → kg, volumen → l, longitud → m, conteo → u). Las presentaciones (caja, pack, bolsa) no se convierten entre sí.
import { UNITS } from "@/lib/units";
import { unitKey, fmt } from "./text";

export type Dim = "mass" | "volume" | "length" | "count" | "caja" | "pack" | "bolsa";
export type Canon = { code: string; label: string; dim: Dim; toBase: number };
export const DIM_LABEL: Record<Dim, string> = { mass: "peso", volume: "volumen", length: "longitud", count: "unidades", caja: "cajas", pack: "packs", bolsa: "bolsas" };
/** Unidad estándar con la que se crean los productos nuevos, según la magnitud. */
export const BASE: Record<Dim, string> = { mass: "kg", volume: "l", length: "m", count: "u", caja: "caja", pack: "pack", bolsa: "bolsa" };

export const CANON: Canon[] = [
  { code: "kg", label: "kilogramo", dim: "mass", toBase: 1 },
  { code: "g", label: "gramo", dim: "mass", toBase: 0.001 },
  { code: "mg", label: "miligramo", dim: "mass", toBase: 0.000001 },
  { code: "t", label: "tonelada", dim: "mass", toBase: 1000 },
  { code: "lb", label: "libra", dim: "mass", toBase: 0.45359237 },
  { code: "oz", label: "onza (peso)", dim: "mass", toBase: 0.028349523125 },
  { code: "l", label: "litro", dim: "volume", toBase: 1 },
  { code: "ml", label: "mililitro", dim: "volume", toBase: 0.001 },
  { code: "cl", label: "centilitro", dim: "volume", toBase: 0.01 },
  { code: "dl", label: "decilitro", dim: "volume", toBase: 0.1 },
  { code: "m3", label: "metro cúbico", dim: "volume", toBase: 1000 },
  { code: "gal_us", label: "galón (EE. UU.)", dim: "volume", toBase: 3.785411784 },
  { code: "gal_uk", label: "galón (imperial)", dim: "volume", toBase: 4.54609 },
  { code: "floz", label: "onza líquida (EE. UU.)", dim: "volume", toBase: 0.0295735295625 },
  { code: "m", label: "metro", dim: "length", toBase: 1 },
  { code: "cm", label: "centímetro", dim: "length", toBase: 0.01 },
  { code: "mm", label: "milímetro", dim: "length", toBase: 0.001 },
  { code: "km", label: "kilómetro", dim: "length", toBase: 1000 },
  { code: "pulgada", label: "pulgada", dim: "length", toBase: 0.0254 },
  { code: "u", label: "unidad", dim: "count", toBase: 1 },
  { code: "docena", label: "docena", dim: "count", toBase: 12 },
  { code: "millar", label: "mil unidades", dim: "count", toBase: 1000 },
  { code: "caja", label: "caja", dim: "caja", toBase: 1 },
  { code: "pack", label: "pack / paquete", dim: "pack", toBase: 1 },
  { code: "bolsa", label: "bolsa", dim: "bolsa", toBase: 1 },
];
export const CANON_BY = new Map(CANON.map((c) => [c.code, c]));

/** Abreviaturas y nombres reconocidos sin preguntar (clave = unitKey del texto recibido). */
const MASTER_ALIAS: Record<string, string> = {};
const add = (code: string, ...al: string[]) => { for (const a of [code, ...al]) MASTER_ALIAS[unitKey(a)] = code; };
add("kg", "kgs", "kgr", "kgrs", "kilo", "kilos", "kilogramo", "kilogramos", "kilogr", "kilogs");
add("g", "gr", "grs", "grm", "grms", "gramo", "gramos");
add("mg", "mgs", "miligramo", "miligramos");
add("t", "tn", "tns", "ton", "tons", "tonelada", "toneladas");
add("lb", "lbs", "libra", "libras");
add("l", "lt", "lts", "ltr", "ltrs", "litro", "litros");
add("ml", "mls", "mililitro", "mililitros", "cc", "c c", "cm3", "cmc");
add("cl", "centilitro", "centilitros");
add("dl", "decilitro", "decilitros");
add("m3", "mt3", "metro cubico", "metros cubicos");
add("floz", "fl oz", "onza liquida", "onzas liquidas");
add("m", "mt", "mts", "mtr", "mtrs", "metro", "metros");
add("cm", "cms", "centimetro", "centimetros");
add("mm", "milimetro", "milimetros");
add("km", "kms", "kilometro", "kilometros");
add("pulgada", "pulgadas", "pulg", "in");
add("u", "un", "uni", "und", "unid", "unids", "unidad", "unidades", "ud", "uds", "pz", "pza", "pzas", "pieza", "piezas", "unit", "units");
add("docena", "docenas", "doc", "dz", "dcn");
add("millar", "millares");
add("caja", "cajas", "cj", "cja", "cjs", "cjas");
add("pack", "packs", "pk", "pks", "paquete", "paquetes", "paq", "pq");
add("bolsa", "bolsas", "bls", "bol");

/** Abreviaturas que pueden significar cosas distintas: nunca se convierten sin confirmación. */
const MASTER_AMBIGUOUS: Record<string, { candidates: string[]; why: string }> = {
  k: { candidates: ["kg", "millar"], why: "«K» puede ser kilo o miles de unidades" },
  oz: { candidates: ["oz", "floz"], why: "«oz» puede ser onza de peso u onza líquida" },
  onza: { candidates: ["oz", "floz"], why: "«onza» puede ser de peso o líquida" },
  onzas: { candidates: ["oz", "floz"], why: "«onzas» puede ser de peso o líquida" },
  gal: { candidates: ["gal_us", "gal_uk"], why: "el galón de EE. UU. y el imperial no miden lo mismo" },
  galon: { candidates: ["gal_us", "gal_uk"], why: "el galón de EE. UU. y el imperial no miden lo mismo" },
  galones: { candidates: ["gal_us", "gal_uk"], why: "el galón de EE. UU. y el imperial no miden lo mismo" },
  c: { candidates: ["caja", "ml"], why: "«C» puede ser caja o centímetro cúbico" },
  p: { candidates: ["pack", "u"], why: "«P» puede ser pack o pieza" },
  b: { candidates: ["bolsa", "u"], why: "«B» puede ser bolsa o botella" },
  mil: { candidates: ["millar", "mm"], why: "«mil» puede ser mil unidades o milímetro" },
};

/** Entrada del diccionario de la empresa: 1 alias = factor × unidad canónica (ej. «bolsa25» = 25 kg). */
export type UnitAlias = { alias: string; unit: string; factor: number };
/** Decisión tomada en la vista previa o guardada en el formato del proveedor (misma forma que el diccionario). */
export type UnitChoice = { unit: string; factor: number } | { skip: true };

export type UnitResolution =
  | { kind: "ok"; canon: Canon; factor: number; source: "decision" | "empresa" | "maestro"; token: string }
  | { kind: "ambiguous"; token: string; candidates: string[]; why: string }
  | { kind: "unknown"; token: string }
  | { kind: "skip"; token: string };

/** Interpreta el texto de unidad recibido. Prioridad: decisión del usuario/proveedor → diccionario de la empresa → diccionario maestro. */
export function resolveUnit(raw: string, org: UnitAlias[], choices: Record<string, UnitChoice>): UnitResolution {
  const token = unitKey(raw);
  const ch = choices[token];
  if (ch) {
    if ("skip" in ch) return { kind: "skip", token };
    const c = CANON_BY.get(ch.unit);
    if (c && ch.factor > 0) return { kind: "ok", canon: c, factor: ch.factor, source: "decision", token };
  }
  const o = org.find((a) => unitKey(a.alias) === token);
  if (o) { const c = CANON_BY.get(o.unit); if (c && o.factor > 0) return { kind: "ok", canon: c, factor: o.factor, source: "empresa", token }; }
  const amb = MASTER_AMBIGUOUS[token];
  if (amb) return { kind: "ambiguous", token, candidates: amb.candidates, why: amb.why };
  const m = MASTER_ALIAS[token];
  if (m) return { kind: "ok", canon: CANON_BY.get(m)!, factor: 1, source: "maestro", token };
  return { kind: "unknown", token };
}

/** Cantidad de la unidad recibida expresada en la unidad destino, con la regla aplicada (para trazabilidad). */
export function convert(qty: number, from: Canon, factor: number, to: string, label?: string): { ok: true; value: number; mult: number; rule: string } | { ok: false; error: string } {
  const t = CANON_BY.get(to);
  if (!t) return { ok: false, error: `la unidad destino «${to}» no está en el diccionario maestro` };
  if (t.dim !== from.dim) return { ok: false, error: `no se puede convertir ${DIM_LABEL[from.dim]} (${from.code}) a ${DIM_LABEL[t.dim]} (${t.code})` };
  const mult = clean((factor * from.toBase) / t.toBase);
  const value = clean(qty * mult);
  const src = label || (factor === 1 ? from.code : `${fmt(factor)} ${from.code}`);
  return { ok: true, value, mult, rule: mult === 1 && src === t.code ? `${t.code} (sin conversión)` : `1 ${src} = ${fmt(mult)} ${t.code}` };
}
/** Quita el ruido de coma flotante (0.1*3 → 0.3) sin perder precisión real. */
export const clean = (x: number) => Number(x.toPrecision(12));

/** Unidades de la app (lista cerrada de products.unit) que son unidades canónicas. */
export const APP_UNITS = UNITS as readonly string[];
export const isCountLike = (code: string) => ["u", "caja", "pack", "bolsa", "docena", "millar"].includes(code);
export const describeCanon = (code: string) => { const c = CANON_BY.get(code); return c ? `${c.code} (${c.label})` : code; };
export const MASTER_TABLE = () => Object.entries(MASTER_ALIAS).map(([alias, code]) => ({ alias, code })).sort((a, b) => a.code.localeCompare(b.code) || a.alias.localeCompare(b.alias));
export const MASTER_AMBIGUOUS_TABLE = () => Object.entries(MASTER_AMBIGUOUS).map(([alias, v]) => ({ alias, ...v }));
