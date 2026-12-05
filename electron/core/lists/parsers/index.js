// Parsers for each supported list format. Every parser returns
// { entries: [canonical entry], publishedAt, format } – see common.buildEntry.
import { xmlParse, buildEntry, joinNonEmpty, deepFind, parseCsv, rowsToObjects, decodeText, splitAliases } from './common.js';
import { readTable } from '../../tables.js';
import { arr, text, parseDate, toIso2 } from '../../util.js';
import { guessEntityType } from '../../matching/normalize.js';
import crypto from 'node:crypto';

const shortHash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

// ---------------- UN Security Council consolidated list ----------------
export function parseUN(buf) {
  const doc = xmlParse(buf, ['INDIVIDUAL', 'ENTITY', 'INDIVIDUAL_ALIAS', 'ENTITY_ALIAS', 'INDIVIDUAL_ADDRESS', 'ENTITY_ADDRESS',
    'INDIVIDUAL_DATE_OF_BIRTH', 'INDIVIDUAL_PLACE_OF_BIRTH', 'INDIVIDUAL_DOCUMENT', 'VALUE']);
  const root = doc.CONSOLIDATED_LIST;
  if (!root) throw new Error('Not a UN consolidated list XML (CONSOLIDATED_LIST root missing)');
  const entries = [];
  const addr = (a) => joinNonEmpty([a.STREET, a.CITY, a.STATE_PROVINCE, a.ZIP_CODE, a.COUNTRY], ', ');
  for (const p of arr(root.INDIVIDUALS?.INDIVIDUAL)) {
    const full = joinNonEmpty([p.FIRST_NAME, p.SECOND_NAME, p.THIRD_NAME, p.FOURTH_NAME]);
    const names = [{ full, kind: 'primary' }];
    if (text(p.NAME_ORIGINAL_SCRIPT)) names.push({ full: text(p.NAME_ORIGINAL_SCRIPT), kind: 'script' });
    for (const a of arr(p.INDIVIDUAL_ALIAS)) {
      const q = text(a.QUALITY).toLowerCase();
      names.push({ full: text(a.ALIAS_NAME), kind: q.startsWith('low') ? 'weak' : 'alias' });
    }
    const dobs = [];
    for (const d of arr(p.INDIVIDUAL_DATE_OF_BIRTH)) {
      if (text(d.DATE)) dobs.push(text(d.DATE).slice(0, 10));
      else if (text(d.YEAR)) dobs.push(text(d.YEAR));
      else if (text(d.FROM_YEAR) && text(d.TO_YEAR)) dobs.push({ value: `${text(d.FROM_YEAR)}/${text(d.TO_YEAR)}` });
    }
    const e = buildEntry({
      extId: text(p.REFERENCE_NUMBER) || text(p.DATAID),
      entityType: 'person',
      names,
      dobs,
      pobs: arr(p.INDIVIDUAL_PLACE_OF_BIRTH).map((x) => joinNonEmpty([x.CITY, x.STATE_PROVINCE, x.COUNTRY], ', ')),
      nationalities: arr(p.NATIONALITY?.VALUE).map(text),
      countries: arr(p.INDIVIDUAL_ADDRESS).map((a) => text(a.COUNTRY)),
      ids: arr(p.INDIVIDUAL_DOCUMENT).map((d) => ({ type: text(d.TYPE_OF_DOCUMENT), number: text(d.NUMBER), country: text(d.ISSUING_COUNTRY) || text(d.COUNTRY_OF_ISSUE) })),
      addresses: arr(p.INDIVIDUAL_ADDRESS).map(addr).filter(Boolean),
      programs: [text(p.UN_LIST_TYPE)],
      listedOn: text(p.LISTED_ON),
      remarks: text(p.COMMENTS1),
      gender: text(p.GENDER) || null,
    });
    if (e) entries.push(e);
  }
  for (const o of arr(root.ENTITIES?.ENTITY)) {
    const names = [{ full: text(o.FIRST_NAME), kind: 'primary' }];
    if (text(o.NAME_ORIGINAL_SCRIPT)) names.push({ full: text(o.NAME_ORIGINAL_SCRIPT), kind: 'script' });
    for (const a of arr(o.ENTITY_ALIAS)) {
      const q = text(a.QUALITY).toLowerCase();
      names.push({ full: text(a.ALIAS_NAME), kind: q.startsWith('low') ? 'weak' : 'alias' });
    }
    const e = buildEntry({
      extId: text(o.REFERENCE_NUMBER) || text(o.DATAID),
      entityType: 'organisation',
      names,
      countries: arr(o.ENTITY_ADDRESS).map((a) => text(a.COUNTRY)),
      addresses: arr(o.ENTITY_ADDRESS).map(addr).filter(Boolean),
      programs: [text(o.UN_LIST_TYPE)],
      listedOn: text(o.LISTED_ON),
      remarks: text(o.COMMENTS1),
    });
    if (e) entries.push(e);
  }
  return { entries, publishedAt: root['@dateGenerated'] || null, format: 'UN XML' };
}

// ---------------- EU Financial Sanctions Files (XML 1.1) ----------------
export function parseEU(buf) {
  const doc = xmlParse(buf, ['sanctionEntity', 'nameAlias', 'citizenship', 'birthdate', 'identification', 'address', 'regulation']);
  const root = doc.export;
  if (!root) throw new Error('Not an EU FSF XML file (export root missing)');
  const entries = [];
  for (const s of arr(root.sanctionEntity)) {
    const code = s.subjectType?.['@code'] || '';
    const entityType = code === 'person' ? 'person' : code === 'enterprise' ? 'organisation' : 'unknown';
    const names = [];
    let gender = null;
    arr(s.nameAlias).forEach((n, i) => {
      const full = n['@wholeName'] || joinNonEmpty([n['@firstName'], n['@middleName'], n['@lastName']]);
      const lang = (n['@nameLanguage'] || '').toUpperCase();
      const strong = n['@strong'] !== 'false';
      const kind = i === 0 ? 'primary' : (/[^\u0000-ɏ]/.test(full) ? 'script' : strong ? 'alias' : 'weak');
      if (lang && i === 0 && /[^\u0000-ɏ]/.test(full)) names.push({ full, kind: 'script' });
      else names.push({ full, kind });
      if (!gender && n['@gender']) gender = n['@gender'];
    });
    const dobs = arr(s.birthdate).map((b) => {
      if (b['@birthdate']) return b['@birthdate'];
      if (b['@year']) {
        const y = b['@year'];
        const m = b['@monthOfYear'];
        const d = b['@dayOfMonth'];
        return { value: [y, m && String(m).padStart(2, '0'), m && d && String(d).padStart(2, '0')].filter(Boolean).join('-') };
      }
      return null;
    }).filter(Boolean);
    const regs = arr(s.regulation);
    const e = buildEntry({
      extId: s['@euReferenceNumber'] || s['@logicalId'],
      entityType,
      names,
      dobs,
      pobs: arr(s.birthdate).map((b) => joinNonEmpty([b['@city'], b['@place'], b['@countryDescription']], ', ')).filter(Boolean),
      nationalities: arr(s.citizenship).map((c) => c['@countryIso2Code'] || c['@countryDescription']),
      countries: arr(s.address).map((a) => a['@countryIso2Code'] || a['@countryDescription']),
      ids: arr(s.identification).map((x) => ({ type: x['@identificationTypeDescription'] || x['@identificationTypeCode'], number: x['@number'] || x['@latinNumber'], country: x['@countryIso2Code'] })),
      addresses: arr(s.address).map((a) => joinNonEmpty([a['@street'], a['@poBox'], a['@city'], a['@zipCode'], a['@region'], a['@place'], a['@countryDescription']], ', ')).filter(Boolean),
      programs: regs.map((r) => r['@programme']).filter(Boolean),
      listedOn: s['@designationDate'] || regs.map((r) => r['@publicationDate']).filter(Boolean).sort()[0] || null,
      remarks: text(s.remark) || null,
      gender,
      extra: s['@unitedNationId'] ? { unId: s['@unitedNationId'] } : undefined,
    });
    if (e) entries.push(e);
  }
  return { entries, publishedAt: root['@generationDate'] || null, format: 'EU FSF XML 1.1' };
}

// ---------------- UK Sanctions List (FCDO XML) ----------------
export function parseUK(buf) {
  const doc = xmlParse(buf, ['Designation', 'Name', 'NonLatinName', 'Address', 'DOB', 'Nationality', 'Passport', 'NationalIdentifier',
    'Gender', 'Location', 'Position', 'Title', 'PhoneNumber', 'EmailAddress']);
  const root = doc.Designations;
  if (!root) throw new Error('Not a UK Sanctions List XML file (Designations root missing)');
  const entries = [];
  for (const d of arr(root.Designation)) {
    const typ = text(d.IndividualEntityShip).toLowerCase();
    const entityType = typ.startsWith('ind') ? 'person' : typ.startsWith('ship') ? 'vessel' : typ.startsWith('ent') ? 'organisation' : 'unknown';
    const names = [];
    for (const n of arr(d.Names?.Name)) {
      const full = entityType === 'person'
        ? joinNonEmpty([n.Name1, n.Name2, n.Name3, n.Name4, n.Name5, n.Name6])
        : joinNonEmpty([n.Name6, n.Name1, n.Name2, n.Name3, n.Name4, n.Name5]);
      const nt = text(n.NameType).toLowerCase();
      const strength = text(n.AliasStrength).toLowerCase();
      const kind = nt === 'primary name' ? 'primary' : nt.includes('variation') ? 'alias' : strength.startsWith('low') ? 'weak' : 'alias';
      names.push({ full, kind });
    }
    for (const n of arr(d.NonLatinNames?.NonLatinName)) names.push({ full: text(n.NameNonLatinScript), kind: 'script' });
    const ind = d.IndividualDetails?.Individual || {};
    const ids = [];
    for (const p of arr(ind.PassportDetails?.Passport)) ids.push({ type: 'Passport', number: text(p.PassportNumber) });
    for (const p of arr(ind.NationalIdentifierDetails?.NationalIdentifier)) ids.push({ type: 'National ID', number: text(p.NationalIdentifierNumber) });
    for (const reg of deepFind(d, /BusinessRegistrationNumber$/)) ids.push({ type: 'Business registration', number: reg });
    for (const imo of deepFind(d, /IMONumber$/i)) ids.push({ type: 'IMO', number: imo });
    const links = [
      ...deepFind(d, /ParentCompan(y|ies)$/).map((name) => ({ name, relation: 'parent company' })),
      ...deepFind(d, /Subsidiar(y|ies)$/).map((name) => ({ name, relation: 'subsidiary' })),
      ...deepFind(d, /CurrentOwnerOperator/).map((name) => ({ name, relation: 'owner/operator' })),
    ];
    const e = buildEntry({
      extId: text(d.UniqueID),
      entityType,
      names,
      dobs: arr(ind.DOBs?.DOB).map(text),
      pobs: arr(ind.BirthDetails?.Location).map((l) => joinNonEmpty([l.TownOfBirth, l.CountryOfBirth], ', ')),
      nationalities: arr(ind.Nationalities?.Nationality).map(text),
      countries: arr(d.Addresses?.Address).map((a) => text(a.AddressCountry)),
      ids,
      addresses: arr(d.Addresses?.Address).map((a) => joinNonEmpty([a.AddressLine1, a.AddressLine2, a.AddressLine3, a.AddressLine4, a.AddressLine5, a.AddressLine6, a.AddressPostalCode, a.AddressCountry], ', ')).filter(Boolean),
      programs: [text(d.RegimeName)],
      listedOn: text(d.DateDesignated),
      remarks: joinNonEmpty([d.OtherInformation, d.SanctionsImposed ? `Sanctions imposed: ${text(d.SanctionsImposed)}` : ''], ' | '),
      gender: arr(ind.Genders?.Gender).map(text)[0] || null,
      links,
      extra: { unReference: text(d.UNReferenceNumber) || undefined, ofsiGroupId: text(d.OFSIGroupID) || undefined },
    });
    if (e) entries.push(e);
  }
  return { entries, publishedAt: parseDate(text(root.DateGenerated))?.value || text(root.DateGenerated) || null, format: 'UK Sanctions List XML' };
}

// ---------------- OFAC SDN.XML / CONSOLIDATED.XML ----------------
const OFAC_NON_ID = /gender|website|email|phone|additional sanctions|secondary sanctions|transactions prohibited|organization established|organization type|effective date|listing date|executive order|ifca|caatsa|vessel (type|flag|owner)|call sign|aircraft (model|operator|manufacture)|target type|equity ticker|isin|issuer name|digital currency|linked to/i;

export function parseOFAC(buf) {
  const doc = xmlParse(buf, ['sdnEntry', 'program', 'id', 'aka', 'address', 'nationality', 'citizenship', 'dateOfBirthItem', 'placeOfBirthItem']);
  const root = doc.sdnList;
  if (!root) throw new Error('Not an OFAC SDN/Consolidated XML file (sdnList root missing)');
  const entries = [];
  for (const s of arr(root.sdnEntry)) {
    const t = text(s.sdnType).toLowerCase();
    const entityType = t === 'individual' ? 'person' : t === 'entity' ? 'organisation' : t === 'vessel' ? 'vessel' : t === 'aircraft' ? 'aircraft' : 'unknown';
    const nm = (o) => (entityType === 'person' ? joinNonEmpty([o.firstName, o.lastName]) : joinNonEmpty([o.lastName, o.firstName]));
    const names = [{ full: nm(s), kind: 'primary' }];
    for (const a of arr(s.akaList?.aka)) names.push({ full: nm(a), kind: text(a.category).toLowerCase() === 'weak' ? 'weak' : 'alias' });
    const ids = [];
    let gender = null;
    for (const i of arr(s.idList?.id)) {
      const typ = text(i.idType);
      const num = text(i.idNumber);
      if (/gender/i.test(typ)) { gender = num; continue; }
      if (!num || OFAC_NON_ID.test(typ) || !/\d/.test(num)) continue;
      ids.push({ type: typ, number: num, country: text(i.idCountry) });
    }
    const remarks = text(s.remarks);
    const links = [...remarks.matchAll(/Linked To:\s*([^;)]+)/gi)].map((m) => ({ name: m[1].trim().replace(/\.$/, ''), relation: 'linked to' }));
    for (const i of arr(s.idList?.id)) {
      if (/linked to/i.test(text(i.idType)) && text(i.idNumber)) links.push({ name: text(i.idNumber), relation: 'linked to' });
    }
    const e = buildEntry({
      extId: text(s.uid),
      entityType,
      names,
      dobs: arr(s.dateOfBirthList?.dateOfBirthItem).map((d) => text(d.dateOfBirth)),
      pobs: arr(s.placeOfBirthList?.placeOfBirthItem).map((d) => text(d.placeOfBirth)),
      nationalities: [...arr(s.nationalityList?.nationality).map((n) => text(n.country)), ...arr(s.citizenshipList?.citizenship).map((n) => text(n.country))],
      countries: arr(s.addressList?.address).map((a) => text(a.country)),
      ids,
      addresses: arr(s.addressList?.address).map((a) => joinNonEmpty([a.address1, a.address2, a.address3, a.city, a.stateOrProvince, a.postalCode, a.country], ', ')).filter(Boolean),
      programs: arr(s.programList?.program).map(text),
      remarks,
      gender,
      links,
      extra: s.vesselInfo ? { vessel: Object.fromEntries(Object.entries(s.vesselInfo).map(([k, v]) => [k, text(v)])) } : undefined,
    }, { dayFirst: true });
    if (e) entries.push(e);
  }
  const pub = text(root.publshInformation?.Publish_Date);
  return { entries, publishedAt: pub ? (parseDate(pub, { dayFirst: false })?.value || pub) : null, format: 'OFAC XML' };
}

// ---------------- Australia DFAT consolidated list (XLSX) ----------------
// Split DFAT's lettered enumerations: "a) Approximately 1955-1958 b) 1960" -> two values.
export function splitEnumerated(v) {
  const s = String(v ?? '').replace(/\r/g, '').trim();
  if (!s || /^(na|n\/a|none|unknown|-)$/i.test(s)) return [];
  const parts = s.split(/(?:^|\s+|;\s*)\(?[a-z]\)\s+/i).map((x) => x.trim().replace(/[;,]$/, '').trim()).filter(Boolean);
  return (parts.length ? parts : [s]).flatMap((x) => x.split(/\n+/)).map((x) => x.trim()).filter((x) => x && !/^(na|n\/a)$/i.test(x));
}

// Australia (DFAT) Consolidated List. Reads both layouts: the one used until November 2025
// (Reference, Name of Individual or Entity, Type, Name Type, Date of Birth, …, Control Date)
// and the current one (adds Alias Strength, IMO Number, Instrument of Designation and the
// measure columns). Excel 97–2003 (.xls), current Excel and CSV copies are all accepted.
export async function parseDFAT(buf, { fileName = '', onProgress = () => {} } = {}) {
  const t = await readTable(buf, fileName || 'dfat.xlsx', { onProgress });
  const rows = t.rows;
  const norm = (h) => String(h ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const hi = rows.slice(0, 40).findIndex((r) => r.some((c) => norm(c) === 'reference') && r.some((c) => norm(c).startsWith('nameofindividual') || norm(c) === 'name'));
  if (hi < 0) {
    const first = rows.find((r) => r.length >= 2) || [];
    throw new Error(`This does not look like the Australian Consolidated List: no "Reference" and "Name of Individual or Entity" columns were found${first.length ? ` (first row: ${first.slice(0, 5).map((x) => String(x).slice(0, 25)).join(', ')})` : ''}.`);
  }
  const header = rows[hi].map(norm);
  const col = (...prefixes) => header.findIndex((h) => prefixes.some((p) => h.startsWith(p)));
  const C = {
    ref: col('reference'), name: col('nameofindividual', 'name'), type: header.findIndex((h) => h === 'type'), nameType: col('nametype'), strength: col('aliasstrength'),
    dob: col('dateofbirth'), pob: col('placeofbirth'), cit: col('citizenship'), addr: col('address'), info: col('additionalinformation'),
    listing: col('listinginformation'), comm: col('committees', 'sanctionsframework', 'regime'), imo: col('imonumber', 'imo'),
    instrument: col('instrumentofdesignation'), control: col('controldate'),
  };
  const groups = new Map();
  const body = rows.slice(hi + 1);
  body.forEach((r, i) => {
    if (i % 1000 === 0) onProgress({ phase: 'parsing', done: i, total: body.length });
    const ref = String(r[C.ref] ?? '').trim();
    const name = String(r[C.name] ?? '').trim();
    if (!ref || !name) return;
    const base = (ref.match(/^\d+/) || [ref])[0];
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push(r);
  });
  const entries = [];
  const cellOf = (r, c) => (c >= 0 ? r[c] ?? '' : '');
  for (const [base, rs] of groups) {
    const primary = rs.find((r) => /primary/i.test(String(cellOf(r, C.nameType)))) || rs[0];
    const t2 = String(cellOf(primary, C.type)).toLowerCase();
    const entityType = t2.startsWith('ind') ? 'person' : t2.startsWith('ent') ? 'organisation' : t2.startsWith('ves') ? 'vessel' : 'unknown';
    const names = rs.map((r) => {
      const nt = String(cellOf(r, C.nameType)).toLowerCase();
      const st = String(cellOf(r, C.strength)).toLowerCase();
      return { full: String(cellOf(r, C.name)), kind: nt.includes('primary') ? 'primary' : nt.includes('script') ? 'script' : st.startsWith('weak') ? 'weak' : 'alias' };
    });
    names.sort((a, b) => (a.kind === 'primary' ? -1 : 0) - (b.kind === 'primary' ? -1 : 0));
    const cell = (c) => cellOf(primary, c);
    const imo = String(cell(C.imo) || '').replace(/\D/g, '');
    const e = buildEntry({
      extId: base,
      entityType,
      names,
      dobs: splitEnumerated(cell(C.dob)),
      pobs: splitEnumerated(cell(C.pob)),
      nationalities: splitEnumerated(cell(C.cit)).flatMap((x) => x.split(/\s*,\s*/)),
      countries: [],
      addresses: splitEnumerated(cell(C.addr)),
      ids: imo.length >= 7 ? [{ type: 'IMO number', number: imo }] : [],
      programs: [String(cell(C.comm) || '').trim()].filter(Boolean),
      remarks: [cell(C.info), cell(C.listing), cell(C.instrument)].map((x) => String(x || '').trim()).filter((x) => x && !/^na$/i.test(x)).join(' | '),
    });
    if (e) entries.push(e);
  }
  onProgress({ phase: 'parsing', done: body.length, total: body.length, entries: entries.length });
  const controlDates = C.control >= 0 ? body.map((r) => String(r[C.control] ?? '')).filter((x) => /^\d{4}-\d\d-\d\d/.test(x)).sort() : [];
  return {
    entries,
    publishedAt: controlDates.length ? controlDates[controlDates.length - 1].slice(0, 10) : null,
    format: `DFAT – ${t.label}${C.strength >= 0 ? '' : ', layout used until November 2025'}`,
  };
}

// ---------------- Canada SEMA consolidated list ----------------
export function parseCanada(buf) {
  const doc = xmlParse(buf, ['record']);
  const root = doc['data-set'];
  if (!root) throw new Error('Not a Canada SEMA XML file (data-set root missing)');
  const entries = [];
  const pick = (rec, prefix) => {
    const k = Object.keys(rec).find((x) => x.toLowerCase().startsWith(prefix.toLowerCase()));
    return k ? text(rec[k]) : '';
  };
  for (const r of arr(root.record)) {
    const last = pick(r, 'LastName');
    const given = pick(r, 'GivenName');
    const entity = pick(r, 'Entity');
    const imo = pick(r, 'ShipIMO');
    const country = pick(r, 'Country');
    const schedule = pick(r, 'Schedule');
    const item = pick(r, 'Item');
    const isEntity = !!entity && !given && !last;
    const primary = isEntity ? entity : joinNonEmpty([given, last]);
    if (!primary) continue;
    const names = [{ full: primary, kind: 'primary' }];
    for (const a of pick(r, 'Aliases').split(/\s*[;]\s*|,\s+(?=[A-ZÀ-ÿА-Я])/)) if (a.trim()) names.push({ full: a.trim().replace(/^(also known as|a\.k\.a\.?)\s*/i, ''), kind: 'alias' });
    const e = buildEntry({
      extId: `${country}|${schedule}|${item}`,
      entityType: isEntity ? (imo ? 'vessel' : 'organisation') : 'person',
      names,
      dobs: [pick(r, 'DateOfBirth')].filter(Boolean),
      ids: imo ? [{ type: 'IMO', number: imo }] : [],
      programs: [`Canada SEMA – ${country}`],
      listedOn: pick(r, 'DateOfListing'),
      remarks: [pick(r, 'TitleOrShip'), schedule && `Schedule ${schedule}, item ${item}`].filter(Boolean).join(' | '),
    });
    if (e) entries.push(e);
  }
  return { entries, publishedAt: null, format: 'Canada SEMA XML' };
}

// ---------------- World Bank debarred firms & individuals (JSON API) ----------------
export function parseWorldBank(buf) {
  const json = JSON.parse(decodeText(buf));
  const findArr = (o) => {
    if (Array.isArray(o)) return o;
    if (o && typeof o === 'object') for (const v of Object.values(o)) { const r = findArr(v); if (r) return r; }
    return null;
  };
  const list = json?.response?.ZPROCSUPP || findArr(json) || [];
  const today = new Date().toISOString().slice(0, 10);
  const entries = [];
  for (const f of list) {
    const raw = String(f.SUPP_NAME || f.FIRM_NAME || '').trim();
    if (!raw) continue;
    const to = parseDate(f.DEBAR_TO_DATE, { dayFirst: false })?.value;
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to) && to < today) continue; // expired
    const parts = raw.split(/\s*(?:\(|\)|\b(?:a\.?k\.?a\.?|also known as|formerly known as|f\.?k\.?a\.?|formerly|d\/b\/a)\b)\s*/i).map((x) => x.replace(/[,;]+$/, '').trim()).filter((x) => x.length > 2);
    const names = parts.map((p, i) => ({ full: p, kind: i === 0 ? 'primary' : 'alias' }));
    const e = buildEntry({
      extId: String(f.SUPP_ID || shortHash(raw + (f.COUNTRY_NAME || '') + (f.DEBAR_FROM_DATE || ''))),
      entityType: guessEntityType(parts[0] || raw),
      names,
      countries: [f.COUNTRY_NAME],
      addresses: [joinNonEmpty([f.SUPP_ADDR, f.SUPP_CITY, f.SUPP_STATE_CODE, f.SUPP_ZIP_CODE, f.COUNTRY_NAME], ', ')].filter(Boolean),
      programs: ['World Bank debarment', f.INELIGIBLY_STATUS].filter(Boolean),
      listedOn: parseDate(f.DEBAR_FROM_DATE, { dayFirst: false })?.value || f.DEBAR_FROM_DATE,
      remarks: joinNonEmpty([f.DEBAR_REASON && `Grounds: ${f.DEBAR_REASON}`, `Ineligible ${f.DEBAR_FROM_DATE || '?'} – ${f.DEBAR_TO_DATE || 'ongoing'}`, f.ADD_SUPP_INFO], ' | '),
    });
    if (e) entries.push(e);
  }
  return { entries, publishedAt: null, format: 'World Bank JSON' };
}

// ---------------- OpenSanctions targets.simple.csv ----------------
export function parseOpenSanctions(buf) {
  const rows = parseCsv(buf, ',');
  const objs = rowsToObjects(rows);
  const entries = [];
  const typeOf = (schema) => (schema === 'Person' ? 'person' : ['Organization', 'Company', 'LegalEntity', 'PublicBody'].includes(schema) ? 'organisation'
    : schema === 'Vessel' ? 'vessel' : schema === 'Airplane' ? 'aircraft' : 'unknown');
  for (const o of objs) {
    if (!o.id || !o.name) continue;
    const e = buildEntry({
      extId: o.id,
      entityType: typeOf(o.schema),
      names: [{ full: o.name, kind: 'primary' }, ...splitAliases(o.aliases).map((a) => ({ full: a, kind: 'alias' }))],
      dobs: splitAliases(o.birth_date),
      nationalities: o.schema === 'Person' ? splitAliases(o.countries) : [],
      countries: splitAliases(o.countries),
      ids: splitAliases(o.identifiers).map((n) => ({ type: 'Identifier', number: n })),
      addresses: splitAliases(o.addresses),
      programs: splitAliases(o.dataset).slice(0, 6),
      remarks: o.sanctions ? o.sanctions.slice(0, 1500) : null,
      listedOn: o.first_seen ? o.first_seen.slice(0, 10) : null,
    });
    if (e) entries.push(e);
  }
  return { entries, publishedAt: null, format: 'OpenSanctions CSV' };
}

// ---------------- Custom list (CSV / XLSX with column mapping) ----------------
// mapping: { name, aliases, entity_type, dob, nationality, country, id_number, ext_id, program, remarks, listed_on, sheet }
export async function parseCustom(buf, { mapping = {}, fileName = '', onProgress = () => {} } = {}) {
  const t = await readTable(buf, fileName, { sheet: mapping.sheet || null, onProgress });
  let rows = t.rows.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (!rows.length) return { entries: [], publishedAt: null, format: 'Custom' };
  const header = rows[0].map((h) => String(h).trim());
  const idx = (col) => (col ? header.findIndex((h) => h.toLowerCase() === String(col).toLowerCase()) : -1);
  const M = Object.fromEntries(Object.entries(mapping).map(([k, v]) => [k, idx(v)]));
  if (M.name < 0) throw new Error('Custom list: the "name" column is not mapped or not found in the file');
  const entries = [];
  rows.slice(1).forEach((r, i) => {
    const get = (k) => (M[k] >= 0 ? r[M[k]] : '');
    const name = String(get('name') || '').trim();
    if (!name) return;
    const t = String(get('entity_type') || '').toLowerCase();
    const entityType = /^(p|ind|person|individual)/.test(t) ? 'person' : /^(o|e|ent|org|company|firm)/.test(t) ? 'organisation' : guessEntityType(name);
    const e = buildEntry({
      extId: String(get('ext_id') || '').trim() || shortHash(name.toLowerCase() + '|' + i),
      entityType,
      names: [{ full: name, kind: 'primary' }, ...splitAliases(get('aliases')).map((a) => ({ full: a, kind: 'alias' }))],
      dobs: [get('dob')].filter(Boolean),
      nationalities: splitAliases(get('nationality')),
      countries: splitAliases(get('country')),
      ids: splitAliases(get('id_number')).map((n) => ({ type: 'Identifier', number: n })),
      programs: [get('program')].filter(Boolean).map(String),
      remarks: get('remarks') ? String(get('remarks')) : null,
      listedOn: get('listed_on') || null,
    });
    if (e) entries.push(e);
  });
  return { entries, publishedAt: null, format: `Custom table – ${t.label}` };
}

export const PARSERS = {
  un: parseUN,
  eu: parseEU,
  uk: parseUK,
  ofac: parseOFAC,
  dfat: parseDFAT,
  canada: parseCanada,
  worldbank: parseWorldBank,
  opensanctions: parseOpenSanctions,
  custom: parseCustom,
};

export async function parseList(parser, buf, opts = {}) {
  const fn = PARSERS[parser];
  if (!fn) throw new Error(`Unknown list parser: ${parser}`);
  let res;
  try { res = await fn(buf, opts); } catch (e) {
    // a spreadsheet or CSV given to an XML list, or the other way round
    if (!['dfat', 'custom', 'opensanctions'].includes(parser)) {
      const { sniffFormat, FORMAT_LABELS } = await import('../../tables.js');
      const f = sniffFormat(buf, opts.fileName || '');
      if (f !== 'xml' && f !== 'json') throw new Error(`This list is published as ${parser === 'worldbank' ? 'JSON' : 'XML'}, but the file is a ${FORMAT_LABELS[f] || f}. Import the official file for this list, or create an own list for other tables.`);
    }
    throw e;
  }
  // de-duplicate ext ids (some files repeat a record under several programmes)
  const byId = new Map();
  for (const e of res.entries) {
    const prev = byId.get(e.extId);
    if (!prev) { byId.set(e.extId, e); continue; }
    const seen = new Set(prev.names.map((n) => n.full.toLowerCase()));
    for (const n of e.names) if (!seen.has(n.full.toLowerCase())) prev.names.push({ ...n, kind: n.kind === 'primary' ? 'alias' : n.kind });
    for (const k of ['dobs', 'pobs', 'nationalities', 'countries', 'addresses', 'programs']) prev[k] = [...new Set([...prev[k], ...e[k]])];
    prev.ids.push(...e.ids);
    prev.links.push(...e.links);
  }
  res.entries = [...byId.values()];
  return res;
}

export { toIso2 };
