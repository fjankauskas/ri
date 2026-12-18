import assert from "node:assert/strict";
import { parseArcaRows } from "../lib/arca/mis-comprobantes";
import { readCsv } from "../lib/importer/read";
// Formato anterior a 2024 (recibidos)
const old = `Fecha;Tipo;Punto de Venta;Número Desde;Número Hasta;Cód. Autorización;Tipo Doc. Emisor;Nro. Doc. Emisor;Denominación Emisor;Tipo Cambio;Moneda;Imp. Neto Gravado;Imp. Neto No Gravado;Imp. Op. Exentas;IVA;Imp. Total
03/11/2026;1 - Factura A;3;1501;1501;74123456789012;80;30500000000;PROV SA;1;$;1000,00;0,00;0,00;210,00;1210,00
04/11/2026;6 - Factura B;2;77;77;74123456789013;80;20111111112;OTRO;1.050,5;DOL;10;0;0;2,1;12,1
;;;;;;;;;;;;;;;`;
const a = parseArcaRows(readCsv(old), "Mis Comprobantes Recibidos.csv");
assert.equal(a.direction, "RECEIVED"); assert.equal(a.rows.length, 2);
assert.deepEqual([a.rows[0].issue_date, a.rows[0].cbte_tipo, a.rows[0].pto_vta, a.rows[0].number, a.rows[0].counterpart_doc, a.rows[0].net_taxed, a.rows[0].iva, a.rows[0].total], ["2026-11-03", 1, 3, 1501, "30500000000", 1000, 210, 1210]);
assert.equal(a.rows[1].currency, "DOL"); assert.equal(a.rows[1].exchange_rate, 1050.5);
// Formato nuevo (emitidos, con IVA por alícuota y título arriba)
const nu = `Mis Comprobantes Emitidos - CUIT 30712345679
Fecha de Emisión,Tipo de Comprobante,Punto de Venta,Número Desde,Número Hasta,Cód. Autorización,Tipo Doc. Receptor,Nro. Doc. Receptor,Denominación Receptor,Tipo Cambio,Moneda,Imp. Neto Gravado IVA 21%,IVA 21%,Imp. Neto Gravado Total,Imp. Neto No Gravado,Imp. Op. Exentas,Otros Tributos,Total IVA,Imp. Total
2026-11-05,11,1,9,9,75000000000001,96,30111222,Juan Perez,1,PES,0,0,0,0,0,0,0,"5000.00"`;
const b = parseArcaRows(readCsv(nu));
assert.equal(b.direction, "ISSUED"); assert.equal(b.rows.length, 1);
assert.deepEqual([b.rows[0].issue_date, b.rows[0].cbte_tipo, b.rows[0].counterpart_name, b.rows[0].total, b.rows[0].currency], ["2026-11-05", 11, "Juan Perez", 5000, "PES"]);
assert.throws(() => parseArcaRows(readCsv("a;b;c\n1;2;3")));
console.log("arca mis comprobantes: OK");
