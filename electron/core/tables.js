// One way to read a table from any file people are likely to have: Excel 2007 and later
// (.xlsx, .xlsm, .xltx), Excel 97–2003 (.xls), Excel binary (.xlsb), OpenDocument (.ods),
// Excel 2003 XML, HTML tables saved with an .xls name, and CSV, TSV or text exports in UTF-8,
// UTF-16 or Windows-1252 with comma, semicolon, tab or pipe separators.
// The format is recognised from the file's content, not only its name.
import { Worker } from 'node:worker_threads';

export const TABLE_EXTENSIONS = ['xlsx', 'xlsm', 'xltx', 'xls', 'xlsb', 'ods', 'csv', 'tsv', 'tab', 'txt', 'xml', 'htm', 'html'];
export const FORMAT_LABELS = {
  xlsx: 'Excel workbook (.xlsx)',
  xls: 'Excel 97–2003 workbook (.xls)',
  xlsb: 'Excel binary workbook (.xlsb)',
  ods: 'OpenDocument spreadsheet (.ods)',
  xml2003: 'Excel 2003 XML spreadsheet',
  html: 'Web page table saved as a spreadsheet',
  csv: 'Text file with separators (CSV)',
};
const SHEET_TIMEOUT_MS = 90_000;

// ---------------------------------------------------------------- text
const CP1252 = (() => { try { return new TextDecoder('windows-1252'); } catch { return null; } })();

export function decodeText(input) {
  if (typeof input === 'string') return input.replace(/^﻿/, '');
  const b = Buffer.from(input);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString('utf8');
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2)).swap16().toString('utf16le');
  // UTF-16 without a byte order mark: every other byte is zero in Latin text
  const probe = b.subarray(0, Math.min(b.length, 400));
  let zOdd = 0, zEven = 0;
  for (let i = 0; i < probe.length; i++) if (probe[i] === 0) { if (i % 2) zOdd++; else zEven++; }
  if (probe.length >= 20 && zOdd > probe.length * 0.3 && zEven < probe.length * 0.05) return b.toString('utf16le');
  if (probe.length >= 20 && zEven > probe.length * 0.3 && zOdd < probe.length * 0.05) return Buffer.from(b.subarray(0, b.length - (b.length % 2))).swap16().toString('utf16le');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* not UTF-8 */ }
  return CP1252 ? CP1252.decode(b) : b.toString('latin1');
}

// Guess the separator from the first lines: the candidate that splits most lines into the
// same number of columns wins. Excel's "sep=;" first line is honoured.
export function sniffDelimiter(text) {
  const m = /^sep=(.)\r?\n/i.exec(text);
  if (m) return { delimiter: m[1], skipFirst: true };
  const lines = [];
  let inQ = false, cur = '';
  for (let i = 0; i < text.length && lines.length < 25; i++) {
    const c = text[i];
    if (c === '"') inQ = !inQ;
    if (c === '\n' && !inQ) { lines.push(cur); cur = ''; } else cur += c;
  }
  if (cur && lines.length < 25) lines.push(cur);
  const count = (line, d) => { let n = 0, q = false; for (const c of line) { if (c === '"') q = !q; else if (c === d && !q) n++; } return n; };
  let best = { delimiter: ',', score: -1 };
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.filter((l) => l.trim()).map((l) => count(l, d));
    if (!counts.length || !counts[0]) continue;
    const same = counts.filter((n) => n === counts[0]).length / counts.length;
    const score = same * 10 + Math.min(counts[0], 50) / 10;
    if (score > best.score) best = { delimiter: d, score };
  }
  return { delimiter: best.delimiter, skipFirst: false };
}

// RFC 4180: quoted fields, doubled quotes, separators and line breaks inside quotes.
export function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"' && field === '') q = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}

// ---------------------------------------------------------------- format
export function sniffFormat(input, fileName = '') {
  const b = Buffer.from(input);
  const ext = (/\.([a-z0-9]+)$/i.exec(fileName || '') || [])[1]?.toLowerCase() || '';
  if (b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return 'xls';
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05)) {
    const s = b.toString('latin1');
    if (s.includes('application/vnd.oasis.opendocument.spreadsheet')) return 'ods';
    if (s.includes('xl/workbook.bin')) return 'xlsb';
    return 'xlsx';
  }
  const head = decodeText(b.subarray(0, 8192)).trimStart().slice(0, 4000).toLowerCase();
  if (head.startsWith('<?xml') || head.startsWith('<workbook')) {
    if (head.includes('urn:schemas-microsoft-com:office:spreadsheet')) return 'xml2003';
    return 'xml';
  }
  if (/^<(!doctype html|html|table|meta|head|body)/.test(head) || (/^xls$/.test(ext) && head.includes('<table'))) return 'html';
  if (head.startsWith('{') || head.startsWith('[')) return 'json';
  return 'csv';
}

// ---------------------------------------------------------------- readers
async function readOoxml(buf, sheet) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(buf));
  const rowsOf = (ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals = [];
      for (let c = 1; c <= ws.columnCount; c++) {
        let v = row.getCell(c).value;
        if (v && typeof v === 'object') {
          if (v instanceof Date) v = v.toISOString().slice(0, 10);
          else if (v.richText) v = v.richText.map((t) => t.text).join('');
          else if (v.text != null) v = v.text;
          else if (v.result != null) v = v.result instanceof Date ? v.result.toISOString().slice(0, 10) : v.result;
          else if (v.error) v = '';
          else v = String(v);
        }
        vals.push(v == null ? '' : v);
      }
      while (vals.length && (vals[vals.length - 1] === '' || vals[vals.length - 1] == null)) vals.pop();
      rows[n - 1] = vals;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    return rows;
  };
  const names = wb.worksheets.map((w) => w.name);
  let ws = sheet ? wb.getWorksheet(sheet) : null;
  if (!ws) ws = wb.worksheets.find((w) => w.actualRowCount >= 2) || wb.worksheets[0];
  if (!ws) throw new Error('The workbook has no worksheets');
  return { sheetNames: names, sheet: ws.name, rows: rowsOf(ws) };
}

export function readWithSheetJS(buf, sheet = null, { timeoutMs = SHEET_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(buf);
    const w = new Worker(new URL('../workers/sheet-worker.js', import.meta.url), {
      workerData: { data, sheet }, resourceLimits: { maxOldGenerationSizeMb: 1536 },
    });
    let settled = false;
    const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(t); w.terminate().catch(() => {}); fn(v); };
    const t = setTimeout(() => finish(reject, new Error('Reading the file took too long and was stopped. Save it as .xlsx or CSV and try again.')), timeoutMs);
    w.once('message', (m) => (m.ok ? finish(resolve, { sheetNames: m.sheetNames, sheet: m.sheet, rows: m.rows }) : finish(reject, new Error(`The file could not be read: ${m.error}`))));
    w.once('error', (e) => finish(reject, new Error(`The file could not be read: ${e.message}`)));
    w.once('exit', (code) => finish(reject, new Error(`The file could not be read (reader stopped, code ${code}).`)));
  });
}

// Read a table. Returns { format, label, sheetNames, sheet, rows } where rows are arrays of
// strings and numbers (dates as YYYY-MM-DD). onProgress receives { phase: 'reading', ... }.
export async function readTable(input, fileName = '', { sheet = null, onProgress = () => {} } = {}) {
  const buf = Buffer.from(input);
  if (!buf.length) throw new Error('The file is empty.');
  const format = sniffFormat(buf, fileName);
  const label = FORMAT_LABELS[format] || format;
  onProgress({ phase: 'reading', format, label, size: buf.length });
  if (format === 'json' || format === 'xml') {
    throw new Error(`This is a ${format.toUpperCase()} file, not a table. Choose an Excel or CSV file${format === 'xml' ? ', or import the XML into the list it belongs to' : ''}.`);
  }
  let res;
  if (format === 'csv') {
    const text = decodeText(buf);
    const { delimiter, skipFirst } = sniffDelimiter(text);
    const rows = parseDelimited(skipFirst ? text.replace(/^[^\n]*\n/, '') : text, delimiter);
    res = { sheetNames: [], sheet: null, rows, delimiter };
  } else if (format === 'xlsx') {
    try { res = await readOoxml(buf, sheet); } catch (e) {
      // strict Open XML, unusual writers: let the second reader try before giving up
      try { res = await readWithSheetJS(buf, sheet); } catch { throw new Error(`The Excel file could not be read: ${e.message}`); }
    }
  } else {
    res = await readWithSheetJS(buf, sheet);
  }
  const nonEmpty = res.rows.filter((r) => r.some((c) => String(c ?? '').trim() !== '')).length;
  onProgress({ phase: 'reading', format, label, size: buf.length, rows: nonEmpty, sheet: res.sheet });
  return { format, label, ...res };
}
