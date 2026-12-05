// Linking parties to each other: a consultant to the firm they work through, a staff member to
// their employer, a vendor to its owners and directors. Used by the "Link company or person"
// dialog, by the party form and by imports that carry a company or person column.
import { audit } from './audit.js';
import { saveSubject, saveGroup } from './population.js';
import { addRelation, REL_TYPES, inferRelType } from './relations.js';
import { normalizeText, guessEntityType, normalizeId } from './matching/normalize.js';
import { toIso2 } from './util.js';

export const LINKED_GROUP_NAME = 'Linked companies and people';

const iso = (v) => String(v || '').split(/[;,]/).map((x) => toIso2(x.trim())).filter(Boolean).join(',') || null;

// The population for parties created because something links to them.
export function ensureLinkedGroup(store, user, like = null) {
  const ex = store.get('SELECT id FROM groups WHERE name = ?', LINKED_GROUP_NAME);
  if (ex) return ex.id;
  return saveGroup(store, user, {
    name: LINKED_GROUP_NAME, category: 'other',
    purpose: 'Screening of companies and people linked to screened parties – employers and consulting firms of consultants and staff, owners and directors of vendors and partners',
    lawful_basis: like?.lawful_basis || 'legal_obligation', retention_months: like?.retention_months ?? 36,
  });
}

// Link one party to another party (existing or new) or to a name that is not in the system.
// dir 'out': this party is <type> of the other ("consultant through"); 'in': the other is <type> of this party.
export function linkParty(store, user, { subjectId, rel_type, dir = 'out', other, ...details }) {
  const subject = store.get('SELECT id, group_id, full_name FROM subjects WHERE id = ?', subjectId);
  if (!subject) throw new Error('Party not found');
  if (!REL_TYPES[rel_type]) throw new Error('Choose how they are linked');
  const ownDetails = { ownership_pct: details.ownership_pct, role: details.role, since: details.since, until: details.until, source: details.source, notes: details.notes };
  return store.tx(() => {
    let otherId = null;
    let createdSubjectId = null;
    if (other?.mode === 'existing') {
      otherId = Number(other.id);
      if (!store.get("SELECT id FROM subjects WHERE id = ? AND status != 'erased'", otherId)) throw new Error('The other party was not found');
    } else if (other?.mode === 'new') {
      const p = other.party || {};
      let groupId = p.group_id;
      if (groupId === 'linked' || !groupId) groupId = groupId === 'linked' ? ensureLinkedGroup(store, user, store.get('SELECT * FROM groups WHERE id = ?', subject.group_id)) : subject.group_id;
      createdSubjectId = saveSubject(store, user, { ...p, group_id: groupId, notes: p.notes || `Added as linked party of ${subject.full_name}` });
      otherId = createdSubjectId;
    } else if (other?.mode !== 'name') throw new Error('Choose the other party');
    const base = { rel_type, ...ownDetails };
    const relationId = otherId
      ? addRelation(store, user, dir === 'in' ? { ...base, from_subject_id: otherId, to_subject_id: subject.id } : { ...base, from_subject_id: subject.id, to_subject_id: otherId })
      : addRelation(store, user, { ...base, from_subject_id: subject.id, to_name: other.name, ext_type: other.ext_type, ext_country: iso(other.ext_country), ext_dir: dir === 'in' ? 'in' : 'out' });
    return { relationId, createdSubjectId };
  });
}

// ---------------------------------------------------------------- imports
// A row can name a linked company or person (column "Company", "Employer", "Director", "Owner"…).
// The type of link comes from a "relation" column, else the name of the company column
// ("Director", "Owner"), else the row's role ("Associate consultant"), else the default chosen
// in the import wizard. Linked parties are matched to existing parties by registration number
// or by name (and country, when both have one); new ones are created once per import.

function partyIndex(store) {
  const byName = new Map();
  const byReg = new Map();
  for (const s of store.all("SELECT id, full_name, entity_type, country, registration_no FROM subjects WHERE status != 'erased'")) {
    const k = normalizeText(s.full_name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(s);
    if (s.registration_no) byReg.set(normalizeId(s.registration_no), s);
  }
  return { byName, byReg };
}

function findParty(idx, link) {
  if (link.registration_no) {
    const hit = idx.byReg.get(normalizeId(link.registration_no));
    if (hit) return hit;
  }
  const same = idx.byName.get(normalizeText(link.name)) || [];
  return same.find((s) => !link.country || !s.country || s.country.split(',').some((c) => link.country.split(',').includes(c))) || null;
}

// What each row's link will do, given the row and the import options.
export function planLink(rec, { mapping = {}, defaultType = 'contractor' } = {}) {
  const l = rec.link;
  if (!l?.name) return null;
  const relType = inferRelType(l.type_text) || inferRelType(mapping.link_name) || inferRelType(rec.role) || defaultType;
  const def = REL_TYPES[relType];
  let otherType = l.registration_no ? 'organisation' : guessEntityType(l.name);
  if (rec.entity_type === 'person' && !def.personal && !l.registration_no && otherType === 'person' && !/\s/.test(l.name.trim())) otherType = 'organisation';
  if (rec.entity_type === 'person' && ['employee', 'contractor', 'subcontractor', 'proprietor', 'parent'].includes(relType)) otherType = 'organisation';
  // a person row points at the company (out); otherwise the named party acts on the row (in)
  const dir = rec.entity_type === 'person' && otherType === 'organisation' ? 'out' : 'in';
  return { relType, dir, otherType, role: l.role || (dir === 'out' ? rec.role : null) || null };
}

// Add information lines to the quality check so the user sees every link before importing.
export function previewLinks(store, qc, opts = {}) {
  const idx = partyIndex(store);
  const created = new Set();
  let links = 0;
  for (const r of qc.rows) {
    const plan = planLink(r.record, opts);
    if (!plan || r.status === 'error') continue;
    links++;
    const l = r.record.link;
    const hit = findParty(idx, { ...l, country: l.country });
    const label = REL_TYPES[plan.relType].label.toLowerCase();
    const phrase = plan.dir === 'out' ? `${label} ${l.name}` : `${l.name} is ${label} this party`;
    const what = hit ? `existing party #${hit.id}` : created.has(normalizeText(l.name)) ? 'new party, added once' : `new ${plan.otherType}`;
    if (!hit) created.add(normalizeText(l.name));
    r.issues.push({ severity: 'info', code: hit ? 'link_existing' : 'link_new', message: `Link: ${phrase} (${what})`, field: 'link_name' });
  }
  qc.summary.links = links;
  qc.summary.linkedNew = created.size;
  return qc;
}

// Create the links after the rows themselves are saved (rows carry committedId).
export function commitLinks(store, user, qc, { linkGroupId = 'linked', importGroupId, ...opts } = {}) {
  const idx = partyIndex(store);
  const createdByName = new Map();
  let added = 0, createdParties = 0, skipped = 0;
  return store.tx(() => {
    let gid = linkGroupId;
    for (const r of qc.rows) {
      if (!r.committedId) continue;
      const plan = planLink(r.record, opts);
      if (!plan) continue;
      const l = r.record.link;
      let other = findParty(idx, l);
      if (!other) other = createdByName.get(normalizeText(l.name)) || null;
      if (!other) {
        if (gid === 'linked') gid = ensureLinkedGroup(store, user, store.get('SELECT * FROM groups WHERE id = ?', importGroupId));
        if (gid === 'same') gid = importGroupId;
        const id = saveSubject(store, user, {
          group_id: gid, full_name: l.name, entity_type: plan.otherType, country: l.country, registration_no: plan.otherType === 'organisation' ? l.registration_no : null,
          notes: `Added by import as linked party of ${r.record.full_name}`,
        });
        other = { id, full_name: l.name, country: l.country };
        createdByName.set(normalizeText(l.name), other);
        createdParties++;
      }
      if (other.id === r.committedId) { skipped++; continue; }
      const base = { rel_type: plan.relType, role: plan.role, since: l.since, until: l.until, ownership_pct: l.ownership_pct, source: `Import of ${opts.fileName || 'a file'}`, origin: 'import' };
      const ends = plan.dir === 'out' ? { from_subject_id: r.committedId, to_subject_id: other.id } : { from_subject_id: other.id, to_subject_id: r.committedId };
      try {
        addRelation(store, user, { ...base, ...ends });
        added++;
      } catch (e) {
        // a date that could not be read is left out rather than losing the link; a link already recorded is skipped
        if (/date/i.test(e.message)) {
          try { addRelation(store, user, { ...base, since: null, until: null, ...ends }); added++; } catch { skipped++; }
        } else skipped++;
      }
    }
    if (added || createdParties) audit(store, user, 'relations.imported', 'group', importGroupId, { added, createdParties, skipped });
    return { linksAdded: added, linkedPartiesCreated: createdParties, linksSkipped: skipped };
  });
}

export { iso as isoCountries };
