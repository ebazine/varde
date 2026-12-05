// Version 1.4: every common spreadsheet and text format, the Australian list in both of
// DFAT's layouts, import progress, moved list addresses, and name checks against own
// records as well as the lists. All data is fictional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import { openStore, nowIso } from '../electron/core/db.js';
import { readTable, sniffFormat, decodeText, sniffDelimiter } from '../electron/core/tables.js';
import { parseList } from '../electron/core/lists/parsers/index.js';
import { splitEnumerated } from '../electron/core/lists/parsers/index.js';
import { applyListVersion } from '../electron/core/lists/versioning.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { loadDemo } from '../electron/core/demo.js';
import { quickCheck, invalidateIndex, invalidateRecordIndex } from '../electron/core/screening.js';
import { reviewQueue } from '../electron/core/review.js';
import { quickCheckReport } from '../electron/core/reports.js';
import { readTabularFile } from '../electron/core/population.js';

const XLSX = createRequire(import.meta.url)('xlsx');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vrd14i-'));
const ROWS = [['Name', 'Type', 'Date of birth', 'Country'], ['Amina Example Okafor', 'Individual', '1979-04-02', 'Nigeria'], ['Lakeshore Fictional Supplies Ltd', 'Entity', '', 'Uganda']];

function sheetjsFile(bookType, rows = ROWS) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Data');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), 'Empty');
  return XLSX.write(wb, { type: 'buffer', bookType });
}

test('the format is recognised from the content, whatever the file is called', async () => {
  assert.equal(sniffFormat(sheetjsFile('biff8'), 'list.xlsx'), 'xls');
  assert.equal(sniffFormat(sheetjsFile('xlsx'), 'list.xls'), 'xlsx');
  assert.equal(sniffFormat(sheetjsFile('xlsb'), 'list.xlsb'), 'xlsb');
  assert.equal(sniffFormat(sheetjsFile('ods'), 'list.ods'), 'ods');
  assert.equal(sniffFormat(sheetjsFile('xlml'), 'list.xls'), 'xml2003');
  assert.equal(sniffFormat(Buffer.from('<html><body><table><tr><td>Name</td></tr></table>'), 'list.xls'), 'html');
  assert.equal(sniffFormat(Buffer.from('Name;Country\nA;B\n'), 'list.xls'), 'csv');
  assert.equal(sniffFormat(Buffer.from('<?xml version="1.0"?><CONSOLIDATED_LIST/>'), 'x.xml'), 'xml');
});

test('every spreadsheet format gives the same rows', async () => {
  const want = ROWS.map((r) => r.map(String));
  const ex = new ExcelJS.Workbook();
  ex.addWorksheet('Data').addRows(ROWS);
  const files = {
    'Excel 2007+ (ExcelJS)': [Buffer.from(await ex.xlsx.writeBuffer()), 'a.xlsx'],
    'Excel 2007+ (other writer)': [sheetjsFile('xlsx'), 'b.xlsx'],
    'Excel 97–2003': [sheetjsFile('biff8'), 'c.xls'],
    'Excel 5.0': [sheetjsFile('biff5'), 'd.xls'],
    'Excel binary': [sheetjsFile('xlsb'), 'e.xlsb'],
    OpenDocument: [sheetjsFile('ods'), 'f.ods'],
    'Excel 2003 XML': [sheetjsFile('xlml'), 'g.xml'],
    'HTML saved as .xls': [Buffer.from(`<html><body><table>${ROWS.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></body></html>`), 'h.xls'],
  };
  for (const [label, [buf, name]] of Object.entries(files)) {
    const t = await readTable(buf, name);
    const got = t.rows.filter((r) => r.length).map((r) => r.map((c) => String(c ?? '')));
    assert.deepEqual(got.map((r) => r.slice(0, 4).concat(Array(Math.max(0, 4 - r.length)).fill('')).slice(0, 4)), want.map((r) => r.concat(Array(4 - r.length).fill('')).slice(0, 4)), label);
    if (t.sheetNames?.length > 1) assert.equal(t.sheet, 'Data', `${label}: the empty sheet is skipped`);
  }
});

test('Excel dates become plain dates in any time zone and date system', async () => {
  const ws = XLSX.utils.aoa_to_sheet([['Name', 'Born'], ['Date Person', 28950]]);
  ws.B2.z = 'dd/mm/yyyy';
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'S');
  const t = await readTable(XLSX.write(wb, { type: 'buffer', bookType: 'biff8' }), 'd.xls');
  assert.equal(t.rows[1][1], '1979-04-05');
});

test('text exports: encodings and separators', async () => {
  const csv = 'Name;Country;Note\n"Société Exemple; SARL";CD;"line one\nline two"\nZoë Fictional;BE;\n';
  // UTF-8 with BOM, UTF-16 LE (Excel "Unicode text"), Windows-1252 (older Excel CSV)
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(csv, 'utf16le')]);
  const cp1252 = Buffer.from(csv.replace('é', 'é'), 'latin1');
  for (const [label, buf] of [['utf8', Buffer.from('﻿' + csv)], ['utf16', utf16], ['cp1252', cp1252]]) {
    const t = await readTable(buf, 'export.csv');
    assert.equal(t.rows[1][0], 'Société Exemple; SARL', label);
    assert.equal(t.rows[1][2], 'line one\nline two', label);
    assert.equal(t.rows[2][0], 'Zoë Fictional', label);
  }
  assert.equal(sniffDelimiter('a\tb\tc\n1\t2\t3').delimiter, '\t');
  assert.equal(sniffDelimiter('a|b\n1|2').delimiter, '|');
  const sep = await readTable(Buffer.from('sep=;\nName;Country\nA;B\n'), 'x.csv');
  assert.deepEqual(sep.rows[0], ['Name', 'Country']);
  assert.equal(decodeText(Buffer.from([0x4e, 0x00, 0x61, 0x00, 0x6d, 0x00, 0x65, 0x00, 0x3b, 0x00, 0x58, 0x00, 0x0a, 0x00, 0x41, 0x00, 0x3b, 0x00, 0x42, 0x00, 0x0a, 0x00, 0x43, 0x00, 0x3b, 0x00])), 'Name;X\nA;B\nC;');
  await assert.rejects(() => readTable(Buffer.from(''), 'x.csv'), /empty/);
  await assert.rejects(() => readTable(Buffer.from('{"a":1}'), 'x.json'), /not a table/);
});

test('party imports read older Excel files too', async () => {
  const t = await readTabularFile(sheetjsFile('biff8'), 'staff.xls');
  assert.deepEqual(t.headers, ROWS[0]);
  assert.equal(t.rows.length, 2);
  assert.match(t.format, /97–2003/);
});

const DFAT_OLD = [
  ['Reference', 'Name of Individual or Entity', 'Type', 'Name Type', 'Date of Birth', 'Place of Birth', 'Citizenship', 'Address', 'Additional Information', 'Listing Information', 'Committees', 'Control Date'],
  [9001, 'Fictional Person ONE', 'Individual', 'Primary Name', 'a) Approximately 1955- 1958 b) 1960', 'Exampletown', 'a) Kenya b) Uganda', 'NA', 'Title: Mr', 'Listed 2014', '1267/1989/2253 (fictional)', 30000],
  ['9001a', 'Fictional Person UNO', 'Individual', 'Alias', '', '', '', '', '', '', '', 30000],
  ['9001b', 'فرد خيالي', 'Individual', 'Original Script', '', '', '', '', '', '', '', 30000],
  [9002, 'Fictional Shipping Company', 'Entity', 'Primary Name', 'NA', 'NA', 'NA', 'Port Example', '', '', 'Iran (fictional)', 30010],
];
const DFAT_NEW = [
  ['Reference', 'Type', 'Name of Individual or Entity', 'Name Type', 'Alias Strength', 'Address', 'Committees', 'Citizenship', 'IMO Number', 'Date of Birth', 'Place of Birth', 'Additional Information', 'Listing Information', 'Instrument of Designation', 'Travel Ban', 'Arms Embargo', 'Maritime Restriction', 'Targeted Financial Sanction', 'Control Date'],
  ['9101', 'Individual', 'Fictional Person TWO', 'Primary Name', '', '', 'Russia (fictional)', 'Russia', '', '1970-02-03', '', '', '', 'Instrument 2026 (fictional)', 'Yes', 'No', 'No', 'Yes', '2026-05-01'],
  ['9101a', 'Individual', 'F. Two', 'Alias', 'Weak', '', '', '', '', '', '', '', '', '', '', '', '', '', '2026-05-01'],
  ['9102', 'Vessel', 'FICTIONAL STAR', 'Primary Name', '', '', 'DPRK (fictional)', '', 'IMO 9123456', '', '', '', '', '', '', '', 'Yes', '', '2026-06-01'],
];

test('Australian list: the old .xls layout and the current .xlsx layout', async () => {
  assert.deepEqual(splitEnumerated('a) Approximately 1955- 1958 b) 1960'), ['Approximately 1955- 1958', '1960']);
  assert.deepEqual(splitEnumerated('NA'), []);
  const progress = [];
  const old = await parseList('dfat', sheetjsFile('biff8', DFAT_OLD), { fileName: 'regulation8_consolidated.xls', onProgress: (p) => progress.push(p.phase) });
  assert.equal(old.entries.length, 2);
  const p1 = old.entries.find((e) => e.extId === '9001');
  assert.deepEqual(p1.names.map((n) => n.kind), ['primary', 'alias', 'script']);
  assert.deepEqual(p1.dobs, ['1955/1958', '1960']);
  assert.deepEqual(p1.nationalities.sort(), ['KE', 'UG']);
  assert.equal(old.entries.find((e) => e.extId === '9002').addresses[0], 'Port Example');
  assert.match(old.format, /97–2003.*until November 2025/);
  assert.ok(progress.includes('reading') && progress.includes('parsing'));
  const ex = new ExcelJS.Workbook();
  ex.addWorksheet('Consolidated List').addRows(DFAT_NEW);
  const cur = await parseList('dfat', Buffer.from(await ex.xlsx.writeBuffer()), { fileName: 'Australian_Sanctions_Consolidated_List.xlsx' });
  assert.equal(cur.entries.length, 2);
  assert.equal(cur.entries.find((e) => e.extId === '9101').names[1].kind, 'weak');
  const ship = cur.entries.find((e) => e.extId === '9102');
  assert.equal(ship.entityType, 'vessel');
  assert.deepEqual(ship.ids, [{ type: 'IMO number', number: '9123456', country: null }]);
  assert.equal(cur.publishedAt, '2026-06-01');
  // the same rows as CSV
  const csv = DFAT_NEW.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  assert.equal((await parseList('dfat', Buffer.from(csv), { fileName: 'au.csv' })).entries.length, 2);
  await assert.rejects(() => parseList('dfat', sheetjsFile('biff8'), { fileName: 'wrong.xls' }), /does not look like the Australian/);
  await assert.rejects(() => parseList('un', sheetjsFile('biff8'), { fileName: 'au.xls' }), /published as XML, but the file is a Excel 97–2003/);
});

test('saving a list version reports progress; a moved address is followed', () => {
  const store = openStore(path.join(tmp(), 'p.db'));
  seedSources(store);
  const entries = Array.from({ length: 600 }, (_, i) => ({ extId: `F${i}`, entityType: 'person', names: [{ full: `Fictional Person ${i}`, kind: 'primary' }], dobs: [], pobs: [], nationalities: [], countries: [], ids: [], addresses: [], programs: [], links: [] }));
  const seen = [];
  applyListVersion(store, 'au_dfat', { entries }, { user: 'test', origin: 'file', force: true }, (p) => seen.push(p));
  assert.equal(seen[0].done, 0);
  assert.ok(seen.some((p) => p.done === 500 && p.total === 600));
  // databases created before the DFAT move get the new address on the next start
  store.run("UPDATE list_sources SET url = 'https://www.dfat.gov.au/sites/default/files/regulation8_consolidated.xlsx' WHERE id = 'au_dfat'");
  seedSources(store);
  assert.match(store.get("SELECT url FROM list_sources WHERE id = 'au_dfat'").url, /Australian_Sanctions_Consolidated_List\.xlsx$/);
  // a URL set by hand is left alone
  store.run("UPDATE list_sources SET url = 'https://mirror.example.org/au.xlsx' WHERE id = 'au_dfat'");
  seedSources(store);
  assert.equal(store.get("SELECT url FROM list_sources WHERE id = 'au_dfat'").url, 'https://mirror.example.org/au.xlsx');
  store.close();
});

test('name check: lists, own lists only, own records, or both', () => {
  const store = openStore(path.join(tmp(), 'q.db'));
  seedSources(store);
  loadDemo(store, 'dom\\ada');
  invalidateIndex(); invalidateRecordIndex();
  store.insert('list_sources', { id: 'own_x', name: 'Exclusion list', issuer: 'Us', kind: 'internal', region: 'Own', parser: 'custom', enabled: 1, auto_update: 0, builtin: 0, created_at: nowIso() });
  applyListVersion(store, 'own_x', { entries: [{ extId: 'X1', entityType: 'organisation', names: [{ full: 'Excluded Fictional Builders Ltd', kind: 'primary' }], dobs: [], pobs: [], nationalities: [], countries: [], ids: [], addresses: [], programs: [], links: [] }] }, { user: 'test', origin: 'manual', force: true });
  invalidateIndex();
  const party = store.get("SELECT s.full_name, g.id gid, g.name FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.status = 'active' ORDER BY s.id LIMIT 1");
  // records only: finds the party, creates no review-queue item
  const before = reviewQueue(store, { me: 'x' }).summary.namecheck;
  const r = quickCheck(store, { query: { name: party.full_name }, user: 'dom\\ada', scope: { lists: 'none', records: true } });
  assert.equal(r.records.hits[0].full_name, party.full_name);
  assert.equal(r.records.hits[0].score, 100);
  assert.equal(r.hits.length, 0);
  assert.equal(reviewQueue(store, { me: 'x' }).summary.namecheck, before);
  assert.equal(store.get('SELECT COUNT(*) c FROM run_results WHERE run_id = ?', r.runId).c, 0);
  assert.equal(JSON.parse(store.get('SELECT params FROM runs WHERE id = ?', r.runId).params).scope.records, true);
  // limited to one population
  const other = store.get('SELECT id FROM groups WHERE id != ? LIMIT 1', party.gid);
  if (other) assert.ok(!quickCheck(store, { query: { name: party.full_name }, user: 'dom\\ada', scope: { lists: 'none', records: true, groupIds: [other.id] } }).records.hits.some((h) => h.full_name === party.full_name && h.score === 100));
  // own lists only versus official lists only
  const own = quickCheck(store, { query: { name: 'Excluded Fictional Builders' }, user: 'dom\\ada', scope: { lists: 'own' } });
  const ownIds = Object.keys(own.versions);
  assert.ok(ownIds.includes('own_x'));
  assert.ok(ownIds.every((id) => store.get('SELECT parser FROM list_sources WHERE id = ?', id).parser === 'custom'));
  assert.ok(own.hits[0].score >= 90);
  assert.throws(() => quickCheck(store, { query: { name: 'Excluded Fictional Builders' }, user: 'dom\\ada', scope: { lists: 'official' } }), /No official sanctions or debarment list/);
  store.insert('list_sources', { id: 'off_x', name: 'Official fictional list', issuer: 'Gov', kind: 'sanctions', region: 'X', parser: 'un', enabled: 1, auto_update: 0, builtin: 0, created_at: nowIso() });
  applyListVersion(store, 'off_x', { entries: [{ extId: 'O1', entityType: 'person', names: [{ full: 'Official Fictional Person', kind: 'primary' }], dobs: [], pobs: [], nationalities: [], countries: [], ids: [], addresses: [], programs: [], links: [] }] }, { user: 'test', origin: 'file', force: true });
  invalidateIndex();
  const official = quickCheck(store, { query: { name: 'Excluded Fictional Builders' }, user: 'dom\\ada', scope: { lists: 'official' } });
  assert.deepEqual(Object.keys(official.versions), ['off_x']);
  assert.ok(!official.hits.some((h) => h.sourceId === 'own_x'));
  // both, and the report says what was searched
  const both = quickCheck(store, { query: { name: party.full_name }, user: 'dom\\ada', scope: { lists: 'all', records: true } });
  assert.ok(both.records.hits.length && Object.keys(both.versions).length >= 2);
  const html = quickCheckReport({ query: { name: party.full_name }, result: both, versions: [], ctx: { ref: 'T-1', org: 'Org', user: 'u' } });
  assert.match(html, /Own records/);
  assert.ok(html.includes(party.name.replace(/&/g, '&amp;')));
  assert.throws(() => quickCheck(store, { query: { name: 'x' }, user: 'u', scope: { lists: 'none', records: false } }), /Choose where to search/);
  store.close();
});
