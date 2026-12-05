// Version 1.4: leadership tier (administrator and manager), work allocation with due dates,
// escalation, management sign-off of confirmed matches, delegations and the v3 migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore, nowIso, SCHEMA_VERSION } from '../electron/core/db.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { loadDemo } from '../electron/core/demo.js';
import { runScreening, invalidateIndex } from '../electron/core/screening.js';
import { proposeDecision, approveDecision, rejectDecision, signoffDecision, refuseSignoff, escalateAlert, resolveEscalation, getAlert } from '../electron/core/alerts.js';
import { reviewQueue } from '../electron/core/review.js';
import { can, loadUser, grantRefusal, PERMISSIONS } from '../electron/core/auth.js';
import { assignWork, distributeWork, setRoles, delegate, revokeDelegation, teamOverview } from '../electron/core/team.js';
import { verifyAudit } from '../electron/core/audit.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vrd14-'));
const PEOPLE = [
  ['dom\\ada', 'Ada Admin', 'admin'],
  ['dom\\mia', 'Mia Manager', 'manager'],
  ['dom\\max', 'Max Manager', 'manager,reviewer'],
  ['dom\\sam', 'Sam Screener', 'screener'],
  ['dom\\sue', 'Sue Screener', 'screener'],
  ['dom\\rob', 'Rob Reviewer', 'reviewer'],
  ['dom\\val', 'Val Viewer', 'viewer'],
];

function setup() {
  const store = openStore(path.join(tmp(), 't.db'));
  seedSources(store);
  for (const [username, display_name, roles] of PEOPLE) store.insert('users', { username, display_name, roles, active: 1, created_at: nowIso() });
  loadDemo(store, 'dom\\ada');
  invalidateIndex();
  runScreening(store, { kind: 'batch', user: 'dom\\ada' });
  const u = (name) => loadUser(store, `dom\\${name}`);
  return { store, u };
}
const keysOf = (store, n = 100) => reviewQueue(store, { me: 'x' }).items.filter((x) => x.type === 'alert').slice(0, n).map((x) => x.key);

test('administrator holds every permission; manager allocates work and authority but does not decide cases', () => {
  const { store, u } = setup();
  for (const perm of Object.keys(PERMISSIONS)) assert.ok(can(u('ada'), perm), `admin lacks ${perm}`);
  const mia = u('mia');
  for (const perm of ['work.allocate', 'team.view', 'authority.grant', 'alerts.signoff', 'alerts.view', 'audit.view', 'reports.generate']) assert.ok(can(mia, perm), perm);
  for (const perm of ['alerts.propose', 'alerts.approve', 'settings.manage', 'users.manage', 'lists.manage', 'backup.run', 'gdpr.manage']) assert.ok(!can(mia, perm), perm);
  for (const perm of ['work.allocate', 'authority.grant', 'alerts.signoff', 'team.view']) assert.ok(!can(u('sam'), perm), perm);
  assert.ok(can(u('sam'), 'alerts.escalate'));
  store.close();
});

test('who may grant what', () => {
  const { store, u } = setup();
  const [ada, mia] = [u('ada'), u('mia')];
  assert.equal(grantRefusal(mia, u('sam'), ['reviewer']), null);
  assert.match(grantRefusal(mia, u('sam'), ['manager']), /Only an administrator/);
  assert.match(grantRefusal(mia, u('sam'), ['dpo']), /Only an administrator/);
  assert.match(grantRefusal(mia, mia, ['reviewer']), /your own roles/);
  assert.match(grantRefusal(mia, u('max'), ['screener']), /administrator, manager/);
  assert.match(grantRefusal(u('sam'), u('sue'), ['reviewer']), /Only a manager/);
  assert.equal(grantRefusal(ada, u('mia'), ['admin']), null);
  assert.match(grantRefusal(ada, u('mia'), ['admin'], { delegation: true }), /cannot be delegated/);
  store.close();
});

test('managers change casework roles and approve access requests; the last administrator stays', () => {
  const { store, u } = setup();
  const mia = u('mia');
  const sam = u('sam');
  setRoles(store, mia, { id: sam.id, roles: ['screener', 'reviewer'], active: 1 });
  assert.ok(can(u('sam'), 'alerts.approve'));
  assert.throws(() => setRoles(store, mia, { id: sam.id, roles: ['screener', 'manager'], active: 1 }), /Only an administrator can grant Manager/);
  assert.throws(() => setRoles(store, mia, { id: u('max').id, roles: ['manager'], active: 0 }), /administrator/);
  const reqId = store.insert('users', { username: 'dom\\new', display_name: 'New Colleague', roles: '', active: 0, access_requested_at: nowIso(), created_at: nowIso() });
  setRoles(store, mia, { id: reqId, roles: ['screener'], active: 1 });
  assert.ok(can(loadUser(store, 'dom\\new'), 'alerts.propose'));
  const ada = u('ada');
  assert.throws(() => setRoles(store, ada, { id: ada.id, roles: ['manager'], active: 1 }), /only administrator/);
  setRoles(store, ada, { id: mia.id, roles: ['admin', 'manager'], active: 1 });
  setRoles(store, ada, { id: ada.id, roles: ['screener'], active: 1 });
  assert.ok(!can(u('ada'), 'settings.manage'));
  store.close();
});

test('delegations add a role for a limited time and can be withdrawn', () => {
  const { store, u } = setup();
  const mia = u('mia');
  const until = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  assert.throws(() => delegate(store, mia, { username: 'dom\\sam', role: 'reviewer', until, reason: '' }), /reason/);
  assert.throws(() => delegate(store, mia, { username: 'dom\\sam', role: 'manager', until, reason: 'Mia on leave' }), /Only an administrator/);
  assert.throws(() => delegate(store, mia, { username: 'dom\\mia', role: 'reviewer', until, reason: 'Covering' }), /your own/);
  assert.throws(() => delegate(store, mia, { username: 'dom\\rob', role: 'reviewer', until, reason: 'Covering' }), /already holds/);
  const far = new Date(Date.now() + 200 * 86400000).toISOString().slice(0, 10);
  assert.throws(() => delegate(store, mia, { username: 'dom\\sam', role: 'reviewer', until: far, reason: 'Long cover' }), /at most 90 days/);
  const id = delegate(store, mia, { username: 'dom\\sam', role: 'reviewer', until, reason: 'Rob on leave' });
  const sam = u('sam');
  assert.ok(can(sam, 'alerts.approve'));
  assert.equal(sam.base_roles, 'screener');
  assert.equal(sam.delegations.length, 1);
  // an administrator may appoint an acting manager
  delegate(store, u('ada'), { username: 'dom\\rob', role: 'manager', until, reason: 'Mia travelling' });
  assert.ok(can(u('rob'), 'work.allocate'));
  // a future delegation is not yet in force; an ended one no longer is
  const from = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  delegate(store, mia, { username: 'dom\\sue', role: 'reviewer', from, until, reason: 'Planned cover' });
  assert.ok(!can(u('sue'), 'alerts.approve'));
  store.run("UPDATE delegations SET ends_at = '2020-01-01T00:00:00.000Z' WHERE username = 'dom\\rob'");
  assert.ok(!can(u('rob'), 'work.allocate'));
  revokeDelegation(store, mia, id);
  assert.ok(!can(u('sam'), 'alerts.approve'));
  assert.throws(() => revokeDelegation(store, mia, id), /already been withdrawn/);
  store.close();
});

test('allocating work: managers assign with due dates, officers take only free work', () => {
  const { store, u } = setup();
  const [k1, k2, k3] = keysOf(store, 3);
  assignWork(store, u('sam'), { keys: [k1], assignee: 'dom\\sam' });
  assert.throws(() => assignWork(store, u('sue'), { keys: [k1], assignee: 'dom\\sue' }), /assigned to someone else/);
  assert.throws(() => assignWork(store, u('sue'), { keys: [k2], assignee: 'dom\\sam' }), /Only a manager/);
  assert.throws(() => assignWork(store, u('sue'), { keys: [k2], assignee: 'dom\\sue', due: '2030-01-01' }), /due dates/);
  assert.throws(() => assignWork(store, u('mia'), { keys: [k2], assignee: 'dom\\val' }), /no casework role/);
  assignWork(store, u('mia'), { keys: [k1, k2], assignee: 'dom\\sue', due: '2020-01-02' });
  assignWork(store, u('sam'), { keys: [k3], assignee: 'dom\\sam' });
  assignWork(store, u('sam'), { keys: [k3], assignee: null });
  const q = reviewQueue(store, { me: 'dom\\sue', assigned: 'dom\\sue' });
  assert.equal(q.items.length, 2);
  assert.ok(q.items.every((x) => x.overdue && x.due_at));
  const a = getAlert(store, Number(k1.slice(1)));
  assert.equal(a.assigned_by, 'dom\\mia');
  assert.match(a.events.at(-1).text, /Assigned to sue by mia, due 2020-01-02/);
  store.close();
});

test('distributing work balances load and keeps a party with one person', () => {
  const { store, u } = setup();
  const all = reviewQueue(store, { me: 'x', assigned: 'none' }).items.filter((x) => x.type === 'alert');
  const r = distributeWork(store, u('mia'), { keys: all.map((x) => x.key), assignees: ['dom\\sam', 'dom\\sue'] });
  assert.equal(r.reduce((n, x) => n + x.count, 0), all.length);
  const counts = r.map((x) => x.count);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 3, `unbalanced: ${counts}`);
  const bySubject = new Map();
  for (const row of store.all("SELECT subject_id, assigned_to FROM alerts WHERE status != 'closed' AND subject_id IS NOT NULL")) {
    if (bySubject.has(row.subject_id)) assert.equal(bySubject.get(row.subject_id), row.assigned_to);
    bySubject.set(row.subject_id, row.assigned_to);
  }
  assert.throws(() => distributeWork(store, u('sam'), { keys: [all[0].key], assignees: ['dom\\sam'] }), /Only a manager/);
  store.close();
});

test('escalation to management and the answer with reassignment', () => {
  const { store, u } = setup();
  const [k] = keysOf(store, 1);
  const id = Number(k.slice(1));
  assert.throws(() => escalateAlert(store, 'dom\\sam', id, 'help'), /Explain/);
  escalateAlert(store, 'dom\\sam', id, 'The supplier is our main fuel contractor – stopping payment affects field work.');
  assert.throws(() => escalateAlert(store, 'dom\\sam', id, 'Once more with feeling please'), /already escalated/);
  let q = reviewQueue(store, { me: 'dom\\mia' });
  assert.equal(q.items.find((x) => x.key === k).stage, 'escalated');
  assert.equal(q.summary.escalated, 1);
  resolveEscalation(store, 'dom\\mia', id, 'Treat as any other case; I have informed the country director.', { assignee: 'dom\\sue', due: null });
  q = reviewQueue(store, { me: 'dom\\mia' });
  const it = q.items.find((x) => x.key === k);
  assert.equal(it.stage, 'first');
  assert.equal(it.assigned_to, 'dom\\sue');
  assert.ok(getAlert(store, id).events.some((e) => e.event === 'escalation_answered'));
  store.close();
});

test('management sign-off of confirmed matches needs a third person', () => {
  const { store, u } = setup();
  const [k1, k2] = keysOf(store, 2);
  const [a1, a2] = [k1, k2].map((k) => Number(k.slice(1)));
  // without the policy a reviewer closes a true match directly
  proposeDecision(store, 'dom\\sam', u('sam'), a1, 'true_match', 'Same registration number and address as the listed company.');
  assert.equal(approveDecision(store, 'dom\\rob', u('rob'), a1, 'Agreed').status, 'closed');
  // with the policy it waits for a manager
  store.setSetting('alerts.signoffTrueMatch', true);
  proposeDecision(store, 'dom\\sam', u('sam'), a2, 'true_match', 'Same registration number and address as the listed company.');
  assert.equal(approveDecision(store, 'dom\\max', u('max'), a2, 'Agreed').status, 'pending_signoff');
  assert.throws(() => proposeDecision(store, 'dom\\sue', u('sue'), a2, 'false_positive', 'Different company altogether here.'), /sign-off/);
  assert.throws(() => rejectDecision(store, 'dom\\rob', u('rob'), a2, 'no'), /no proposed decision/);
  let q = reviewQueue(store, { me: 'dom\\mia', canSignoff: true });
  assert.equal(q.items.find((x) => x.id === a2).stage, 'signoff');
  assert.equal(q.summary.signoffForMe, 1);
  assert.equal(reviewQueue(store, { me: 'dom\\max', canSignoff: true }).summary.signoffForMe, 0);
  assert.throws(() => signoffDecision(store, 'dom\\rob', u('rob'), a2, ''), /Only a manager/);
  assert.throws(() => signoffDecision(store, 'dom\\max', u('max'), a2, ''), /someone other/);
  const r = signoffDecision(store, 'dom\\mia', u('mia'), a2, 'Payments suspended; donor informed.');
  assert.equal(r.status, 'closed');
  const a = getAlert(store, a2);
  assert.equal(a.decision, 'true_match');
  assert.equal(a.reviewed_by, 'dom\\max');
  assert.equal(a.decided_by, 'dom\\mia');
  assert.ok(a.events.some((e) => e.event === 'signed_off'));
  // refusing sends it back to the start
  const [k3] = reviewQueue(store, { me: 'x' }).items.filter((x) => x.type === 'alert' && x.stage === 'first').map((x) => x.key);
  const a3 = Number(k3.slice(1));
  proposeDecision(store, 'dom\\sam', u('sam'), a3, 'true_match', 'Same registration number and address as the listed company.');
  approveDecision(store, 'dom\\rob', u('rob'), a3, '');
  refuseSignoff(store, 'dom\\mia', u('mia'), a3, 'Check the director list first.');
  assert.equal(getAlert(store, a3).status, 'open');
  assert.equal(getAlert(store, a3).reviewed_by, null);
  assert.ok(verifyAudit(store).ok);
  store.close();
});

test('team overview shows workload, requests, delegations and waiting decisions', () => {
  const { store, u } = setup();
  store.insert('users', { username: 'dom\\req', display_name: 'Requester', roles: '', active: 0, access_requested_at: nowIso(), created_at: nowIso() });
  const [k1, k2] = keysOf(store, 2);
  assignWork(store, u('mia'), { keys: [k1, k2], assignee: 'dom\\sam', due: '2020-01-01' });
  delegate(store, u('mia'), { username: 'dom\\sue', role: 'reviewer', until: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), reason: 'Rob away' });
  const t = teamOverview(store, { me: 'dom\\mia', slaDays: 5, canSignoff: true });
  const sam = t.people.find((p) => p.username === 'dom\\sam');
  assert.equal(sam.work.open, 2);
  assert.equal(sam.work.overdue, 2);
  assert.equal(t.requests.length, 1);
  assert.equal(t.delegations.length, 1);
  assert.ok(t.people.find((p) => p.username === 'dom\\sue').roles.includes('reviewer'));
  assert.ok(!t.people.find((p) => p.username === 'dom\\val').casework);
  assert.ok(t.unassigned.length > 0);
  store.close();
});

test('migration v3 adds allocation, escalation and sign-off columns and the delegations table', () => {
  const file = path.join(tmp(), 'm.db');
  let store = openStore(file);
  store.exec('DROP TABLE delegations');
  store.exec('DROP INDEX ix_alerts_assigned');
  for (const c of ['due_at', 'assigned_by', 'assigned_at', 'escalated_at', 'escalated_by', 'escalation_note', 'reviewed_by', 'reviewed_at', 'review_note']) store.exec(`ALTER TABLE alerts DROP COLUMN ${c}`);
  for (const c of ['assigned_to', 'assigned_by', 'assigned_at', 'due_at']) store.exec(`ALTER TABLE run_results DROP COLUMN ${c}`);
  store.setMeta('schema_version', '2');
  store.close();
  store = openStore(file);
  assert.equal(store.getMeta('schema_version'), String(SCHEMA_VERSION));
  assert.ok(SCHEMA_VERSION >= 3);
  const cols = store.all('PRAGMA table_info(alerts)').map((c) => c.name);
  for (const c of ['due_at', 'escalated_at', 'reviewed_by']) assert.ok(cols.includes(c));
  assert.ok(store.get("SELECT name FROM sqlite_master WHERE name = 'delegations'"));
  store.close();
});
