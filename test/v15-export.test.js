// Version 1.5: network exports for Maltego, Gephi, yEd, Neo4j, PG tools, i2 and spreadsheets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { openStore } from '../electron/core/db.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { loadDemo } from '../electron/core/demo.js';
import { runScreening, invalidateIndex } from '../electron/core/screening.js';
import { addRelation } from '../electron/core/relations.js';
import { buildNetwork, serialize, layout, FORMATS } from '../electron/core/graphexport.js';

const user = 'dom\\alice';
const meta = { title: 'test', at: '2026-12-05T10:00:00.000Z', user, version: '1.5.0' };
const store = openStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'v15x-')), 't.db'));
seedSources(store);
loadDemo(store, user);
invalidateIndex();
runScreening(store, { kind: 'batch', user });
const sid = (name) => store.get('SELECT id FROM subjects WHERE full_name = ?', name).id;
// a name that needs escaping in every format
const tricky = 'Smith & Sons "Bujumbura" <Ltd> O\'Neil\u0007';
addRelation(store, user, { from_subject_id: sid('Grace Mukamana'), to_name: tricky, ext_type: 'organisation', ext_dir: 'out', rel_type: 'contractor', role: 'Line 1\nLine 2, with comma' });

test('scopes: a party and its steps, a population with its links, or everything linked or matched', () => {
  const grace = buildNetwork(store, { scope: 'party', subjectId: sid('Grace Mukamana'), depth: 2 });
  assert.deepEqual(grace.nodes.map((n) => n.label).sort(), ['Grace Mukamana', 'Imena Consulting Ltd', tricky].sort());
  const kivu = buildNetwork(store, { scope: 'party', subjectId: sid('Kivu Ventures Ltd'), depth: 1, matches: true });
  assert.ok(kivu.nodes.some((n) => n.kind === 'list_entry'), 'owners with possible matches bring their list entries');
  assert.ok(kivu.edges.some((e) => e.type === 'possible_match' && /Possible match \d+/.test(e.label)));
  const noExt = buildNetwork(store, { scope: 'party', subjectId: sid('Kivu Ventures Ltd'), depth: 1, external: false, matches: false });
  assert.ok(!noExt.nodes.some((n) => n.kind === 'external' || n.kind === 'list_entry'));
  const consultants = buildNetwork(store, { scope: 'group', groupId: store.get("SELECT id FROM groups WHERE name = 'Consultants'").id, matches: false });
  assert.ok(consultants.nodes.some((n) => n.label === 'Eric Niyonzima'), 'every member of the population, linked or not');
  assert.ok(consultants.nodes.some((n) => n.label === 'Kivu Ventures Ltd'), 'and the parties they are linked to');
  const all = buildNetwork(store, { scope: 'all', matches: true });
  assert.ok(!all.nodes.some((n) => n.label === 'Kigali Fresh Foods Ltd'), 'parties with no links and no matches are left out of "all"');
  assert.throws(() => buildNetwork(store, { scope: 'party' }), /Choose a party/);
});

test('personal details only when asked for', () => {
  const basic = buildNetwork(store, { scope: 'party', subjectId: sid('Victor Kornilov'), depth: 1 });
  const fullNet = buildNetwork(store, { scope: 'party', subjectId: sid('Victor Kornilov'), depth: 1, details: 'full' });
  const k = (net) => net.nodes.find((n) => n.label === 'Victor Kornilov').props;
  assert.equal(k(basic).date_of_birth, undefined);
  assert.equal(k(fullNet).date_of_birth, '1961-03-14');
  assert.equal(k(basic).population, 'Consultants');
});

test('every format is written and parses', async () => {
  const net = buildNetwork(store, { scope: 'all', matches: true, details: 'full' });
  const n = net.nodes.length;
  const e = net.edges.length;
  assert.equal(Object.keys(FORMATS).length, 8);
  const text = async (f) => (await serialize(net, f, meta)).toString('utf8');
  const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' });

  const graphml = await text('graphml');
  assert.equal(XMLValidator.validate(graphml), true);
  const gm = xmlParser.parse(graphml).graphml.graph;
  assert.equal(gm.node.length, n);
  assert.equal(gm.edge.length, e);
  assert.ok(graphml.includes('Smith &amp; Sons &quot;Bujumbura&quot; &lt;Ltd&gt; O&apos;Neil<'), 'escaped, control character dropped');

  const gexf = await text('gexf');
  assert.equal(XMLValidator.validate(gexf), true);
  assert.equal(xmlParser.parse(gexf).gexf.graph.nodes.node.length, n);

  const pg = await text('pg');
  const lines = pg.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(lines.filter((l) => / -> /.test(l)).length, e);
  assert.ok(lines.every((l) => /^"[^"]+" (?:-> "[^"]+" )?:/.test(l)), 'every line starts with an id and labels');
  assert.ok(pg.includes('role:"Line 1\\nLine 2, with comma"'), 'strings are JSON-quoted');

  const pj = JSON.parse(await text('pgjson'));
  assert.deepEqual(Object.keys(pj).sort(), ['edges', 'nodes']);
  assert.ok(pj.nodes.every((x) => Object.values(x.properties).every((v) => Array.isArray(v))));

  const cy = await text('cypher');
  const code = cy.split('\n').filter((l) => !l.startsWith('//')).join('\n').replace(/"(?:[^"\\]|\\.)*"/g, '""');
  assert.equal(code.trim().split(';').filter((x) => x.trim()).length, 1, 'one statement');
  assert.ok(cy.includes(':CONSULTANT_THROUGH'));
  assert.ok(cy.includes('"Smith & Sons \\"Bujumbura\\" <Ltd> O\'Neil\\u0007"'), 'Cypher string escapes');

  const mt = await JSZip.loadAsync(await serialize(net, 'mtgx', meta));
  assert.deepEqual(Object.keys(mt.files).filter((f) => !f.endsWith('/')).sort(), ['Graphs/Graph1.graphml', 'Graphs/Graph1.properties', 'version.properties']);
  const g1 = await mt.file('Graphs/Graph1.graphml').async('string');
  assert.equal(XMLValidator.validate(g1), true);
  const doc = xmlParser.parse(g1).graphml;
  assert.ok(doc.key.some((k) => k['@attr.name'] === 'MaltegoEntity' && k['@id'] === 'd4'));
  assert.equal(doc.graph.node.length, n);
  for (const node of doc.graph.node) {
    const renderer = node.data.find((d) => d['@key'] === 'd5')['mtg:EntityRenderer']['mtg:Position'];
    assert.ok(Number.isFinite(Number(renderer['@x'])) && Number.isFinite(Number(renderer['@y'])), 'every entity has a position');
  }
  assert.match(g1, /type="maltego.Person"><mtg:Properties><mtg:Property displayName="Full Name" hidden="false" name="person.fullname"/);
  assert.match(g1, /type="maltego.Company"><mtg:Properties><mtg:Property displayName="Name" hidden="false" name="title"/);
  assert.match(g1, /name="maltego.link.manual.type" nullable="true" readonly="false" type="string"><mtg:Value>Consultant \/ contractor · Lead consultant · since 2024-03</);

  const csvZip = await JSZip.loadAsync(await serialize(net, 'csv', meta));
  const nodesCsv = await csvZip.file('nodes.csv').async('string');
  assert.ok(nodesCsv.startsWith('﻿Id,Label,Kind,Type'));
  assert.ok(nodesCsv.includes('"Smith & Sons ""Bujumbura"" <Ltd> O\'Neil\u0007"'));

  const xl = await JSZip.loadAsync(await serialize(net, 'xlsx', meta));
  assert.match(await xl.file('xl/workbook.xml').async('string'), /name="Entities".*name="Links".*name="About"/s);
});

test('layout places separate groups apart and never on top of each other', () => {
  const net = buildNetwork(store, { scope: 'all', matches: true });
  const pos = layout(net);
  assert.equal(pos.size, net.nodes.length);
  const seen = new Set([...pos.values()].map((p) => `${p.x},${p.y}`));
  assert.equal(seen.size, pos.size);
});
