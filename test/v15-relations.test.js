// Version 1.5: people linked to companies – consultants to the firms they work through, staff
// to employers, vendors to owners and directors – from the party, from imports and from text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore, SCHEMA_VERSION } from '../electron/core/db.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { loadDemo } from '../electron/core/demo.js';
import { runScreening, invalidateIndex } from '../electron/core/screening.js';
import { listAlerts, proposeDecision, approveDecision } from '../electron/core/alerts.js';
import { REL_TYPES, inferRelType, assessRelations, relationGraph, updateRelation, addRelation } from '../electron/core/relations.js';
import { linkParty, previewLinks, commitLinks, LINKED_GROUP_NAME } from '../electron/core/links.js';
import { readTabularFile, suggestMapping, qualityCheck, commitImport } from '../electron/core/population.js';
import { extractParties, candidatesToTable } from '../electron/core/extract.js';
import { resolveProfile } from '../electron/core/matching/profile.js';

const user = 'dom\\alice';
const admin = { username: user, active: 1, roles: 'admin,screener,reviewer' };
const reviewer = { username: 'dom\\bob', active: 1, roles: 'reviewer' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'v15-'));
function setup({ screen = true } = {}) {
  const store = openStore(path.join(tmp(), 't.db'));
  seedSources(store);
  loadDemo(store, user);
  invalidateIndex();
  if (screen) runScreening(store, { kind: 'batch', user });
  return store;
}
const sid = (store, name) => store.get('SELECT id FROM subjects WHERE full_name = ?', name).id;
const confirm = (store, name) => {
  const a = listAlerts(store, {}).rows.find((x) => x.subject_name === name);
  proposeDecision(store, user, admin, a.id, 'true_match', 'Same registration number as the listing.');
  approveDecision(store, reviewer.username, reviewer, a.id, 'Agreed');
};

test('schema 4 and link types: every type reads both ways; free text is understood', () => {
  assert.equal(SCHEMA_VERSION, 4);
  for (const [k, d] of Object.entries(REL_TYPES)) assert.ok(d.label && d.inverse && d.group, k);
  const words = { 'Managing director': 'director', 'Associate consultant': 'contractor', 'Shareholder (40 %)': 'owner', spouse: 'family', 'Sole trader': 'proprietor',
    Employer: 'employee', CEO: 'controller', 'Legal representative': 'agent', 'Business partner': 'associate', subcontractor: 'subcontractor', 'Consultant / contractor through': 'contractor' };
  for (const [w, k] of Object.entries(words)) assert.equal(inferRelType(w), k, w);
});

test('a consultant is linked to a new company, which is created as a party in "Linked companies and people"', () => {
  const store = setup({ screen: false });
  const eric = sid(store, 'Eric Niyonzima');
  const r = linkParty(store, user, { subjectId: eric, rel_type: 'contractor', dir: 'out', role: 'Field researcher', since: '2025', source: 'Contract 2025/03',
    other: { mode: 'new', party: { full_name: 'Akili Research Ltd', entity_type: 'organisation', country: 'RW', registration_no: '120034455', group_id: 'linked' } } });
  const company = store.get('SELECT s.*, g.name AS g FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.id = ?', r.createdSubjectId);
  assert.equal(company.g, LINKED_GROUP_NAME);
  assert.equal(company.entity_type, 'organisation');
  const rel = store.get('SELECT * FROM relations WHERE id = ?', r.relationId);
  assert.deepEqual([rel.from_subject_id, rel.to_subject_id, rel.rel_type, rel.role, rel.since], [eric, company.id, 'contractor', 'Field researcher', '2025']);
  assert.throws(() => linkParty(store, user, { subjectId: eric, rel_type: 'contractor', dir: 'out', other: { mode: 'existing', id: company.id } }), /already recorded/);
  // the other way round: the company engages the consultant (same link, seen from the company)
  const g = relationGraph(store, company.id);
  assert.ok(g.edges.some((e) => e.source === `s${eric}` && e.target === `s${company.id}` && /Consultant \/ contractor · Field researcher · since 2025/.test(e.label)));
  store.close();
});

test('a link to a name outside the system keeps its direction; the consultant is flagged when that company resembles a listed one', () => {
  const store = setup();
  const eric = sid(store, 'Eric Niyonzima');
  // demo: Eric works as associate consultant through "Bright Path Builders Ltd" (a debarred company's alias)
  const g = relationGraph(store, eric);
  const x = g.nodes.find((n) => n.kind === 'external' && n.label === 'Bright Path Builders Ltd');
  assert.equal(x.type, 'organisation');
  assert.ok(g.edges.some((e) => e.source === `s${eric}` && e.target === x.id), 'the edge runs from the consultant to the company');
  const f = assessRelations(store, {}).findings.find((y) => y.subjectId === eric && y.kind === 'work');
  assert.ok(f, 'work finding for Eric');
  assert.equal(f.level, 'medium');
  assert.match(f.text, /Consultant \/ contractor through "Bright Path Builders Ltd" \(Associate consultant\), which resembles BRIGHT PATH CONSTRUCTION LTD/i);
  // work findings have their own switch
  assert.ok(!assessRelations(store, { cfg: resolveProfile({ relWork: false }) }).findings.some((y) => y.kind === 'work'));
  store.close();
});

test('working through a company with a possible match is medium; once confirmed it is high; an ended link is one level lower', () => {
  const store = setup();
  const grace = sid(store, 'Grace Mukamana');
  const golden = sid(store, 'Golden Horizon General Trading L.L.C.');
  const relId = addRelation(store, user, { from_subject_id: grace, to_subject_id: golden, rel_type: 'contractor', role: 'Trade adviser' });
  const level = () => assessRelations(store, { screenExternal: false }).findings.find((f) => f.subjectId === grace && f.kind === 'work' && /Golden Horizon/.test(f.text))?.level;
  assert.equal(level(), 'medium');
  confirm(store, 'Golden Horizon General Trading L.L.C.');
  assert.equal(level(), 'high');
  const company = assessRelations(store, { screenExternal: false }).findings.find((f) => f.subjectId === golden && f.kind === 'work');
  assert.equal(company, undefined, 'Grace has no match, so the company gets no finding about her');
  updateRelation(store, user, relId, { until: '2022-12' });
  assert.equal(level(), 'medium');
  assert.match(assessRelations(store, { screenExternal: false }).findings.find((f) => f.subjectId === grace && f.kind === 'work').text, /The link ended 2022-12\./);
  assert.throws(() => updateRelation(store, user, relId, { since: '2023', until: '2022-12' }), /before the start/);
  assert.throws(() => updateRelation(store, user, relId, { since: 'sometime' }), /not understood/);
  store.close();
});

test('a company our party owns does not make our party count as owned', () => {
  const store = setup();
  const v = sid(store, 'Inyange Office Supplies');
  addRelation(store, user, { from_subject_id: v, to_name: 'Kivu Gold Exporters Ltd', ext_type: 'organisation', ext_dir: 'out', rel_type: 'owner', ownership_pct: 100 });
  const fs2 = assessRelations(store, {}).findings.filter((f) => f.subjectId === v);
  assert.ok(!fs2.some((f) => /Owned|owned \d/.test(f.text) && f.level === 'high'));
  assert.ok(fs2.some((f) => f.kind === 'ownership' && /This party is owner \/ shareholder of "Kivu Gold Exporters Ltd" \(100%\), which resembles/.test(f.text)));
  store.close();
});

test('import: a "Company" column links each consultant to their firm; firms are matched or created once', async () => {
  const store = setup({ screen: false });
  const gid = store.get("SELECT id FROM groups WHERE name = 'Consultants'").id;
  const csv = 'Company;Name;Role;Country;Since\nAkili Research Ltd;Alice Uwera;Senior consultant;Rwanda;2024\nAkili Research Ltd;Bosco Nkurunziza;Consultant;Rwanda;\nImena Consulting Ltd;Claudine Uwase;Director;RW;\n';
  const t = await readTabularFile(Buffer.from(csv), 'consultants.csv');
  const mapping = suggestMapping(t.headers);
  assert.equal(mapping.full_name, 'Name', 'the person column is the name');
  assert.equal(mapping.link_name, 'Company', '"Company" next to a person is the firm');
  const qc = qualityCheck(store, t, { mapping, groupId: gid });
  previewLinks(store, qc, { mapping, defaultType: 'contractor' });
  assert.equal(qc.summary.links, 3);
  assert.equal(qc.summary.linkedNew, 1);
  assert.ok(qc.rows[2].issues.some((i) => i.code === 'link_existing' && /director \/ board member of Imena Consulting Ltd/i.test(i.message)));
  const res = store.tx(() => ({ ...commitImport(store, user, qc, { groupId: gid, fileName: 'consultants.csv', mapping }), ...commitLinks(store, user, qc, { importGroupId: gid, linkGroupId: 'linked', mapping, defaultType: 'contractor', fileName: 'consultants.csv' }) }));
  assert.equal(res.imported, 3);
  assert.equal(res.linksAdded, 3);
  assert.equal(res.linkedPartiesCreated, 1);
  const akili = store.all("SELECT s.id, g.name FROM subjects s JOIN groups g ON g.id = s.group_id WHERE full_name = 'Akili Research Ltd'");
  assert.equal(akili.length, 1);
  assert.equal(akili[0].name, LINKED_GROUP_NAME);
  const types = store.all("SELECT a.full_name AS p, r.rel_type, r.role, b.full_name AS c FROM relations r JOIN subjects a ON a.id = r.from_subject_id JOIN subjects b ON b.id = r.to_subject_id WHERE r.origin = 'import' ORDER BY a.full_name");
  assert.deepEqual(types.map((x) => [x.p, x.rel_type, x.c]), [['Alice Uwera', 'contractor', 'Akili Research Ltd'], ['Bosco Nkurunziza', 'contractor', 'Akili Research Ltd'], ['Claudine Uwase', 'director', 'Imena Consulting Ltd']]);
  assert.equal(types[0].role, 'Senior consultant');
  store.close();
});

test('import: a vendor file with a "Director" column links each director to the vendor', async () => {
  const store = setup({ screen: false });
  const gid = store.get("SELECT id FROM groups WHERE name = 'Vendors & suppliers'").id;
  const t = await readTabularFile(Buffer.from('Supplier name,Country,Director\nUmucyo Printers Ltd,Rwanda,Jeanne Mukeshimana\n'), 'v.csv');
  const mapping = suggestMapping(t.headers);
  assert.equal(mapping.link_name, 'Director');
  const qc = qualityCheck(store, t, { mapping, groupId: gid });
  store.tx(() => { commitImport(store, user, qc, { groupId: gid, fileName: 'v.csv', mapping }); commitLinks(store, user, qc, { importGroupId: gid, mapping, defaultType: 'employee' }); });
  const r = store.get("SELECT a.full_name AS f, a.entity_type AS ft, r.rel_type, b.full_name AS t FROM relations r JOIN subjects a ON a.id = r.from_subject_id JOIN subjects b ON b.id = r.to_subject_id WHERE b.full_name = 'Umucyo Printers Ltd'");
  assert.deepEqual([r.f, r.ft, r.rel_type], ['Jeanne Mukeshimana', 'person', 'director']);
  store.close();
});

test('pasted text: a person and the company next to them are suggested as linked, and the link survives into the import', () => {
  const c = extractParties('Present: Grace Mukamana (Imena Consulting Ltd), Eric Niyonzima\n- Jean Uwimana – Kivu Advisory Ltd – lead consultant\nThe evaluation will be done by consultant Samuel Mugisha of Bright Path Builders Ltd, together with Dr. Alice Ingabire.');
  const by = Object.fromEntries(c.map((x) => [x.name, x]));
  assert.equal(by['Grace Mukamana'].company, 'Imena Consulting Ltd');
  assert.equal(by['Jean Uwimana'].company, 'Kivu Advisory Ltd');
  assert.equal(by['Samuel Mugisha'].company, 'Bright Path Builders Ltd');
  assert.ok(by['Bright Path Builders Ltd'], 'the company name no longer swallows the consultant');
  assert.equal(by['Alice Ingabire'].company, undefined, '"together with" is not a link');
  const t = candidatesToTable(c.filter((x) => x.entity_type === 'person'));
  assert.equal(suggestMapping(t.headers).link_name, 'Linked company');
});
