// Relationship assessment.
// Relations are directed: "<from> is <rel_type> of <to>", e.g. "Viktor K. is owner (30 %) of Kivu Ventures".
// A related party that is not in a population is stored as a name on the relation (to_name);
// ext_dir says which way the link goes: 'in' – the named party is <type> of our party (an owner,
// a director); 'out' – our party is <type> of the named party (a consultant working through a firm).
// The assessment applies the ownership-and-control logic used by the EU, UK and US:
//  - an entity owned 50 % or more, directly or indirectly and in aggregate, by listed
//    persons is itself treated as sanctioned (OFAC 50 % rule; EU/UK "owned" test);
//  - control (director, UBO, signatory, controller, agent) by a listed person is flagged;
//  - work links: a consultant, employee, agent or subcontractor working through a listed
//    company is flagged (payments could reach the listed party), and so is a company that
//    engages a listed person;
//  - family members and associates are flagged for information.
// Listed status comes from alert decisions (confirmed) or open alerts (potential).
// Related parties that are not in a population (to_name) are screened by name.
// Links with an end date in the past no longer count towards ownership, and other findings
// on them are reported one level lower.
import { nowIso, parseJson, sha256 } from './db.js';
import { audit } from './audit.js';
import { quickCheck } from './screening.js';
import { getProfile } from './matching/profile.js';
import { parseDate } from './util.js';

// label: from's side ("Grace is <label> Imena Ltd"); inverse: to's side ("Imena Ltd – <inverse> Grace").
export const REL_TYPES = {
  owner: { label: 'Owner / shareholder of', inverse: 'Owned by', group: 'ownership', ownership: true },
  ubo: { label: 'Beneficial owner of', inverse: 'Beneficially owned by', group: 'ownership', ownership: true, control: true },
  parent: { label: 'Parent company of', inverse: 'Subsidiary of', group: 'ownership', ownership: true, control: true, fromOrg: true },
  proprietor: { label: 'Sole proprietor of', inverse: 'Run by sole proprietor', group: 'ownership', ownership: true, control: true, fromPerson: true, defaultPct: 100 },
  partner: { label: 'Partner in', inverse: 'Has partner', group: 'ownership', ownership: true, control: true },
  director: { label: 'Director / board member of', inverse: 'Has director / board member', group: 'control', control: true },
  controller: { label: 'Manager / controller of', inverse: 'Managed or controlled by', group: 'control', control: true },
  signatory: { label: 'Authorised signatory of', inverse: 'Has authorised signatory', group: 'control', control: true },
  employee: { label: 'Employee of', inverse: 'Employs', group: 'work', work: true },
  contractor: { label: 'Consultant / contractor through', inverse: 'Provides consultant / contractor', group: 'work', work: true },
  agent: { label: 'Agent / representative of', inverse: 'Represented by', group: 'work', work: true, control: true },
  subcontractor: { label: 'Subcontractor of', inverse: 'Uses subcontractor', group: 'work', work: true },
  family: { label: 'Family member of', inverse: 'Family member of', group: 'personal', personal: true, symmetric: true },
  associate: { label: 'Close associate of', inverse: 'Close associate of', group: 'personal', personal: true, symmetric: true },
  address: { label: 'Shares address with', inverse: 'Shares address with', group: 'other', symmetric: true },
  other: { label: 'Related to', inverse: 'Related to', group: 'other', symmetric: true },
};
export const REL_GROUPS = { work: 'Work and engagement', ownership: 'Ownership', control: 'Control', personal: 'Family and associates', other: 'Other' };

const short = (label) => label.replace(/ (of|in|through|with)$/, '');
export const relShort = (type) => short(REL_TYPES[type]?.label || type);

// Dates on a link: a year, a month (YYYY-MM) or a full date.
export function normPeriod(v, dayFirst = true) {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(t)) return t;
  const d = parseDate(t, { dayFirst });
  if (d?.value) return d.value;
  throw new Error(`The date "${t}" was not understood – use a year, YYYY-MM or YYYY-MM-DD`);
}

const isEnded = (r, today = nowIso().slice(0, 10)) => !!r.until && r.until < today.slice(0, r.until.length);

function cleanDetails(store, r) {
  const dayFirst = store.getSetting('import.dayFirst', true);
  const pct = r.ownership_pct === '' || r.ownership_pct == null ? null : Number(r.ownership_pct);
  if (pct != null && (isNaN(pct) || pct < 0 || pct > 100)) throw new Error('Ownership must be between 0 and 100 %');
  const since = normPeriod(r.since, dayFirst);
  const until = normPeriod(r.until, dayFirst);
  if (since && until && until < since.slice(0, until.length)) throw new Error('The end date is before the start date');
  const txt = (x) => (String(x ?? '').trim() || null);
  return { ownership_pct: pct, since, until, role: txt(r.role), source: txt(r.source), notes: txt(r.notes) };
}

export function addRelation(store, user, r) {
  const def = REL_TYPES[r.rel_type];
  if (!def) throw new Error('Choose a relation type');
  if (!r.from_subject_id) throw new Error('Missing subject');
  if (!r.to_subject_id && !String(r.to_name || '').trim()) throw new Error('Choose a related party or type a name');
  if (r.to_subject_id && Number(r.to_subject_id) === Number(r.from_subject_id)) throw new Error('A party cannot be related to itself');
  const d = cleanDetails(store, r);
  const extDir = r.to_subject_id ? null : r.ext_dir === 'out' ? 'out' : 'in';
  const toName = r.to_subject_id ? null : String(r.to_name).replace(/\s+/g, ' ').trim();
  // the same link twice (either way round for symmetric types) is refused
  const dup = r.to_subject_id
    ? store.get(`SELECT id FROM relations WHERE rel_type = ? AND ((from_subject_id = ? AND to_subject_id = ?)${def.symmetric ? ' OR (from_subject_id = ? AND to_subject_id = ?)' : ''})`,
      r.rel_type, r.from_subject_id, r.to_subject_id, ...(def.symmetric ? [r.to_subject_id, r.from_subject_id] : []))
    : store.get("SELECT id FROM relations WHERE rel_type = ? AND from_subject_id = ? AND to_subject_id IS NULL AND to_name = ? COLLATE NOCASE AND COALESCE(ext_dir, 'in') = ?",
      r.rel_type, r.from_subject_id, toName, extDir);
  if (dup) throw new Error('This link is already recorded');
  return store.tx(() => {
    const id = store.insert('relations', {
      from_subject_id: r.from_subject_id, to_subject_id: r.to_subject_id || null, to_name: toName,
      rel_type: r.rel_type, ...d, origin: r.origin || 'manual', created_at: nowIso(), created_by: user,
      ext_type: r.to_subject_id ? null : ['person', 'organisation'].includes(r.ext_type) ? r.ext_type : null,
      ext_country: r.to_subject_id ? null : r.ext_country || null,
      ext_dir: extDir,
    });
    audit(store, user, 'relation.added', 'relation', id, { type: r.rel_type, from: r.from_subject_id, to: r.to_subject_id || 'external', dir: extDir || undefined, role: d.role || undefined });
    return id;
  });
}

// Change the details of a link (not its ends): share, role, period, source, notes, type.
export function updateRelation(store, user, id, patch) {
  const before = store.get('SELECT * FROM relations WHERE id = ?', id);
  if (!before) throw new Error('Relation not found');
  if (patch.rel_type && !REL_TYPES[patch.rel_type]) throw new Error('Choose a relation type');
  const d = cleanDetails(store, { ...before, ...patch });
  const next = { ...d, rel_type: patch.rel_type || before.rel_type };
  if (!before.to_subject_id) {
    if (patch.ext_type !== undefined) next.ext_type = ['person', 'organisation'].includes(patch.ext_type) ? patch.ext_type : null;
    if (patch.ext_country !== undefined) next.ext_country = patch.ext_country || null;
  }
  const changed = Object.keys(next).filter((k) => String(before[k] ?? '') !== String(next[k] ?? ''));
  if (!changed.length) return id;
  store.tx(() => {
    store.update('relations', id, next);
    audit(store, user, 'relation.updated', 'relation', id, { fields: changed });
  });
  return id;
}

export function removeRelation(store, user, id) {
  store.tx(() => {
    store.run('DELETE FROM relations WHERE id = ?', id);
    audit(store, user, 'relation.removed', 'relation', id);
  });
}

function subjectStatuses(store) {
  const map = new Map();
  for (const r of store.all(`SELECT subject_id,
      SUM(CASE WHEN status = 'closed' AND decision = 'true_match' THEN 1 ELSE 0 END) AS confirmed,
      SUM(CASE WHEN status != 'closed' THEN 1 ELSE 0 END) AS open
    FROM alerts WHERE subject_id IS NOT NULL AND kind = 'name' GROUP BY subject_id`)) {
    map.set(r.subject_id, r.confirmed ? 'listed' : r.open ? 'potential' : 'clear');
  }
  return map;
}

// Run the assessment for all subjects (or the neighbourhood of one) and return findings.
export function assessRelations(store, { user = 'system', screenExternal = null, createAlerts = false, cfg = null } = {}) {
  cfg = cfg || getProfile(store);
  if (screenExternal === null) screenExternal = cfg.relScreenExternal;
  const T = cfg.relOwnershipPct;
  const meets = (pct) => (cfg.relRule === 'gt' ? pct > T : pct >= T);
  const ruleText = `${cfg.relRule === 'gt' ? 'more than' : ''} ${T} %${cfg.relRule === 'gt' ? '' : ' or more'}`.trim();
  const rawStatus = subjectStatuses(store);
  // with "warn about unresolved possible matches" off, only confirmed matches count
  const status = cfg.relPotential ? rawStatus : new Map([...rawStatus].map(([k, v]) => [k, v === 'potential' ? 'clear' : v]));
  const rels = store.all(`SELECT r.*, a.full_name AS from_name, a.entity_type AS from_type, b.full_name AS to_full_name, b.entity_type AS to_type
    FROM relations r JOIN subjects a ON a.id = r.from_subject_id LEFT JOIN subjects b ON b.id = r.to_subject_id
    WHERE a.status != 'erased' AND (b.id IS NULL OR b.status != 'erased')`);
  const findings = [];
  // 1. Screen external related parties (named persons/companies not in any population)
  const external = new Map(); // relation id -> {hits, best}
  if (screenExternal) {
    for (const r of rels.filter((x) => !x.to_subject_id && x.to_name)) {
      try {
        const res = quickCheck(store, { query: { name: r.to_name, entity_type: 'unknown' }, user, save: false, floor: null });
        const hits = res.hits.filter((h) => h.score >= res.threshold);
        if (hits.length) external.set(r.id, { hits, best: hits[0] });
      } catch { /* no lists loaded */ }
    }
  }
  // "listed" weight per node: 1 confirmed, 0.5 potential (reported separately)
  const nodeStatus = (id) => status.get(id) || 'clear';
  // 2. Ownership aggregation with fixpoint (indirect ownership through deemed-listed entities)
  const owners = new Map(); // owned subject id -> [{ownerId|null, externalRelId, pct, relId, name}]
  for (const r of rels) {
    const def = REL_TYPES[r.rel_type];
    if (!def?.ownership) continue;
    // a former holding no longer makes the company count as owned; nor does a company our party owns
    if (isEnded(r) || (!r.to_subject_id && r.ext_dir === 'out')) continue;
    // "A owner of B": owned = to_subject; owner = from_subject (or external).
    // An external owner is written as "<subject B> has owner <name>" — so for to_name rows the subject is the owned party.
    if (r.to_subject_id) {
      if (!owners.has(r.to_subject_id)) owners.set(r.to_subject_id, []);
      owners.get(r.to_subject_id).push({ ownerId: r.from_subject_id, pct: r.ownership_pct, relId: r.id, name: r.from_name });
    } else {
      if (!owners.has(r.from_subject_id)) owners.set(r.from_subject_id, []);
      owners.get(r.from_subject_id).push({ ownerId: null, externalRelId: r.id, pct: r.ownership_pct, relId: r.id, name: r.to_name });
    }
  }
  const deemed = new Map(); // subject id -> 'listed' | 'potential'
  for (let iter = 0; iter < 10; iter++) {
    let changed = false;
    for (const [owned, list] of owners) {
      let confirmedPct = 0, potentialPct = 0;
      const pathConfirmed = [], pathPotential = [];
      // without aggregation, only the largest single listed holding counts
      const add = (sum, pct) => (cfg.relAggregate ? sum + pct : Math.max(sum, pct));
      for (const o of list) {
        const pct = o.pct ?? 0;
        let st;
        if (o.ownerId) st = nodeStatus(o.ownerId) === 'clear' ? (cfg.relIndirect ? deemed.get(o.ownerId) || 'clear' : 'clear') : nodeStatus(o.ownerId);
        else st = external.has(o.externalRelId) && cfg.relPotential ? 'potential' : 'clear';
        if (st === 'listed') { confirmedPct = add(confirmedPct, pct); potentialPct = add(potentialPct, pct); pathConfirmed.push(`${o.name} (${pct}%)`); pathPotential.push(`${o.name} (${pct}%)`); }
        else if (st === 'potential') { potentialPct = add(potentialPct, pct); pathPotential.push(`${o.name} (${pct}%, possible match)`); }
      }
      const prev = deemed.get(owned);
      let next = prev;
      if (meets(confirmedPct)) next = 'listed';
      else if (meets(potentialPct) && prev !== 'listed') next = 'potential';
      if (next && next !== prev) { deemed.set(owned, next); changed = true; }
      owners.get(owned).agg = { confirmedPct, potentialPct, pathConfirmed, pathPotential };
    }
    if (!changed) break;
  }
  const names = new Map(store.all("SELECT id, full_name, entity_type FROM subjects WHERE status != 'erased'").map((s) => [s.id, s]));
  for (const [owned, list] of owners) {
    const agg = list.agg;
    if (!agg) continue;
    const subj = names.get(owned);
    if (!subj) continue;
    if (meets(agg.confirmedPct)) {
      findings.push({ subjectId: owned, subjectName: subj.full_name, kind: 'ownership', level: 'high',
        text: `Owned ${agg.confirmedPct}%${cfg.relAggregate ? ' in aggregate' : ''} by confirmed listed parties: ${agg.pathConfirmed.join(', ')}. Treat as subject to the same asset freeze (ownership rule: ${ruleText}).` });
    } else if (meets(agg.potentialPct)) {
      findings.push({ subjectId: owned, subjectName: subj.full_name, kind: 'ownership', level: 'medium',
        text: `Up to ${agg.potentialPct}% owned by parties with unresolved possible matches: ${agg.pathPotential.join(', ')}. Resolve those alerts first.` });
    } else if (cfg.relMinorityPct > 0 && agg.potentialPct >= cfg.relMinorityPct) {
      findings.push({ subjectId: owned, subjectName: subj.full_name, kind: 'ownership', level: 'info',
        text: `Significant minority ownership (${agg.potentialPct}%) by listed or possibly listed parties: ${agg.pathPotential.join(', ')}.` });
    }
  }
  // 3. Control, work and personal relations
  const statusOf = (id) => (nodeStatus(id) !== 'clear' ? nodeStatus(id) : deemed.get(id) || 'clear');
  const listedWord = (st) => (st === 'listed' ? 'confirmed listed or owned by listed parties' : 'possible match');
  const resembles = (ext) => `resembles ${ext.best.primaryName} on ${ext.best.sourceId} (score ${ext.best.score})`;
  const LOWER = { high: 'medium', medium: 'info', info: 'info' };
  const push = (r, f) => {
    if (isEnded(r)) findings.push({ ...f, level: LOWER[f.level], text: `${f.text} The link ended ${r.until}.` });
    else findings.push(f);
  };
  for (const r of rels) {
    const def = REL_TYPES[r.rel_type];
    if (!def) continue;
    const label = def.label.toLowerCase();
    const out = !r.to_subject_id && r.ext_dir === 'out';
    const fromSt = statusOf(r.from_subject_id);
    const toSt = r.to_subject_id ? statusOf(r.to_subject_id) : 'clear';
    const ext = !r.to_subject_id ? external.get(r.id) : null;
    const role = r.role ? ` (${r.role})` : '';
    if (def.control && cfg.relControl) {
      if (r.to_subject_id && fromSt !== 'clear') {
        push(r, { subjectId: r.to_subject_id, subjectName: r.to_full_name, kind: 'control', level: fromSt === 'listed' ? 'high' : 'medium',
          text: `${r.from_name} (${fromSt === 'listed' ? 'confirmed listed' : 'possible match'}) is ${label} this organisation${role} – assess whether the listed person controls it.` });
      }
      if (ext && !out) {
        push(r, { subjectId: r.from_subject_id, subjectName: r.from_name, kind: 'control', level: 'medium',
          text: `Related party "${r.to_name}" (${short(label)}${role}) ${resembles(ext)}.` });
      }
      if (ext && out && !def.work) {
        push(r, { subjectId: r.from_subject_id, subjectName: r.from_name, kind: 'control', level: 'medium',
          text: `This party is ${label} "${r.to_name}"${role}, which ${resembles(ext)}.` });
      }
    }
    if (def.work && cfg.relWork) {
      // the worker (from) gets a finding when the company it works through is listed
      const via = r.to_subject_id ? toSt : out && ext ? 'potential' : 'clear';
      if (via !== 'clear') {
        const name = r.to_subject_id ? r.to_full_name : `"${r.to_name}"`;
        push(r, { subjectId: r.from_subject_id, subjectName: r.from_name, kind: 'work', level: via === 'listed' ? 'high' : 'medium',
          text: `${def.label} ${name}${role}, which ${ext ? resembles(ext) : `is ${listedWord(via)}`}. Payments or services through this link may make funds available to a listed party.` });
      }
      // the company gets a finding when the person or firm it engages is listed
      if (r.to_subject_id && fromSt !== 'clear') {
        push(r, { subjectId: r.to_subject_id, subjectName: r.to_full_name, kind: 'work', level: fromSt === 'listed' ? 'medium' : 'info',
          text: `${def.inverse} ${r.from_name}${role}, who has a ${fromSt === 'listed' ? 'confirmed' : 'possible'} sanctions match.` });
      }
      if (ext && !out) {
        push(r, { subjectId: r.from_subject_id, subjectName: r.from_name, kind: 'work', level: 'medium',
          text: `${def.inverse} "${r.to_name}"${role}, who ${resembles(ext)}.` });
      }
    }
    if (def.personal && cfg.relAssociations) {
      const otherSt = r.to_subject_id ? toSt : ext ? 'potential' : 'clear';
      if (fromSt !== 'clear' && r.to_subject_id) {
        push(r, { subjectId: r.to_subject_id, subjectName: r.to_full_name, kind: 'association', level: 'info',
          text: `${short(def.label)} ${r.from_name}, who has a ${fromSt === 'listed' ? 'confirmed' : 'possible'} sanctions match. Consider enhanced due diligence.` });
      }
      if (otherSt !== 'clear') {
        push(r, { subjectId: r.from_subject_id, subjectName: r.from_name, kind: 'association', level: 'info',
          text: `${def.label} ${r.to_subject_id ? r.to_full_name : r.to_name}, who has a ${otherSt === 'listed' ? 'confirmed' : 'possible'} sanctions match.` });
      }
    }
    if (!def.control && !def.personal && !def.work && !def.ownership && ext) {
      push(r, { subjectId: r.from_subject_id, subjectName: r.from_name, kind: 'related_party', level: 'medium',
        text: `Related party "${r.to_name}" (${short(label)}) ${resembles(ext)}.` });
    }
    // an owner that is not in the system and resembles a listed party, where the ownership rule did not already flag it
    if (def.ownership && !def.control && ext && !out && !(owners.get(r.from_subject_id)?.agg && meets(owners.get(r.from_subject_id).agg.potentialPct))) {
      push(r, { subjectId: r.from_subject_id, subjectName: r.from_name, kind: 'ownership', level: 'medium',
        text: `Owner "${r.to_name}"${r.ownership_pct != null ? ` (${r.ownership_pct}%)` : ''} ${resembles(ext)}.` });
    }
    if (def.ownership && ext && out) {
      push(r, { subjectId: r.from_subject_id, subjectName: r.from_name, kind: 'ownership', level: 'medium',
        text: `This party is ${label} "${r.to_name}"${r.ownership_pct != null ? ` (${r.ownership_pct}%)` : ''}, which ${resembles(ext)}.` });
    }
  }
  // de-duplicate
  const seen = new Set();
  const unique = findings.filter((f) => { const k = `${f.subjectId}|${f.kind}|${f.text}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const order = { high: 0, medium: 1, info: 2 };
  unique.sort((a, b) => order[a.level] - order[b.level]);

  let created = 0;
  if (createAlerts) {
    store.tx(() => {
      for (const f of unique.filter((x) => x.level !== 'info')) {
        const key = sha256(`${f.subjectId}|${f.kind}|${f.text}`);
        const ex = store.get("SELECT id FROM alerts WHERE kind = 'relation' AND subject_id = ? AND entry_hash = ?", f.subjectId, key);
        if (ex) continue;
        const id = store.insert('alerts', {
          kind: 'relation', subject_id: f.subjectId, subject_name: f.subjectName, matched_name: f.kind, entry_hash: key, score: f.level === 'high' ? 100 : 75,
          explanation: JSON.stringify({ relation: f }), status: 'open', priority: f.level === 'high' ? 'high' : 'normal', created_at: nowIso(), updated_at: nowIso(),
        });
        store.insert('alert_events', { alert_id: id, ts: nowIso(), username: 'system', event: 'created', text: f.text });
        created++;
      }
      audit(store, user, 'relations.assessed', null, null, { findings: unique.length, alertsCreated: created });
    });
  }
  return { findings: unique, alertsCreated: created, assessedAt: nowIso(), relations: rels.length };
}

export function edgeLabel(r) {
  const period = r.until ? `${r.since ? `${r.since}–` : 'until '}${r.until}` : r.since ? `since ${r.since}` : '';
  return [`${relShort(r.rel_type)}${r.ownership_pct != null ? ` ${r.ownership_pct}%` : ''}`, r.role, period].filter(Boolean).join(' · ');
}

// Graph around one subject (two hops) for the relations view.
export function relationGraph(store, subjectId, depth = 2) {
  const nodes = new Map();
  const edges = [];
  const status = subjectStatuses(store);
  const addSubject = (id) => {
    if (nodes.has(`s${id}`)) return;
    const s = store.get('SELECT id, full_name, entity_type, group_id, last_result FROM subjects WHERE id = ?', id);
    if (!s) return;
    nodes.set(`s${id}`, { id: `s${id}`, label: s.full_name, type: s.entity_type, kind: 'subject', status: status.get(id) || 'clear', subjectId: id });
  };
  let frontier = [Number(subjectId)];
  addSubject(subjectId);
  const visited = new Set();
  for (let d = 0; d < depth; d++) {
    const next = [];
    for (const sid of frontier) {
      if (visited.has(sid)) continue;
      visited.add(sid);
      for (const r of store.all('SELECT * FROM relations WHERE from_subject_id = ? OR to_subject_id = ?', sid, sid)) {
        addSubject(r.from_subject_id);
        if (r.from_subject_id !== sid) next.push(r.from_subject_id);
        let source = `s${r.from_subject_id}`;
        let target;
        if (r.to_subject_id) { addSubject(r.to_subject_id); target = `s${r.to_subject_id}`; next.push(r.to_subject_id === sid ? r.from_subject_id : r.to_subject_id); }
        else {
          // a party that is not in the system: "<name> is <type> of <our party>" (in) or the other way round (out)
          const x = `x${r.id}`;
          nodes.set(x, { id: x, label: r.to_name, type: r.ext_type || 'unknown', kind: 'external', status: 'clear', country: r.ext_country || null });
          if (r.ext_dir === 'out') target = x;
          else { source = x; target = `s${r.from_subject_id}`; }
        }
        edges.push({ id: `r${r.id}`, source, target, label: edgeLabel(r), rel: r.rel_type, group: REL_TYPES[r.rel_type]?.group || 'other', ended: isEnded(r) ? 1 : 0, relId: r.id });
      }
    }
    frontier = next;
  }
  // list entries matched by subjects in the graph
  for (const n of [...nodes.values()].filter((x) => x.kind === 'subject')) {
    for (const a of store.all("SELECT id, source_id, entry_id, entry_ext_id, matched_name, score, status, decision FROM alerts WHERE subject_id = ? AND kind = 'name' AND (status != 'closed' OR decision = 'true_match')", n.subjectId)) {
      const lid = `l${a.source_id}:${a.entry_ext_id}`;
      if (!nodes.has(lid)) nodes.set(lid, { id: lid, label: `${a.matched_name}\n[${a.source_id}]`, kind: 'listed', status: a.decision === 'true_match' ? 'listed' : 'potential', entryId: a.entry_id });
      edges.push({ id: `a${a.id}`, source: n.id, target: lid, label: a.decision === 'true_match' ? 'confirmed match' : `possible match ${a.score}`, rel: 'match', alertId: a.id });
      // links recorded on the list entry itself (e.g. OFAC "Linked To")
      const e = store.get('SELECT data FROM list_entries WHERE id = ?', a.entry_id);
      for (const l of (parseJson(e?.data, {}).links || []).slice(0, 8)) {
        const xid = `k${a.source_id}:${l.name}`;
        if (!nodes.has(xid)) nodes.set(xid, { id: xid, label: l.name, kind: 'list_link', status: 'listed' });
        edges.push({ id: `${lid}->${xid}`, source: lid, target: xid, label: l.relation || 'linked to', rel: 'list_link' });
      }
    }
  }
  return { nodes: [...nodes.values()], edges };
}

export function listRelations(store, { limit = 500 } = {}) {
  return store.all(`SELECT r.*, a.full_name AS from_name, b.full_name AS to_subject_name FROM relations r
    JOIN subjects a ON a.id = r.from_subject_id LEFT JOIN subjects b ON b.id = r.to_subject_id ORDER BY r.id DESC LIMIT ?`, limit);
}

// Read a link type from free text such as "Managing director", "Associate consultant",
// "Shareholder 40 %" or "spouse". Order matters: the first pattern that fits wins.
const TYPE_WORDS = [
  ['ubo', /\b(ubo|beneficial)/],
  ['proprietor', /\b(sole\s*(trader|proprietor)|proprietor)/],
  ['parent', /\b(parent|holding compan)/],
  ['subcontractor', /\bsub-?contract/],
  ['contractor', /\b(consult|contractor|freelanc|expert|through)/],
  ['associate', /\b(close associate|business partner|friend)/],
  ['owner', /\b(owner|shareholder|share holder|founder|stake)/],
  ['partner', /\bpartner/],
  ['director', /\b(director|board|chair|trustee)/],
  ['signatory', /\bsignator/],
  ['controller', /\b(ceo|cfo|coo|manager|managing|head of|chief|executive|coordinator|president|secretary general)/],
  ['agent', /\b(agent|representative|attorney|proxy)/],
  ['family', /\b(spouse|wife|husband|son|daughter|father|mother|brother|sister|family|relative|cousin|uncle|aunt|child)/],
  ['employee', /\b(employ(ee|er|ed)|staff|officer|assistant|driver|accountant|engineer|worker)/],
  ['address', /\baddress/],
];
export function inferRelType(text) {
  const t = String(text || '').toLowerCase().trim();
  if (!t) return null;
  if (REL_TYPES[t]) return t;
  const byLabel = Object.entries(REL_TYPES).find(([, d]) => d.label.toLowerCase() === t || short(d.label).toLowerCase() === t);
  if (byLabel) return byLabel[0];
  return TYPE_WORDS.find(([, re]) => re.test(t))?.[0] || null;
}

// Import relations from rows: from_ref, rel_type, to_ref | to_name, ownership_pct, role, since, until, source
export function importRelations(store, user, rows, { groupId = null } = {}) {
  const findByRef = (ref) => store.get(`SELECT id FROM subjects WHERE ext_ref = ? ${groupId ? 'AND group_id = ?' : ''} AND status != 'erased' LIMIT 1`, ...(groupId ? [ref, groupId] : [ref]));
  const findByName = (name) => store.get("SELECT id FROM subjects WHERE full_name = ? COLLATE NOCASE AND status != 'erased' LIMIT 1", name);
  let added = 0;
  const errors = [];
  store.tx(() => {
    rows.forEach((r, i) => {
      try {
        const from = findByRef(r.from_ref) || findByName(r.from_ref);
        if (!from) throw new Error(`"${r.from_ref}" not found`);
        const to = r.to_ref ? findByRef(r.to_ref) || findByName(r.to_ref) : null;
        const relType = inferRelType(r.rel_type) || 'other';
        addRelation(store, user, { from_subject_id: from.id, to_subject_id: to?.id || null, to_name: to ? null : r.to_name || r.to_ref, rel_type: relType,
          ownership_pct: r.ownership_pct, role: r.role, since: r.since, until: r.until, source: r.source, origin: 'import' });
        added++;
      } catch (e) { errors.push({ row: i + 1, error: e.message }); }
    });
  });
  return { added, errors };
}
