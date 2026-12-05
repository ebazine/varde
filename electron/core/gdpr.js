// Data protection (GDPR) functions: retention, erasure, access requests,
// records of processing. Erasure anonymises personal data while keeping the
// non-personal audit facts (that a screening took place, its outcome and who decided).
import { nowIso, parseJson } from './db.js';
import { audit } from './audit.js';
import { analyzeName, normalizeText } from './matching/normalize.js';
import { compareNames } from './matching/engine.js';
import { hydrateSubject } from './population.js';

export const LAWFUL_BASES = {
  legal_obligation: 'Art. 6(1)(c) – legal obligation (e.g. EU sanctions regulations, directly applicable)',
  public_task: 'Art. 6(1)(e) – task carried out in the public interest / exercise of official authority',
  contract: 'Art. 6(1)(b) – necessary for a contract with the data subject',
  legitimate_interest: 'Art. 6(1)(f) – legitimate interests (not available to public authorities for their tasks)',
  consent: 'Art. 6(1)(a) – consent (rarely appropriate for screening)',
};

export function retentionOverview(store) {
  const today = new Date().toISOString().slice(0, 10);
  const due = store.all(`SELECT s.id, s.full_name, s.ext_ref, s.entity_type, s.inactive_since, s.retention_until, g.name AS group_name, g.retention_months,
      (SELECT COUNT(*) FROM alerts a WHERE a.subject_id = s.id AND a.status != 'closed') AS open_alerts,
      (SELECT COUNT(*) FROM alerts a WHERE a.subject_id = s.id AND a.decision = 'true_match') AS true_matches
    FROM subjects s JOIN groups g ON g.id = s.group_id
    WHERE s.status = 'inactive' AND s.retention_until IS NOT NULL AND s.retention_until <= ? ORDER BY s.retention_until`, today);
  const upcoming = store.get(`SELECT COUNT(*) c FROM subjects WHERE status = 'inactive' AND retention_until > ? AND retention_until <= date(?, '+90 day')`, today, today).c;
  const adhocDays = store.getSetting('gdpr.adhocRetentionDays', 365);
  const adhocCutoff = new Date(Date.now() - adhocDays * 86400000).toISOString();
  const adhocDue = store.get("SELECT COUNT(*) c FROM run_results rr JOIN runs r ON r.id = rr.run_id WHERE r.kind = 'adhoc' AND rr.query IS NOT NULL AND r.started_at < ?", adhocCutoff).c;
  const resultYears = store.getSetting('gdpr.resultRetentionYears', 10);
  const resultCutoff = new Date(Date.now() - resultYears * 365 * 86400000).toISOString();
  const oldRuns = store.get("SELECT COUNT(*) c FROM runs WHERE started_at < ? AND kind != 'adhoc'", resultCutoff).c;
  const neverScreened = store.get("SELECT COUNT(*) c FROM subjects WHERE status = 'active' AND last_screened_at IS NULL").c;
  return { due, upcoming, adhocDue, adhocDays, oldRuns, resultYears, neverScreened };
}

// Anonymise subjects. Keeps ids, group, type and screening outcomes; removes identifying data.
export function eraseSubjects(store, user, ids, reason) {
  if (!String(reason || '').trim()) throw new Error('Record the reason for erasure (e.g. retention period expired, Art. 17 request).');
  return store.tx(() => {
    let n = 0;
    for (const id of ids) {
      const s = store.get('SELECT id, status FROM subjects WHERE id = ?', id);
      if (!s || s.status === 'erased') continue;
      const ph = `[erased #${id}]`;
      store.update('subjects', id, {
        ext_ref: null, full_name: ph, first_name: null, middle_name: null, last_name: null, aliases: '[]', dob: null, gender: null,
        nationality: null, country: null, id_numbers: '[]', registration_no: null, address: null, city: null, email: null, phone: null,
        role: null, notes: null, status: 'erased', erased_at: nowIso(), data_hash: null, updated_at: nowIso(), updated_by: user,
      });
      for (const a of store.all('SELECT id, explanation FROM alerts WHERE subject_id = ?', id)) {
        const ex = parseJson(a.explanation, {});
        if (ex.queryName) ex.queryName = ph;
        if (Array.isArray(ex.pairs)) ex.pairs = ex.pairs.map((p) => ({ ...p, a: '•••' }));
        if (Array.isArray(ex.unmatchedQuery)) ex.unmatchedQuery = ex.unmatchedQuery.map(() => '•••');
        if (ex.relation?.subjectName) ex.relation.subjectName = ph;
        store.run('UPDATE alerts SET subject_name = ?, explanation = ? WHERE id = ?', ph, JSON.stringify(ex), a.id);
        store.run('DELETE FROM attachments WHERE alert_id = ?', a.id);
        store.run("UPDATE alert_events SET text = '[removed on erasure]' WHERE alert_id = ? AND event IN ('comment','attachment')", a.id);
      }
      store.run('DELETE FROM relations WHERE (from_subject_id = ? OR to_subject_id = ?) AND to_name IS NOT NULL', id, id);
      store.run('UPDATE suppressions SET active = 0 WHERE subject_id = ?', id);
      n++;
    }
    audit(store, user, 'gdpr.erasure', 'subject', ids.length === 1 ? ids[0] : null, { count: n, reasonGiven: true });
    return { erased: n };
  });
}

export function purgeAdhoc(store, user) {
  const days = store.getSetting('gdpr.adhocRetentionDays', 365);
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  return store.tx(() => {
    const r = store.run("UPDATE run_results SET query = NULL, hits = NULL WHERE query IS NOT NULL AND run_id IN (SELECT id FROM runs WHERE kind = 'adhoc' AND started_at < ?)", cutoff);
    audit(store, user, 'gdpr.adhoc_purged', null, null, { rows: Number(r.changes), olderThanDays: days });
    return { purged: Number(r.changes) };
  });
}

export function purgeOldResults(store, user) {
  const years = store.getSetting('gdpr.resultRetentionYears', 10);
  const cutoff = new Date(Date.now() - years * 365 * 86400000).toISOString();
  return store.tx(() => {
    const r = store.run("UPDATE run_results SET hits = NULL WHERE run_id IN (SELECT id FROM runs WHERE started_at < ? AND kind != 'adhoc')", cutoff);
    audit(store, user, 'gdpr.results_purged', null, null, { rows: Number(r.changes), olderThanYears: years });
    return { purged: Number(r.changes) };
  });
}

// Find every record that may concern a data subject (for Art. 15 access / Art. 17 erasure).
export function findDataSubject(store, { name, dob, ref }) {
  const qa = analyzeName(name || '', 'person');
  const out = [];
  const rows = store.all("SELECT s.*, g.name AS group_name FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.status != 'erased'");
  for (const s of rows) {
    let score = 0;
    if (ref && s.ext_ref && String(s.ext_ref).toLowerCase() === String(ref).toLowerCase()) score = 100;
    else if (name) {
      score = compareNames(qa, analyzeName(s.full_name, s.entity_type)).score;
      for (const al of parseJson(s.aliases, [])) score = Math.max(score, compareNames(qa, analyzeName(al, s.entity_type)).score);
    }
    if (dob && s.dob && !String(s.dob).startsWith(String(dob).slice(0, 4))) score -= 20;
    if (score >= 80) out.push({ ...hydrateSubject(s), matchScore: Math.round(score) });
  }
  const adhoc = name ? store.all("SELECT rr.id, rr.query, r.started_at, r.started_by FROM run_results rr JOIN runs r ON r.id = rr.run_id WHERE r.kind = 'adhoc' AND rr.query IS NOT NULL")
    .map((x) => ({ ...x, query: parseJson(x.query, {}) }))
    .filter((x) => x.query?.name && normalizeText(x.query.name) && compareNames(qa, analyzeName(x.query.name, 'person')).score >= 85) : [];
  return { subjects: out.sort((a, b) => b.matchScore - a.matchScore), adhoc };
}

export function dataSubjectPackage(store, user, subjectIds) {
  const pkg = { generatedAt: nowIso(), generatedBy: user, controller: store.getSetting('gdpr.controller', ''), dpo: store.getSetting('gdpr.dpoContact', ''), records: [] };
  for (const id of subjectIds) {
    const s = hydrateSubject(store.get('SELECT s.*, g.name AS group_name, g.purpose, g.lawful_basis, g.retention_months FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.id = ?', id));
    if (!s) continue;
    const screenings = store.all('SELECT r.started_at, r.kind, rr.result, rr.best_score FROM run_results rr JOIN runs r ON r.id = rr.run_id WHERE rr.subject_id = ? ORDER BY r.started_at', id);
    const alerts = store.all('SELECT id, source_id, matched_name, score, status, decision, decided_at FROM alerts WHERE subject_id = ?', id);
    const relations = store.all('SELECT rel_type, ownership_pct, to_name, to_subject_id, from_subject_id FROM relations WHERE from_subject_id = ? OR to_subject_id = ?', id, id);
    const { data_hash, import_id, ...personal } = s;
    pkg.records.push({ personalData: personal, purpose: s.purpose, lawfulBasis: LAWFUL_BASES[s.lawful_basis] || s.lawful_basis, retentionMonths: s.retention_months, screenings, alerts, relations });
  }
  audit(store, user, 'gdpr.access_package', 'subject', subjectIds.length === 1 ? subjectIds[0] : null, { subjects: subjectIds.length });
  return pkg;
}

export function recordsOfProcessing(store) {
  const groups = store.all('SELECT g.*, (SELECT COUNT(*) FROM subjects s WHERE s.group_id = g.id AND s.status = \'active\') AS active_count FROM groups g ORDER BY g.name');
  const lists = store.all('SELECT name, issuer FROM list_sources WHERE enabled = 1');
  return {
    controller: store.getSetting('gdpr.controller', ''),
    dpo: store.getSetting('gdpr.dpoContact', ''),
    system: 'Varde',
    recipients: store.getSetting('gdpr.recipients', 'Internal only – screening team, reviewers, data protection officer, internal audit'),
    transfers: store.getSetting('gdpr.transfers', 'No transfer of personal data to third countries. Sanctions lists are downloaded; no personal data is sent out.'),
    security: store.getSetting('gdpr.security', 'Database on access-controlled network share; role-based access; tamper-evident audit trail; access logging; encrypted backups.'),
    adhocRetentionDays: store.getSetting('gdpr.adhocRetentionDays', 365),
    resultRetentionYears: store.getSetting('gdpr.resultRetentionYears', 10),
    groups: groups.map((g) => ({ ...g, lawful_basis_text: LAWFUL_BASES[g.lawful_basis] || g.lawful_basis || '— not recorded —' })),
    lists,
  };
}

export function listRequests(store) {
  return store.all('SELECT * FROM gdpr_requests ORDER BY CASE status WHEN \'open\' THEN 0 ELSE 1 END, received_at DESC');
}

export function saveRequest(store, user, r) {
  const row = {
    type: r.type, subject_ref: r.subject_ref || null, subject_ids: r.subject_ids ? JSON.stringify(r.subject_ids) : null, requester: r.requester || null,
    received_at: r.received_at || nowIso().slice(0, 10), due_at: r.due_at || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    status: r.status || 'open', handled_by: r.handled_by || user, closed_at: r.status === 'closed' ? nowIso() : null, notes: r.notes || null,
  };
  return store.tx(() => {
    if (r.id) { store.update('gdpr_requests', r.id, row); audit(store, user, 'gdpr.request_updated', 'gdpr_request', r.id, { status: row.status }); return r.id; }
    const id = store.insert('gdpr_requests', row);
    audit(store, user, 'gdpr.request_logged', 'gdpr_request', id, { type: row.type });
    return id;
  });
}
