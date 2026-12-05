import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../electron/core/db.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { loadDemo } from '../electron/core/demo.js';
import { runScreening, quickCheck, getRun, invalidateIndex } from '../electron/core/screening.js';
import { listAlerts, proposeDecision, approveDecision, getAlert } from '../electron/core/alerts.js';
import { assessRelations, relationGraph } from '../electron/core/relations.js';
import { verifyAudit } from '../electron/core/audit.js';
import { eraseSubjects, findDataSubject } from '../electron/core/gdpr.js';
import { readTabularFile, suggestMapping, qualityCheck, commitImport } from '../electron/core/population.js';
import { applyListVersion, versionDiff } from '../electron/core/lists/versioning.js';
import { parseList } from '../electron/core/lists/parsers/index.js';
import { computeNextRun } from '../electron/core/scheduler.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
const store = openStore(path.join(dir, 'test.db'));
const admin = { username: 'dom\\alice', active: 1, roles: 'admin,screener,reviewer' };
const reviewer = { username: 'dom\\bob', active: 1, roles: 'reviewer' };

test('demo data loads and screening finds the planted matches', () => {
  seedSources(store);
  loadDemo(store, admin.username);
  invalidateIndex();
  const r = runScreening(store, { kind: 'batch', user: admin.username });
  assert.equal(r.subjects, 20);
  const alerts = listAlerts(store, {}).rows;
  const names = alerts.map((a) => a.subject_name);
  for (const n of ['Victor Kornilov', 'Abdulrahman Almansoori', 'Golden Horizon General Trading L.L.C.', 'Lake View Minerals S.A.R.L.', 'Brightpath Construction Limited', 'Jean Pierre Muhozi']) {
    assert.ok(names.includes(n), `expected alert for ${n}; got ${names.join(', ')}`);
  }
  for (const n of ['Kigali Fresh Foods Ltd', 'Marie Claire Uwimana', 'Grace Mukamana', 'Eric Niyonzima', 'Akagera Car Rental']) {
    assert.ok(!names.includes(n), `unexpected alert for ${n}`);
  }
  const kor = alerts.find((a) => a.subject_name === 'Victor Kornilov');
  assert.ok(kor.score >= 95, 'DOB + nationality should lift Kornilov above 95');
  const run = getRun(store, r.runId);
  assert.equal(run.versions.length, 1);
});

test('four-eyes: proposer cannot approve own decision; false positive is suppressed next run', () => {
  const a = listAlerts(store, {}).rows.find((x) => x.subject_name === 'Abdulrahman Almansoori');
  proposeDecision(store, admin.username, admin, a.id, 'false_positive', 'Different person: DOB 1975-06-02 known from passport copy, different father name.');
  assert.throws(() => approveDecision(store, admin.username, admin, a.id), /Four-eyes/);
  approveDecision(store, reviewer.username, reviewer, a.id, 'Agree');
  assert.equal(getAlert(store, a.id).status, 'closed');
  const before = listAlerts(store, { status: 'all' }).total;
  runScreening(store, { kind: 'batch', user: admin.username });
  const after = listAlerts(store, { status: 'all' }).total;
  assert.equal(after, before, 'no new alerts on rescreen (suppressed + existing open alerts updated)');
});

test('relations: 50 % aggregate ownership by confirmed listed parties is flagged', () => {
  const k = listAlerts(store, {}).rows.find((x) => x.subject_name === 'Victor Kornilov');
  proposeDecision(store, admin.username, admin, k.id, 'true_match', 'Same DOB, passport number and nationality as the listed person.');
  approveDecision(store, reviewer.username, reviewer, k.id);
  const res = assessRelations(store, { user: admin.username, createAlerts: true });
  const kivu = res.findings.filter((f) => f.subjectName === 'Kivu Ventures Ltd');
  assert.ok(kivu.length, 'Kivu Ventures should get an ownership finding');
  // Kornilov 30 % confirmed; Almansoori cleared; external "Rubavu Family Holdings" 45 % clear -> info (<50)
  assert.ok(kivu.some((f) => f.kind === 'ownership'));
  const lake = res.findings.find((f) => f.subjectName === 'Lake View Minerals S.A.R.L.' && f.kind === 'ownership');
  assert.ok(lake, 'external 60 % owner resembling a listed company should be flagged');
  const g = relationGraph(store, store.get("SELECT id FROM subjects WHERE ext_ref = 'V-1005'").id);
  assert.ok(g.nodes.length >= 4 && g.edges.length >= 3);
});

test('quick check returns explainable hits', () => {
  const r = quickCheck(store, { query: { name: 'Kornilov Viktor', entity_type: 'person', dob: '1961' }, user: admin.username });
  assert.ok(r.hits[0].score >= 90);
  assert.ok(r.hits[0].explanation.pairs.length >= 2);
});

test('import with QC catches placeholders, bad dates and duplicates', async () => {
  const csv = 'Vendor No;Supplier name;Country;Date of birth;Type\nA1;Acme Supplies Ltd;Rwanda;;company\nA2;N/A;Kenya;;\nA3;John Doe;Ouganda;31/02/1980;person\nA1;Acme Supplies Ltd;Rwanda;;company\nA4;Jöhn Smîth;Narnia;12/03/1985;person\n';
  const t = await readTabularFile(Buffer.from(csv), 'x.csv');
  const mapping = suggestMapping(t.headers);
  assert.equal(mapping.full_name, 'Supplier name');
  assert.equal(mapping.ext_ref, 'Vendor No');
  const gid = store.get("SELECT id FROM groups WHERE category = 'vendor'").id;
  const qc = qualityCheck(store, t, { mapping, groupId: gid });
  assert.equal(qc.rows[1].status, 'error');
  assert.ok(qc.rows[2].issues.some((i) => i.code === 'dob_invalid'));
  assert.equal(qc.rows[2].record.country, 'UG');
  assert.ok(qc.rows[3].issues.some((i) => i.code === 'dup_ref_file'));
  assert.ok(qc.rows[4].issues.some((i) => i.code === 'country_unknown'));
  assert.ok(qc.rows[4].issues.some((i) => i.code === 'dob_ambiguous'));
  const res = commitImport(store, admin.username, qc, { groupId: gid, fileName: 'x.csv', mapping });
  assert.equal(res.imported, 3);
  assert.equal(res.rejected, 2);
});

test('list versioning computes added / changed / removed', async () => {
  store.run("INSERT INTO list_sources (id, name, parser, created_at) VALUES ('t_eu', 'test', 'eu', '2026-01-01')");
  const v1 = await parseList('eu', fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'eu.xml')));
  const a = applyListVersion(store, 't_eu', v1, { sha: 'a', force: true });
  assert.equal(a.added, 2);
  const v2 = structuredClone(v1);
  v2.entries[0].dobs = ['1961-03-15'];
  v2.entries.pop();
  v2.entries.push({ ...structuredClone(v1.entries[0]), extId: 'EU.NEW.1' });
  const b = applyListVersion(store, 't_eu', v2, { sha: 'b', force: true });
  assert.deepEqual([b.added, b.changed, b.removed], [1, 1, 1]);
  const d = versionDiff(store, b.versionId);
  assert.equal(d.added.length, 1);
  assert.equal(d.changed.length, 1);
  assert.equal(d.removed.length, 1);
  assert.throws(() => applyListVersion(store, 't_eu', { entries: [] }, { sha: 'c' }), /no list entries/);
});

test('GDPR: data subject search and erasure keep the audit chain intact', () => {
  const found = findDataSubject(store, { name: 'Grace Mukamana' });
  assert.equal(found.subjects[0].full_name, 'Grace Mukamana');
  eraseSubjects(store, admin.username, [found.subjects[0].id], 'Retention period expired');
  const s = store.get('SELECT * FROM subjects WHERE id = ?', found.subjects[0].id);
  assert.equal(s.status, 'erased');
  assert.equal(s.dob, null);
  const v = verifyAudit(store);
  assert.ok(v.ok && v.count > 10);
  // tamper
  store.run("UPDATE audit_log SET action = 'x' WHERE id = 3");
  assert.equal(verifyAudit(store).ok, false);
});

test('scheduler next run dates', () => {
  const from = new Date(2026, 0, 31, 12, 0);
  assert.equal(computeNextRun({ frequency: 'monthly', day_of_month: 31, hour: 7 }, from).toDateString(), new Date(2026, 1, 28).toDateString());
  assert.equal(computeNextRun({ frequency: 'monthly', day_of_month: 1, hour: 7 }, from).getMonth(), 1);
  assert.equal(computeNextRun({ frequency: 'quarterly', day_of_month: 5, hour: 7 }, from).getMonth(), 3);
  assert.equal(computeNextRun({ frequency: 'weekly', weekday: 1, hour: 7 }, from).getDay(), 1);
});
