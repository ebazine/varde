// Getting parties out of documents: PDF and Word files, e-mails, web pages and plain text.
// A document either holds a table (a supplier register, a staff list, a board list) – then it
// goes through the normal column matching – or running text, in which the names are found
// (extract.js) and shown for review.
import { Worker } from 'node:worker_threads';
import { decodeText, readTable, sniffFormat } from './tables.js';

export const DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'txt', 'text', 'eml', 'htm', 'html', 'md'];
const HEADER_WORDS = /^(no\.?|#|s\/n|sn|ref(?:erence)?|id|name|full name|names|supplier|supplier name|vendor|vendor name|company|company name|organi[sz]ation|organi[sz]ation name|consultant|consultant name|contractor|partner|partner name|staff|employee|employee name|beneficiary|member|board member|director|position|role|title|function|country|nationality|citizenship|date of birth|dob|birth date|born|tin|tax id|tax no|registration|registration no|reg\.? no|rdb no|passport|passport no|national id|id no|address|location|district|city|phone|telephone|e-?mail|contact|contract no|amount|value|category|type|sector|service|services)\.?:?$/i;

// ---------------------------------------------------------------- PDF
function readPdfRuns(buf, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../workers/doc-worker.js', import.meta.url), { workerData: { data: Buffer.from(buf) }, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(t); w.terminate().catch(() => {}); fn(v); };
    const t = setTimeout(() => finish(reject, new Error('Reading the PDF took too long and was stopped.')), timeoutMs);
    w.once('message', (m) => (m.ok ? finish(resolve, m) : finish(reject, new Error(`The PDF could not be read: ${m.error}`))));
    w.once('error', (e) => finish(reject, new Error(`The PDF could not be read: ${e.message}`)));
    w.once('exit', (code) => finish(reject, new Error(`The PDF could not be read (reader stopped, code ${code}).`)));
  });
}

// Group text runs into lines (same baseline) and cells (separated by a wide gap).
export function layoutLines(items) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const tol = Math.max(2, (it.h || 10) * 0.45);
    const line = lines.find((l) => Math.abs(l.y - it.y) <= tol);
    if (line) line.items.push(it); else lines.push({ y: it.y, items: [it] });
  }
  lines.sort((a, b) => b.y - a.y);
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    const cells = [];
    let cur = null;
    for (const it of l.items) {
      const gap = cur ? it.x - (cur.x2) : Infinity;
      const h = it.h || 10;
      if (cur && gap < Math.max(4, h * 0.9)) {
        cur.s += (gap > h * 0.12 && !cur.s.endsWith(' ') && !it.s.startsWith(' ') ? ' ' : '') + it.s;
        cur.x2 = it.x + it.w;
      } else {
        cur = { s: it.s, x: it.x, x2: it.x + it.w };
        cells.push(cur);
      }
    }
    l.cells = cells.map((c) => ({ ...c, s: c.s.replace(/\s+/g, ' ').trim() })).filter((c) => c.s);
    l.text = l.cells.map((c) => c.s).join('  ');
  }
  return lines;
}

const isHeaderCell = (s) => HEADER_WORDS.test(String(s).trim());

// Find a table under a header row; rows are built by column position, and wrapped cell text
// (a line with an empty first column) is joined to the row above.
export function tableFromPdfPages(pages) {
  const all = [];
  for (const p of pages) for (const l of layoutLines(p.items)) all.push({ ...l, page: p.n });
  let hi = -1;
  for (let i = 0; i < all.length; i++) {
    const hits = all[i].cells.filter((c) => isHeaderCell(c.s)).length;
    if (all[i].cells.length >= 2 && hits >= 2 && hits >= all[i].cells.length * 0.5) { hi = i; break; }
  }
  if (hi < 0) return null;
  const header = all[hi].cells;
  const headerText = header.map((c) => c.s.toLowerCase()).join('|');
  const starts = header.map((c) => c.x);
  // a column starts halfway between the end of the previous heading and the start of its own
  const bounds = starts.map((x, i) => (i === 0 ? -Infinity : (header[i - 1].x2 + x) / 2));
  const colOf = (x) => { let k = 0; for (let i = 0; i < bounds.length; i++) if (x >= bounds[i] - 2) k = i; return k; };
  const rows = [];
  let misses = 0;
  let prevY = null, prevPage = null, prevFilled = 0;
  for (let i = hi + 1; i < all.length; i++) {
    const l = all[i];
    if (l.cells.map((c) => c.s.toLowerCase()).join('|') === headerText) continue; // header repeated on the next page
    if (/^page \d+( of \d+)?$/i.test(l.text) || /^\d+$/.test(l.text) && l.cells.length === 1) continue;
    const row = Array(header.length).fill('');
    for (const c of l.cells) { const k = colOf(c.x); row[k] = row[k] ? `${row[k]} ${c.s}` : c.s; }
    const filled = row.filter(Boolean).length;
    if (filled === 0) continue;
    // wrapped cell text: a line that fills fewer columns than the row above, sits right under it
    // and leaves the first column empty (or only continues the name) belongs to that row
    const h = l.items[0]?.h || 10;
    const close = prevY != null && prevPage === l.page && prevY - l.y < h * 1.9;
    if (rows.length && close && filled < prevFilled && (!row[0] || filled === 1)) {
      const prev = rows[rows.length - 1];
      row.forEach((v, k) => { if (v) prev[k] = prev[k] ? (/[-/]$/.test(prev[k]) ? `${prev[k]}${v}` : `${prev[k]} ${v}`) : v; });
      prevY = l.y;
      continue;
    }
    if (filled < 2 && header.length > 2) { if (++misses > 6 && rows.length) break; continue; }
    misses = 0;
    rows.push(row);
    prevY = l.y; prevPage = l.page; prevFilled = filled;
  }
  if (rows.length < 1) return null;
  return { headers: header.map((c, i) => c.s || `Column ${i + 1}`), rows, page: all[hi].page };
}

// ---------------------------------------------------------------- Word
function xmlText(x) {
  return x.replace(/<w:tab\/>/g, ' ').replace(/<w:br\/>|<w:cr\/>/g, ' ').replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g, '\u0001$1\u0002')
    .replace(/[^\u0001\u0002]*\u0001([\s\S]*?)\u0002/g, '$1').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

async function readDocx(buf) {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buf);
  const f = zip.file('word/document.xml');
  if (!f) throw new Error('This is not a Word document (word/document.xml missing).');
  const xml = await f.async('string');
  const tables = [];
  for (const m of xml.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)) {
    const rows = [...m[1].matchAll(/<w:tr[ >]([\s\S]*?)<\/w:tr>/g)].map((r) => [...r[1].matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map((c) => {
      // one text per paragraph, joined with "; " so lists inside a cell stay readable
      const paras = [...c[1].matchAll(/<w:p[ >]([\s\S]*?)<\/w:p>/g)].map((p) => xmlText(p[1])).filter(Boolean);
      return paras.join('; ');
    }));
    if (rows.length) tables.push(rows);
  }
  const body = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, '');
  const text = [...body.matchAll(/<w:p[ >]([\s\S]*?)<\/w:p>/g)].map((p) => {
    const t = xmlText(p[1]);
    return /<w:numPr>/.test(p[1]) ? `- ${t}` : t;
  }).join('\n');
  return { tables, text };
}

function bestTable(tables) {
  const scored = tables.filter((t) => t.length >= 2 && Math.max(...t.map((r) => r.length)) >= 2)
    .map((t) => ({ t, score: t.length + (t[0].filter(isHeaderCell).length >= 1 ? 50 : 0) }))
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  const t = scored[0].t;
  const width = Math.max(...t.map((r) => r.length));
  const pad = (r) => r.concat(Array(width - r.length).fill(''));
  const hasHeader = t[0].filter(isHeaderCell).length >= 1;
  return hasHeader
    ? { headers: pad(t[0]).map((h, i) => h || `Column ${i + 1}`), rows: t.slice(1).map(pad) }
    : { headers: Array.from({ length: width }, (_, i) => `Column ${i + 1}`), rows: t.map(pad) };
}

// ---------------------------------------------------------------- e-mail and text
function emailBody(text) {
  // drop the header block of an .eml file and quoted-printable soft breaks
  const m = /^(?:[A-Za-z-]+:.*\r?\n(?:[ \t].*\r?\n)*)+\r?\n/.exec(text);
  let body = m && /^(from|to|subject|date|received|message-id|mime-version):/im.test(m[0]) ? text.slice(m[0].length) : text;
  if (/content-transfer-encoding:\s*quoted-printable/i.test(text)) body = body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return body.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
}

// Read a document. Returns { kind: 'table', headers, rows, label, note } or
// { kind: 'text', text, label, note }.
export async function readDocument(buf, fileName = '') {
  const b = Buffer.from(buf);
  if (!b.length) throw new Error('The file is empty.');
  const ext = (/\.([a-z0-9]+)$/i.exec(fileName) || [])[1]?.toLowerCase() || '';
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') {
    const res = await readPdfRuns(b);
    const chars = res.pages.reduce((n, p) => n + p.items.reduce((m, it) => m + it.s.length, 0), 0);
    if (chars < 20) {
      throw new Error('This PDF has no text layer – it is probably a scan or a photo. Open it in a program that can recognise text (OCR) and save it again, or type or paste the names instead.');
    }
    const table = tableFromPdfPages(res.pages);
    const label = `PDF, ${res.numPages} page${res.numPages === 1 ? '' : 's'}${res.truncated ? ' (first 300 read)' : ''}`;
    if (table && table.rows.length >= 2) return { kind: 'table', ...table, label, note: `Table found on page ${table.page}${res.numPages > 1 ? ' and following pages' : ''}.` };
    const text = res.pages.map((p) => layoutLines(p.items).map((l) => l.cells.map((c) => c.s).join(' – ')).join('\n')).join('\n');
    return { kind: 'text', text, label, note: 'No table found – names were looked for in the text.' };
  }
  const fmt = sniffFormat(b, fileName);
  if (fmt === 'xlsx' && ext === 'docx' || (b[0] === 0x50 && b[1] === 0x4b && b.toString('latin1').includes('word/document.xml'))) {
    const d = await readDocx(b);
    const table = bestTable(d.tables);
    if (table && table.rows.length >= 1) return { kind: 'table', ...table, label: 'Word document', note: `Table found${d.tables.length > 1 ? ` (the largest of ${d.tables.length})` : ''}.` };
    return { kind: 'text', text: d.text, label: 'Word document', note: 'No table found – names were looked for in the text.' };
  }
  if (b[0] === 0xd0 && b[1] === 0xcf && ext === 'doc') throw new Error('Old Word files (.doc) cannot be read. Open the file in Word and save it as .docx, or copy the text and paste it.');
  if (ext === 'msg') throw new Error('Outlook message files cannot be read. In Outlook, use File → Save As → Text Only, or copy the text and paste it.');
  if (fmt === 'html' || /^(html?)$/.test(ext)) {
    try { const t = await readTable(b, fileName || 'page.html'); if (t.rows.length >= 3) return { kind: 'table', headers: t.rows[0].map((h, i) => String(h || `Column ${i + 1}`)), rows: t.rows.slice(1), label: 'Web page', note: 'Table found.' }; } catch { /* fall back to text */ }
    return { kind: 'text', text: decodeText(b).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'), label: 'Web page', note: 'Names were looked for in the text.' };
  }
  if (['xls', 'xlsx', 'xlsb', 'ods', 'xml2003'].includes(fmt)) throw new Error('This is a spreadsheet – choose "Spreadsheet or CSV" instead.');
  const text = decodeText(b);
  if (/\0/.test(text.slice(0, 2000))) throw new Error('This file type cannot be read. Use a PDF, Word (.docx), text or e-mail (.eml) file, or paste the text.');
  return { kind: 'text', text: ext === 'eml' || /^(from|received|return-path|message-id):/im.test(text.slice(0, 500)) ? emailBody(text) : text, label: ext === 'eml' ? 'E-mail' : 'Text file', note: 'Names were looked for in the text.' };
}
