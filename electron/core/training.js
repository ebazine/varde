// Training workspace: a separate, local database with fictional data, an answer key for the
// planted possible matches, and a set of exercises whose progress is read from the data.
// ALL NAMES ARE FICTIONAL. Nothing here touches the live database.
import { nowIso } from './db.js';
import { audit } from './audit.js';
import { signIn } from './auth.js';
import { seedSources } from './lists/registry.js';
import { loadDemo } from './demo.js';
import { buildEntry } from './lists/parsers/common.js';
import { applyListVersion } from './lists/versioning.js';
import { saveSubject } from './population.js';
import { saveOwnEntry } from './lists/ownlist.js';

export const SECOND_OFFICER = { username: 'training\\second.officer', display: 'Second officer (training)', machine: 'training' };

// Extra fictional entries and parties that make the exercises less obvious.
const EXTRA_ENTRIES = [
  { extId: 'D-007', entityType: 'person', names: [{ full: 'Ahmed Hassan MOHAMED', kind: 'primary' }], dobs: ['1958-07-07'], nationalities: ['SD'], programs: ['DEMO-SDN'], remarks: 'Fictional demo entry. Financier of an armed group (fictional).' },
];
const EXTRA_SUBJECTS = [
  { g: 'Vendors & suppliers', ext_ref: 'V-1009', full_name: 'Atlas Petroleum Rwanda Ltd', entity_type: 'organisation', country: 'RW', city: 'Kigali', registration_no: '100245781', role: 'Fuel station used for embassy vehicles since 2015 – owned by two Rwandan citizens' },
  { g: 'Consultants', ext_ref: 'C-206', full_name: 'Ahmed Hassan Mohamed', entity_type: 'person', nationality: 'SO', role: 'Translator (Somali–English), date of birth not yet collected' },
];

// Answer key: "<party reference>|<list entry>"
export const ANSWERS = {
  'V-1001|D-101': { expected: 'true_match', accept: ['true_match'], why: 'The registration number FZE-55821 is identical and both are in the UAE. The listed entry even records your vendor\'s exact name as an alias.' },
  'V-1002|D-102': { expected: 'true_match', accept: ['true_match', 'inconclusive'], why: 'Same name written apart (Lake View / Lakeview), same country and nothing that tells them apart. Asking for the registration certificate is fine – but stop payments while you wait.' },
  'V-1006|D-106': { expected: 'true_match', accept: ['true_match', 'inconclusive'], why: 'Same firm name written as one word, same country (Uganda). Debarment applies to the firm, so the contract cannot continue.' },
  'C-201|D-001': { expected: 'true_match', accept: ['true_match'], why: 'Identical date of birth (14 March 1961), same nationality, and "Victor Kornilov" is a listed alias.' },
  'C-202|D-002': { expected: 'true_match', accept: ['true_match', 'inconclusive'], why: 'The same name in another transliteration, same birth year and nationality. The list gives only the year, so asking for a passport copy is reasonable – but treat him as listed until it shows otherwise.' },
  'P-03|D-003': { expected: 'true_match', accept: ['true_match'], why: 'Name, nationality and birth year (within the listed range 1968–1970) all agree. As a board member he may also control the partner organisation – see the relationship exercise.' },
  'V-1009|D-107': { expected: 'false_positive', accept: ['false_positive'], why: 'Only the brand words "Atlas Petroleum" agree. Your vendor is a Rwandan fuel station company with its own RDB registration and Rwandan owners; the listed holding company is registered in Iran and the UAE.' },
  'C-206|D-007': { expected: 'inconclusive', accept: ['inconclusive'], why: 'The name is identical but very common, and your record has no date of birth. You cannot close it as a false positive without evidence – ask for a passport copy (the listed person was born in 1958).' },
};

export const DECISION_LABEL = { true_match: 'True match', false_positive: 'False positive', inconclusive: 'Need more information' };

export function seedTraining(store, identity) {
  seedSources(store);
  store.tx(() => {
    store.run('UPDATE list_sources SET enabled = 0 WHERE builtin = 1');
    store.setSetting('org.name', 'Example Organisation');
    store.setSetting('lists.autoUpdate', false);
    store.setSetting('scheduler.enabled', false);
    store.setMeta('training', '1');
  });
  const me = signIn(store, identity);
  store.tx(() => {
    if (!store.get('SELECT id FROM users WHERE username = ?', SECOND_OFFICER.username)) {
      store.insert('users', { username: SECOND_OFFICER.username, display_name: SECOND_OFFICER.display, roles: 'reviewer,screener', active: 1, created_at: nowIso() });
    }
  });
  loadDemo(store, me.username);
  // extra entries go into the demo list as a second version
  const cur = store.all("SELECT data FROM list_entries WHERE source_id = 'demo' AND valid_to IS NULL").map((r) => JSON.parse(r.data));
  const extra = EXTRA_ENTRIES.map((e) => buildEntry({ ...e }));
  applyListVersion(store, 'demo', { entries: [...cur, ...extra], publishedAt: nowIso().slice(0, 10), format: 'Demo' }, { user: me.username, origin: 'demo', force: true });
  for (const s of EXTRA_SUBJECTS) {
    const g = store.get('SELECT id FROM groups WHERE name = ?', s.g);
    if (g && !store.get('SELECT id FROM subjects WHERE ext_ref = ?', s.ext_ref)) saveSubject(store, me.username, { ...s, group_id: g.id });
  }
  // an own list to practise on
  store.run(`INSERT INTO list_sources (id, name, issuer, kind, region, parser, enabled, auto_update, builtin, description, created_at)
    VALUES ('own_training', 'Exclusion list (training)', 'Training workspace', 'internal', 'Own', 'custom', 1, 0, 0, 'Suppliers excluded after decisions in the training workspace. Fictional.', ?)`, nowIso());
  saveOwnEntry(store, 'training', 'own_training', { entityType: 'organisation', name: 'Umucyo Logistics Ltd', countries: ['RW'], program: 'Excluded – falsified invoices (fictional)', listedOn: '2026-03-12', validUntil: '2029-03-11', basis: 'Decision 2026-03-12 (training)' }, { isNew: true });
  audit(store, me.username, 'training.created', null, null, {});
  return me;
}

function keyFor(store, alert) {
  if (!alert.subject_id || alert.kind !== 'name') return null;
  const s = store.get('SELECT ext_ref FROM subjects WHERE id = ?', alert.subject_id);
  return s ? `${s.ext_ref}|${alert.entry_ext_id}` : null;
}

// Feedback once a decision has been proposed or made.
export function alertFeedback(store, alert) {
  const k = keyFor(store, alert);
  const ans = k && ANSWERS[k];
  if (!ans) return null;
  const decided = alert.decision || alert.proposed_decision || (alert.status === 'in_review' && store.get("SELECT 1 x FROM alert_events WHERE alert_id = ? AND event = 'inconclusive'", alert.id) ? 'inconclusive' : null);
  if (!decided) return { pending: true };
  return { yours: decided, expected: ans.expected, correct: ans.accept.includes(decided), why: ans.why, labels: DECISION_LABEL };
}

export function trainingProgress(store, me) {
  const c = (sql, ...p) => store.get(sql, ...p)?.c || 0;
  const alerts = store.all("SELECT a.*, s.ext_ref FROM alerts a JOIN subjects s ON s.id = a.subject_id WHERE a.kind = 'name'");
  const keyed = alerts.map((a) => ({ a, k: `${a.ext_ref}|${a.entry_ext_id}` })).filter((x) => ANSWERS[x.k]);
  const decisions = keyed.map(({ a, k }) => {
    const fb = alertFeedback(store, a);
    return { alertId: a.id, party: a.subject_name, listed: a.matched_name, score: a.score, status: a.status, ...(fb && !fb.pending ? fb : { yours: null }), expected: fb && !fb.pending ? ANSWERS[k].expected : null };
  });
  decisions.sort((a, b) => (!!b.yours - !!a.yours) || (a.alertId - b.alertId));
  const decided = decisions.filter((d) => d.yours);
  const kivu = store.get("SELECT id FROM subjects WHERE ext_ref = 'V-1005'");
  const steps = [
    { id: 'screen', title: 'Screen all parties', text: 'Open Screening runs and start a screening of all populations. Possible matches appear in the review queue.', page: 'screening',
      done: c("SELECT COUNT(*) c FROM runs WHERE kind = 'batch' AND status = 'completed'") > 0 },
    { id: 'decide', title: 'Decide every possible match', text: 'Work through the review queue. Compare dates of birth, nationalities and identifiers, then propose True match, False positive or Need more information with a rationale.', page: 'review',
      done: keyed.length > 0 && decided.length === keyed.length, detail: keyed.length ? `${decided.length} of ${keyed.length} decided` : null },
    { id: 'approve', title: 'Approve as the second officer', text: 'Four-eyes: switch "Acting as" to the second officer in the training bar, open Awaiting approval in the review queue and approve or reject a proposal.', page: 'review',
      done: c('SELECT COUNT(*) c FROM alerts WHERE status = \'closed\' AND lower(decided_by) = lower(?)', SECOND_OFFICER.username) > 0 },
    { id: 'relations', title: 'Find the company owned by listed persons', text: 'Once Victor Kornilov and Abdulrahman Almansoori are confirmed, open Relations, assess relations and create alerts. Which vendor is 55 % owned by listed persons?', page: 'relations',
      done: kivu ? c("SELECT COUNT(*) c FROM alerts WHERE kind = 'relation' AND subject_id = ?", kivu.id) > 0 : false },
    { id: 'namecheck', title: 'Check a name and record the outcome', text: 'Use Check a name for "Golden Horizon Trading". The check appears in the review queue under Name checks – raise it as an alert or close it with a reason.', page: 'check',
      done: c("SELECT COUNT(*) c FROM run_results WHERE handled_at IS NOT NULL") > 0 },
    { id: 'certificate', title: 'Issue a screening certificate', text: 'Open a party under Screened parties and create its certificate. Training reports carry a TRAINING watermark.', page: 'populations',
      done: c("SELECT COUNT(*) c FROM reports WHERE type = 'certificate' AND sha256 IS NOT NULL") > 0 },
    { id: 'ownlist', title: 'Add a party to your own exclusion list', text: 'Under Sanctions lists, open "Exclusion list (training)" and add an entry. Every party is screened against it straight away.', page: 'lists',
      done: c("SELECT COUNT(*) c FROM list_versions WHERE source_id LIKE 'own_%' AND fetched_by != 'training' AND origin IN ('manual','import')") > 0 },
    { id: 'matching', title: 'Test a change to the matching settings', text: 'In Settings → Matching, unlock the advanced settings, change a value and press "Test changes" to see what would be missed. You do not need to save.', page: 'settings',
      done: c("SELECT COUNT(*) c FROM audit_log WHERE action = 'matching.tested'") > 0 },
  ];
  return {
    steps, done: steps.filter((s) => s.done).length, total: steps.length,
    decisions, score: { decided: decided.length, correct: decided.filter((d) => d.correct).length, total: keyed.length },
    second: SECOND_OFFICER,
  };
}
