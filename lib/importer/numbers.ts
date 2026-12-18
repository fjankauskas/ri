// Números, precios, monedas y fechas tal como vienen en planillas argentinas y de otros países.
import { key, unitKey } from "./text";

/** "es" = 1.234,56 (Argentina) · "en" = 1,234.56 · "auto" = se deduce del archivo; si no se puede, se pregunta. */
export type NumFmt = "auto" | "es" | "en";
export const NUMFMT_LABEL: Record<NumFmt, string> = { auto: "Automático", es: "1.234,56 (coma decimal)", en: "1,234.56 (punto decimal)" };

export type NumParse =
  | { ok: true; value: number; rest: string; how?: string }
  | { ok: false; ambiguous: true; raw: string; rest: string; asEs: number; asEn: number }
  | { ok: false; ambiguous?: false; error: string };

/** Separa "5.000 g" → número "5.000" y resto "g". Acepta signo, paréntesis contables y espacios de miles. */
function split(raw: string): { num: string; rest: string; neg: boolean } | null {
  let s = raw.replace(/ /g, " ").trim();
  let neg = false;
  const par = s.match(/^\((.*)\)$/); if (par) { neg = true; s = par[1].trim(); }
  const m = s.match(/^([-+−]?)\s*(\d[\d.,\s']*\d|\d)\s*(.*)$/);
  if (!m) return null;
  if (m[1] === "-" || m[1] === "−") neg = !neg;
  let rest = m[3].trim();
  if (rest.startsWith("-") && !rest.slice(1).trim()) { neg = !neg; rest = ""; }
  return { num: m[2].replace(/[\s']/g, ""), rest, neg };
}

/** Interpreta un número escrito. Con fmt "auto", "1.500" y "1,500" quedan ambiguos (¿mil quinientos o uno coma cinco?). */
export function parseNumber(raw: unknown, fmt: NumFmt): NumParse {
  if (typeof raw === "number") return Number.isFinite(raw) ? { ok: true, value: raw, rest: "" } : { ok: false, error: "no es un número" };
  const text = String(raw ?? "").trim();
  if (!text) return { ok: false, error: "vacío" };
  const p = split(text);
  if (!p) return { ok: false, error: `«${text}» no es un número` };
  const sgn = p.neg ? -1 : 1, x = p.num;
  const dots = (x.match(/\./g) ?? []).length, commas = (x.match(/,/g) ?? []).length;
  const groupsOk = (sep: string) => x.split(sep).slice(1).every((g) => g.length === 3) && x.split(sep)[0].length >= 1 && x.split(sep)[0].length <= 3;
  const done = (v: number, how?: string): NumParse => (Number.isFinite(v) ? { ok: true, value: sgn * v, rest: p.rest, how } : { ok: false, error: `«${text}» no es un número` });
  if (!dots && !commas) return done(Number(x));
  if (dots && commas) {
    const dec = x.lastIndexOf(",") > x.lastIndexOf(".") ? "," : ".";
    const th = dec === "," ? "." : ",";
    const [int, frac] = [x.slice(0, x.lastIndexOf(dec)), x.slice(x.lastIndexOf(dec) + 1)];
    if (int.includes(dec) || !int.split(th).slice(1).every((g) => g.length === 3)) return { ok: false, error: `«${text}» tiene separadores mezclados` };
    if (fmt !== "auto" && (fmt === "es") !== (dec === ",")) return { ok: false, error: `«${text}» no respeta el formato ${fmt === "es" ? "1.234,56" : "1,234.56"}` };
    return done(Number(int.split(th).join("") + "." + frac));
  }
  const sep = dots ? "." : ",", count = dots || commas;
  if (count > 1) { // 1.234.567 o 1,234,567: separador de miles
    if (!groupsOk(sep)) return { ok: false, error: `«${text}» no es un número válido` };
    if (fmt !== "auto" && (fmt === "es") !== (sep === ".")) return { ok: false, error: `«${text}» no respeta el formato ${fmt === "es" ? "1.234,56" : "1,234.56"}` };
    return done(Number(x.split(sep).join("")));
  }
  const [a, b] = x.split(sep);
  const asDecimal = Number(a + "." + b), asThousands = Number(a + b);
  if (fmt === "es") return sep === "," ? done(asDecimal) : (b.length === 3 && groupsOk(".") ? done(asThousands) : done(asDecimal, "punto tomado como decimal"));
  if (fmt === "en") return sep === "." ? done(asDecimal) : (b.length === 3 && groupsOk(",") ? done(asThousands) : done(asDecimal, "coma tomada como decimal"));
  // automático: solo es ambiguo si hay exactamente 3 dígitos después del separador y la parte entera no es 0
  if (b.length === 3 && groupsOk(sep) && Number(a) !== 0) {
    return { ok: false, ambiguous: true, raw: text, rest: p.rest, asEs: sgn * (sep === "." ? asThousands : asDecimal), asEn: sgn * (sep === "." ? asDecimal : asThousands) };
  }
  return done(asDecimal);
}

/** Pista de formato que aporta un número escrito: "2,5" → es; "2.5" → en; "1.500" → ninguna. */
export function formatEvidence(raw: unknown): "es" | "en" | null {
  if (typeof raw !== "string") return null;
  const p = split(raw.trim().replace(/^(u\$s|u\$d|us\$|usd|ars|eur|brl|uyu|r\$|\$u|\$|€|£)\s*/i, "")); if (!p) return null;
  const x = p.num, d = (x.match(/\./g) ?? []).length, c = (x.match(/,/g) ?? []).length;
  if (d && c) return x.lastIndexOf(",") > x.lastIndexOf(".") ? "es" : "en";
  if (d > 1) return "es"; if (c > 1) return "en";
  if (d === 1) { const [a, b] = x.split("."); return b.length !== 3 || Number(a) === 0 ? "en" : null; }
  if (c === 1) { const [a, b] = x.split(","); return b.length !== 3 || Number(a) === 0 ? "es" : null; }
  return null;
}

// ---------- monedas ----------
export const CURRENCIES = ["ARS", "USD", "EUR", "BRL", "UYU", "CLP", "PYG", "BOB", "PEN", "MXN", "COP", "GBP", "CNY"] as const;
const CUR_ALIAS: Record<string, string> = {};
const cur = (code: string, ...al: string[]) => { for (const a of [code, ...al]) CUR_ALIAS[key(a)] = code; };
cur("ARS", "ar$", "peso", "pesos", "peso argentino", "pesos argentinos", "ars$");
cur("USD", "us$", "u$s", "u$d", "usd$", "dolar", "dolares", "dólar", "dólares", "us dolar", "dolar estadounidense", "u s d");
cur("EUR", "€", "euro", "euros");
cur("BRL", "r$", "real", "reales");
cur("UYU", "$u", "peso uruguayo", "pesos uruguayos");
cur("CLP", "peso chileno", "pesos chilenos");
cur("GBP", "£", "libra esterlina");
for (const c of CURRENCIES) CUR_ALIAS[key(c)] = c;

/** Moneda a partir del texto ("U$S", "dólares", "ARS"). "$" solo es la moneda por defecto de la empresa. */
export function resolveCurrency(raw: string, org: { alias: string; code: string }[], def: string): { ok: true; code: string; rule?: string } | { ok: false; error: string } {
  const t = raw.trim(); if (!t) return { ok: true, code: def };
  if (t === "$") return { ok: true, code: def, rule: `«$» = ${def} (moneda por defecto)` };
  const k = key(t) || t.toLowerCase();
  const o = org.find((a) => key(a.alias) === k || a.alias.trim().toLowerCase() === t.toLowerCase());
  if (o) return { ok: true, code: o.code, rule: `«${t}» = ${o.code} (diccionario de la empresa)` };
  const m = CUR_ALIAS[k] ?? CUR_ALIAS[t.toLowerCase()];
  if (m) return { ok: true, code: m, rule: m === t.toUpperCase() ? undefined : `«${t}» = ${m}` };
  return { ok: false, error: `moneda desconocida «${t}»` };
}

/** Precio con símbolo o código de moneda pegado: "$ 1.200,50", "USD 3.5", "1200 ARS", "U$S 10". */
export function parsePrice(raw: unknown, fmt: NumFmt): { num: NumParse; currency: string } {
  if (typeof raw === "number") return { num: parseNumber(raw, fmt), currency: "" };
  let s = String(raw ?? "").replace(/ /g, " ").trim();
  let currency = "";
  const pre = s.match(/^(u\$s|u\$d|us\$|usd|ars|eur|brl|uyu|r\$|\$u|\$|€|£)\s*/i);
  if (pre) { currency = pre[1]; s = s.slice(pre[0].length); }
  const neg = s.match(/^-\s*(u\$s|u\$d|us\$|usd|ars|\$|€)\s*/i); // "-$ 10"
  if (neg && !currency) { currency = neg[1]; s = "-" + s.slice(neg[0].length); }
  const num = parseNumber(s, fmt);
  if (num.ok && num.rest) {
    const r = num.rest;
    if (/^(u\$s|u\$d|us\$|usd|ars|eur|brl|uyu|\$|€|£|pesos?|d[oó]lares?)$/i.test(r) && !currency) return { num: { ...num, rest: "" }, currency: r };
    return { num: { ok: false, error: `«${String(raw)}» tiene texto que no es un precio` }, currency };
  }
  return { num, currency };
}

// ---------- fechas ----------
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
/** Fecha → AAAA-MM-DD. Acepta Date (Excel), AAAA-MM-DD, DD/MM/AAAA, DD/MM/AA, DD-MM-AAAA y número de serie de Excel. Siempre día/mes (Argentina). */
export function parseDateCell(raw: unknown): { ok: true; value: string | null; rule?: string } | { ok: false; error: string } {
  if (raw == null || raw === "") return { ok: true, value: null };
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return { ok: false, error: "fecha inválida" };
    return { ok: true, value: iso(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate())! };
  }
  if (typeof raw === "number") {
    if (Number.isInteger(raw) && raw > 20000 && raw < 80000) { // número de serie de Excel (1954–2119)
      const d = new Date(Date.UTC(1899, 11, 30) + raw * 86400000);
      return { ok: true, value: iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())!, rule: `número de serie de Excel ${raw}` };
    }
    return { ok: false, error: `«${raw}» no es una fecha` };
  }
  const x = String(raw).trim(); if (!x) return { ok: true, value: null };
  let m = x.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (m) { const v = iso(+m[1], +m[2], +m[3]); return v ? { ok: true, value: v } : { ok: false, error: `fecha inexistente «${x}»` }; }
  m = x.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\s.*)?$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const v = iso(y, +m[2], +m[1]);
    return v ? { ok: true, value: v, rule: m[3].length === 2 ? `año «${m[3]}» = ${y}` : undefined } : { ok: false, error: `fecha inexistente «${x}» (se lee día/mes/año)` };
  }
  m = x.match(/^(\d{1,2})[-/.](\d{4})$/); // MM/AAAA → último día del mes
  if (m) { const mo = +m[1], y = +m[2]; if (mo >= 1 && mo <= 12) { const d = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return { ok: true, value: iso(y, mo, d)!, rule: `«${x}» = último día del mes` }; } }
  return { ok: false, error: `«${x}» no es una fecha (usá DD/MM/AAAA o AAAA-MM-DD)` };
}
export const unitTokenOf = unitKey;
