import { test } from 'node:test';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { openStore } from '../electron/core/db.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { saveGroup, saveSubject } from '../electron/core/population.js';
import { runScreening, invalidateIndex } from '../electron/core/screening.js';
import { listAlerts } from '../electron/core/alerts.js';
import { versionDiff } from '../electron/core/lists/versioning.js';
import {
  saveOwnEntry, removeOwnEntries, listOwnEntries, getOwnEntry, readListInput, suggestListMapping, checkListImport, commitListImport,
  exportOwnList, entryHistory,
} from '../electron/core/lists/ownlist.js';

const store = openStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'own-')), 't.db'));
const U = 'dom\\alice';
seedSources(store);
store.run("INSERT INTO list_sources (id, name, parser, enabled, created_at) VALUES ('own1', 'Internal exclusion list', 'custom', 1, '2026-01-01')");
const gid = saveGroup(store, U, { name: 'Vendors', category: 'vendor' });
saveSubject(store, U, { group_id: gid, full_name: 'Kigali Prime Contractors Ltd', entity_type: 'organisation', country: 'RW' });
saveSubject(store, U, { group_id: gid, full_name: 'Nkurunziza Emmanuel', entity_type: 'person', dob: '1980-05-05', nationality: 'RW' });

test('manual add, edit and remove create versions with exact diffs', () => {
  const a = saveOwnEntry(store, U, 'own1', { name: 'Kigali Prime Contractors Limited', entityType: 'organisation', countries: ['RW'], program: 'Debarred – collusion', basis: 'Decision 2026-11-01' });
  assert.equal(a.extId, 'OWN-00001');
  assert.equal(a.added, 1);
  const b = saveOwnEntry(store, U, 'own1', { name: 'Emmanuel Nkurunziza', entityType: 'person', dobs: ['05/05/1980'], nationalities: ['Rwanda'], ids: [{ type: 'National ID', number: '1198080012345678' }], program: 'Conflict of interest' });
  assert.equal(b.extId, 'OWN-00002');
  const form = getOwnEntry(store, 'own1', 'OWN-00002');
  assert.deepEqual(form.dobs, ['1980-05-05']);
  assert.deepEqual(form.nationalities, ['RW']);
  const c = saveOwnEntry(store, U, 'own1', { ...form, otherNames: [{ full: 'E. Nkurunziza', kind: 'alias' }] }, { isNew: false });
  assert.equal(c.changed, 1);
  const d = versionDiff(store, c.versionId);
  assert.equal(d.changed.length, 1);
  assert.throws(() => saveOwnEntry(store, U, 'own1', { extId: 'OWN-00001', name: 'X Y' }, { isNew: true }), /already used/);
  assert.throws(() => saveOwnEntry(store, U, 'us_sdn', { name: 'Someone Else' }), /own lists/);
  assert.throws(() => saveOwnEntry(store, U, 'own1', { name: 'Bad Date', dobs: ['31/02/1980'] }), /Not a date/);
  const h = entryHistory(store, 'own1', 'OWN-00002');
  assert.equal(h.length, 2);
  assert.equal(listOwnEntries(store, 'own1').total, 2);
});

test('screening finds manual entries; expired entries are not screened', () => {
  invalidateIndex();
  runScreening(store, { kind: 'batch', user: U });
  const names = listAlerts(store, {}).rows.map((a) => a.subject_name);
  assert.ok(names.includes('Kigali Prime Contractors Ltd'));
  assert.ok(names.includes('Nkurunziza Emmanuel'));
  saveOwnEntry(store, U, 'own1', { name: 'Old Expired Supplies Ltd', entityType: 'organisation', validUntil: '2020-01-01', program: 'Debarred 2017–2020' });
  saveSubject(store, U, { group_id: gid, full_name: 'Old Expired Supplies Ltd', entity_type: 'organisation' });
  runScreening(store, { kind: 'batch', user: U });
  assert.ok(!listAlerts(store, {}).rows.some((a) => a.subject_name === 'Old Expired Supplies Ltd'));
  assert.equal(listOwnEntries(store, 'own1', { status: 'expired' }).total, 1);
});

test('remove needs a reason and closes the entry', () => {
  assert.throws(() => removeOwnEntries(store, U, 'own1', ['OWN-00003'], ''), /why/);
  const r = removeOwnEntries(store, U, 'own1', ['OWN-00003'], 'Debarment ended');
  assert.equal(r.removed, 1);
  assert.equal(listOwnEntries(store, 'own1').total, 2);
});

test('CSV import (merge): mapping, checks, update by reference and by name, new references', async () => {
  const csv = 'Ref;Firm name;Type;Also known as;Country;Grounds;From date;To date\n'
    + 'OWN-00001;Kigali Prime Contractors Limited;Company;KPC Ltd;Rwanda;Debarred – collusion;2026-11-01;2029-10-31\n'
    + ';Lakeshore Trading SARL;;Lakeshore;RDC;Fraud;01/02/2026;\n'
    + ';N/A;;;;;;\n'
    + ';Jean Example;person;;Narnia;;;\n';
  const input = await readListInput({ buf: Buffer.from(csv), fileName: 'afdb.csv' });
  const mapping = suggestListMapping(input.headers);
  assert.equal(mapping.name, 'Firm name');
  assert.equal(mapping.ext_id, 'Ref');
  assert.equal(mapping.program, 'Grounds');
  assert.equal(mapping.listed_on, 'From date');
  assert.equal(mapping.valid_until, 'To date');
  const chk = checkListImport(store, 'own1', input, { mapping, mode: 'merge' });
  assert.equal(chk.summary.errors, 1);
  assert.equal(chk.summary.update, 1);
  assert.equal(chk.summary.add, 2);
  assert.ok(chk.rows[3].issues.some((i) => i.code === 'country_unknown'));
  assert.ok(chk.rows[3].issues.some((i) => i.code === 'no_basis'));
  assert.equal(chk.rows[1].form.countries[0], 'CD');
  assert.equal(chk.rows[1].extId, 'OWN-00004');
  const r = commitListImport(store, U, 'own1', chk, { mode: 'merge', fileName: 'afdb.csv' });
  assert.deepEqual([r.added, r.changed, r.removed], [2, 1, 0]);
  // re-importing the same file changes nothing (names without reference match existing entries)
  const again = checkListImport(store, 'own1', input, { mapping, mode: 'merge' });
  assert.equal(again.summary.add, 0);
  assert.equal(again.summary.unchanged, 3);
});

test('JSON, JSON Lines, pasted TSV and Excel are read; replace mode reports removals', async () => {
  const json = JSON.stringify({ data: [{ name: 'Atlas Example Holding', schema: 'Company', properties: { country: ['ir', 'ae'], alias: ['Atlas Ex'] } }] });
  const j = await readListInput({ buf: Buffer.from(json), fileName: 'x.json' });
  const jm = suggestListMapping(j.headers);
  assert.equal(jm.name, 'name');
  assert.equal(jm.country, 'properties.country');
  assert.equal(jm.aliases, 'properties.alias');
  const jc = checkListImport(store, 'own1', j, { mapping: jm, mode: 'replace' });
  assert.equal(jc.summary.add, 1);
  assert.equal(jc.summary.remove, 4);
  assert.deepEqual(jc.rows[0].form.countries, ['IR', 'AE']);
  const jl = await readListInput({ buf: Buffer.from('{"name":"A Example Co","type":"organisation"}\n{"name":"B Example Person","type":"person","dob":"1970"}\n'), fileName: 'x.jsonl' });
  assert.equal(jl.rows.length, 2);
  const pasted = await readListInput({ text: 'Name\tCountry\tDate of birth\nPaste Person One\tKenya\t1966\n' });
  assert.equal(pasted.rows[0][1], 'Kenya');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Entries');
  ws.addRow(['Name', 'Type', 'Date of birth']);
  ws.addRow(['Excel Person', 'Individual', new Date(Date.UTC(1971, 2, 4))]);
  const x = await readListInput({ buf: await wb.xlsx.writeBuffer(), fileName: 'x.xlsx' });
  const xc = checkListImport(store, 'own1', x, { mapping: suggestListMapping(x.headers) });
  assert.deepEqual(xc.rows[0].form.dobs, ['1971-03-04']);
  // Excel 97–2003 (.xls) is read as well; a damaged workbook gives a clear message
  const XLSX = createRequire(import.meta.url)('xlsx');
  const old = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(old, XLSX.utils.aoa_to_sheet([['Name', 'Type', 'Country'], ['Old Format Trading Ltd', 'Entity', 'Kenya']]), 'Sheet1');
  const xls = await readListInput({ buf: XLSX.write(old, { type: 'buffer', bookType: 'biff8' }), fileName: 'old.xls' });
  assert.equal(xls.format, 'Excel 97–2003 workbook (.xls)');
  assert.equal(xls.rows[0][0], 'Old Format Trading Ltd');
  const broken = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600, 7)]);
  await assert.rejects(() => readListInput({ buf: broken, fileName: 'broken.xls' }), /could not be read/);
});

test('export round-trips through the JSON import without changes', async () => {
  const ex = exportOwnList(store, 'own1');
  assert.equal(ex.json.format, 'varde-list');
  assert.equal(ex.rows.length, ex.json.entries.length);
  const back = await readListInput({ buf: Buffer.from(JSON.stringify(ex.json)), fileName: 'export.json' });
  assert.equal(back.kind, 'canonical');
  const chk = checkListImport(store, 'own1', back, { mode: 'replace' });
  assert.equal(chk.summary.unchanged, ex.json.entries.length);
  assert.equal(chk.summary.remove, 0);
});
