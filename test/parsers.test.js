import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { parseList } from '../electron/core/lists/parsers/index.js';

const fx = (f) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', f));

test('UN consolidated XML', async () => {
  const r = await parseList('un', fx('un.xml'));
  assert.equal(r.entries.length, 2);
  const p = r.entries.find((e) => e.entityType === 'person');
  assert.equal(p.extId, 'QDi.901');
  assert.equal(p.names[0].full, 'ABDUL RAHMAN YUSUF AL-MANSOORI');
  assert.ok(p.names.some((n) => n.kind === 'weak' && n.full === 'Abu Yusuf'));
  assert.ok(p.names.some((n) => n.kind === 'script'));
  assert.deepEqual(p.dobs, ['1975', '1974/1976']);
  assert.deepEqual(p.nationalities, ['YE']);
  assert.equal(p.ids[0].number, 'YE-04471123');
  const o = r.entries.find((e) => e.entityType === 'organisation');
  assert.equal(o.countries[0], 'SO');
});

test('EU FSF XML 1.1', async () => {
  const r = await parseList('eu', fx('eu.xml'));
  assert.equal(r.entries.length, 2);
  const p = r.entries[0];
  assert.equal(p.extId, 'EU.9001.1');
  assert.equal(p.entityType, 'person');
  assert.equal(p.dobs[0], '1961-03-14');
  assert.equal(p.gender, 'M');
  assert.ok(p.names.some((n) => n.kind === 'weak' && n.full === 'Victor Kornilow'));
  assert.ok(p.names.some((n) => n.kind === 'script'));
  assert.equal(p.programs[0], 'RUS');
  assert.equal(r.entries[1].entityType, 'organisation');
  assert.equal(r.entries[1].countries[0], 'CD');
});

test('UK Sanctions List XML', async () => {
  const r = await parseList('uk', fx('uk.xml'));
  assert.equal(r.entries.length, 2);
  const p = r.entries[0];
  assert.equal(p.names[0].full, 'Viktor Andreyevich KORNILOV');
  assert.equal(p.dobs[0], '1961-03-14');
  assert.deepEqual(p.nationalities, ['RU']);
  assert.equal(p.ids[0].number, '7712345678');
  const o = r.entries[1];
  assert.equal(o.entityType, 'organisation');
  assert.ok(o.ids.some((i) => i.number === 'FZE-55821'));
  assert.ok(o.links.some((l) => l.name === 'Horizon Holdings Ltd'));
  assert.equal(r.publishedAt, '2026-11-30');
});

test('OFAC SDN XML', async () => {
  const r = await parseList('ofac', fx('ofac.xml'));
  assert.equal(r.entries.length, 3);
  const p = r.entries[0];
  assert.equal(p.names[0].full, 'Viktor Andreyevich KORNILOV');
  assert.equal(p.gender, 'M');
  assert.equal(p.dobs[0], '1961-03-14');
  assert.equal(p.ids.length, 1);
  const o = r.entries[1];
  assert.equal(o.links[0].name, 'LAKEVIEW MINERALS SARL');
  assert.ok(o.names.some((n) => n.kind === 'weak'));
  assert.equal(r.entries[2].entityType, 'vessel');
  assert.equal(r.publishedAt, '2026-11-28');
});

test('Canada SEMA XML', async () => {
  const r = await parseList('canada', fx('canada.xml'));
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[0].names[0].full, 'Viktor Andreyevich Kornilov');
  assert.equal(r.entries[0].names.length, 3);
  assert.equal(r.entries[1].entityType, 'organisation');
});

test('World Bank debarment JSON (expired entries dropped, aliases split)', async () => {
  const r = await parseList('worldbank', fx('worldbank.json'));
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[0].names[0].full, 'Bright Path Construction Ltd');
  assert.equal(r.entries[0].names[1].full, 'Bright Path Builders');
  assert.equal(r.entries[0].entityType, 'organisation');
  assert.equal(r.entries[1].entityType, 'person');
});

test('OpenSanctions simple CSV', async () => {
  const r = await parseList('opensanctions', fx('opensanctions.csv'));
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[0].names.length, 3);
  assert.deepEqual(r.entries[1].countries, ['IR', 'AE']);
});

test('Australia DFAT XLSX (aliases grouped by reference)', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['Reference', 'Name of Individual or Entity', 'Type', 'Name Type', 'Alias Strength', 'Date of Birth', 'Place of Birth', 'Citizenship', 'Address', 'Additional Information', 'Listing Information', 'Committees', 'Control Date']);
  ws.addRow(['8001', 'Amina Grace TESTER', 'Individual', 'Primary Name', '', '12/05/1970', 'Juba', 'South Sudanese', '', 'Fictional', '', 'Autonomous (South Sudan)', '']);
  ws.addRow(['8001a', 'Amina Testa', 'Individual', 'Alias', 'Weak', '', '', '', '', '', '', '', '']);
  ws.addRow(['8002', 'Sample Arms Trading Company', 'Entity', 'Primary Name', '', '', '', '', 'Juba', '', '', '1970 (Libya)', '']);
  const buf = await wb.xlsx.writeBuffer();
  const r = await parseList('dfat', buf);
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[0].names.length, 2);
  assert.equal(r.entries[0].names[1].kind, 'weak');
  assert.equal(r.entries[0].dobs[0], '1970-05-12');
  assert.deepEqual(r.entries[0].nationalities, ['SS']);
  assert.equal(r.entries[1].entityType, 'organisation');
});

test('Custom CSV list with mapping', async () => {
  const csv = 'Ref;Name;Type;Also known as;Country\nX1;Blue River Supplies Ltd;Company;Blue River;KE\nX2;John Q Example;Individual;;UG\n';
  const r = await parseList('custom', Buffer.from(csv), { mapping: { ext_id: 'Ref', name: 'Name', entity_type: 'Type', aliases: 'Also known as', country: 'Country' }, fileName: 'x.csv' });
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[0].entityType, 'organisation');
  assert.deepEqual(r.entries[1].countries, ['UG']);
});
