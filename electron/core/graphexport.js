// Network exports for further assessment and investigation in other tools: Maltego, Gephi, yEd,
// Cytoscape, Neo4j and other graph databases, the PG property-graph tools (pgraphs), i2 Analyst's
// Notebook and spreadsheets. One network is built from the parties, their links and their
// possible and confirmed list matches; each format is a serialisation of that network.
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { parseJson } from './db.js';
import { REL_TYPES, relShort, edgeLabel } from './relations.js';
import { normalizeText } from './matching/normalize.js';

export const FORMATS = {
  mtgx: { label: 'Maltego graph', ext: 'mtgx', hint: 'Opens in Maltego (File → Open). People, companies and list entries become Maltego entities; links keep their labels.' },
  graphml: { label: 'GraphML', ext: 'graphml', hint: 'For yEd, Gephi, Cytoscape, NetworkX and Neo4j (apoc.import.graphml).' },
  gexf: { label: 'GEXF', ext: 'gexf', hint: 'For Gephi, with colours and shapes by status and type.' },
  pg: { label: 'PG property graph', ext: 'pg', hint: 'Property Graph Exchange Format. Convert to other graph formats and databases with pgraphs.' },
  pgjson: { label: 'PG-JSON', ext: 'json', hint: 'The same property graph as JSON, for scripts and graph databases.' },
  cypher: { label: 'Neo4j Cypher', ext: 'cypher', hint: 'CREATE statements to run in Neo4j Browser or cypher-shell.' },
  xlsx: { label: 'Excel – entities and links', ext: 'xlsx', hint: "Two sheets for i2 Analyst's Notebook, Linkurious or Maltego's \"Import graph from table\"." },
  csv: { label: 'CSV – nodes and edges (zip)', ext: 'zip', hint: 'nodes.csv and edges.csv for Gephi spreadsheet import, Neo4j LOAD CSV and other tools.' },
};

const KIND_LABEL = { party: 'Party', external: 'Named party (not in Varde)', list_entry: 'List entry', list_link: 'Linked on a list' };
const TYPE_LABEL = { person: 'Person', organisation: 'Organisation', vessel: 'Vessel', aircraft: 'Aircraft', unknown: 'Unknown' };
const STATUS_LABEL = { listed: 'Confirmed match', potential: 'Possible match', clear: 'No match', never: 'Not screened', listed_entry: 'Listed' };

// ------------------------------------------------------------------ building the network
// scope: 'party' (a party and N steps of links), 'group' (a population and its direct links),
// 'all' (every linked or matched party). details: 'basic' (names, types, countries, roles,
// registration numbers of organisations) or 'full' (also dates of birth, nationality, ID
// numbers, addresses and other names).
export function buildNetwork(store, { scope = 'party', subjectId = null, depth = 2, groupId = null, matches = true, external = true, details = 'basic' } = {}) {
  const full = details === 'full';
  const subjects = new Map();
  const rels = new Map();
  const getSubject = (id) => {
    if (subjects.has(id)) return subjects.get(id);
    const s = store.get("SELECT s.*, g.name AS group_name FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.id = ? AND s.status != 'erased'", id);
    if (s) subjects.set(id, s);
    return s || null;
  };
  const relsOf = (id) => store.all('SELECT * FROM relations WHERE from_subject_id = ? OR to_subject_id = ?', id, id);
  const takeRel = (r) => {
    if (!r.to_subject_id && !external) return;
    if (!getSubject(r.from_subject_id) || (r.to_subject_id && !getSubject(r.to_subject_id))) return;
    rels.set(r.id, r);
  };
  if (scope === 'party') {
    if (!getSubject(Number(subjectId))) throw new Error('Choose a party');
    let frontier = [Number(subjectId)];
    const seen = new Set();
    for (let d = 0; d < Math.max(1, Math.min(6, Number(depth) || 2)); d++) {
      const next = [];
      for (const id of frontier) {
        if (seen.has(id)) continue;
        seen.add(id);
        for (const r of relsOf(id)) {
          takeRel(r);
          for (const o of [r.from_subject_id, r.to_subject_id]) if (o && o !== id && rels.has(r.id)) next.push(o);
        }
      }
      frontier = next;
    }
  } else if (scope === 'group') {
    if (!groupId) throw new Error('Choose a population');
    for (const s of store.all("SELECT id FROM subjects WHERE group_id = ? AND status != 'erased'", groupId)) {
      getSubject(s.id);
      for (const r of relsOf(s.id)) takeRel(r);
    }
  } else {
    for (const r of store.all('SELECT * FROM relations')) takeRel(r);
    if (matches) for (const a of store.all("SELECT DISTINCT subject_id FROM alerts WHERE kind = 'name' AND subject_id IS NOT NULL AND (status != 'closed' OR decision = 'true_match')")) getSubject(a.subject_id);
  }

  const status = new Map();
  for (const r of store.all(`SELECT subject_id,
      SUM(CASE WHEN status = 'closed' AND decision = 'true_match' THEN 1 ELSE 0 END) AS confirmed,
      SUM(CASE WHEN status != 'closed' THEN 1 ELSE 0 END) AS open
    FROM alerts WHERE subject_id IS NOT NULL AND kind = 'name' GROUP BY subject_id`)) {
    status.set(r.subject_id, r.confirmed ? 'listed' : r.open ? 'potential' : null);
  }

  const nodes = new Map();
  const edges = [];
  for (const s of subjects.values()) {
    const ids = parseJson(s.id_numbers, []);
    const props = {
      varde_id: `P${s.id}`, population: s.group_name, reference: s.ext_ref, role: s.role,
      country: s.country, status: STATUS_LABEL[status.get(s.id) || (s.last_screened_at ? 'clear' : 'never')],
      last_screened: s.last_screened_at ? s.last_screened_at.slice(0, 10) : null, party_status: s.status,
      registration_no: s.entity_type === 'organisation' ? s.registration_no : null,
    };
    if (full) Object.assign(props, {
      date_of_birth: s.dob, nationality: s.nationality, gender: s.gender, id_numbers: ids.map((x) => x.number).join('; ') || null,
      registration_no: s.registration_no, address: s.address, city: s.city, other_names: parseJson(s.aliases, []).join('; ') || null,
    });
    nodes.set(`P${s.id}`, { id: `P${s.id}`, kind: 'party', type: s.entity_type || 'unknown', label: s.full_name, status: status.get(s.id) || (s.last_screened_at ? 'clear' : 'never'), props });
  }
  for (const r of rels.values()) {
    let source = `P${r.from_subject_id}`;
    let target;
    if (r.to_subject_id) target = `P${r.to_subject_id}`;
    else {
      const type = r.ext_type || 'unknown';
      const xid = `X${hashId(`${normalizeText(r.to_name)}|${type}`)}`;
      if (!nodes.has(xid)) nodes.set(xid, { id: xid, kind: 'external', type, label: r.to_name, status: 'never', props: { country: r.ext_country, status: 'Named on a link – not a party in Varde' } });
      if (r.ext_dir === 'out') target = xid; else { target = source; source = xid; }
    }
    const today = new Date().toISOString().slice(0, 10);
    const ended = !!r.until && r.until < today.slice(0, r.until.length);
    edges.push({
      id: `R${r.id}`, source, target, type: r.rel_type, label: edgeLabel(r), ended,
      props: { relation: REL_TYPES[r.rel_type]?.label || r.rel_type, ownership_pct: r.ownership_pct, role: r.role, since: r.since, until: r.until, ended: ended || null, source_of_information: r.source, relation_id: r.id },
    });
  }
  if (matches) {
    const sources = new Map(store.all('SELECT id, name FROM list_sources').map((x) => [x.id, x.name]));
    for (const s of subjects.values()) {
      for (const a of store.all("SELECT id, source_id, entry_id, entry_ext_id, matched_name, score, status, decision FROM alerts WHERE subject_id = ? AND kind = 'name' AND (status != 'closed' OR decision = 'true_match')", s.id)) {
        const lid = `L${a.source_id}:${a.entry_ext_id}`;
        const e = a.entry_id ? store.get('SELECT entity_type, primary_name, programs, listed_on, data FROM list_entries WHERE id = ?', a.entry_id) : null;
        const data = parseJson(e?.data, {});
        if (!nodes.has(lid)) {
          nodes.set(lid, { id: lid, kind: 'list_entry', type: e?.entity_type || 'unknown', label: e?.primary_name || a.matched_name, status: 'listed_entry', props: {
            list: sources.get(a.source_id) || a.source_id, list_id: a.source_id, entry_ref: a.entry_ext_id, programmes: (data.programs || []).join('; ') || null,
            listed_on: e?.listed_on || null, date_of_birth: (data.dobs || []).join('; ') || null, nationality: (data.nationalities || []).join(',') || null,
            country: (data.countries || []).join(',') || null, other_names: full ? (data.names || []).slice(1, 12).map((n) => n.full || n).join('; ') || null : null,
          } });
        }
        const confirmed = a.decision === 'true_match';
        edges.push({ id: `A${a.id}`, source: `P${s.id}`, target: lid, type: confirmed ? 'confirmed_match' : 'possible_match', label: confirmed ? 'Confirmed match' : `Possible match ${a.score}`,
          props: { relation: confirmed ? 'Confirmed match' : 'Possible match', score: a.score, alert_id: a.id, alert_status: a.status } });
        for (const l of (data.links || []).slice(0, 12)) {
          const kid = `K${hashId(`${a.source_id}|${normalizeText(l.name)}`)}`;
          if (!nodes.has(kid)) nodes.set(kid, { id: kid, kind: 'list_link', type: 'unknown', label: l.name, status: 'listed_entry', props: { list: sources.get(a.source_id) || a.source_id, status: 'Named as linked in the list entry' } });
          if (!edges.some((x) => x.source === lid && x.target === kid)) edges.push({ id: `${lid}>${kid}`, source: lid, target: kid, type: 'list_link', label: l.relation || 'Linked to', props: { relation: l.relation || 'Linked to (according to the list)' } });
        }
      }
    }
  }
  for (const n of nodes.values()) for (const k of Object.keys(n.props)) if (n.props[k] == null || n.props[k] === '') delete n.props[k];
  for (const e of edges) for (const k of Object.keys(e.props)) if (e.props[k] == null || e.props[k] === '') delete e.props[k];
  return { nodes: [...nodes.values()], edges, scope, details };
}

function hashId(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// Positions for tools that need them (Maltego hangs on a graph without positions):
// each connected group of nodes is laid out in rings around its best-connected node.
export function layout(net) {
  const adj = new Map(net.nodes.map((n) => [n.id, []]));
  for (const e of net.edges) { adj.get(e.source)?.push(e.target); adj.get(e.target)?.push(e.source); }
  const pos = new Map();
  let offsetY = 0;
  const done = new Set();
  const order = [...net.nodes].sort((a, b) => (adj.get(b.id).length - adj.get(a.id).length) || (a.kind === 'party' ? -1 : 1));
  for (const start of order) {
    if (done.has(start.id)) continue;
    const levels = [[start.id]];
    done.add(start.id);
    for (;;) {
      const next = [];
      for (const id of levels[levels.length - 1]) for (const o of adj.get(id)) if (!done.has(o)) { done.add(o); next.push(o); }
      if (!next.length) break;
      levels.push(next);
    }
    const radius = (l) => l * 240;
    const extent = radius(levels.length - 1);
    levels.forEach((ids, l) => ids.forEach((id, i) => {
      const a = (2 * Math.PI * i) / ids.length + l * 0.4;
      pos.set(id, { x: Math.round(Math.cos(a) * radius(l)), y: Math.round(offsetY + extent + Math.sin(a) * radius(l)) });
    }));
    offsetY += 2 * extent + 260;
  }
  return pos;
}

// ------------------------------------------------------------------ helpers
const xml = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const propKeys = (items) => [...new Set(items.flatMap((x) => Object.keys(x.props)))];
const isNum = (items, k) => items.every((x) => x.props[k] == null || typeof x.props[k] === 'number');
const RGB = { listed: [176, 42, 55], potential: [201, 124, 18], clear: [47, 125, 92], never: [120, 130, 140], listed_entry: [140, 30, 40] };
const CYPHER_TYPE = {
  owner: 'OWNER_OF', ubo: 'BENEFICIAL_OWNER_OF', parent: 'PARENT_OF', proprietor: 'SOLE_PROPRIETOR_OF', partner: 'PARTNER_IN', director: 'DIRECTOR_OF',
  controller: 'MANAGER_OF', signatory: 'SIGNATORY_OF', employee: 'EMPLOYEE_OF', contractor: 'CONSULTANT_THROUGH', agent: 'AGENT_OF', subcontractor: 'SUBCONTRACTOR_OF',
  family: 'FAMILY_OF', associate: 'ASSOCIATE_OF', address: 'SHARES_ADDRESS_WITH', other: 'RELATED_TO',
  possible_match: 'POSSIBLE_MATCH', confirmed_match: 'CONFIRMED_MATCH', list_link: 'LINKED_ON_LIST',
};
const nodeLabels = (n) => [{ party: 'Party', external: 'NamedParty', list_entry: 'ListEntry', list_link: 'ListLink' }[n.kind], TYPE_LABEL[n.type] || 'Unknown'];
const aboutLines = (meta, net) => [
  `Varde network export – ${meta.title}`,
  `Exported ${meta.at} by ${meta.user} (Varde ${meta.version}${meta.training ? ', TRAINING WORKSPACE' : ''})`,
  `${net.nodes.length} nodes, ${net.edges.length} links; details: ${net.details === 'full' ? 'including dates of birth, ID numbers and addresses' : 'names, types, countries and roles'}`,
  'Contains personal data. Keep it only as long as the assessment needs it and store it securely.',
];

// ------------------------------------------------------------------ formats
function toGraphML(net, meta) {
  const nk = propKeys(net.nodes);
  const ek = propKeys(net.edges);
  const keys = [
    '<key id="label" for="all" attr.name="label" attr.type="string"/>',
    '<key id="kind" for="node" attr.name="kind" attr.type="string"/>',
    '<key id="type" for="all" attr.name="type" attr.type="string"/>',
    ...nk.map((k) => `<key id="n_${k}" for="node" attr.name="${k}" attr.type="${isNum(net.nodes, k) ? 'double' : 'string'}"/>`),
    ...ek.map((k) => `<key id="e_${k}" for="edge" attr.name="${k}" attr.type="${isNum(net.edges, k) ? 'double' : 'string'}"/>`),
  ];
  const data = (key, v) => (v == null || v === '' ? '' : `<data key="${key}">${xml(typeof v === 'boolean' ? String(v) : v)}</data>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${aboutLines(meta, net).map((l) => xml(l)).join(' | ')} -->
<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">
  ${keys.join('\n  ')}
  <graph id="varde" edgedefault="directed">
${net.nodes.map((n) => `    <node id="${xml(n.id)}">${data('label', n.label)}${data('kind', KIND_LABEL[n.kind])}${data('type', TYPE_LABEL[n.type] || n.type)}${nk.map((k) => data(`n_${k}`, n.props[k])).join('')}</node>`).join('\n')}
${net.edges.map((e) => `    <edge id="${xml(e.id)}" source="${xml(e.source)}" target="${xml(e.target)}">${data('label', e.label)}${data('type', e.type)}${ek.map((k) => data(`e_${k}`, e.props[k])).join('')}</edge>`).join('\n')}
  </graph>
</graphml>
`;
}

function toGEXF(net, meta) {
  const nk = ['kind', 'type', ...propKeys(net.nodes)];
  const ek = ['type', ...propKeys(net.edges)];
  const nodeVal = (n, k) => (k === 'kind' ? KIND_LABEL[n.kind] : k === 'type' ? TYPE_LABEL[n.type] || n.type : n.props[k]);
  const edgeVal = (e, k) => (k === 'type' ? e.type : e.props[k]);
  const att = (items, keys, val) => keys.map((k, i) => { const v = val(items, k); return v == null || v === '' ? '' : `<attvalue for="${i}" value="${xml(v)}"/>`; }).join('');
  const shape = (n) => (n.kind === 'list_entry' || n.kind === 'list_link' ? 'diamond' : n.type === 'organisation' ? 'square' : 'disc');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gexf xmlns="http://gexf.net/1.3" xmlns:viz="http://gexf.net/1.3/viz" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://gexf.net/1.3 http://gexf.net/1.3/gexf.xsd" version="1.3">
  <meta lastmodifieddate="${meta.at.slice(0, 10)}"><creator>Varde ${xml(meta.version)}</creator><description>${xml(aboutLines(meta, net).join(' '))}</description></meta>
  <graph defaultedgetype="directed" mode="static">
    <attributes class="node">${nk.map((k, i) => `<attribute id="${i}" title="${xml(k)}" type="string"/>`).join('')}</attributes>
    <attributes class="edge">${ek.map((k, i) => `<attribute id="${i}" title="${xml(k)}" type="string"/>`).join('')}</attributes>
    <nodes>
${net.nodes.map((n) => { const [r, g, b] = RGB[n.status] || RGB.never; return `      <node id="${xml(n.id)}" label="${xml(n.label)}"><attvalues>${att(n, nk, nodeVal)}</attvalues><viz:color r="${r}" g="${g}" b="${b}"/><viz:shape value="${shape(n)}"/></node>`; }).join('\n')}
    </nodes>
    <edges>
${net.edges.map((e) => `      <edge id="${xml(e.id)}" source="${xml(e.source)}" target="${xml(e.target)}" label="${xml(e.label)}"><attvalues>${att(e, ek, edgeVal)}</attvalues></edge>`).join('\n')}
    </edges>
  </graph>
</gexf>
`;
}

const pgValue = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'boolean' ? String(v) : JSON.stringify(String(v)));
function pgProps(obj) {
  return Object.entries(obj).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}:${pgValue(v)}`).join(' ');
}
function toPG(net, meta) {
  const lines = aboutLines(meta, net).map((l) => `# ${l}`);
  lines.push('# nodes');
  for (const n of net.nodes) lines.push(`${JSON.stringify(n.id)} ${nodeLabels(n).map((l) => `:${l}`).join(' ')} ${pgProps({ name: n.label, ...n.props })}`.trim());
  lines.push('# links');
  for (const e of net.edges) lines.push(`${JSON.stringify(e.source)} -> ${JSON.stringify(e.target)} :${e.type} ${pgProps({ label: e.label, ...e.props })}`.trim());
  return `${lines.join('\n')}\n`;
}
function toPGJSON(net, meta) {
  const props = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, [typeof v === 'number' || typeof v === 'boolean' ? v : String(v)]]));
  return `${JSON.stringify({
    nodes: net.nodes.map((n) => ({ id: n.id, labels: nodeLabels(n).sort(), properties: props({ name: n.label, ...n.props }) })),
    edges: net.edges.map((e) => ({ id: e.id, from: e.source, to: e.target, undirected: false, labels: [e.type], properties: props({ label: e.label, ...e.props }) })),
  }, null, 1)}\n`;
}

function toCypher(net, meta) {
  const v = (x) => (typeof x === 'number' && Number.isFinite(x) ? String(x) : typeof x === 'boolean' ? String(x) : JSON.stringify(String(x)));
  const map = (o) => `{${Object.entries(o).filter(([, x]) => x != null && x !== '').map(([k, x]) => `${k}: ${v(x)}`).join(', ')}}`;
  const varOf = new Map(net.nodes.map((n, i) => [n.id, `n${i}`]));
  const out = aboutLines(meta, net).map((l) => `// ${l}`);
  out.push('// Run in Neo4j Browser or with cypher-shell. All nodes carry the label :Varde and a varde_id.');
  if (net.nodes.length) out.push(`CREATE\n${net.nodes.map((n) => `  (${varOf.get(n.id)}:Varde:${nodeLabels(n).join(':')} ${map({ varde_id: n.id, name: n.label, ...n.props })})`).join(',\n')}`);
  if (net.edges.length) out.push(`CREATE\n${net.edges.map((e) => `  (${varOf.get(e.source)})-[:${CYPHER_TYPE[e.type] || 'RELATED_TO'} ${map({ label: e.label, ...e.props })}]->(${varOf.get(e.target)})`).join(',\n')}`);
  return `${out.join('\n')};\n`;
}

function tables(net) {
  const nodeCols = ['Id', 'Label', 'Kind', 'Type', ...propKeys(net.nodes)];
  const edgeCols = ['Source', 'Target', 'Type', 'Label', 'Source name', 'Target name', ...propKeys(net.edges)];
  const name = new Map(net.nodes.map((n) => [n.id, n.label]));
  const nodeRows = net.nodes.map((n) => [n.id, n.label, KIND_LABEL[n.kind], TYPE_LABEL[n.type] || n.type, ...nodeCols.slice(4).map((k) => n.props[k] ?? '')]);
  const edgeRows = net.edges.map((e) => [e.source, e.target, 'Directed', e.label, name.get(e.source), name.get(e.target), ...edgeCols.slice(6).map((k) => e.props[k] ?? '')]);
  return { nodeCols, nodeRows, edgeCols, edgeRows };
}
const csv = (cols, rows) => `﻿${[cols, ...rows].map((r) => r.map((c) => { const s = String(c ?? ''); return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n')}\r\n`;

async function toCsvZip(net, meta) {
  const t = tables(net);
  const zip = new JSZip();
  zip.file('nodes.csv', csv(t.nodeCols, t.nodeRows));
  zip.file('edges.csv', csv(t.edgeCols, t.edgeRows));
  zip.file('README.txt', `${aboutLines(meta, net).join('\r\n')}\r\n\r\nnodes.csv: one row per party, named party or list entry (Id, Label, then details).\r\nedges.csv: one row per link (Source, Target, Type = Directed, Label, then details).\r\nGephi: File > Import spreadsheet, first nodes.csv, then edges.csv into the same workspace.\r\n`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function toXlsx(net, meta) {
  const t = tables(net);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Varde';
  const sheet = (name, cols, rows) => {
    const ws = wb.addWorksheet(name);
    ws.addRow(cols);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    for (const r of rows) ws.addRow(r);
    ws.columns.forEach((c, i) => { c.width = i < 2 ? 34 : 18; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  };
  sheet('Entities', t.nodeCols, t.nodeRows);
  sheet('Links', t.edgeCols, t.edgeRows);
  const about = wb.addWorksheet('About');
  for (const l of aboutLines(meta, net)) about.addRow([l]);
  about.addRow([]);
  about.addRow(['Entities: Id is unique; Kind tells parties in Varde, named parties, list entries and names linked on a list apart.']);
  about.addRow(['Links: Source and Target are entity Ids; Label is the relation as shown in Varde.']);
  about.getColumn(1).width = 120;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Maltego: a zip with the graph in Maltego's own GraphML (entities and links in the
// http://maltego.paterva.com/xml/mtgx namespace, positions in mtg:EntityRenderer).
const MTG = 'http://maltego.paterva.com/xml/mtgx';
const MALTEGO_ENTITY = {
  person: { type: 'maltego.Person', prop: 'person.fullname', display: 'Full Name' },
  organisation: { type: 'maltego.Company', prop: 'title', display: 'Name' },
  other: { type: 'maltego.Phrase', prop: 'text', display: 'Text' },
};
const DISPLAY = (k) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const mtgProp = (name, display, type, value) => `<mtg:Property displayName="${xml(display)}" hidden="false" name="${xml(name)}" nullable="true" readonly="false" type="${type}"><mtg:Value>${xml(value)}</mtg:Value></mtg:Property>`;
const rgbInt = ([r, g, b]) => (r << 16) + (g << 8) + b;

async function toMtgx(net, meta) {
  const pos = layout(net);
  const nid = new Map(net.nodes.map((n, i) => [n.id, `n${i}`]));
  const nodes = net.nodes.map((n) => {
    const m = MALTEGO_ENTITY[n.type] || MALTEGO_ENTITY.other;
    const extra = { kind: KIND_LABEL[n.kind], type: TYPE_LABEL[n.type] || n.type, ...n.props };
    const props = [mtgProp(m.prop, m.display, 'string', n.label), ...Object.entries(extra).map(([k, v]) => mtgProp(`varde.${k}`, DISPLAY(k), 'string', v))].join('');
    const p = pos.get(n.id) || { x: 0, y: 0 };
    return `    <node id="${nid.get(n.id)}">
      <data key="d4"><mtg:MaltegoEntity xmlns:mtg="${MTG}" type="${m.type}"><mtg:Properties>${props}</mtg:Properties></mtg:MaltegoEntity></data>
      <data key="d5"><mtg:EntityRenderer xmlns:mtg="${MTG}"><mtg:Position x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}"/></mtg:EntityRenderer></data>
    </node>`;
  });
  const edges = net.edges.map((e, i) => {
    const match = e.type === 'possible_match' || e.type === 'confirmed_match';
    const color = e.type === 'confirmed_match' ? RGB.listed : e.type === 'possible_match' ? RGB.potential : e.type === 'list_link' ? RGB.listed_entry : [128, 128, 129];
    const description = Object.entries(e.props).map(([k, v]) => `${DISPLAY(k)}: ${v}`).join('; ');
    const props = [
      mtgProp('maltego.link.manual.type', 'Label', 'string', e.label),
      mtgProp('maltego.link.manual.description', 'Description', 'string', description),
      mtgProp('maltego.link.show-label', 'Show Label', 'int', 1),
      mtgProp('maltego.link.style', 'Style', 'int', match && e.type === 'possible_match' ? 1 : e.ended ? 2 : 0),
      mtgProp('maltego.link.thickness', 'Thickness', 'int', match ? 2 : 1),
      mtgProp('maltego.link.color', 'Color', 'color', rgbInt(color)),
    ].join('');
    return `    <edge id="e${i}" source="${nid.get(e.source)}" target="${nid.get(e.target)}">
      <data key="d6"><mtg:MaltegoLink xmlns:mtg="${MTG}" type="maltego.link.manual-link"><mtg:Properties>${props}</mtg:Properties></mtg:MaltegoLink></data>
      <data key="d7"><mtg:LinkRenderer xmlns:mtg="${MTG}"/></data>
    </edge>`;
  });
  const graphml = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://www.yworks.com/xml/schema/graphml/1.1/ygraphml.xsd">
  <key for="graphml" id="d0" yfiles.type="resources"/>
  <key for="port" id="d1" yfiles.type="portgraphics"/>
  <key for="port" id="d2" yfiles.type="portgeometry"/>
  <key for="port" id="d3" yfiles.type="portuserdata"/>
  <key attr.name="MaltegoEntity" for="node" id="d4"/>
  <key for="node" id="d5" yfiles.type="nodegraphics"/>
  <key attr.name="MaltegoLink" for="edge" id="d6"/>
  <key for="edge" id="d7" yfiles.type="edgegraphics"/>
  <graph edgedefault="directed" id="G">
${nodes.join('\n')}
${edges.join('\n')}
  </graph>
</graphml>
`;
  const zip = new JSZip();
  zip.file('version.properties', `#Written by Varde ${meta.version}\nmaltego.client.version=4.11.0\nmaltego.graph.version=1.3\nmaltego.mtz.version=1.0\n`);
  zip.file('Graphs/Graph1.graphml', graphml);
  zip.file('Graphs/Graph1.properties', `#${aboutLines(meta, net)[0].replace(/[\r\n]/g, ' ')}\n`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function serialize(net, format, meta) {
  const m = { title: 'network', at: new Date().toISOString(), user: 'unknown', version: '', ...meta };
  switch (format) {
    case 'mtgx': return toMtgx(net, m);
    case 'graphml': return Buffer.from(toGraphML(net, m), 'utf8');
    case 'gexf': return Buffer.from(toGEXF(net, m), 'utf8');
    case 'pg': return Buffer.from(toPG(net, m), 'utf8');
    case 'pgjson': return Buffer.from(toPGJSON(net, m), 'utf8');
    case 'cypher': return Buffer.from(toCypher(net, m), 'utf8');
    case 'xlsx': return toXlsx(net, m);
    case 'csv': return toCsvZip(net, m);
    default: throw new Error(`Unknown export format "${format}"`);
  }
}

export { relShort };
