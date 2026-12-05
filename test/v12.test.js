// Version 1.2: matching profile, test bench, relationship rules, review queue,
// name-check processing, training workspace, branding and the v2 migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore, SCHEMA_VERSION } from '../electron/core/db.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { loadDemo } from '../electron/core/demo.js';
import { runScreening, quickCheck, invalidateIndex, compareProfiles, getRun } from '../electron/core/screening.js';
import { listAlerts, proposeDecision, approveDecision, getAlert } from '../electron/core/alerts.js';
import { assessRelations } from '../electron/core/relations.js';
import { resolveProfile, assessRisk, getProfile, overridesOf, profileSummary, DEFAULTS, PARAMS } from '../electron/core/matching/profile.js';
import { runBenchmark } from '../electron/core/matching/benchmark.js';
import { explainPair } from '../electron/core/matching/engine.js';
import { reviewQueue, reviewCounts, closeNameCheck, raiseNameCheckAlerts, getNameCheck } from '../electron/core/review.js';
import { seedTraining, trainingProgress, alertFeedback, ANSWERS, SECOND_OFFICER } from '../electron/core/training.js';
import { saveBranding, getBranding, imageToDataUrl, contrastOnWhite } from '../electron/core/branding.js';
import { certificateReport, sampleReport } from '../electron/core/reports.js';
import { verifyAudit } from '../electron/core/audit.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ss12-'));
const admin = { username: 'dom\\alice', active: 1, roles: 'admin,screener,reviewer' };
const reviewer = { username: 'dom\\bob', active: 1, roles: 'reviewer' };

test('recommended profile: every parameter has a default inside its range and a risk direction', () => {
  for (const p of PARAMS) {
    if (p.type === 'number') {
      assert.ok(p.def >= p.min && p.def <= p.max, `${p.key} default outside range`);
      assert.ok('up' in p && 'down' in p, `${p.key} needs risk directions`);
    }
    if (p.type === 'bool') assert.equal(p.def, true, `${p.key}: toggles are on by default`);
  }
  const d = resolveProfile({});
  assert.equal(d.custom, false);
  assert.equal(d.threshold, 82);
  assert.deepEqual(assessRisk(d), []);
  // values are clamped, unknown keys ignored, and one string metric always stays on
  const c = resolveProfile({ threshold: 150, tokenMin: 0.1, nonsense: 5, jaroWinkler: false, levenshtein: false });
  assert.equal(c.threshold, 99);
  assert.equal(c.tokenMin, 0.5);
  assert.equal(c.levenshtein, true);
  assert.ok(c.custom);
  assert.deepEqual(Object.keys(overridesOf(resolveProfile({ phonetic: false }, 85))), ['phonetic']);
});

test('risk warnings point the right way', () => {
  const r = (o, th) => Object.fromEntries(assessRisk(resolveProfile(o, th)).map((x) => [x.key, x.risk]));
  assert.equal(r({}, 90).threshold, 'miss');
  assert.equal(r({}, 70).threshold, 'noise');
  assert.equal(r({ phonetic: false }).phonetic, 'miss');
  assert.equal(r({ affixGuard: false }).affixGuard, 'noise');
  assert.equal(r({ dobConflict: 30 }).dobConflict, 'miss');
  assert.equal(r({ maxCandidates: 2000 }).maxCandidates, 'slow');
  assert.equal(r({ relRule: 'gt' }).relRule, 'miss');
  // miss risks are listed first
  const list = assessRisk(resolveProfile({ affixGuard: false, compounds: false }));
  assert.equal(list[0].risk, 'miss');
});

test('test bench: recommended settings find every variant and flag no look-alike', () => {
  const b = runBenchmark(resolveProfile({}));
  assert.equal(b.variants.caught, b.variants.total, b.variants.rows.filter((v) => !v.flagged).map((v) => v.label).join(', '));
  assert.equal(b.lookalikes.flagged, 0, b.lookalikes.rows.filter((v) => v.flagged).map((v) => v.label).join(', '));
  assert.ok(b.variants.total >= 20 && b.lookalikes.total >= 12);
});

test('test bench reveals the cost of risky changes', () => {
  const missed = (o, th) => { const b = runBenchmark(resolveProfile(o, th)); return b.variants.total - b.variants.caught; };
  const flagged = (o, th) => runBenchmark(resolveProfile(o, th)).lookalikes.flagged;
  assert.ok(missed({}, 88) >= 1, 'a higher threshold misses variants');
  assert.ok(missed({ compounds: false }) >= 3, 'joined names are missed without compound matching');
  assert.ok(missed({ idMatch: false }) >= 1, 'a renamed company is missed without identifier matching');
  assert.ok(missed({ wLegal: 1 }) >= 1, 'heavy legal forms miss companies registered under another form');
  assert.ok(flagged({}, 75) >= 2, 'a lower threshold flags look-alikes');
  assert.ok(flagged({ dobConflict: 0 }) >= 3, 'ignoring birth dates flags namesakes');
  assert.ok(flagged({ affixGuard: false }) >= 1, 'without the name-part guard Kinyarwanda look-alikes are flagged');
});

test('engine fixes found by the test bench: personal initials and IMO prefixes', () => {
  assert.ok(explainPair('J.B. Nsengiyumva', 'person', 'Jean-Baptiste NSENGIYUMVA', 'person').score >= 80);
  // company initials stay joined (legal forms)
  assert.ok(explainPair('Great Lakes Minerals Export S.A.R.L.', 'organisation', 'Great Lakes Mineral Exports SARL', 'organisation').score >= 95);
  // the profile changes scores in the expected direction
  const strict = resolveProfile({ initials: 0.6 });
  assert.ok(explainPair('J.B. Nsengiyumva', 'person', 'Jean-Baptiste NSENGIYUMVA', 'person', strict).score < 70);
});

test('screening records the profile; a custom profile changes results and is visible in reports', () => {
  const store = openStore(path.join(tmp(), 't.db'));
  seedSources(store);
  loadDemo(store, admin.username);
  invalidateIndex();
  const r1 = runScreening(store, { kind: 'batch', user: admin.username });
  const run1 = getRun(store, r1.runId);
  assert.equal(run1.params.profile.custom, false);
  assert.equal(run1.params.profile.threshold, 82);
  const before = listAlerts(store, {}).total;
  // preview of a draft on the organisation's own parties
  const prev = compareProfiles(store, resolveProfile({ compounds: false }));
  assert.equal(prev.parties, 20);
  assert.ok(prev.lostTotal >= 2 && prev.possibleDraft < prev.possibleNow, 'without compound matching joined names are dropped');
  assert.ok(prev.lost.some((x) => x.subject === 'Lake View Minerals S.A.R.L.' && x.openAlert));
  assert.equal(prev.gainedTotal, 0);
  const noisy = compareProfiles(store, resolveProfile({ dobConflict: 0 }, 70));
  assert.ok(noisy.gainedTotal >= 1, 'a low threshold adds possible matches');
  // save a custom profile and screen again
  store.setSetting('matching.threshold', 99);
  store.setSetting('matching.profile', { phonetic: false });
  const cfg = getProfile(store);
  assert.ok(cfg.custom && !cfg.phonetic && cfg.threshold === 99);
  const r2 = runScreening(store, { kind: 'batch', user: admin.username });
  const run2 = getRun(store, r2.runId);
  assert.equal(run2.params.profile.custom, true);
  assert.deepEqual(run2.params.profile.changed.map((c) => c.key).sort(), ['phonetic', 'threshold']);
  assert.equal(listAlerts(store, {}).total, before, 'existing alerts stay; no new ones at 99');
  const s = store.get("SELECT * FROM subjects WHERE ext_ref = 'C-201'");
  const html = certificateReport({ subject: { ...s, aliases: [], history: [] }, run: run2, alerts: [], ctx: { ref: 'X', branding: { orgName: 'Test' } } });
  assert.match(html, /<b>Settings:<\/b> customised/);
  assert.match(html, /alert threshold 99 \(rec\. 82\)/);
  assert.match(html, /changed: Double Metaphone \(sound-alike\) off \(rec\. on\)/);
  store.close();
});

test('relationship rules: 50 % or more vs more than 50 %, aggregation and control', () => {
  const store = openStore(path.join(tmp(), 'r.db'));
  seedSources(store);
  loadDemo(store, admin.username);
  invalidateIndex();
  runScreening(store, { kind: 'batch', user: admin.username });
  // confirm Kornilov (30 %) and Almansoori (25 %) -> Kivu Ventures 55 %
  for (const n of ['Victor Kornilov', 'Abdulrahman Almansoori']) {
    const a = listAlerts(store, {}).rows.find((x) => x.subject_name === n);
    proposeDecision(store, admin.username, admin, a.id, 'true_match', 'Same date of birth and nationality as the listing.');
    approveDecision(store, reviewer.username, reviewer, a.id, 'Agreed');
  }
  const kivu = (f) => f.findings.find((x) => x.subjectName === 'Kivu Ventures Ltd' && x.kind === 'ownership');
  assert.equal(kivu(assessRelations(store, { screenExternal: false })).level, 'high');
  // without aggregation the largest single holding (30 %) is below 50 % – reported as minority information
  const noAgg = kivu(assessRelations(store, { screenExternal: false, cfg: resolveProfile({ relAggregate: false }) }));
  assert.equal(noAgg.level, 'info');
  // set the share so the total (55) equals the threshold: gte flags it, gt does not
  assert.equal(kivu(assessRelations(store, { screenExternal: false, cfg: resolveProfile({ relOwnershipPct: 55 }) })).level, 'high');
  const gt = kivu(assessRelations(store, { screenExternal: false, cfg: resolveProfile({ relOwnershipPct: 55, relRule: 'gt' }) }));
  assert.notEqual(gt?.level, 'high');
  // control findings can be switched off
  const ctl = (cfg) => assessRelations(store, { screenExternal: false, cfg }).findings.filter((f) => f.kind === 'control').length;
  const jp = listAlerts(store, {}).rows.find((x) => x.subject_name === 'Jean Pierre Muhozi');
  proposeDecision(store, admin.username, admin, jp.id, 'true_match', 'Name, nationality and birth year agree.');
  approveDecision(store, reviewer.username, reviewer, jp.id, 'Agreed');
  assert.ok(ctl(resolveProfile({})) >= 1);
  assert.equal(ctl(resolveProfile({ relControl: false })), 0);
  store.close();
});

test('migration v2 adds name-check review columns to an existing database', () => {
  const file = path.join(tmp(), 'm.db');
  let store = openStore(file);
  store.exec('DROP INDEX ix_results_pending');
  for (const c of ['handled_at', 'handled_by', 'handled_action', 'handled_note']) store.exec(`ALTER TABLE run_results DROP COLUMN ${c}`);
  store.setMeta('schema_version', '1');
  store.close();
  store = openStore(file);
  assert.equal(store.getMeta('schema_version'), String(SCHEMA_VERSION));
  const cols = store.all('PRAGMA table_info(run_results)').map((c) => c.name);
  for (const c of ['handled_at', 'handled_by', 'handled_action', 'handled_note']) assert.ok(cols.includes(c));
  store.close();
});

test('review queue: stages, name checks raised as alerts or closed with a reason', () => {
  const store = openStore(path.join(tmp(), 'q.db'));
  seedSources(store);
  loadDemo(store, admin.username);
  invalidateIndex();
  runScreening(store, { kind: 'batch', user: admin.username });
  let q = reviewQueue(store, { me: admin.username, canApprove: true });
  const n = q.summary.first;
  assert.ok(n >= 6 && q.summary.approval === 0 && q.summary.namecheck === 0);
  // propose one -> awaiting approval, for the reviewer but not for the proposer
  const a = q.items.find((x) => x.type === 'alert');
  proposeDecision(store, admin.username, admin, a.id, 'false_positive', 'Different registration number and directors.');
  q = reviewQueue(store, { me: admin.username, canApprove: true });
  assert.equal(q.summary.approval, 1);
  assert.equal(q.summary.approvalForMe, 0, 'the proposer cannot approve');
  assert.equal(reviewQueue(store, { me: reviewer.username, canApprove: true }).summary.approvalForMe, 1);
  // inconclusive -> "more information"
  const b = q.items.find((x) => x.type === 'alert' && x.stage === 'first');
  proposeDecision(store, admin.username, admin, b.id, 'inconclusive', 'Ask for a passport copy to compare the date of birth.');
  assert.equal(reviewQueue(store, { me: admin.username }).summary.info, 1);
  // a name check with a possible match appears until it is processed
  const qc1 = quickCheck(store, { query: { name: 'Golden Horizon Trading' }, user: admin.username });
  const qc2 = quickCheck(store, { query: { name: 'Kornilov Viktor', entity_type: 'person' }, user: admin.username });
  quickCheck(store, { query: { name: 'Kigali Fresh Foods' }, user: admin.username }); // clear – not queued
  q = reviewQueue(store, { me: admin.username });
  assert.equal(q.summary.namecheck, 2);
  assert.equal(reviewCounts(store).namechecks, 2);
  const nc = q.items.find((x) => x.type === 'namecheck' && x.runId === qc1.runId);
  assert.throws(() => closeNameCheck(store, admin.username, nc.resultId, 'short'), /sentence/);
  closeNameCheck(store, admin.username, nc.resultId, 'Informal check during a market survey; no contract followed.');
  assert.throws(() => closeNameCheck(store, admin.username, nc.resultId, 'Informal check during a market survey; no contract followed.'), /already/);
  // raise the other as alerts (as the worker does: fresh comparison, then alerts)
  const rr = q.items.find((x) => x.type === 'namecheck' && x.runId === qc2.runId);
  const fresh = quickCheck(store, { query: getNameCheck(store, rr.resultId).query, user: admin.username, save: false });
  const raised = raiseNameCheckAlerts(store, admin.username, rr.resultId, fresh.hits, fresh.threshold);
  assert.ok(raised.alerts.length >= 1);
  const al = getAlert(store, raised.alerts[0]);
  assert.equal(al.subject_id, null);
  assert.equal(al.explanation.query.name, 'Kornilov Viktor');
  assert.equal(reviewQueue(store, { me: admin.username }).summary.namecheck, 0);
  // the new alert goes through four-eyes like any other
  proposeDecision(store, admin.username, admin, al.id, 'true_match', 'Same person as the listed entry – checked passport.');
  approveDecision(store, reviewer.username, reviewer, al.id, 'Agreed');
  assert.equal(getAlert(store, al.id).status, 'closed');
  assert.ok(verifyAudit(store).ok);
  store.close();
});

test('training workspace: seeded data, model answers, feedback and progress', () => {
  const store = openStore(path.join(tmp(), 'tr.db'));
  const me = seedTraining(store, { username: 'kgl\\trainee', display: 'Trainee', machine: 'pc' });
  assert.equal(store.getMeta('training'), '1');
  assert.ok(me.roles.includes('admin'));
  assert.ok(store.get('SELECT id FROM users WHERE username = ?', SECOND_OFFICER.username));
  assert.equal(store.get('SELECT COUNT(*) c FROM list_sources WHERE builtin = 1 AND enabled = 1').c, 0, 'real lists are off in training');
  invalidateIndex();
  runScreening(store, { kind: 'batch', user: me.username });
  const p0 = trainingProgress(store, me.username);
  assert.equal(p0.steps.find((s) => s.id === 'screen').done, true);
  assert.equal(p0.decisions.length, Object.keys(ANSWERS).length, 'every planted possible match has a model answer');
  // a wrong and a right decision
  const rows = listAlerts(store, {}).rows;
  const atlas = rows.find((a) => a.subject_name === 'Atlas Petroleum Rwanda Ltd');
  const golden = rows.find((a) => a.subject_name.startsWith('Golden Horizon'));
  assert.equal(alertFeedback(store, getAlert(store, atlas.id)).pending, true);
  proposeDecision(store, me.username, me, atlas.id, 'true_match', 'Same brand name as the listed holding.');
  const fb = alertFeedback(store, getAlert(store, atlas.id));
  assert.equal(fb.correct, false);
  assert.equal(fb.expected, 'false_positive');
  proposeDecision(store, me.username, me, golden.id, 'true_match', 'Same registration number FZE-55821.');
  const second = store.get('SELECT * FROM users WHERE username = ?', SECOND_OFFICER.username);
  approveDecision(store, second.username, second, golden.id, 'Agreed');
  const p1 = trainingProgress(store, me.username);
  assert.equal(p1.score.decided, 2);
  assert.equal(p1.score.correct, 1);
  assert.equal(p1.steps.find((s) => s.id === 'approve').done, true);
  store.close();
});

test('branding: images are checked, colours need contrast, reports carry letterhead and training marks', () => {
  const store = openStore(path.join(tmp(), 'b.db'));
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000200ff0a2e0c0000000049454e44ae426082', 'hex');
  const url = imageToDataUrl(png, 'logo');
  assert.match(url, /^data:image\/png;base64,/);
  assert.throws(() => imageToDataUrl(Buffer.from('GIF89a........'), 'logo'), /PNG, JPEG or SVG/);
  assert.throws(() => imageToDataUrl(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'logo'), /scripts/);
  assert.ok(imageToDataUrl(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>'), 'logo').startsWith('data:image/svg+xml'));
  assert.throws(() => imageToDataUrl(Buffer.alloc(900 * 1024, 0x89), 'logo'), /too large/);
  assert.ok(contrastOnWhite('#1f3b5c') > 7);
  assert.throws(() => saveBranding(store, { reportAccent: '#f0e68c' }), /too light/);
  saveBranding(store, { orgName: 'Embassy of Sweden, Kigali', unit: 'Development cooperation', logo: url, reportAccent: 'sweden', footerText: 'Ministry for Foreign Affairs', signatureLines: false });
  const b = getBranding(store);
  assert.equal(b.orgName, 'Embassy of Sweden, Kigali');
  const html = sampleReport({ ctx: { ref: 'SS-1', user: 'Alice', branding: { ...b, accentHex: '#005293' }, training: true } });
  assert.match(html, /lh-logo/);
  assert.match(html, /Development cooperation/);
  assert.match(html, /--accent: #005293/);
  assert.match(html, /Ministry for Foreign Affairs/);
  assert.match(html, /TRAINING REPORT/);
  assert.doesNotMatch(html, /class="sign"/, 'signature lines switched off');
  store.close();
});

test('rename to Varde: own-list exports from Sanctions Screener are still read', async () => {
  const own = await import('../electron/core/lists/ownlist.js');
  const legacy = { format: 'sanctions-screener-list', version: 1, list: { name: 'Old list' }, entries: [{ extId: 'OWN-00001', entityType: 'organisation', names: [{ full: 'Example Supplies Ltd', kind: 'primary' }] }] };
  const read = (o) => own.readListInput({ buf: Buffer.from(JSON.stringify(o)), fileName: 'list.json' });
  const r = await read(legacy);
  assert.equal(r.kind, 'canonical');
  assert.equal(r.entries.length, 1);
  assert.equal(own.EXPORT_FORMAT, 'varde-list');
  assert.equal((await read({ ...legacy, format: 'varde-list' })).kind, 'canonical');
});
