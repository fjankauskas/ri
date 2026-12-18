// CSV para Excel en español («;» y BOM) con las filas que no se van a importar y su motivo, para corregirlas en el archivo original.
import { cellText } from "./text";
import { STATUS_LABEL, importable, type RowResult } from "./engine";
const q = (v: unknown) => { const s = cellText(v); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function problemsCsv(rows: RowResult[], headers: string[]): string {
  const bad = rows.filter((r) => !importable(r));
  const head = ["Hoja", "Fila", "Estado", "Motivo", ...headers];
  const lines = bad.map((r) => [r.sheet, r.line, STATUS_LABEL[r.status], r.messages.filter((m) => m.level !== "info" || r.status === "excluded").map((m) => m.text).join(" | "), ...headers.map((h) => r.original[h] ?? "")]);
  return "﻿" + [head, ...lines].map((l) => l.map(q).join(";")).join("\r\n") + "\r\n";
}
