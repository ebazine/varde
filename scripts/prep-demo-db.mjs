// Prepares a demo database for screenshots / manual testing.
import fs from 'node:fs';
import path from 'node:path';
import { openStore } from '../electron/core/db.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { loadDemo } from '../electron/core/demo.js';
import { signIn, currentIdentity } from '../electron/core/auth.js';
import { runScreening } from '../electron/core/screening.js';
import { listAlerts, proposeDecision, approveDecision, escalateAlert } from '../electron/core/alerts.js';
import { assignWork, delegate } from '../electron/core/team.js';
import { loadUser } from '../electron/core/auth.js';
import { parseList } from '../electron/core/lists/parsers/index.js';
import { applyListVersion } from '../electron/core/lists/versioning.js';
import { saveSchedule } from '../electron/core/scheduler.js';
import { saveOwnEntry } from '../electron/core/lists/ownlist.js';

const dir = process.argv[2];
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'varde.db');
fs.rmSync(file, { force: true });
const store = openStore(file);
seedSources(store);
const me = signIn(store, currentIdentity());
store.setSetting('org.name', 'Inzira Civil Society Network');
store.insert('users', { username: 'kgl\\bob', display_name: 'Bob Reviewer', roles: 'reviewer', active: 1, created_at: '2026-01-01' });
store.insert('users', { username: 'kgl\\alice', display_name: 'Alice Mukeshimana', roles: '', active: 0, access_requested_at: '2026-11-30T09:12:00.000Z', created_at: '2026-11-30' });
for (const [u, n, r] of [['kgl\\grace', 'Grace Uwase', 'manager'], ['kgl\\eric', 'Eric Nshimiyimana', 'screener'], ['kgl\\diane', 'Diane Ingabire', 'screener']]) {
  store.insert('users', { username: u, display_name: n, roles: r, active: 1, created_at: '2026-01-01', last_login_at: new Date(Date.now() - 3600e3 * (u.length % 5 + 1)).toISOString() });
}
store.setSetting('alerts.signoffTrueMatch', true);
const fx = (f) => fs.readFileSync(path.join(import.meta.dirname, '..', 'test', 'fixtures', f));
for (const [id, parser, f] of [['un_sc', 'un', 'un.xml'], ['uk_fcdo', 'uk', 'uk.xml'], ['us_sdn', 'ofac', 'ofac.xml']]) {
  const parsed = await parseList(parser, fx(f));
  applyListVersion(store, id, parsed, { user: 'scheduler', origin: 'download', sha: id + '1', force: true, fileName: f });
}
const eu = await parseList('eu', fx('eu.xml'));
applyListVersion(store, 'eu_fsf', eu, { user: 'scheduler', origin: 'download', sha: 'eu1', force: true });
const eu2 = structuredClone(eu);
eu2.entries.push({ ...structuredClone(eu.entries[0]), extId: 'EU.9003.7', names: [{ full: 'Marat Ilyich SOKOLOV', kind: 'primary' }], dobs: ['1972-09-01'] });
eu2.entries[1].remarks = 'Updated remark';
applyListVersion(store, 'eu_fsf', eu2, { user: 'scheduler', origin: 'download', sha: 'eu2', force: true });
store.run("UPDATE list_sources SET last_error = 'Download failed: HTTP 403 Forbidden from apigwext.worldbank.org', last_checked_at = ? WHERE id = 'wb_debar'", new Date().toISOString());
loadDemo(store, me.username);
runScreening(store, { kind: 'batch', user: me.username, label: 'Initial screening' });
const al = listAlerts(store, {}).rows;
const bob = { username: 'kgl\\bob', active: 1, roles: 'reviewer' };
const find = (n) => al.find((a) => a.subject_name === n);
const a1 = find('Brightpath Construction Limited');
if (a1) { proposeDecision(store, 'kgl\\bob', bob, a1.id, 'false_positive', 'Different company: Ugandan registration 80020001234 differs and directors are unrelated.'); }
const a2 = find('Golden Horizon General Trading L.L.C.');
const eric = loadUser(store, 'kgl\\eric');
if (a2) { proposeDecision(store, 'kgl\\eric', eric, a2.id, 'true_match', 'Registration FZE-55821 identical to the listed entity; same free-zone address.'); approveDecision(store, 'kgl\\bob', bob, a2.id, 'Agree – stop payments and inform legal.'); }
// work allocation, an escalation and a delegation for the Team page
const grace = loadUser(store, 'kgl\\grace');
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const open = listAlerts(store, {}).rows.filter((a) => a.status !== 'closed' && a.status !== 'pending_signoff' && a.status !== 'pending_approval');
const byName = (n) => open.filter((a) => a.subject_name === n).map((a) => `a${a.id}`);
assignWork(store, grace, { keys: byName('Victor Kornilov'), assignee: 'kgl\\eric', due: day(3) });
assignWork(store, grace, { keys: byName('Lake View Minerals S.A.R.L.'), assignee: 'kgl\\diane', due: day(-2) });
const ab = open.find((a) => a.subject_name === 'Abdulrahman Almansoori');
if (ab) { assignWork(store, grace, { keys: [`a${ab.id}`], assignee: 'kgl\\eric', due: day(5) }); escalateAlert(store, 'kgl\\eric', ab.id, 'He sits on the board of our main implementing partner in the east. Can we keep paying the partner while we verify the date of birth?'); }
delegate(store, grace, { username: 'kgl\\diane', role: 'reviewer', until: day(12), reason: 'Acting reviewer while Bob is on leave' });
store.run("INSERT INTO list_sources (id, name, issuer, kind, region, parser, enabled, auto_update, builtin, description, created_at) VALUES ('own_exclusion', 'Exclusion list', 'Inzira Civil Society Network', 'internal', 'Own', 'custom', 1, 0, 0, 'Suppliers and individuals excluded after board decisions. Fictional demo entries.', '2026-11-01')");
for (const f of [
  { entityType: 'organisation', name: 'Umucyo Logistics Ltd', otherNames: [{ full: 'Umucyo Transport', kind: 'alias' }], countries: ['RW'], ids: [{ type: 'Registration number', number: '108877665' }], program: 'Excluded – falsified invoices (fictional)', listedOn: '2026-03-12', validUntil: '2029-03-11', basis: 'Board decision 2026-03-12 (demo)' },
  { entityType: 'person', name: 'Patrick Example Mugabo', dobs: ['1981-07-19'], nationalities: ['RW'], program: 'Excluded – undeclared conflict of interest (fictional)', listedOn: '2026-06-01', basis: 'Board decision 2026-06-01 (demo)' },
  { entityType: 'organisation', name: 'Lakeside Builders SARL', countries: ['CD'], program: 'Debarred – fraudulent practice (AfDB, fictional)', listedOn: '2022-01-10', validUntil: '2025-01-09', basis: 'Copied from AfDB debarment list (demo)' },
]) saveOwnEntry(store, me.username, 'own_exclusion', f, { isNew: true });
saveSchedule(store, me.username, { name: 'Monthly screening of all parties', frequency: 'monthly', day_of_month: 1, hour: 7, group_ids: [] });
console.log('prepared', file, 'alerts', al.length);
store.close();
