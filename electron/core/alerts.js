// Alert (case) management with maker–checker (four-eyes) review.
//   open -> (propose decision) -> pending_approval -> (approve) -> closed
//                                                  -> (reject)  -> open
// When the organisation requires management sign-off of confirmed matches, an approved
// "true match" goes on to a manager:
//   pending_approval -> (approve) -> pending_signoff -> (sign off) -> closed
//                                                    -> (refuse)   -> open
// Any open alert can be escalated to management; a manager answers with guidance and,
// if needed, gives the case to someone else.
// Approved false positives create a suppression ("good guy") record so the same
// pair is not re-alerted until the subject data or the list entry changes.
import crypto from 'node:crypto';
import { nowIso, parseJson } from './db.js';
import { audit } from './audit.js';
import { can, rolesOf } from './auth.js';
import { getEntry } from './lists/versioning.js';
import { hydrateSubject } from './population.js';

export const DECISIONS = {
  false_positive: 'False positive – not the listed party',
  true_match: 'True match – confirmed listed party',
  inconclusive: 'Inconclusive – more information needed',
};

function event(store, alertId, user, ev, text = null) {
  store.insert('alert_events', { alert_id: alertId, ts: nowIso(), username: user, event: ev, text });
}

export function listAlerts(store, { status = 'active', q, sourceId, groupId, kind, minScore, assigned, limit = 200, offset = 0 } = {}) {
  const where = [];
  const p = [];
  if (status === 'active') where.push("a.status != 'closed'");
  else if (status && status !== 'all') { where.push('a.status = ?'); p.push(status); }
  if (q) { where.push('(a.subject_name LIKE ? OR a.matched_name LIKE ?)'); p.push(`%${q}%`, `%${q}%`); }
  if (sourceId) { where.push('a.source_id = ?'); p.push(sourceId); }
  if (groupId) { where.push('s.group_id = ?'); p.push(groupId); }
  if (kind) { where.push('a.kind = ?'); p.push(kind); }
  if (minScore) { where.push('a.score >= ?'); p.push(Number(minScore)); }
  if (assigned) { where.push('a.assigned_to = ?'); p.push(assigned); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = store.get(`SELECT COUNT(*) c FROM alerts a LEFT JOIN subjects s ON s.id = a.subject_id ${w}`, ...p).c;
  const rows = store.all(`SELECT a.id, a.kind, a.run_id, a.subject_id, a.source_id, a.entry_id, a.entry_ext_id, a.score, a.matched_name, a.subject_name,
      a.status, a.priority, a.assigned_to, a.due_at, a.escalated_at, a.proposed_decision, a.proposed_by, a.reviewed_by, a.decision, a.decided_by, a.decided_at, a.created_at, a.updated_at,
      s.group_id, g.name AS group_name, s.entity_type, ls.name AS source_name
    FROM alerts a LEFT JOIN subjects s ON s.id = a.subject_id LEFT JOIN groups g ON g.id = s.group_id LEFT JOIN list_sources ls ON ls.id = a.source_id
    ${w} ORDER BY CASE a.status WHEN 'pending_signoff' THEN 0 WHEN 'pending_approval' THEN 1 WHEN 'open' THEN 2 WHEN 'in_review' THEN 3 ELSE 4 END,
      CASE a.priority WHEN 'high' THEN 0 ELSE 1 END, a.score DESC, a.id DESC LIMIT ? OFFSET ?`, ...p, limit, offset);
  return { total, rows };
}

export function getAlert(store, id) {
  const a = store.get('SELECT a.*, ls.name AS source_name FROM alerts a LEFT JOIN list_sources ls ON ls.id = a.source_id WHERE a.id = ?', id);
  if (!a) return null;
  a.explanation = parseJson(a.explanation, {});
  a.subject = a.subject_id ? hydrateSubject(store.get('SELECT s.*, g.name AS group_name FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.id = ?', a.subject_id)) : null;
  a.entry = a.entry_id ? getEntry(store, a.entry_id) : null;
  if (a.entry) {
    const cur = store.get('SELECT id, content_hash FROM list_entries WHERE source_id = ? AND ext_id = ? AND valid_to IS NULL', a.source_id, a.entry_ext_id);
    a.entry_status = !cur ? 'removed_from_list' : cur.content_hash !== a.entry.content_hash ? 'changed_since_alert' : 'current';
  }
  a.events = store.all('SELECT * FROM alert_events WHERE alert_id = ? ORDER BY id', id);
  a.attachments = store.all('SELECT id, file_name, mime, size, sha256, added_by, added_at FROM attachments WHERE alert_id = ? ORDER BY id', id);
  a.related = a.subject_id ? store.all('SELECT id, source_id, matched_name, score, status, decision FROM alerts WHERE subject_id = ? AND id != ? ORDER BY id DESC LIMIT 20', a.subject_id, id) : [];
  return a;
}

const shortName = (u) => (u ? String(u).split('\\').pop() : '');
const day = (iso) => (iso ? String(iso).slice(0, 10) : '');

export function assignAlert(store, user, id, assignee, { due = null } = {}) {
  store.tx(() => {
    const a = store.get('SELECT id, status FROM alerts WHERE id = ?', id);
    if (!a) throw new Error('Alert not found');
    if (a.status === 'closed') throw new Error('This alert is closed');
    const self = assignee && String(assignee).toLowerCase() === String(user).toLowerCase();
    store.run(`UPDATE alerts SET assigned_to = ?, assigned_by = ?, assigned_at = ?, due_at = ?,
      status = CASE WHEN status = 'open' AND ? IS NOT NULL THEN 'in_review' ELSE status END, updated_at = ? WHERE id = ?`,
    assignee || null, assignee ? user : null, assignee ? nowIso() : null, assignee ? due : null, assignee || null, nowIso(), id);
    const text = !assignee ? 'Unassigned' : self ? `Taken by ${shortName(assignee)}${due ? `, due ${day(due)}` : ''}`
      : `Assigned to ${shortName(assignee)} by ${shortName(user)}${due ? `, due ${day(due)}` : ''}`;
    event(store, id, user, 'assigned', text);
    audit(store, user, 'alert.assigned', 'alert', id, { assignee: assignee || null, due: due || null });
  });
}

export function escalateAlert(store, user, id, note) {
  if (String(note || '').trim().length < 10) throw new Error('Explain in a sentence what management needs to decide or know.');
  return store.tx(() => {
    const a = store.get('SELECT id, status, escalated_at FROM alerts WHERE id = ?', id);
    if (!a) throw new Error('Alert not found');
    if (a.status === 'closed') throw new Error('This alert is closed – reopen it first');
    if (a.status === 'pending_signoff') throw new Error('This decision is already with management for sign-off');
    if (a.escalated_at) throw new Error('This alert is already escalated to management');
    store.update('alerts', id, { escalated_at: nowIso(), escalated_by: user, escalation_note: String(note).trim(), updated_at: nowIso() });
    event(store, id, user, 'escalated', String(note).trim());
    audit(store, user, 'alert.escalated', 'alert', id);
    return { escalated: true };
  });
}

// A manager answers an escalation with guidance and may hand the case to someone else.
export function resolveEscalation(store, user, id, note, { assignee, due = null } = {}) {
  if (String(note || '').trim().length < 10) throw new Error('Write the guidance or decision for the case file (at least a sentence).');
  return store.tx(() => {
    const a = store.get('SELECT id, escalated_at FROM alerts WHERE id = ?', id);
    if (!a) throw new Error('Alert not found');
    if (!a.escalated_at) throw new Error('This alert is not escalated');
    store.update('alerts', id, { escalated_at: null, escalated_by: null, escalation_note: null, updated_at: nowIso() });
    event(store, id, user, 'escalation_answered', String(note).trim());
    audit(store, user, 'alert.escalation_answered', 'alert', id);
    if (assignee !== undefined) assignAlert(store, user, id, assignee, { due });
    return { resolved: true };
  });
}

export function commentAlert(store, user, id, text) {
  if (!String(text || '').trim()) throw new Error('Write a comment first');
  store.tx(() => {
    event(store, id, user, 'comment', String(text).slice(0, 5000));
    store.run('UPDATE alerts SET updated_at = ? WHERE id = ?', nowIso(), id);
    audit(store, user, 'alert.commented', 'alert', id);
  });
}

export function attachToAlert(store, user, id, { fileName, data, mime }) {
  const buf = Buffer.from(data);
  if (buf.length > 25 * 1024 * 1024) throw new Error('Attachments are limited to 25 MB');
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  store.tx(() => {
    store.insert('attachments', { alert_id: id, file_name: fileName, mime: mime || null, size: buf.length, sha256: sha, data: buf, added_by: user, added_at: nowIso() });
    event(store, id, user, 'attachment', `${fileName} (${Math.round(buf.length / 1024)} kB, sha256 ${sha.slice(0, 12)}…)`);
    audit(store, user, 'alert.attachment_added', 'alert', id, { sha256: sha, size: buf.length });
  });
}

export function getAttachment(store, attId) {
  return store.get('SELECT * FROM attachments WHERE id = ?', attId);
}

export function proposeDecision(store, user, userRow, id, decision, reason) {
  if (!DECISIONS[decision]) throw new Error('Unknown decision');
  if (!String(reason || '').trim() || String(reason).trim().length < 10) throw new Error('Give a rationale of at least a sentence – reviewers and auditors rely on it.');
  const fourEyes = store.getSetting('alerts.fourEyes', true);
  return store.tx(() => {
    const a = store.get('SELECT * FROM alerts WHERE id = ?', id);
    if (!a) throw new Error('Alert not found');
    if (a.status === 'closed') throw new Error('This alert is already closed. Reopen it first.');
    if (a.status === 'pending_signoff') throw new Error('This decision is waiting for management sign-off and cannot be changed now.');
    if (decision === 'inconclusive') {
      store.update('alerts', id, { status: 'in_review', proposed_decision: null, proposed_reason: null, proposed_by: null, proposed_at: null, updated_at: nowIso() });
      event(store, id, user, 'inconclusive', reason);
      audit(store, user, 'alert.marked_inconclusive', 'alert', id);
      return { status: 'in_review' };
    }
    store.update('alerts', id, { status: 'pending_approval', proposed_decision: decision, proposed_reason: reason, proposed_by: user, proposed_at: nowIso(), updated_at: nowIso() });
    event(store, id, user, 'proposed', `${DECISIONS[decision]}. ${reason}`);
    audit(store, user, 'alert.decision_proposed', 'alert', id, { decision });
    if (!fourEyes) return approveDecision(store, user, userRow, id, 'Single-step approval (four-eyes switched off in settings)', true);
    return { status: 'pending_approval' };
  });
}

export const signoffRequired = (store) => !!store.getSetting('alerts.signoffTrueMatch', false);

export function approveDecision(store, user, userRow, id, note = '', bypass = false) {
  return store.tx(() => {
    const a = store.get('SELECT * FROM alerts WHERE id = ?', id);
    if (!a) throw new Error('Alert not found');
    if (a.status !== 'pending_approval') throw new Error('There is no proposed decision to approve');
    const fourEyes = store.getSetting('alerts.fourEyes', true);
    if (!bypass) {
      if (!can(userRow, 'alerts.approve')) throw new Error('Only a reviewer or administrator can approve decisions');
      if (fourEyes && a.proposed_by && a.proposed_by.toLowerCase() === user.toLowerCase()) {
        throw new Error('Four-eyes principle: the decision must be approved by someone other than the person who proposed it.');
      }
    }
    if (a.proposed_decision === 'true_match' && signoffRequired(store)) {
      store.update('alerts', id, { status: 'pending_signoff', reviewed_by: user, reviewed_at: nowIso(), review_note: note || null, updated_at: nowIso() });
      event(store, id, user, 'reviewed', `Approved by the reviewer – waiting for management sign-off${note ? `. ${note}` : ''}`);
      audit(store, user, 'alert.decision_reviewed', 'alert', id, { decision: a.proposed_decision, proposedBy: a.proposed_by });
      return { status: 'pending_signoff', decision: a.proposed_decision };
    }
    return closeWithDecision(store, a, user, note, 'approved');
  });
}

// Management sign-off of a confirmed match. With four-eyes on, the manager must be a third
// person: neither the proposer nor the reviewer.
export function signoffDecision(store, user, userRow, id, note = '') {
  return store.tx(() => {
    const a = store.get('SELECT * FROM alerts WHERE id = ?', id);
    if (!a) throw new Error('Alert not found');
    if (a.status !== 'pending_signoff') throw new Error('This alert is not waiting for management sign-off');
    if (!can(userRow, 'alerts.signoff')) throw new Error('Only a manager or administrator can sign off a confirmed match');
    const me = String(user).toLowerCase();
    if (store.getSetting('alerts.fourEyes', true) && [a.proposed_by, a.reviewed_by].some((u) => u && u.toLowerCase() === me)) {
      throw new Error('Sign-off must come from someone other than the officers who proposed and approved the decision.');
    }
    return closeWithDecision(store, a, user, note, 'signed_off');
  });
}

export function refuseSignoff(store, user, userRow, id, note) {
  if (!can(userRow, 'alerts.signoff')) throw new Error('Only a manager or administrator can refuse a sign-off');
  if (!String(note || '').trim()) throw new Error('Explain why the decision is not signed off');
  return store.tx(() => {
    const a = store.get('SELECT status FROM alerts WHERE id = ?', id);
    if (a?.status !== 'pending_signoff') throw new Error('This alert is not waiting for management sign-off');
    store.update('alerts', id, { status: 'open', proposed_decision: null, proposed_reason: null, proposed_by: null, proposed_at: null,
      reviewed_by: null, reviewed_at: null, review_note: null, updated_at: nowIso() });
    event(store, id, user, 'signoff_refused', note);
    audit(store, user, 'alert.signoff_refused', 'alert', id);
    return { status: 'open' };
  });
}

function closeWithDecision(store, a, user, note, ev) {
  const id = a.id;
  {
    store.update('alerts', id, { status: 'closed', decision: a.proposed_decision, decision_reason: a.proposed_reason, decided_by: user, decided_at: nowIso(),
      escalated_at: null, escalated_by: null, escalation_note: null, updated_at: nowIso() });
    event(store, id, user, ev, note || null);
    if (a.proposed_decision === 'false_positive' && a.kind === 'name' && a.subject_id) {
      const months = store.getSetting('alerts.suppressionMonths', 0);
      let expires = null;
      if (months > 0) { const d = new Date(); d.setMonth(d.getMonth() + months); expires = d.toISOString(); }
      store.insert('suppressions', {
        subject_id: a.subject_id, source_id: a.source_id, entry_ext_id: a.entry_ext_id, entry_hash: a.entry_hash, subject_hash: a.subject_hash || '',
        alert_id: id, created_by: a.proposed_by, approved_by: user, created_at: nowIso(), expires_at: expires, active: 1,
      });
    }
    if (a.subject_id) {
      const open = store.get("SELECT COUNT(*) c FROM alerts WHERE subject_id = ? AND status != 'closed'", a.subject_id).c;
      const confirmed = store.get("SELECT COUNT(*) c FROM alerts WHERE subject_id = ? AND decision = 'true_match' AND status = 'closed'", a.subject_id).c;
      store.run('UPDATE subjects SET last_result = ? WHERE id = ?', confirmed ? 'match' : open ? 'potential' : 'clear', a.subject_id);
    }
    audit(store, user, ev === 'signed_off' ? 'alert.decision_signed_off' : 'alert.decision_approved', 'alert', id,
      { decision: a.proposed_decision, proposedBy: a.proposed_by, reviewedBy: a.reviewed_by || undefined });
    return { status: 'closed', decision: a.proposed_decision };
  }
}

export function rejectDecision(store, user, userRow, id, note) {
  if (!can(userRow, 'alerts.approve')) throw new Error('Only a reviewer or administrator can reject proposed decisions');
  if (!String(note || '').trim()) throw new Error('Explain why the proposal is rejected');
  return store.tx(() => {
    const a = store.get('SELECT status FROM alerts WHERE id = ?', id);
    if (a?.status !== 'pending_approval') throw new Error('There is no proposed decision to reject');
    store.update('alerts', id, { status: 'open', proposed_decision: null, proposed_reason: null, proposed_by: null, proposed_at: null, updated_at: nowIso() });
    event(store, id, user, 'rejected', note);
    audit(store, user, 'alert.decision_rejected', 'alert', id);
    return { status: 'open' };
  });
}

export function reopenAlert(store, user, id, reason) {
  return store.tx(() => {
    store.update('alerts', id, { status: 'open', decision: null, decided_by: null, decided_at: null, proposed_decision: null, proposed_by: null, proposed_at: null,
      reviewed_by: null, reviewed_at: null, review_note: null, updated_at: nowIso() });
    store.run('UPDATE suppressions SET active = 0 WHERE alert_id = ?', id);
    const a = store.get('SELECT subject_id FROM alerts WHERE id = ?', id);
    if (a?.subject_id) store.run("UPDATE subjects SET last_result = 'potential' WHERE id = ?", a.subject_id);
    event(store, id, user, 'reopened', reason || null);
    audit(store, user, 'alert.reopened', 'alert', id);
  });
}

export function bulkPropose(store, user, userRow, ids, decision, reason) {
  const out = [];
  for (const id of ids) {
    try { out.push({ id, ...proposeDecision(store, user, userRow, id, decision, reason) }); } catch (e) { out.push({ id, error: e.message }); }
  }
  return out;
}

export function alertStats(store) {
  const byStatus = Object.fromEntries(store.all('SELECT status, COUNT(*) c FROM alerts GROUP BY status').map((r) => [r.status, r.c]));
  const byDecision = Object.fromEntries(store.all("SELECT decision, COUNT(*) c FROM alerts WHERE status = 'closed' GROUP BY decision").map((r) => [r.decision, r.c]));
  const ageDays = store.get("SELECT AVG(julianday('now') - julianday(created_at)) d FROM alerts WHERE status != 'closed'").d;
  const oldest = store.get("SELECT MIN(created_at) t FROM alerts WHERE status != 'closed'").t;
  return { byStatus, byDecision, avgOpenAgeDays: ageDays ? Math.round(ageDays * 10) / 10 : 0, oldestOpen: oldest };
}

export { rolesOf };
