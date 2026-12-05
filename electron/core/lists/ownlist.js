// Own lists: lists the organisation maintains itself (internal exclusion lists, debarment
// lists copied from development banks, partner-specific watch lists). Entries can be
// added, edited and removed one by one, or imported from CSV, TSV, Excel, JSON, JSON
// Lines or text pasted from a spreadsheet. Every change becomes a list version, so the
// usual diff, audit trail and list-change screening apply.
import { nowIso, sha256, stableStringify, parseJson } from '../db.js';
import { audit } from '../audit.js';
import { buildEntry, parseCsv, decodeText } from './parsers/common.js';
import { readTable, sniffFormat } from '../tables.js';
import { applyListChanges, applyListVersion } from './versioning.js';
import { toIso2, parseDate, uniq } from '../util.js';
import { normalizeText, guessEntityType, hasNonLatin } from '../matching/normalize.js';

export const EXPORT_FORMAT = 'varde-list';
const LEGACY_FORMATS = new Set([EXPORT_FORMAT, 'sanctions-screener-list']); // files exported before the rename

export const LIST_FIELDS = {
  ext_id: { label: 'Reference', hint: 'Your own id. Left empty, one is assigned (OWN-00001…).', syn: ['reference', 'ref', 'ref no', 'reference number', 'id', 'uid', 'entry id', 'case number', 'case no', 'listing id'] },
  entity_type: { label: 'Type', hint: 'person, organisation, vessel or aircraft. Left empty, it is guessed from the name.', syn: ['type', 'entity type', 'schema', 'kind', 'individual/entity', 'individual or entity', 'person or organisation', 'category'] },
  name: { label: 'Name', required: true, syn: ['name', 'full name', 'primary name', 'entity name', 'firm name', 'company name', 'name of firm', 'name of individual or entity', 'debarred entity', 'debarred firm', 'supplier name', 'caption', 'properties.name', 'names'] },
  aliases: { label: 'Other names', hint: 'Separate with ;', syn: ['aliases', 'alias', 'also known as', 'aka', 'a.k.a.', 'other names', 'former names', 'former name', 'trading names', 'trading name', 'alternative names', 'properties.alias', 'properties.previousname'] },
  weak_aliases: { label: 'Weak (low-quality) aliases', syn: ['weak aliases', 'weak alias', 'low quality aliases', 'weak aka', 'properties.weakalias'] },
  script_names: { label: 'Names in original script', syn: ['original script', 'name in original script', 'non-latin name', 'non latin name', 'native name'] },
  dob: { label: 'Date of birth', hint: 'Several with ;. Year only is fine.', syn: ['dob', 'date of birth', 'birth date', 'birthdate', 'born', 'properties.birthdate', 'dates of birth'] },
  pob: { label: 'Place of birth', syn: ['place of birth', 'birth place', 'birthplace', 'properties.birthplace'] },
  gender: { label: 'Gender', syn: ['gender', 'sex', 'properties.gender'] },
  nationality: { label: 'Nationality', syn: ['nationality', 'nationalities', 'citizenship', 'properties.nationality', 'properties.citizenship'] },
  country: { label: 'Country', syn: ['country', 'countries', 'country of registration', 'address country', 'jurisdiction', 'properties.country', 'properties.jurisdiction'] },
  id_number: { label: 'ID numbers', hint: 'Type: number pairs, e.g. "Passport: PA123456; National ID: 119…"', syn: ['id number', 'id numbers', 'identification', 'identification number', 'passport', 'passport number', 'national id', 'identifiers', 'properties.idnumber', 'properties.passportnumber'] },
  registration_no: { label: 'Registration / tax number', syn: ['registration number', 'registration no', 'reg no', 'company number', 'company registration', 'tax id', 'tin', 'vat number', 'properties.registrationnumber', 'properties.taxnumber'] },
  address: { label: 'Address', hint: 'Several with ;', syn: ['address', 'addresses', 'full address', 'properties.address'] },
  program: { label: 'Reason / programme', hint: 'Why the party is listed.', syn: ['reason', 'program', 'programme', 'grounds', 'grounds for debarment', 'debarment reason', 'sanction', 'sanctions', 'regime', 'listing reason', 'practice', 'properties.program', 'properties.topics'] },
  listed_on: { label: 'Listed on', syn: ['listed on', 'date listed', 'listing date', 'date of listing', 'from date', 'from', 'start date', 'ineligibility start', 'debarment start', 'effective date', 'properties.createdat', 'first_seen'] },
  valid_until: { label: 'Valid until', hint: 'Entries past this date are no longer screened.', syn: ['valid until', 'end date', 'to date', 'to', 'until', 'expiry', 'expires', 'expiry date', 'ineligibility end', 'debarment end'] },
  basis: { label: 'Basis for listing', hint: 'Decision, document or link that justifies the entry.', syn: ['basis', 'source', 'source url', 'decision', 'reference document', 'document', 'url', 'link', 'properties.sourceurl'] },
  links: { label: 'Linked parties', hint: 'Separate with ;', syn: ['linked to', 'linked parties', 'related parties', 'related to', 'owner', 'owners', 'parent company'] },
  remarks: { label: 'Remarks', syn: ['remarks', 'notes', 'note', 'comments', 'comment', 'additional information', 'other information', 'properties.notes', 'description'] },
};

const TYPE_WORDS = {
  person: /^(p|person|individual|ind|natural|human|people)/i,
  organisation: /^(o|e|org|organi[sz]ation|entity|ent|company|firm|legal|business|ngo|enterprise|legalentity|publicbody)/i,
  vessel: /^(v|vessel|ship|boat)/i,
  aircraft: /^(aircraft|airplane|plane)/i,
};

export function typeFrom(raw, name) {
  const t = String(raw || '').trim();
  for (const [k, re] of Object.entries(TYPE_WORDS)) if (t && re.test(t)) return k;
  return guessEntityType(name || '');
}

export const split = (v) => (v == null ? [] : Array.isArray(v) ? v.flatMap(split) : String(v).split(/\s*[;|\n]\s*/).map((x) => x.trim()).filter(Boolean));

function parseIds(v, defaultType = 'ID') {
  return split(v).map((part) => {
    const m = part.match(/^([^:]{2,40}):\s*(.+)$/);
    return m ? { type: m[1].trim(), number: m[2].trim() } : { type: defaultType, number: part };
  });
}

// ---------------------------------------------------------------- form ⇄ entry
export function entryFromForm(f, { dayFirst = true } = {}) {
  const name = String(f.name || '').replace(/\s+/g, ' ').trim();
  if (name.replace(/[^\p{L}\p{N}]/gu, '').length < 2) throw new Error('Enter the listed name');
  const entityType = ['person', 'organisation', 'vessel', 'aircraft'].includes(f.entityType) ? f.entityType : guessEntityType(name);
  const names = [{ full: name, kind: 'primary' }];
  for (const n of f.otherNames || []) if (String(n.full || '').trim()) names.push({ full: String(n.full).trim(), kind: ['alias', 'weak', 'script'].includes(n.kind) ? n.kind : 'alias' });
  const bad = [];
  const dobs = [];
  for (const d of f.dobs || []) {
    if (!String(d).trim()) continue;
    const p = parseDate(d, { dayFirst });
    if (!p) bad.push(`date of birth "${d}"`); else dobs.push(p.value);
  }
  for (const [k, label] of [['listedOn', 'listed on'], ['validUntil', 'valid until']]) if (f[k] && !parseDate(f[k])) bad.push(`${label} "${f[k]}"`);
  if (bad.length) throw new Error(`Not a date: ${bad.join(', ')}. Use YYYY-MM-DD, DD/MM/YYYY or a year.`);
  const e = buildEntry({
    extId: f.extId,
    entityType,
    names,
    dobs: dobs.map((value) => ({ value })),
    pobs: entityType === 'person' ? split(f.pob) : [],
    nationalities: entityType === 'person' ? (f.nationalities || []) : [],
    countries: f.countries || [],
    ids: (f.ids || []).filter((i) => String(i.number || '').trim()).map((i) => ({ type: i.type || 'ID', number: i.number, country: i.country || null })),
    addresses: (f.addresses || []).map((a) => String(a).trim()).filter(Boolean),
    programs: split(f.program),
    listedOn: f.listedOn || null,
    validUntil: f.validUntil || null,
    basis: f.basis || null,
    remarks: f.remarks || null,
    gender: entityType === 'person' ? f.gender || null : null,
    links: (f.links || []).filter((l) => String(l.name || '').trim()).map((l) => ({ name: String(l.name).trim(), relation: l.relation || 'linked to' })),
  }, { dayFirst });
  return e;
}

export function formFromEntry(e) {
  return {
    extId: e.extId, entityType: e.entityType, name: (e.names.find((n) => n.kind === 'primary') || e.names[0])?.full || '',
    otherNames: e.names.filter((n) => n.kind !== 'primary').map((n) => ({ full: n.full, kind: n.kind })),
    dobs: e.dobs || [], pob: (e.pobs || []).join('; '), gender: e.gender || '', nationalities: e.nationalities || [], countries: e.countries || [],
    ids: (e.ids || []).map((i) => ({ type: i.type || 'ID', number: i.number, country: i.country || '' })), addresses: e.addresses || [],
    program: (e.programs || []).join('; '), listedOn: e.listedOn || '', validUntil: e.validUntil || '', basis: e.basis || '', remarks: e.remarks || '',
    links: (e.links || []).map((l) => ({ name: l.name, relation: l.relation || 'linked to' })),
  };
}

// ---------------------------------------------------------------- ids
function currentEntries(store, sourceId) {
  return store.all('SELECT ext_id, entity_type, primary_name, content_hash, data FROM list_entries WHERE source_id = ? AND valid_to IS NULL', sourceId);
}

function nextRefGenerator(store, sourceId) {
  let max = 0;
  for (const r of store.all("SELECT DISTINCT ext_id FROM list_entries WHERE source_id = ? AND ext_id LIKE 'OWN-%'", sourceId)) {
    const n = Number(r.ext_id.slice(4));
    if (n > max) max = n;
  }
  return () => `OWN-${String(++max).padStart(5, '0')}`;
}

const identityKey = (type, name, dob) => `${type}|${normalizeText(name)}|${dob || ''}`;

// ---------------------------------------------------------------- single entries
export function requireOwnList(store, sourceId) {
  const src = store.get('SELECT * FROM list_sources WHERE id = ?', sourceId);
  if (!src) throw new Error('List not found');
  if (src.parser !== 'custom') throw new Error('Entries can only be edited on your own lists. Published lists change only through their publisher.');
  return src;
}

export function saveOwnEntry(store, user, sourceId, form, { isNew = !form.extId, dayFirst = true } = {}) {
  requireOwnList(store, sourceId);
  const cur = new Map(currentEntries(store, sourceId).map((r) => [r.ext_id, r]));
  const f = { ...form };
  if (isNew) {
    if (f.extId) {
      f.extId = String(f.extId).trim();
      if (cur.has(f.extId)) throw new Error(`Reference ${f.extId} is already used on this list`);
    } else f.extId = nextRefGenerator(store, sourceId)();
  } else if (!cur.has(f.extId)) throw new Error('This entry is no longer on the list – it may have been removed by a colleague');
  const e = entryFromForm(f, { dayFirst });
  const r = applyListChanges(store, sourceId, { upserts: [e] }, { user, origin: 'manual', note: isNew ? `Added ${e.extId}` : `Edited ${e.extId}` });
  return { ...r, extId: e.extId };
}

export function removeOwnEntries(store, user, sourceId, extIds, reason) {
  requireOwnList(store, sourceId);
  if (!String(reason || '').trim()) throw new Error('Record why the entry is removed (e.g. debarment period ended, listed in error)');
  return applyListChanges(store, sourceId, { removals: extIds }, { user, origin: 'manual', note: `Removed ${extIds.length}: ${String(reason).slice(0, 300)}` });
}

export function listOwnEntries(store, sourceId, { q = '', status = 'all', limit = 100, offset = 0 } = {}) {
  const where = ['e.source_id = ?', 'e.valid_to IS NULL'];
  const p = [sourceId];
  const norm = normalizeText(q);
  if (norm) { where.push('(e.id IN (SELECT entry_id FROM list_names WHERE name_norm LIKE ?) OR e.ext_id LIKE ?)'); p.push(`%${norm}%`, `%${q}%`); }
  const today = new Date().toISOString().slice(0, 10);
  if (status === 'expired') { where.push("json_extract(e.data, '$.validUntil') < ?"); p.push(today); }
  if (status === 'active') { where.push("(json_extract(e.data, '$.validUntil') IS NULL OR json_extract(e.data, '$.validUntil') >= ?)"); p.push(today); }
  const w = where.join(' AND ');
  const total = store.get(`SELECT COUNT(*) c FROM list_entries e WHERE ${w}`, ...p).c;
  const rows = store.all(`SELECT e.id, e.ext_id, e.entity_type, e.primary_name, e.programs, e.listed_on, e.data, e.valid_from,
      v.fetched_at AS changed_at, v.fetched_by AS changed_by
    FROM list_entries e LEFT JOIN list_versions v ON v.id = e.valid_from WHERE ${w} ORDER BY e.primary_name COLLATE NOCASE LIMIT ? OFFSET ?`, ...p, limit, offset)
    .map((r) => {
      const d = parseJson(r.data, {});
      return {
        id: r.id, extId: r.ext_id, entityType: r.entity_type, name: r.primary_name, programs: r.programs, listedOn: r.listed_on,
        otherNames: (d.names || []).length - 1, dobs: d.dobs || [], countries: uniq([...(d.nationalities || []), ...(d.countries || [])]),
        validUntil: d.validUntil || null, expired: !!(d.validUntil && d.validUntil < today), basis: d.basis || null,
        changedAt: r.changed_at, changedBy: r.changed_by,
      };
    });
  return { total, rows };
}

export function getOwnEntry(store, sourceId, extId) {
  const r = store.get('SELECT data FROM list_entries WHERE source_id = ? AND ext_id = ? AND valid_to IS NULL', sourceId, extId);
  if (!r) throw new Error('Entry not found');
  return formFromEntry(parseJson(r.data, {}));
}

export function entryHistory(store, sourceId, extId) {
  return store.all(`SELECT e.valid_from, e.valid_to, v1.fetched_at AS from_at, v1.fetched_by AS from_by, v1.note AS from_note, v2.fetched_at AS to_at, v2.fetched_by AS to_by, v2.note AS to_note
    FROM list_entries e LEFT JOIN list_versions v1 ON v1.id = e.valid_from LEFT JOIN list_versions v2 ON v2.id = e.valid_to
    WHERE e.source_id = ? AND e.ext_id = ? ORDER BY e.valid_from`, sourceId, extId);
}

// ---------------------------------------------------------------- file / paste parsing
function flatten(obj, prefix = '', out = {}) {
  if (obj == null) return out;
  if (Array.isArray(obj)) {
    if (obj.every((x) => x == null || typeof x !== 'object')) { out[prefix] = obj.filter((x) => x != null).join('; '); return out; }
    // array of objects: join the primitive values of each element
    const parts = obj.map((x) => (x && typeof x === 'object' ? Object.values(x).filter((v) => v != null && typeof v !== 'object').join(' ') : String(x))).filter(Boolean);
    out[prefix] = parts.join('; ');
    return out;
  }
  if (typeof obj !== 'object') { out[prefix] = obj; return out; }
  for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

function findRecordArray(j) {
  if (Array.isArray(j)) return j;
  if (j && typeof j === 'object') {
    for (const k of ['entries', 'data', 'items', 'records', 'results', 'rows', 'list', 'targets', 'entities']) if (Array.isArray(j[k])) return j[k];
    for (const v of Object.values(j)) if (Array.isArray(v) && v.length && typeof v[0] === 'object') return v;
  }
  return null;
}

// Returns { kind: 'table', headers, rows, sheetNames } or { kind: 'canonical', entries, list }
export async function readListInput({ buf = null, fileName = '', text = null, sheet = null }) {
  const lower = fileName.toLowerCase();
  if (text != null) {
    const s = String(text);
    const rows = parseCsv(s, s.split('\n')[0].includes('\t') ? '\t' : null);
    return tableFromRows(rows);
  }
  const fmt = sniffFormat(buf, fileName);
  if (fmt !== 'json' && !/\.(json|jsonl|ndjson)$/.test(lower)) {
    const t = await readTable(buf, fileName, { sheet });
    return { ...tableFromRows(t.rows.filter((r) => r.some((c) => String(c ?? '').trim() !== ''))), sheetNames: t.sheetNames, sheet: t.sheet, format: t.label };
  }
  // JSON or JSON Lines
  const s = decodeText(buf).trim();
  let j;
  if (/\.(jsonl|ndjson)$/.test(lower) || (s.startsWith('{') && s.includes('\n{'))) {
    j = s.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => { try { return JSON.parse(l); } catch { throw new Error(`Line ${i + 1} is not valid JSON`); } });
  } else {
    try { j = JSON.parse(s); } catch (e) { throw new Error(`The file is not valid JSON: ${e.message}`); }
  }
  if (j && !Array.isArray(j) && LEGACY_FORMATS.has(j.format) && Array.isArray(j.entries)) {
    return { kind: 'canonical', entries: j.entries, list: j.list || null, headers: [], rows: [] };
  }
  const arr = findRecordArray(j);
  if (!arr) throw new Error('No list of records found in the JSON. Expected an array of objects, or an object with an "entries" array.');
  const flat = arr.filter((x) => x && typeof x === 'object').map((x) => flatten(x));
  const headers = uniq(flat.slice(0, 1000).flatMap((o) => Object.keys(o)));
  return { kind: 'table', headers, rows: flat.map((o) => headers.map((h) => (o[h] == null ? '' : o[h]))) };
}

function tableFromRows(rows) {
  const hi = rows.findIndex((r) => r.filter((c) => String(c ?? '').trim()).length >= 1);
  if (hi < 0) throw new Error('The file or pasted text is empty');
  const headers = rows[hi].map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`);
  return { kind: 'table', headers, rows: rows.slice(hi + 1).filter((r) => r.some((c) => String(c ?? '').trim() !== '')) };
}

export function suggestListMapping(headers) {
  const norm = (h) => String(h).toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const map = {};
  const used = new Set();
  for (const [field, def] of Object.entries(LIST_FIELDS)) {
    const i = headers.findIndex((h, k) => !used.has(k) && def.syn.includes(norm(h)));
    if (i >= 0) { map[field] = headers[i]; used.add(i); }
  }
  for (const [field, def] of Object.entries(LIST_FIELDS)) {
    if (map[field]) continue;
    const i = headers.findIndex((h, k) => !used.has(k) && def.syn.some((s) => s.length > 4 && norm(h).includes(s)));
    if (i >= 0) { map[field] = headers[i]; used.add(i); }
  }
  return map;
}

// ---------------------------------------------------------------- check & diff
const PLACEHOLDER = /^(n\/?a|na|none|nil|unknown|test|tbd|xxx+|-+|\?+|null|0|\.+)$/i;

export function checkListImport(store, sourceId, input, { mapping = {}, mode = 'merge', dayFirst = true } = {}) {
  const current = currentEntries(store, sourceId);
  const curById = new Map(current.map((r) => [r.ext_id, r]));
  const curByKey = new Map();
  for (const r of current) {
    const d = parseJson(r.data, {});
    curByKey.set(identityKey(r.entity_type, r.primary_name, (d.dobs || [])[0]), r.ext_id);
    curByKey.set(identityKey(r.entity_type, r.primary_name, ''), curByKey.get(identityKey(r.entity_type, r.primary_name, '')) || r.ext_id);
  }
  const nextRef = nextRefGenerator(store, sourceId);
  const rows = [];
  const seenRef = new Map();
  const seenKey = new Map();
  const codes = {};
  const today = new Date().toISOString().slice(0, 10);

  const records = input.kind === 'canonical'
    ? input.entries.map((e) => ({ canonical: e }))
    : input.rows.map((r) => {
      const get = (f) => { const h = mapping[f]; if (!h) return ''; const i = input.headers.indexOf(h); return i >= 0 ? r[i] : ''; };
      return { get };
    });

  records.forEach((rec, i) => {
    const issues = [];
    const add = (severity, code, message) => { issues.push({ severity, code, message }); codes[code] = (codes[code] || 0) + 1; };
    let form;
    if (rec.canonical) {
      const c = rec.canonical;
      form = formFromEntry({ ...c, names: c.names || [{ full: c.name, kind: 'primary' }] });
    } else {
      const g = rec.get;
      const asText = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').trim());
      const name = asText(g('name')).replace(/\s+/g, ' ');
      const type = typeFrom(asText(g('entity_type')), name);
      if (name && !asText(g('entity_type'))) add('info', 'type_inferred', `Type taken as ${type}`);
      form = {
        extId: asText(g('ext_id')),
        entityType: type,
        name,
        otherNames: [
          ...split(asText(g('aliases'))).map((full) => ({ full, kind: 'alias' })),
          ...split(asText(g('weak_aliases'))).map((full) => ({ full, kind: 'weak' })),
          ...split(asText(g('script_names'))).map((full) => ({ full, kind: 'script' })),
        ],
        dobs: g('dob') instanceof Date ? [asText(g('dob'))] : split(asText(g('dob'))),
        pob: asText(g('pob')),
        gender: asText(g('gender')),
        nationalities: split(asText(g('nationality'))),
        countries: split(asText(g('country'))),
        ids: [...parseIds(asText(g('id_number'))), ...parseIds(asText(g('registration_no')), 'Registration')],
        addresses: split(asText(g('address'))),
        program: asText(g('program')),
        listedOn: asText(g('listed_on')),
        validUntil: asText(g('valid_until')),
        basis: asText(g('basis')),
        links: split(asText(g('links'))).map((n) => ({ name: n, relation: 'linked to' })),
        remarks: asText(g('remarks')),
      };
    }
    // validation
    if (!form.name) add('error', 'name_missing', 'Name is missing');
    else if (PLACEHOLDER.test(form.name)) add('error', 'name_placeholder', `"${form.name}" is a placeholder, not a name`);
    else if (form.name.replace(/[^\p{L}\p{N}]/gu, '').length < 2) add('error', 'name_short', 'Name is too short');
    if (form.name && hasNonLatin(form.name)) add('info', 'non_latin', 'Non-Latin script – transliterated automatically');
    const okDobs = [];
    for (const d of form.dobs) {
      const p = parseDate(d, { dayFirst });
      if (!p) add('warning', 'dob_invalid', `Date of birth "${d}" not understood – left out`);
      else { okDobs.push(p.value); if (p.ambiguous) add('warning', 'dob_ambiguous', `Ambiguous date "${d}" read as ${p.value}`); }
    }
    form.dobs = okDobs;
    for (const k of ['nationalities', 'countries']) {
      const ok = [];
      for (const c of form[k]) { const iso = toIso2(c); if (iso) ok.push(iso); else add('warning', 'country_unknown', `Country "${c}" not recognised – left out`); }
      form[k] = ok;
    }
    for (const [k, label] of [['listedOn', 'Listed on'], ['validUntil', 'Valid until']]) {
      if (!form[k]) continue;
      const p = parseDate(form[k], { dayFirst });
      if (!p) { add('warning', 'date_invalid', `${label} "${form[k]}" not understood – left out`); form[k] = ''; } else form[k] = p.value;
    }
    if (form.validUntil && form.validUntil.length === 10 && form.validUntil < today) add('warning', 'expired', `Listing ended ${form.validUntil} – kept for the record but no longer screened`);
    if (form.entityType === 'person' && !form.basis && !form.program) add('warning', 'no_basis', 'No reason or basis for listing this person – record one to justify processing the data');
    // identity
    let extId = form.extId ? String(form.extId).trim() : '';
    if (extId) {
      if (seenRef.has(extId)) add('error', 'dup_ref', `Reference ${extId} also on row ${seenRef.get(extId) + 1}`);
      else seenRef.set(extId, i);
    }
    const key = identityKey(form.entityType, form.name, form.dobs[0]);
    if (!extId && form.name) {
      if (seenKey.has(key)) add('warning', 'dup_name', `Same name${form.dobs[0] ? ' and date of birth' : ''} as row ${seenKey.get(key) + 1}`);
      extId = curByKey.get(key) || curByKey.get(identityKey(form.entityType, form.name, '')) || null;
    }
    seenKey.set(key, seenKey.has(key) ? seenKey.get(key) : i);
    const status = issues.some((x) => x.severity === 'error') ? 'error' : issues.some((x) => x.severity === 'warning') ? 'warning' : 'ok';
    rows.push({ row: i + 1, status, issues, form: { ...form, extId: extId || '' } });
  });

  // assign references and build entries for importable rows
  const entries = [];
  for (const r of rows) {
    if (r.status === 'error') continue;
    if (!r.form.extId) r.form.extId = nextRef();
    try {
      const e = entryFromForm(r.form, { dayFirst: true });
      r.extId = e.extId;
      const prev = curById.get(e.extId);
      r.effect = !prev ? 'add' : prev.content_hash === sha256(stableStringify(e)) ? 'unchanged' : 'update';
      entries.push(e);
    } catch (err) {
      r.status = 'error';
      r.issues.push({ severity: 'error', code: 'invalid', message: err.message });
    }
  }
  const ids = new Set(entries.map((e) => e.extId));
  const removed = mode === 'replace' ? current.filter((c) => !ids.has(c.ext_id)).map((c) => ({ extId: c.ext_id, name: c.primary_name })) : [];
  const summary = {
    rows: rows.length,
    errors: rows.filter((r) => r.status === 'error').length,
    warnings: rows.filter((r) => r.status === 'warning').length,
    add: rows.filter((r) => r.effect === 'add').length,
    update: rows.filter((r) => r.effect === 'update').length,
    unchanged: rows.filter((r) => r.effect === 'unchanged').length,
    remove: removed.length,
    current: current.length,
    codes,
    mode,
  };
  return { summary, rows, entries, removed };
}

export function commitListImport(store, user, sourceId, checked, { mode = 'merge', fileName = null, sha = null, size = null } = {}) {
  requireOwnList(store, sourceId);
  if (!checked.entries.length && mode !== 'replace') throw new Error('Nothing to import – every row was rejected');
  if (mode === 'replace') {
    return applyListVersion(store, sourceId, { entries: checked.entries, format: 'Own list import (replace)' }, { user, origin: 'file', fileName, sha, size, force: true });
  }
  return applyListChanges(store, sourceId, { upserts: checked.entries }, { user, origin: 'file', fileName, sha, size, note: `Imported ${fileName || 'pasted rows'} (add and update)` });
}

// ---------------------------------------------------------------- export & templates
export const TABLE_COLUMNS = [
  ['ext_id', 'Reference'], ['entity_type', 'Type'], ['name', 'Name'], ['aliases', 'Aliases'], ['weak_aliases', 'Weak aliases'], ['script_names', 'Original script'],
  ['dob', 'Date of birth'], ['pob', 'Place of birth'], ['gender', 'Gender'], ['nationality', 'Nationality'], ['country', 'Country'], ['id_number', 'ID number'],
  ['registration_no', 'Registration number'], ['address', 'Address'], ['program', 'Reason'], ['listed_on', 'Listed on'], ['valid_until', 'Valid until'],
  ['basis', 'Basis'], ['links', 'Linked parties'], ['remarks', 'Remarks'],
];

export function entryToRow(e) {
  const names = (k) => (e.names || []).filter((n) => n.kind === k).map((n) => n.full).join('; ');
  const ids = (e.ids || []).filter((i) => !/^registration/i.test(i.type || ''));
  const regs = (e.ids || []).filter((i) => /^registration/i.test(i.type || ''));
  return {
    ext_id: e.extId, entity_type: e.entityType, name: names('primary'), aliases: names('alias'), weak_aliases: names('weak'), script_names: names('script'),
    dob: (e.dobs || []).join('; '), pob: (e.pobs || []).join('; '), gender: e.gender || '', nationality: (e.nationalities || []).join('; '), country: (e.countries || []).join('; '),
    id_number: ids.map((i) => `${i.type || 'ID'}: ${i.number}`).join('; '), registration_no: regs.map((i) => i.number).join('; '), address: (e.addresses || []).join('; '),
    program: (e.programs || []).join('; '), listed_on: e.listedOn || '', valid_until: e.validUntil || '', basis: e.basis || '', links: (e.links || []).map((l) => l.name).join('; '), remarks: e.remarks || '',
  };
}

export function exportOwnList(store, sourceId) {
  const src = store.get('SELECT * FROM list_sources WHERE id = ?', sourceId);
  const entries = store.all('SELECT data FROM list_entries WHERE source_id = ? AND valid_to IS NULL ORDER BY primary_name COLLATE NOCASE', sourceId).map((r) => parseJson(r.data, {}));
  return {
    json: { format: EXPORT_FORMAT, version: 1, exportedAt: nowIso(), list: { name: src.name, issuer: src.issuer, kind: src.kind, description: src.description }, entries },
    rows: entries.map(entryToRow),
    src,
  };
}

export const TEMPLATE_EXAMPLES = [
  { ext_id: 'EX-001', entity_type: 'organisation', name: 'Example Builders Ltd', aliases: 'Example Construction; EBL', country: 'UG', registration_no: '80020001234',
    address: 'Plot 1, Example Road, Kampala', program: 'Debarred – fraudulent practice', listed_on: '2025-03-01', valid_until: '2028-02-28', basis: 'AfDB sanctions decision (link)', remarks: 'EXAMPLE ROW – delete before import' },
  { ext_id: 'EX-002', entity_type: 'person', name: 'Jane Example Doe', aliases: 'Jane E. Doe', dob: '1975-06-02', gender: 'F', nationality: 'KE', country: 'KE', id_number: 'Passport: AK0000000',
    program: 'Internal exclusion – conflict of interest', listed_on: '2026-01-15', basis: 'Embassy decision 2026-01-15, file ref. 123', remarks: 'EXAMPLE ROW – delete before import' },
];

export function auditExport(store, user, sourceId, format, count) {
  audit(store, user, 'list.exported', 'list_source', sourceId, { format, entries: count });
}
