// Team management: who does what (roles and time-limited delegations) and who works on
// which case (allocation with due dates). Used by managers and administrators.
import { nowIso } from './db.js';
import { audit } from './audit.js';
import { ROLES, MAX_DELEGATION_DAYS, can, loadUser, baseRolesOf, grantRefusal, activeDelegations } from './auth.js';
import { assignAlert } from './alerts.js';
import { assignNameCheck, reviewQueue } from './review.js';

const lc = (u) => String(u || '').toLowerCase();

// Parse work-item keys from the review queue: a12 = alert 12, n34 = name check (result) 34.
export function parseKey(key) {
  const m = /^([an])(\d+)$/.exec(String(key || ''));
  if (!m) throw new Error(`Unknown work item ${key}`);
  return { type: m[1] === 'a' ? 'alert' : 'namecheck', id: Number(m[2]) };
}

function currentAssignee(store, item) {
  return item.type === 'alert'
    ? store.get('SELECT assigned_to FROM alerts WHERE id = ?', item.id)?.assigned_to
    : store.get('SELECT assigned_to FROM run_results WHERE id = ?', item.id)?.assigned_to;
}

// Who may be given casework: active people who can propose or approve decisions.
export function caseworkers(store) {
  return store.all('SELECT username FROM users WHERE active = 1 ORDER BY display_name')
    .map((r) => loadUser(store, r.username))
    .filter((u) => can(u, 'alerts.propose') || can(u, 'alerts.approve'));
}

// Assign one or more work items. Managers and administrators may assign to anyone and set a
// due date; other officers may only take unassigned work themselves or release their own.
export function assignWork(store, actorRow, { keys, assignee = null, due = null }) {
  const actor = actorRow.username;
  const allocate = can(actorRow, 'work.allocate');
  if (!allocate && !can(actorRow, 'alerts.propose')) throw new Error('You cannot take on casework with your current roles.');
  const target = assignee ? loadUser(store, assignee) : null;
  if (assignee) {
    if (!target || !target.active) throw new Error('That person has no active access to this database.');
    if (!can(target, 'alerts.propose') && !can(target, 'alerts.approve')) throw new Error(`${target.display_name || target.username} has no casework role. Give them the screener or reviewer role first.`);
    if (!allocate && lc(assignee) !== lc(actor)) throw new Error('Only a manager can give work to someone else. You can take unassigned work yourself.');
  }
  if (due && !allocate) throw new Error('Only a manager can set due dates.');
  if (due && Number.isNaN(new Date(due).getTime())) throw new Error('The due date is not a valid date.');
  const dueIso = due ? new Date(`${String(due).slice(0, 10)}T17:00:00`).toISOString() : null;
  const done = [];
  for (const key of keys) {
    const item = parseKey(key);
    const cur = currentAssignee(store, item);
    if (!allocate && cur && lc(cur) !== lc(actor)) throw new Error('This case is assigned to someone else. Ask a manager to reassign it.');
    if (item.type === 'alert') assignAlert(store, actor, item.id, target?.username || null, { due: dueIso });
    else assignNameCheck(store, actor, item.id, target?.username || null, { due: dueIso });
    done.push(key);
  }
  return { assigned: done.length, assignee: target?.username || null };
}

// Count open work per person (alerts and unrecorded name checks).
function openLoad(store) {
  const load = new Map();
  for (const r of store.all("SELECT lower(assigned_to) u, COUNT(*) c FROM alerts WHERE status != 'closed' AND assigned_to IS NOT NULL GROUP BY lower(assigned_to)")) load.set(r.u, r.c);
  for (const r of store.all('SELECT lower(assigned_to) u, COUNT(*) c FROM run_results WHERE handled_at IS NULL AND assigned_to IS NOT NULL GROUP BY lower(assigned_to)')) load.set(r.u, (load.get(r.u) || 0) + r.c);
  return load;
}

// Share work items among chosen people so that each ends up with a similar number of open
// cases. Items of the same party go to the same person.
export function distributeWork(store, actorRow, { keys, assignees, due = null }) {
  if (!can(actorRow, 'work.allocate')) throw new Error('Only a manager can distribute work.');
  if (!keys?.length) throw new Error('Choose the cases to distribute.');
  if (!assignees?.length) throw new Error('Choose at least one person.');
  const people = assignees.map((u) => loadUser(store, u)).filter(Boolean);
  for (const p of people) {
    if (!p.active || (!can(p, 'alerts.propose') && !can(p, 'alerts.approve'))) throw new Error(`${p.display_name || p.username} cannot take casework.`);
  }
  const load = openLoad(store);
  const subjectOf = (key) => {
    const it = parseKey(key);
    return it.type === 'alert' ? store.get('SELECT subject_id FROM alerts WHERE id = ?', it.id)?.subject_id : null;
  };
  const bySubject = new Map();
  const plan = new Map(people.map((p) => [p.username, []]));
  for (const key of keys) {
    const sid = subjectOf(key);
    let who = sid != null ? bySubject.get(sid) : null;
    if (!who) {
      who = people.map((p) => p.username).sort((a, b) => (load.get(lc(a)) || 0) - (load.get(lc(b)) || 0))[0];
      if (sid != null) bySubject.set(sid, who);
    }
    plan.get(who).push(key);
    load.set(lc(who), (load.get(lc(who)) || 0) + 1);
  }
  const result = [];
  for (const [who, ks] of plan) {
    if (!ks.length) continue;
    assignWork(store, actorRow, { keys: ks, assignee: who, due });
    result.push({ username: who, count: ks.length });
  }
  audit(store, actorRow.username, 'work.distributed', null, null, { items: keys.length, people: result });
  return result;
}

// Change a person's permanent roles or access. Administrators use this for everyone;
// managers only for casework and oversight roles of other people.
export function setRoles(store, actorRow, { id, roles, active }) {
  const target = store.get('SELECT * FROM users WHERE id = ?', id);
  if (!target) throw new Error('User not found');
  roles = [...new Set((roles || []).filter((r) => ROLES[r]))];
  const before = baseRolesOf(target);
  const changed = [...roles.filter((r) => !before.includes(r)), ...before.filter((r) => !roles.includes(r))];
  const refusal = grantRefusal(actorRow, target, changed.length ? changed : roles);
  if (refusal && (changed.length || !!active !== !!target.active)) throw new Error(refusal);
  if (!can(actorRow, 'users.manage') && !!active !== !!target.active && before.some((r) => ['admin', 'manager', 'dpo'].includes(r))) {
    throw new Error('Only an administrator can grant or remove access for an administrator, manager or data protection officer.');
  }
  // never leave the database without an active administrator
  const removesAdmin = before.includes('admin') && target.active && (!roles.includes('admin') || !active);
  if (removesAdmin) {
    const others = store.all('SELECT roles FROM users WHERE active = 1 AND id != ?', id).filter((u) => baseRolesOf(u).includes('admin')).length;
    if (!others) throw new Error('This is the only administrator – make someone else an administrator first.');
  }
  store.tx(() => {
    store.update('users', id, { roles: roles.join(','), active: active ? 1 : 0 });
    audit(store, actorRow.username, 'user.roles_changed', 'user', id, { username: target.username, roles, before, active: !!active, by: can(actorRow, 'users.manage') ? 'administrator' : 'manager' });
  });
  return true;
}

// Delegate a role for a period, e.g. an acting reviewer while a colleague is on leave.
export function delegate(store, actorRow, { username, role, from = null, until, reason }) {
  const target = loadUser(store, username);
  if (!target || !target.active) throw new Error('Delegations can only be given to people with active access.');
  if (!ROLES[role]) throw new Error('Unknown role');
  const refusal = grantRefusal(actorRow, target, [role], { delegation: true });
  if (refusal) throw new Error(refusal);
  if (baseRolesOf(target).includes(role)) throw new Error(`${target.display_name || target.username} already holds this role permanently.`);
  if (String(reason || '').trim().length < 5) throw new Error('Give the reason for the delegation (for example: Bob on leave).');
  const start = from ? new Date(`${String(from).slice(0, 10)}T00:00:00`) : new Date();
  const end = new Date(`${String(until || '').slice(0, 10)}T23:59:59`);
  if (Number.isNaN(end.getTime()) || Number.isNaN(start.getTime())) throw new Error('Give valid start and end dates.');
  if (end <= start) throw new Error('The end date must be after the start date.');
  if ((end - start) / 86400000 > MAX_DELEGATION_DAYS + 1) throw new Error(`Delegations last at most ${MAX_DELEGATION_DAYS} days. For longer, change the person's roles.`);
  return store.tx(() => {
    const id = store.insert('delegations', {
      username: target.username, role, starts_at: start.toISOString(), ends_at: end.toISOString(), reason: String(reason).trim(),
      granted_by: actorRow.username, granted_at: nowIso(),
    });
    audit(store, actorRow.username, 'authority.delegated', 'delegation', id, { username: target.username, role, from: start.toISOString(), until: end.toISOString() });
    return id;
  });
}

export function revokeDelegation(store, actorRow, id) {
  const d = store.get('SELECT * FROM delegations WHERE id = ?', id);
  if (!d) throw new Error('Delegation not found');
  if (d.revoked_at) throw new Error('This delegation has already been withdrawn');
  const target = store.get('SELECT * FROM users WHERE username = ?', d.username);
  const refusal = grantRefusal(actorRow, target, [d.role], { delegation: true });
  if (refusal) throw new Error(refusal);
  store.tx(() => {
    store.run('UPDATE delegations SET revoked_at = ?, revoked_by = ? WHERE id = ?', nowIso(), actorRow.username, id);
    audit(store, actorRow.username, 'authority.delegation_withdrawn', 'delegation', id, { username: d.username, role: d.role });
  });
  return true;
}

// Current and upcoming delegations (not withdrawn, not yet ended).
export function listDelegations(store) {
  const now = nowIso();
  return store.all(`SELECT d.*, u.display_name FROM delegations d LEFT JOIN users u ON lower(u.username) = lower(d.username)
    WHERE d.revoked_at IS NULL AND d.ends_at > ? ORDER BY d.starts_at`, now)
    .map((d) => ({ ...d, current: d.starts_at <= now }));
}

// Everything a manager needs to see: people and their workload, what is unassigned,
// escalated or waiting for sign-off, access requests and delegations.
export function teamOverview(store, { me, slaDays = 5, canSignoff = false }) {
  const q = reviewQueue(store, { me, canApprove: false, canSignoff, slaDays });
  const now = Date.now();
  const since = new Date(now - 30 * 86400000).toISOString();
  const work = new Map();
  for (const it of q.items) {
    if (!it.assigned_to) continue;
    const k = lc(it.assigned_to);
    const w = work.get(k) || { open: 0, overdue: 0, dueSoon: 0 };
    w.open++;
    if (it.overdue) w.overdue++;
    else if (it.due_at && new Date(it.due_at).getTime() - now < 2 * 86400000) w.dueSoon++;
    work.set(k, w);
  }
  const done = new Map(store.all(`SELECT lower(username) u, SUM(CASE WHEN event = 'proposed' THEN 1 ELSE 0 END) proposed,
      SUM(CASE WHEN event IN ('approved','reviewed','signed_off') THEN 1 ELSE 0 END) approved
    FROM alert_events WHERE ts >= ? GROUP BY lower(username)`, since).map((r) => [r.u, r]));
  const people = store.all('SELECT username FROM users WHERE active = 1 ORDER BY display_name').map((r) => {
    const u = loadUser(store, r.username);
    const k = lc(u.username);
    return {
      id: u.id, username: u.username, display_name: u.display_name, email: u.email, base_roles: baseRolesOf(u), roles: u.roles.split(',').filter(Boolean),
      delegations: u.delegations.map((d) => ({ id: d.id, role: d.role, ends_at: d.ends_at, reason: d.reason })),
      casework: can(u, 'alerts.propose') || can(u, 'alerts.approve'), last_login_at: u.last_login_at,
      work: work.get(k) || { open: 0, overdue: 0, dueSoon: 0 },
      done30: { proposed: done.get(k)?.proposed || 0, approved: done.get(k)?.approved || 0 },
    };
  });
  const requests = store.all('SELECT id, username, display_name, email, access_requested_at FROM users WHERE active = 0 AND access_requested_at IS NOT NULL ORDER BY access_requested_at DESC');
  const unassigned = q.items.filter((x) => !x.assigned_to && x.stage !== 'signoff');
  const managers = people.filter((p) => can(loadUser(store, p.username), 'alerts.signoff') && !p.roles.includes('admin')).length;
  return {
    summary: { ...q.summary, people: people.length, caseworkers: people.filter((p) => p.casework).length, delegations: activeDelegations(store).length, requests: requests.length, managers },
    people, requests, delegations: listDelegations(store), unassigned,
    escalated: q.items.filter((x) => x.stage === 'escalated'),
    signoff: q.items.filter((x) => x.stage === 'signoff'),
    overdue: q.items.filter((x) => x.overdue && x.assigned_to),
    signoffRequired: !!store.getSetting('alerts.signoffTrueMatch', false),
  };
}
