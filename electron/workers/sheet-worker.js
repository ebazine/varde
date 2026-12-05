// Reads one spreadsheet file in a separate, short-lived thread and returns plain rows.
// Formats: Excel 97–2003 (.xls), Excel binary (.xlsb), OpenDocument (.ods), Excel 2003 XML,
// HTML tables saved as .xls, and Office Open XML when ExcelJS cannot read it.
//
// The spreadsheet library (SheetJS 0.18.5, the last release published to npm) has two known
// issues with deliberately crafted files: prototype pollution and a slow regular expression.
// Running it here keeps both contained: this thread has its own JavaScript realm, built-in
// prototypes are frozen before the library loads, the thread is ended after one file, the
// caller stops it after a time limit, and only plain values (strings, numbers) come back.
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';

for (const o of [Object.prototype, Array.prototype, Function.prototype]) Object.freeze(o);

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

const pad = (n) => String(n).padStart(2, '0');
// Excel serial day number to ISO date (1900 or 1904 date system), independent of time zone.
function serialToIso(v, date1904) {
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(base + Math.round(v * 86400000));
  const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const secs = Math.round((v % 1) * 86400);
  return secs ? `${iso} ${pad(Math.floor(secs / 3600))}:${pad(Math.floor((secs % 3600) / 60))}` : iso;
}

function cellValue(cell, date1904) {
  if (!cell) return '';
  switch (cell.t) {
    case 's': case 'str': return cell.v == null ? '' : String(cell.v);
    case 'b': return cell.v ? 'TRUE' : 'FALSE';
    case 'e': return '';
    case 'd': return cell.v instanceof Date ? cell.v.toISOString().slice(0, 10) : String(cell.v);
    case 'n': {
      if (cell.z && XLSX.SSF.is_date(cell.z)) return serialToIso(cell.v, date1904);
      return cell.v;
    }
    default: return cell.v == null ? '' : String(cell.v);
  }
}

function sheetRows(ws, date1904) {
  if (!ws || !ws['!ref']) return [];
  const range = XLSX.utils.decode_range(ws['!ref']);
  const rows = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row = [];
    let last = -1;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const v = cellValue(ws[XLSX.utils.encode_cell({ r, c })], date1904);
      row.push(v);
      if (v !== '' && v != null) last = row.length - 1;
    }
    rows.push(row.slice(0, last + 1));
  }
  // drop trailing empty rows
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return rows;
}

try {
  const { data, sheet = null } = workerData;
  const wb = XLSX.read(Buffer.from(data), { type: 'buffer', cellDates: false, cellNF: true, cellText: false, raw: true, codepage: 1252 });
  const date1904 = !!wb.Workbook?.WBProps?.date1904;
  const names = wb.SheetNames || [];
  let chosen = sheet && names.includes(sheet) ? sheet : null;
  let rows = chosen ? sheetRows(wb.Sheets[chosen], date1904) : null;
  if (!chosen) {
    // the first sheet with at least two non-empty rows (lists often come with empty Sheet2/Sheet3)
    for (const n of names) {
      const r = sheetRows(wb.Sheets[n], date1904);
      if (r.filter((x) => x.length).length >= 2) { chosen = n; rows = r; break; }
    }
    if (!chosen && names.length) { chosen = names[0]; rows = sheetRows(wb.Sheets[chosen], date1904); }
  }
  parentPort.postMessage({ ok: true, sheetNames: [...names], sheet: chosen, rows: rows || [] });
} catch (e) {
  const msg = String(e?.message || e);
  parentPort.postMessage({ ok: false, error: /password|encrypt/i.test(msg) ? 'The workbook is password-protected. Open it in Excel, remove the password and save it again.' : msg });
}
