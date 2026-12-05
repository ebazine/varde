// Screening populations (vendors, staff, consultants, partners ...):
// groups, subjects, file import with column mapping and data quality control.
import { nowIso, sha256, stableStringify, parseJson } from './db.js';
import { audit } from './audit.js';
import { toIso2, parseDate, splitList, uniq } from './util.js';
import { normalizeText, guessEntityType, hasNonLatin, normalizeId } from './matching/normalize.js';
import { readTable } from './tables.js';

export const GROUP_CATEGORIES = {
  vendor: 'Vendors / suppliers', staff: 'Staff', consultant: 'Consultants', partner: 'Implementing partners',
  board: 'Board members / key persons', beneficiary: 'Grantees / beneficiaries', other: 'Other',
};

export const SUBJECT_FIELDS = {
  ext_ref: { label: 'Reference / ID', syn: ['id', 'ref', 'reference', 'vendor no', 'vendor number', 'vendor id', 'supplier id', 'supplier no', 'supplier number', 'staff id', 'employee id', 'employee no', 'employee number', 'partner id', 'contract no', 'agreement id'] },
  full_name: { label: 'Full name', syn: ['name', 'full name', 'fullname', 'vendor name', 'supplier name', 'company name', 'company', 'organisation', 'organization', 'organisation name', 'organization name', 'consultant', 'consultant name', 'legal name', 'partner', 'partner name', 'namn', 'nom complet'] },
  first_name: { label: 'First name', syn: ['first name', 'firstname', 'given name', 'given names', 'forename', 'förnamn', 'prenom', 'prénom'] },
  middle_name: { label: 'Middle name', syn: ['middle name', 'middle names', 'second name', 'other names'] },
  last_name: { label: 'Last name', syn: ['last name', 'lastname', 'surname', 'family name', 'efternamn', 'nom', 'nom de famille'] },
  aliases: { label: 'Aliases (separate with ;)', syn: ['alias', 'aliases', 'also known as', 'aka', 'trading name', 'trade name', 'other name', 'former name', 'previous name'] },
  entity_type: { label: 'Type (person / organisation)', syn: ['type', 'entity type', 'party type', 'person or organisation', 'person/organisation', 'kind', 'individual/entity'] },
  dob: { label: 'Date of birth', syn: ['dob', 'date of birth', 'birth date', 'birthdate', 'born', 'födelsedatum', 'date de naissance'] },
  gender: { label: 'Gender', syn: ['gender', 'sex', 'kön', 'sexe'] },
  nationality: { label: 'Nationality', syn: ['nationality', 'nationalities', 'citizenship', 'nationalité', 'medborgarskap'] },
  country: { label: 'Country (residence / registration)', syn: ['country', 'country of residence', 'country of registration', 'residence country', 'land', 'pays'] },
  id_number: { label: 'Passport / national ID', syn: ['passport', 'passport no', 'passport number', 'national id', 'national id number', 'id number', 'id no', 'nid', 'identity number', 'identification number'] },
  registration_no: { label: 'Company registration / tax no.', syn: ['registration', 'registration number', 'registration no', 'reg no', 'company number', 'company registration', 'org nr', 'organisationsnummer', 'tin', 'tax id', 'tax number', 'vat number', 'rdb number'] },
  address: { label: 'Address', syn: ['address', 'street', 'street address', 'adress', 'adresse', 'postal address'] },
  city: { label: 'City', syn: ['city', 'town', 'ort', 'ville', 'district'] },
  email: { label: 'E-mail', syn: ['email', 'e-mail', 'mail', 'e-post'] },
  phone: { label: 'Phone', syn: ['phone', 'telephone', 'tel', 'mobile', 'telefon'] },
  role: { label: 'Role / position', syn: ['role', 'position', 'title', 'function', 'job title', 'befattning'] },
  notes: { label: 'Notes', syn: ['notes', 'note', 'comment', 'comments', 'remarks'] },
  end_date: { label: 'Relationship end date', syn: ['end date', 'contract end', 'contract end date', 'inactive since', 'termination date', 'exit date', 'end of contract'] },
  // a company or person each row is linked to (employer, consulting firm, owner, director…)
  link_name: { link: true, label: 'Linked company or person', syn: ['linked company', 'linked party', 'employer', 'employer name', 'consulting firm', 'consultancy', 'consultancy firm', 'firm', 'contracting company', 'through company', 'via company', 'agency', 'owner', 'owners', 'director', 'directors', 'managing director', 'ceo', 'contact person', 'contact name', 'beneficial owner', 'shareholder', 'shareholders', 'proprietor', 'legal representative', 'parent company'] },
  link_type: { link: true, label: 'How they are linked', syn: ['relation', 'relationship', 'relation to company', 'role in company', 'capacity', 'engagement type', 'how linked', 'link type', 'position in company'] },
  link_reg: { link: true, label: 'Linked company registration no.', syn: ['linked company registration', 'employer registration no', 'firm registration', 'firm registration no'] },
  link_country: { link: true, label: 'Linked company country', syn: ['employer country', 'firm country', 'linked company country'] },
};

const HASH_FIELDS = ['entity_type', 'full_name', 'aliases', 'dob', 'gender', 'nationality', 'country', 'id_numbers', 'registration_no'];
export function subjectHash(s) {
  const o = {};
  for (const k of HASH_FIELDS) o[k] = s[k] ?? null;
  return sha256(stableStringify(o));
}

export function hydrateSubject(r) {
  if (!r) return r;
  return { ...r, aliases: parseJson(r.aliases, []), id_numbers: parseJson(r.id_numbers, []) };
}

// ---------------- Groups ----------------
export function listGroups(store) {
  return store.all(`SELECT g.*,
      (SELECT COUNT(*) FROM subjects s WHERE s.group_id = g.id AND s.status = 'active') AS active_count,
      (SELECT COUNT(*) FROM subjects s WHERE s.group_id = g.id AND s.status = 'inactive') AS inactive_count,
      (SELECT COUNT(*) FROM subjects s WHERE s.group_id = g.id AND s.status = 'active' AND s.last_result IN ('potential','match')) AS flagged_count,
      (SELECT COUNT(*) FROM subjects s WHERE s.group_id = g.id AND s.status = 'active' AND s.last_screened_at IS NULL) AS never_screened,
      (SELECT MAX(last_screened_at) FROM subjects s WHERE s.group_id = g.id) AS last_screened_at
    FROM groups g ORDER BY g.active DESC, g.name`).map((g) => ({ ...g, lists: parseJson(g.lists, null), import_mapping: parseJson(g.import_mapping, null) }));
}

export function saveGroup(store, user, g) {
  const row = {
    name: String(g.name || '').trim(),
    category: g.category || 'other',
    description: g.description || null,
    purpose: g.purpose || null,
    lawful_basis: g.lawful_basis || null,
    data_categories: g.data_categories || null,
    retention_months: g.retention_months == null || g.retention_months === '' ? 24 : Number(g.retention_months),
    lists: g.lists && g.lists.length ? JSON.stringify(g.lists) : null,
    threshold: g.threshold ? Number(g.threshold) : null,
    owner: g.owner || null,
    active: g.active === false || g.active === 0 ? 0 : 1,
  };
  if (!row.name) throw new Error('The group needs a name');
  return store.tx(() => {
    if (g.id) {
      store.update('groups', g.id, row);
      audit(store, user, 'group.updated', 'group', g.id, { fields: Object.keys(row) });
      return g.id;
    }
    const id = store.insert('groups', { ...row, created_at: nowIso(), created_by: user });
    audit(store, user, 'group.created', 'group', id, { category: row.category });
    return id;
  });
}

// ---------------- Subjects ----------------
export function listSubjects(store, { groupId, q, status = 'active', result, type, limit = 100, offset = 0, sort = 'full_name' } = {}) {
  const where = [];
  const p = [];
  if (groupId) { where.push('s.group_id = ?'); p.push(groupId); }
  if (status && status !== 'all') { where.push('s.status = ?'); p.push(status); }
  else where.push("s.status != 'erased'");
  if (result) {
    if (result === 'never') where.push('s.last_screened_at IS NULL');
    else { where.push('s.last_result = ?'); p.push(result); }
  }
  if (type) { where.push('s.entity_type = ?'); p.push(type); }
  if (q) { where.push('(s.full_name LIKE ? OR s.ext_ref LIKE ? OR s.aliases LIKE ?)'); p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const order = { full_name: 's.full_name COLLATE NOCASE', score: 's.last_best_score DESC', screened: 's.last_screened_at DESC', created: 's.created_at DESC' }[sort] || 's.full_name';
  const total = store.get(`SELECT COUNT(*) c FROM subjects s ${w}`, ...p).c;
  const rows = store.all(`SELECT s.*, g.name AS group_name,
      (SELECT COUNT(*) FROM alerts a WHERE a.subject_id = s.id AND a.status != 'closed') AS open_alerts
    FROM subjects s JOIN groups g ON g.id = s.group_id ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, ...p, limit, offset).map(hydrateSubject);
  return { total, rows };
}

export function getSubject(store, id) {
  const s = hydrateSubject(store.get('SELECT s.*, g.name AS group_name, g.category AS group_category, g.retention_months FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.id = ?', id));
  if (!s) return null;
  s.relations = store.all(`SELECT r.*, a.full_name AS from_name, a.entity_type AS from_type, b.full_name AS to_subject_name, b.entity_type AS to_type
    FROM relations r JOIN subjects a ON a.id = r.from_subject_id LEFT JOIN subjects b ON b.id = r.to_subject_id
    WHERE r.from_subject_id = ? OR r.to_subject_id = ? ORDER BY r.created_at`, id, id);
  s.history = store.all(`SELECT rr.run_id, rr.result, rr.best_score, rr.hit_count, r.kind, r.started_at, r.started_by, r.list_versions
    FROM run_results rr JOIN runs r ON r.id = rr.run_id WHERE rr.subject_id = ? ORDER BY rr.id DESC LIMIT 50`, id);
  s.alerts = store.all('SELECT id, kind, source_id, matched_name, score, status, decision, created_at FROM alerts WHERE subject_id = ? ORDER BY id DESC', id);
  return s;
}

function cleanSubjectInput(input, { dayFirst = true } = {}) {
  const fullName = String(input.full_name || [input.first_name, input.middle_name, input.last_name].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim();
  const type = input.entity_type && ['person', 'organisation'].includes(input.entity_type) ? input.entity_type : guessEntityType(fullName);
  const dob = type === 'person' && input.dob ? parseDate(input.dob, { dayFirst })?.value || null : null;
  const isoList = (v) => uniq(splitList(v).flatMap((x) => x.split(',')).map((x) => toIso2(x.trim())).filter(Boolean)).join(',') || null;
  const ids = Array.isArray(input.id_numbers) ? input.id_numbers : splitList(input.id_number).map((n) => ({ type: 'ID', number: n }));
  return {
    ext_ref: input.ext_ref ? String(input.ext_ref).trim() : null,
    entity_type: type,
    full_name: fullName,
    first_name: input.first_name || null,
    middle_name: input.middle_name || null,
    last_name: input.last_name || null,
    aliases: JSON.stringify(uniq(Array.isArray(input.aliases) ? input.aliases : splitList(input.aliases))),
    dob,
    gender: input.gender ? String(input.gender).trim()[0].toUpperCase() : null,
    nationality: isoList(input.nationality),
    country: isoList(input.country),
    id_numbers: JSON.stringify(ids.filter((x) => x && x.number)),
    registration_no: input.registration_no ? String(input.registration_no).trim() : null,
    address: input.address || null,
    city: input.city || null,
    email: input.email || null,
    phone: input.phone || null,
    role: input.role || null,
    notes: input.notes || null,
  };
}

export function saveSubject(store, user, input) {
  const clean = cleanSubjectInput(input, { dayFirst: store.getSetting('import.dayFirst', true) });
  if (!clean.full_name || clean.full_name.length < 2) throw new Error('A name is required');
  if (!input.group_id) throw new Error('Choose a group');
  const forHash = { ...clean, aliases: parseJson(clean.aliases, []), id_numbers: parseJson(clean.id_numbers, []) };
  clean.data_hash = subjectHash(forHash);
  return store.tx(() => {
    if (input.id) {
      const before = store.get('SELECT * FROM subjects WHERE id = ?', input.id);
      const changed = Object.keys(clean).filter((k) => String(before[k] ?? '') !== String(clean[k] ?? ''));
      store.update('subjects', input.id, { ...clean, group_id: input.group_id, updated_at: nowIso(), updated_by: user });
      audit(store, user, 'subject.updated', 'subject', input.id, { fields: changed });
      return input.id;
    }
    const id = store.insert('subjects', { ...clean, group_id: input.group_id, status: 'active', created_at: nowIso(), created_by: user });
    audit(store, user, 'subject.created', 'subject', id, { group: input.group_id, type: clean.entity_type });
    return id;
  });
}

export function setSubjectStatus(store, user, ids, status) {
  return store.tx(() => {
    for (const id of ids) {
      const s = store.get('SELECT s.id, g.retention_months FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.id = ?', id);
      if (!s) continue;
      if (status === 'inactive') {
        const until = new Date();
        until.setMonth(until.getMonth() + (s.retention_months ?? 24));
        store.update('subjects', id, { status: 'inactive', inactive_since: nowIso(), retention_until: until.toISOString().slice(0, 10), updated_at: nowIso(), updated_by: user });
      } else if (status === 'active') {
        store.update('subjects', id, { status: 'active', inactive_since: null, retention_until: null, updated_at: nowIso(), updated_by: user });
      }
    }
    audit(store, user, `subject.${status === 'inactive' ? 'deactivated' : 'activated'}`, 'subject', ids.length === 1 ? ids[0] : null, { count: ids.length });
  });
}

// ---------------- Import & quality control ----------------
export async function readTabularFile(buf, fileName, sheet = null) {
  const t = await readTable(buf, fileName, { sheet });
  const { rows, sheetNames } = t;
  // header = first row with at least 2 non-empty cells
  const hi = rows.findIndex((r) => r.filter((c) => String(c ?? '').trim()).length >= 2);
  if (hi < 0) throw new Error('No header row found in the file');
  const headers = rows[hi].map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`);
  const data = rows.slice(hi + 1).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  return { headers, rows: data, sheetNames, sheet: t.sheet, format: t.label };
}

export function suggestMapping(headers) {
  const map = {};
  const norm = (h) => String(h).toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  const used = new Set();
  for (const [field, def] of Object.entries(SUBJECT_FIELDS)) {
    const i = headers.findIndex((h, idx) => !used.has(idx) && def.syn.includes(norm(h)));
    if (i >= 0) { map[field] = headers[i]; used.add(i); }
  }
  // fuzzy second pass on "contains"
  for (const [field, def] of Object.entries(SUBJECT_FIELDS)) {
    if (map[field]) continue;
    const i = headers.findIndex((h, idx) => !used.has(idx) && def.syn.some((s) => s.length > 3 && norm(h).includes(s)));
    if (i >= 0) { map[field] = headers[i]; used.add(i); }
  }
  // "Company" next to a person's name is the employer or consulting firm, not the party's name
  const companyish = /^(company|company name|employer|firm|organisation|organization)$/;
  const personish = ['name', 'full name', 'fullname', 'consultant', 'consultant name', 'staff name', 'employee name', 'person', 'person name', 'names', 'individual'];
  if (map.full_name && companyish.test(norm(map.full_name)) && !map.link_name) {
    const personHeader = headers.find((h) => personish.includes(norm(h)) && !Object.values(map).includes(h));
    if (personHeader || map.first_name || map.last_name) {
      map.link_name = map.full_name;
      if (personHeader) map.full_name = personHeader; else delete map.full_name;
    }
  }
  return map;
}

const PLACEHOLDER = /^(n\/?a|na|none|nil|unknown|test|tbd|tba|xxx+|-+|\?+|null|0|\.+|same|various)$/i;
const MOJIBAKE = /Ã.|â€|Â |Ð.|ï¿½|�/;

export function qualityCheck(store, { headers, rows }, { mapping, groupId, dayFirst = true, updateExisting = true }) {
  const col = Object.fromEntries(Object.entries(mapping).filter(([, v]) => v).map(([k, v]) => [k, headers.indexOf(v)]));
  const get = (r, f) => (col[f] >= 0 && col[f] != null ? r[col[f]] : '');
  const existingByRef = new Map();
  const existingByKey = new Map();
  if (groupId) {
    for (const s of store.all("SELECT id, ext_ref, full_name, dob FROM subjects WHERE group_id = ? AND status != 'erased'", groupId)) {
      if (s.ext_ref) existingByRef.set(String(s.ext_ref).toLowerCase(), s.id);
      existingByKey.set(normalizeText(s.full_name) + '|' + (s.dob || ''), s.id);
    }
  }
  const seenRef = new Map();
  const seenKey = new Map();
  const out = [];
  const counts = { error: 0, warning: 0, info: 0 };
  const codes = {};
  rows.forEach((r, i) => {
    const issues = [];
    const add = (severity, code, message, field = null) => { issues.push({ severity, code, message, field }); codes[code] = (codes[code] || 0) + 1; };
    const raw = Object.fromEntries(Object.keys(SUBJECT_FIELDS).map((f) => [f, get(r, f)]));
    for (const k of Object.keys(raw)) {
      if (raw[k] instanceof Date) continue;
      if (raw[k] != null) {
        const s = String(raw[k]);
        const t = s.replace(/\s+/g, ' ').trim();
        if (t !== s && s.trim() !== '') add('info', 'whitespace', `Extra spaces removed in ${k}`, k);
        raw[k] = t;
      }
    }
    let fullName = raw.full_name || [raw.first_name, raw.middle_name, raw.last_name].filter(Boolean).join(' ');
    fullName = String(fullName || '').trim();
    if (!fullName) add('error', 'name_missing', 'Name is missing', 'full_name');
    else if (PLACEHOLDER.test(fullName)) add('error', 'name_placeholder', `"${fullName}" looks like a placeholder, not a name`, 'full_name');
    else if (fullName.replace(/[^\p{L}]/gu, '').length < 2) add('error', 'name_short', 'Name is too short to screen', 'full_name');
    if (fullName && MOJIBAKE.test(fullName)) add('warning', 'encoding', 'Name contains garbled characters – check the file encoding (save as UTF-8)', 'full_name');
    if (fullName && hasNonLatin(fullName)) add('info', 'non_latin', 'Non-Latin script – transliterated automatically for matching', 'full_name');
    let type = null;
    const tRaw = String(raw.entity_type || '').toLowerCase();
    if (/^(p|ind|person|individual|natural)/.test(tRaw)) type = 'person';
    else if (/^(o|e|ent|org|company|firm|legal|ngo|business)/.test(tRaw)) type = 'organisation';
    else { type = guessEntityType(fullName); if (fullName) add('info', 'type_inferred', `Type inferred as ${type}`, 'entity_type'); }
    if (type === 'person' && fullName) {
      if (fullName.split(/\s+/).length < 2) add('warning', 'single_name', 'Only one name given – matching is less reliable', 'full_name');
      if (/\d/.test(fullName)) add('warning', 'digits_in_name', 'Person name contains digits', 'full_name');
    }
    let dob = null;
    if (raw.dob) {
      if (type !== 'person') add('info', 'dob_ignored', 'Date of birth ignored for an organisation', 'dob');
      else {
        const d = parseDate(raw.dob, { dayFirst });
        if (!d) add('warning', 'dob_invalid', `Date of birth "${raw.dob}" not understood – left empty`, 'dob');
        else {
          const y = +d.value.slice(0, 4);
          const nowY = new Date().getFullYear();
          if (d.value.length === 10 && d.value > new Date().toISOString().slice(0, 10)) add('warning', 'dob_future', 'Date of birth is in the future – left empty', 'dob');
          else if (nowY - y > 110 || nowY - y < 14) add('warning', 'dob_implausible', `Implausible birth year ${y} – left empty`, 'dob');
          else {
            dob = d.value;
            if (d.ambiguous) add('warning', 'dob_ambiguous', `Ambiguous date "${raw.dob}" read as ${d.value} (${dayFirst ? 'day' : 'month'} first)`, 'dob');
            if (d.loose) add('warning', 'dob_partial', `Only the year could be read from "${raw.dob}"`, 'dob');
          }
        }
      }
    } else if (type === 'person' && fullName) add('info', 'dob_missing', 'No date of birth – a strong secondary identifier is missing', 'dob');
    const countriesOf = (v, field) => {
      const outC = [];
      for (const part of splitList(v).flatMap((x) => x.split(','))) {
        const c = toIso2(part.trim());
        if (c) outC.push(c); else if (part.trim()) add('warning', 'country_unknown', `Country "${part.trim()}" not recognised`, field);
      }
      return uniq(outC);
    };
    const nationality = countriesOf(raw.nationality, 'nationality');
    const country = countriesOf(raw.country, 'country');
    const idNums = splitList(raw.id_number);
    for (const n of idNums) if (normalizeId(n).length < 4) add('warning', 'id_short', `ID number "${n}" looks incomplete`, 'id_number');
    if (raw.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw.email)) add('warning', 'email_invalid', 'E-mail address looks invalid', 'email');
    let endDate = null;
    if (raw.end_date) {
      const d = parseDate(raw.end_date, { dayFirst });
      if (d) endDate = d.value; else add('warning', 'end_date_invalid', 'Relationship end date not understood', 'end_date');
    }
    // duplicates
    const ref = raw.ext_ref ? String(raw.ext_ref).toLowerCase() : null;
    const key = normalizeText(fullName) + '|' + (dob || '');
    let existingId = null;
    if (ref) {
      if (seenRef.has(ref)) add('error', 'dup_ref_file', `Reference ${raw.ext_ref} appears more than once in the file (row ${seenRef.get(ref) + 1})`, 'ext_ref');
      else seenRef.set(ref, i);
      if (existingByRef.has(ref)) {
        existingId = existingByRef.get(ref);
        add('info', updateExisting ? 'update_existing' : 'exists', updateExisting ? `Updates existing record #${existingId}` : `Already exists (#${existingId}) – will be skipped`, 'ext_ref');
      }
    }
    if (fullName) {
      if (seenKey.has(key) && !ref) add('warning', 'dup_name_file', `Same name${dob ? ' and date of birth' : ''} as row ${seenKey.get(key) + 1}`, 'full_name');
      else seenKey.set(key, i);
      if (!existingId && existingByKey.has(key)) add('warning', 'possible_duplicate', `Possible duplicate of existing record #${existingByKey.get(key)}`, 'full_name');
    }
    const status = issues.some((x) => x.severity === 'error') ? 'error' : issues.some((x) => x.severity === 'warning') ? 'warning' : 'ok';
    for (const x of issues) counts[x.severity]++;
    out.push({
      row: i + 1,
      status,
      existingId,
      issues,
      record: {
        ext_ref: raw.ext_ref || null, entity_type: type, full_name: fullName, first_name: raw.first_name || null, middle_name: raw.middle_name || null,
        last_name: raw.last_name || null, aliases: splitList(raw.aliases), dob, gender: raw.gender || null, nationality: nationality.join(',') || null,
        country: country.join(',') || null, id_numbers: idNums.map((n) => ({ type: 'ID', number: n })), registration_no: raw.registration_no || null,
        address: raw.address || null, city: raw.city || null, email: raw.email || null, phone: raw.phone || null, role: raw.role || null,
        notes: raw.notes || null, end_date: endDate,
        link: raw.link_name && !PLACEHOLDER.test(raw.link_name) && normalizeText(raw.link_name) !== normalizeText(fullName) ? {
          name: raw.link_name, type_text: raw.link_type || null, registration_no: raw.link_reg || null,
          country: uniq(splitList(raw.link_country).flatMap((x) => x.split(',')).map((x) => toIso2(x.trim())).filter(Boolean)).join(',') || null,
        } : null,
      },
    });
  });
  const summary = {
    rows: out.length,
    ok: out.filter((r) => r.status === 'ok').length,
    warnings: out.filter((r) => r.status === 'warning').length,
    errors: out.filter((r) => r.status === 'error').length,
    updates: out.filter((r) => r.existingId).length,
    persons: out.filter((r) => r.record.entity_type === 'person').length,
    organisations: out.filter((r) => r.record.entity_type === 'organisation').length,
    withDob: out.filter((r) => r.record.dob).length,
    withCountry: out.filter((r) => r.record.country || r.record.nationality).length,
    issueCodes: codes,
    issueCounts: counts,
  };
  // completeness score for the data quality dashboard
  const persons = summary.persons || 1;
  summary.completeness = Math.round(100 * (
    0.5 * (summary.ok + summary.warnings) / Math.max(1, summary.rows)
    + 0.25 * (summary.withDob / persons > 1 ? 1 : summary.withDob / persons)
    + 0.25 * summary.withCountry / Math.max(1, summary.rows)
  ));
  return { summary, rows: out };
}

export function commitImport(store, user, qc, { groupId, fileName, fileSha, mapping, includeWarnings = true, updateExisting = true }) {
  const group = store.get('SELECT * FROM groups WHERE id = ?', groupId);
  if (!group) throw new Error('Group not found');
  return store.tx(() => {
    const importId = store.insert('imports', {
      group_id: groupId, kind: 'subjects', file_name: fileName, file_sha256: fileSha, imported_at: nowIso(), imported_by: user,
      mapping: JSON.stringify(mapping), qc_summary: JSON.stringify(qc.summary),
    });
    let imported = 0, updated = 0, rejected = 0;
    for (const r of qc.rows) {
      if (r.status === 'error' || (r.status === 'warning' && !includeWarnings)) { rejected++; continue; }
      if (r.existingId && !updateExisting) { rejected++; continue; }
      const rec = r.record;
      const forHash = { ...rec, aliases: rec.aliases, id_numbers: rec.id_numbers };
      const row = {
        ext_ref: rec.ext_ref, entity_type: rec.entity_type, full_name: rec.full_name, first_name: rec.first_name, middle_name: rec.middle_name,
        last_name: rec.last_name, aliases: JSON.stringify(rec.aliases), dob: rec.dob, gender: rec.gender ? rec.gender[0].toUpperCase() : null,
        nationality: rec.nationality, country: rec.country, id_numbers: JSON.stringify(rec.id_numbers), registration_no: rec.registration_no,
        address: rec.address, city: rec.city, email: rec.email, phone: rec.phone, role: rec.role, notes: rec.notes,
        import_id: importId,
      };
      row.data_hash = subjectHash({ ...forHash, aliases: rec.aliases, id_numbers: rec.id_numbers, gender: row.gender });
      let status = 'active', inactiveSince = null, retentionUntil = null;
      if (rec.end_date && rec.end_date < new Date().toISOString().slice(0, 10)) {
        status = 'inactive';
        inactiveSince = rec.end_date;
        const u = new Date(rec.end_date);
        u.setMonth(u.getMonth() + (group.retention_months ?? 24));
        retentionUntil = u.toISOString().slice(0, 10);
      }
      if (r.existingId) {
        store.update('subjects', r.existingId, { ...row, status, inactive_since: inactiveSince, retention_until: retentionUntil, updated_at: nowIso(), updated_by: user });
        r.committedId = r.existingId;
        updated++;
      } else {
        r.committedId = store.insert('subjects', { ...row, group_id: groupId, status, inactive_since: inactiveSince, retention_until: retentionUntil, created_at: nowIso(), created_by: user });
        imported++;
      }
    }
    store.update('imports', importId, { rows_total: qc.rows.length, rows_imported: imported, rows_updated: updated, rows_rejected: rejected });
    if (mapping) store.update('groups', groupId, { import_mapping: JSON.stringify(mapping) });
    audit(store, user, 'population.imported', 'group', groupId, { importId, imported, updated, rejected, sha256: fileSha });
    return { importId, imported, updated, rejected };
  });
}

export function dataQualityOverview(store) {
  const rows = store.all(`SELECT g.id, g.name,
      COUNT(s.id) AS total,
      SUM(CASE WHEN s.entity_type = 'person' THEN 1 ELSE 0 END) AS persons,
      SUM(CASE WHEN s.entity_type = 'person' AND s.dob IS NOT NULL THEN 1 ELSE 0 END) AS persons_dob,
      SUM(CASE WHEN s.country IS NOT NULL OR s.nationality IS NOT NULL THEN 1 ELSE 0 END) AS with_country,
      SUM(CASE WHEN s.entity_type = 'person' AND instr(trim(s.full_name), ' ') = 0 THEN 1 ELSE 0 END) AS single_names,
      SUM(CASE WHEN s.entity_type = 'organisation' AND (s.registration_no IS NULL OR s.registration_no = '') THEN 1 ELSE 0 END) AS orgs_no_reg,
      SUM(CASE WHEN s.entity_type = 'organisation' THEN 1 ELSE 0 END) AS orgs
    FROM groups g LEFT JOIN subjects s ON s.group_id = g.id AND s.status = 'active' GROUP BY g.id ORDER BY g.name`);
  return rows.map((r) => ({
    ...r,
    dob_pct: r.persons ? Math.round((100 * r.persons_dob) / r.persons) : null,
    country_pct: r.total ? Math.round((100 * r.with_country) / r.total) : null,
    reg_pct: r.orgs ? Math.round((100 * (r.orgs - r.orgs_no_reg)) / r.orgs) : null,
  }));
}
