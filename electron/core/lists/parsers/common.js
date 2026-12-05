import { XMLParser } from 'fast-xml-parser';
import { toIso2, parseDate, uniq, text } from '../../util.js';

import { decodeText, sniffDelimiter, parseDelimited, readTable } from '../../tables.js';
export { decodeText };

export function xmlParse(buf, arrayTags = []) {
  const set = new Set(arrayTags);
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@',
    removeNSPrefix: true,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    processEntities: true,
    htmlEntities: true,
    isArray: (name) => set.has(name),
  });
  return parser.parse(decodeText(buf));
}

// Find all string values under keys matching a regex (deep).
export function deepFind(obj, re, out = []) {
  if (obj == null || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    if (re.test(k)) {
      for (const x of Array.isArray(v) ? v : [v]) {
        const t = text(x);
        if (t) out.push(t);
        else if (x && typeof x === 'object') deepFind(x, /.*/, out);
      }
    } else if (v && typeof v === 'object') deepFind(v, re, out);
  }
  return out;
}

const joinNonEmpty = (parts, sep = ' ') => parts.map((p) => text(p)).filter(Boolean).join(sep).replace(/\s+/g, ' ').trim();
export { joinNonEmpty };

// Normalise a parsed record into the canonical entry structure.
export function buildEntry(r, { dayFirst = true } = {}) {
  const names = [];
  const seen = new Set();
  for (const n of r.names || []) {
    const full = String(n.full || '').replace(/\s+/g, ' ').trim();
    if (!full || full.length < 2) continue;
    const key = full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push({ full, kind: n.kind || 'alias' });
  }
  if (!names.length) return null;
  if (!names.some((n) => n.kind === 'primary')) names[0].kind = 'primary';
  const dobs = uniq((r.dobs || []).map((d) => {
    if (d && typeof d === 'object' && d.value) return d.value;
    return parseDate(d, { dayFirst })?.value;
  }));
  const iso = (xs) => uniq((xs || []).map((x) => toIso2(x)).filter(Boolean));
  return {
    extId: String(r.extId),
    entityType: r.entityType || 'unknown',
    names,
    dobs,
    pobs: uniq(r.pobs || []),
    nationalities: iso(r.nationalities),
    countries: iso(r.countries),
    ids: (r.ids || []).filter((x) => x && x.number && String(x.number).trim()).map((x) => ({
      type: x.type ? String(x.type).trim() : null,
      number: String(x.number).trim(),
      country: x.country ? toIso2(x.country) || String(x.country) : null,
    })),
    addresses: uniq(r.addresses || []),
    programs: uniq(r.programs || []),
    listedOn: r.listedOn ? (parseDate(r.listedOn, { dayFirst })?.value || String(r.listedOn)) : null,
    remarks: r.remarks ? String(r.remarks).slice(0, 4000) : null,
    gender: r.gender ? String(r.gender)[0].toUpperCase() : null,
    links: (r.links || []).filter((l) => l && l.name),
    // own lists only: end of a time-limited listing (e.g. a debarment period) and the basis for listing
    validUntil: r.validUntil ? (parseDate(r.validUntil, { dayFirst })?.value || undefined) : undefined,
    basis: r.basis ? String(r.basis).slice(0, 2000) : undefined,
    extra: r.extra || undefined,
  };
}

// RFC 4180 CSV parser (quoted fields, embedded newlines, separator guessed when not given).
export function parseCsv(input, delimiter = null) {
  const s = decodeText(input);
  if (delimiter) return parseDelimited(s, delimiter);
  const d = sniffDelimiter(s);
  return parseDelimited(d.skipFirst ? s.replace(/^[^\n]*\n/, '') : s, d.delimiter);
}

export function rowsToObjects(rows, headerRowIndex = 0) {
  const header = rows[headerRowIndex].map((h) => String(h).trim());
  return rows.slice(headerRowIndex + 1).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = r[i] != null ? String(r[i]).trim() : ''; });
    return o;
  });
}

// Read a worksheet from any spreadsheet format (kept for older callers; see tables.js).
export async function readXlsxRows(buf, sheetName = null, fileName = '') {
  const t = await readTable(buf, fileName, { sheet: sheetName });
  return { rows: t.rows, sheetNames: t.sheetNames };
}

export const splitAliases = (s) => String(s || '')
  .split(/\s*(?:;|\|)\s*/)
  .map((x) => x.trim())
  .filter(Boolean);
