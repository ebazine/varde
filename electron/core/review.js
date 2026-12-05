// Review queue: every flagged hit that still needs a decision.
//   signoff   – a confirmed match approved by a reviewer waits for management sign-off
//   escalated – an officer has asked management for a decision or guidance
//   approval  – a decision has been proposed and waits for the second officer
//   first     – possible match not yet decided (open, or assigned and being worked on)
//   info      – marked "need more information"
//   namecheck – a manual name check found possible matches that nobody has recorded yet
import { nowIso, parseJson } from './db.js';
import { audit } from './audit.js';

const STAGE_SQL = `CASE
  WHEN a.status = 'pending_signoff' THEN 'signoff'
  WHEN a.escalated_at IS NOT NULL THEN 'escalated'
  WHEN a.status = 'pending_approval' THEN 'approval'
  WHEN (SELECT e.event FROM alert_events e WHERE e.alert_id = a.id AND e.event IN ('inconclusive','proposed','rejected','reopened','created') ORDER BY e.id DESC LIMIT 1) = 'inconclusive' THEN 'info'
  ELSE 'first' END`;

export function reviewQueue(store, { stage = 'all', groupId = null, sourceId = null, q = '', assigned = null, me = '', canApprove = false, canSignoff = false, highOnly = false, slaDays = 5, limit = 1000 } = {}) {
  const where = ["a.status != 'closed'"];
  const p = [];
  if (groupId) { where.push('s.group_id = ?'); p.push(groupId); }
  if (sourceId) { where.push('a.source_id = ?'); p.push(sourceId); }
  if (q) { where.push('(a.subject_name LIKE ? OR a.matched_name LIKE ?)'); p.push(`%${q}%`, `%${q}%`); }
  const who = assigned === 'me' ? me : assigned && assigned !== 'none' ? assigned : null;
  if (who) { where.push('lower(a.assigned_to) = lower(?)'); p.push(who); }
  if (assigned === 'none') where.push('a.assigned_to IS NULL');
  if (highOnly) where.push("a.priority = 'high'");
  const alerts = store.all(`SELECT a.id, a.kind, a.run_id, a.subject_id, a.subject_name, a.matched_name, a.source_id, a.entry_ext_id, a.score, a.status, a.priority,
      a.assigned_to, a.due_at, a.proposed_by, a.proposed_decision, a.reviewed_by, a.escalated_by, a.escalation_note, a.created_at, a.updated_at,
      ls.name AS source_name, s.group_id, g.name AS group_name, r.kind AS run_kind,
      ${STAGE_SQL} AS stage
    FROM alerts a LEFT JOIN subjects s ON s.id = a.subject_id LEFT JOIN groups g ON g.id = s.group_id
    LEFT JOIN list_sources ls ON ls.id = a.source_id LEFT JOIN runs r ON r.id = a.run_id
    WHERE ${where.join(' AND ')} ORDER BY a.id LIMIT ?`, ...p, limit);

  let checks = [];
  if (!groupId && !sourceId && !highOnly) {
    const cw = ["r.kind = 'adhoc'", "rr.result = 'potential'", 'rr.handled_at IS NULL'];
    const cp = [];
    if (q) { cw.push('rr.query LIKE ?'); cp.push(`%${q}%`); }
    if (who) { cw.push('lower(rr.assigned_to) = lower(?)'); cp.push(who); }
    if (assigned === 'none') cw.push('rr.assigned_to IS NULL');
    checks = store.all(`SELECT rr.id AS result_id, rr.run_id, rr.query, rr.best_score, rr.hit_count, rr.hits, rr.assigned_to, rr.due_at, r.started_at, r.started_by, r.params
      FROM run_results rr JOIN runs r ON r.id = rr.run_id WHERE ${cw.join(' AND ')} ORDER BY rr.id LIMIT ?`, ...cp, limit)
      .map((c) => {
        const query = parseJson(c.query, {});
        const th = parseJson(c.params, {}).threshold ?? 0;
        const hits = parseJson(c.hits, []).filter((h) => h.sc >= th);
        return {
          key: `n${c.result_id}`, type: 'namecheck', stage: 'namecheck', resultId: c.result_id, runId: c.run_id, name: query.name, query,
          what: hits.length ? `${hits[0].n}${hits.length > 1 ? ` and ${hits.length - 1} more` : ''}` : 'Possible match', score: c.best_score,
          created_at: c.started_at, by: c.started_by, hits, assigned_to: c.assigned_to, due_at: c.due_at,
        };
      });
  }
  const now = Date.now();
  const age = (t) => Math.floor((now - new Date(t).getTime()) / 86400000);
  const lc = (u) => String(u || '').toLowerCase();
  const iAm = lc(me);
  let items = [
    ...alerts.map((a) => ({
      key: `a${a.id}`, type: 'alert', id: a.id, stage: a.stage, kind: a.kind, name: a.subject_name, what: a.kind === 'relation' ? 'Relationship finding' : `${a.matched_name} – ${a.source_name || a.source_id}`,
      score: a.score, priority: a.priority, assigned_to: a.assigned_to, due_at: a.due_at, proposed_by: a.proposed_by, proposed_decision: a.proposed_decision,
      reviewed_by: a.reviewed_by, escalated_by: a.escalated_by, escalation_note: a.escalation_note, group: a.group_name,
      created_at: a.created_at, fromCheck: a.run_kind === 'adhoc',
      mine: (canApprove && a.stage === 'approval' && lc(a.proposed_by) !== iAm)
        || (canSignoff && a.stage === 'signoff' && lc(a.proposed_by) !== iAm && lc(a.reviewed_by) !== iAm),
    })),
    ...checks,
  ].map((x) => {
    const ageDays = age(x.created_at);
    const overdue = x.due_at ? new Date(x.due_at).getTime() < now : ageDays > slaDays;
    return { ...x, ageDays, overdue };
  });
  const summary = {
    signoff: items.filter((x) => x.stage === 'signoff').length,
    escalated: items.filter((x) => x.stage === 'escalated').length,
    first: items.filter((x) => x.stage === 'first').length,
    approval: items.filter((x) => x.stage === 'approval').length,
    approvalForMe: items.filter((x) => x.mine && x.stage === 'approval').length,
    signoffForMe: items.filter((x) => x.mine && x.stage === 'signoff').length,
    info: items.filter((x) => x.stage === 'info').length,
    namecheck: items.filter((x) => x.stage === 'namecheck').length,
    unassigned: items.filter((x) => !x.assigned_to && x.stage !== 'signoff').length,
    overdue: items.filter((x) => x.overdue).length,
    oldestDays: items.reduce((m, x) => Math.max(m, x.ageDays), 0),
    slaDays,
  };
  if (stage && stage !== 'all') items = items.filter((x) => (stage === 'mine' ? x.mine : x.stage === stage));
  const order = { signoff: 0, escalated: 1, approval: 2, first: 3, namecheck: 4, info: 5 };
  items.sort((a, b) => (order[a.stage] - order[b.stage]) || ((b.priority === 'high') - (a.priority === 'high')) || (b.ageDays - a.ageDays) || ((b.score || 0) - (a.score || 0)));
  return { items, summary };
}

export function reviewCounts(store) {
  const open = store.get("SELECT COUNT(*) c, SUM(CASE WHEN priority = 'high' THEN 1 ELSE 0 END) h FROM alerts WHERE status != 'closed'");
  const checks = store.get("SELECT COUNT(*) c FROM run_results rr JOIN runs r ON r.id = rr.run_id WHERE r.kind = 'adhoc' AND rr.result = 'potential' AND rr.handled_at IS NULL").c;
  return { alerts: open.c, high: open.h || 0, namechecks: checks, total: open.c + checks };
}

export function getNameCheck(store, resultId) {
  const rr = store.get(`SELECT rr.*, r.started_at, r.started_by, r.params, r.list_versions FROM run_results rr JOIN runs r ON r.id = rr.run_id
    WHERE rr.id = ? AND r.kind = 'adhoc'`, resultId);
  if (!rr) throw new Error('Name check not found');
  const params = parseJson(rr.params, {});
  return { ...rr, query: parseJson(rr.query, {}), hits: parseJson(rr.hits, []), params, threshold: params.threshold, list_versions: parseJson(rr.list_versions, {}) };
}

export function assignNameCheck(store, user, resultId, assignee, { due = null } = {}) {
  const rr = getNameCheck(store, resultId);
  if (rr.handled_at) throw new Error('This name check has already been processed');
  store.tx(() => {
    store.run('UPDATE run_results SET assigned_to = ?, assigned_by = ?, assigned_at = ?, due_at = ? WHERE id = ?',
      assignee || null, assignee ? user : null, assignee ? nowIso() : null, assignee ? due : null, resultId);
    audit(store, user, 'namecheck.assigned', 'run_result', resultId, { assignee: assignee || null, due: due || null });
  });
}

function markHandled(store, user, resultId, action, note) {
  store.run('UPDATE run_results SET handled_at = ?, handled_by = ?, handled_action = ?, handled_note = ? WHERE id = ? AND handled_at IS NULL', nowIso(), user, action, note, resultId);
}

// Close a name check without opening alerts (e.g. the party was never engaged).
export function closeNameCheck(store, user, resultId, note) {
  if (String(note || '').trim().length < 10) throw new Error('Explain in a sentence why no alert is needed – the note is kept for audit.');
  const rr = getNameCheck(store, resultId);
  if (rr.handled_at) throw new Error('This name check has already been processed');
  store.tx(() => {
    markHandled(store, user, resultId, 'closed', String(note).trim());
    audit(store, user, 'namecheck.closed', 'run_result', resultId, { run: rr.run_id, name: rr.query.name, hits: rr.hit_count });
  });
  return { closed: true };
}

// Turn the possible matches of a name check into alerts for the normal four-eyes decision.
// `hits` are current hits from a fresh comparison (with explanation).
export function raiseNameCheckAlerts(store, user, resultId, hits, threshold) {
  const rr = getNameCheck(store, resultId);
  if (rr.handled_at) throw new Error('This name check has already been processed');
  const stored = new Set(rr.hits.map((h) => `${h.s}|${h.e}`));
  const relevant = hits.filter((h) => h.score >= threshold && stored.has(`${h.sourceId}|${h.extId}`));
  return store.tx(() => {
    const ids = [];
    for (const h of relevant) {
      const id = store.insert('alerts', {
        kind: 'name', run_id: rr.run_id, subject_id: null, source_id: h.sourceId, entry_id: h.entryId, entry_ext_id: h.extId, entry_hash: h.entryHash,
        subject_hash: null, score: h.score, matched_name: h.matchedName, subject_name: rr.query.name,
        explanation: JSON.stringify({ ...h.explanation, query: rr.query }), status: 'open', priority: h.score >= 95 ? 'high' : 'normal', created_at: nowIso(), updated_at: nowIso(),
      });
      store.insert('alert_events', { alert_id: id, ts: nowIso(), username: user, event: 'created', text: `Raised from name check (run #${rr.run_id}) – score ${h.score} against ${h.sourceId} ${h.extId}` });
      ids.push(id);
    }
    markHandled(store, user, resultId, ids.length ? 'alerts' : 'no_longer_matching',
      ids.length ? `Alert${ids.length > 1 ? 's' : ''} ${ids.map((i) => `#${i}`).join(', ')}` : 'No entry matches above the threshold any more (the lists have changed since the check).');
    audit(store, user, 'namecheck.alerts_raised', 'run_result', resultId, { run: rr.run_id, alerts: ids });
    return { alerts: ids };
  });
}
