// Version 1.4.1: every report that rests on name matching ends with a two-line note on the
// matching method and the settings used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../electron/core/db.js';
import { seedSources } from '../electron/core/lists/registry.js';
import { loadDemo } from '../electron/core/demo.js';
import { runScreening, quickCheck, invalidateIndex, getRun } from '../electron/core/screening.js';
import { listAlerts, getAlert } from '../electron/core/alerts.js';
import { PARAMS, PROFILE_VERSION } from '../electron/core/matching/profile.js';
import { quickCheckReport, runReport, alertReport, certificateReport, matchingFootnote } from '../electron/core/reports.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'v141-'));
const user = 'dom\\alice';
const ctx = { ref: 'T-1', user, branding: { orgName: 'Test' } };
const note = (html) => html.match(/<div class="mfn">([\s\S]*?)<\/div>/)?.[1] || '';

function setup() {
  const store = openStore(path.join(tmp(), 't.db'));
  seedSources(store);
  loadDemo(store, user);
  invalidateIndex();
  return store;
}

test('runs record every parameter value; the name check report ends with a two-line note', () => {
  const store = setup();
  const r = quickCheck(store, { query: { name: 'Kornilov Viktor', entity_type: 'person' }, user });
  const run = getRun(store, r.runId);
  assert.deepEqual(Object.keys(run.params.profile.values).sort(), PARAMS.map((p) => p.key).sort());
  const html = quickCheckReport({ query: { name: 'Kornilov Viktor' }, result: r, versions: run.versions, params: run.params, ctx });
  const n = note(html);
  assert.equal(n.split('<br>').length, 2, 'two lines');
  assert.match(n, /^<b>1 Method:<\/b> Jaro-Winkler, Damerau-Levenshtein and Double Metaphone on transliterated names, adjusted for birth date, country, ID, type, gender\./);
  assert.match(n, new RegExp(`<b>Settings:</b> recommended \\(engine \\d+\\.\\d+\\.\\d+, settings ${PROFILE_VERSION}, fingerprint <span class="mono">[0-9a-f]{12}</span>\\); alert threshold 82\\.$`));
  assert.match(html, /Score<sup class="fn">1<\/sup>/);
  store.close();
});

test('customised settings name what changed, and the method follows the settings', () => {
  const store = setup();
  store.setSetting('matching.profile', { jaroWinkler: false, phonetic: false, dobExact: 12 });
  store.setSetting('matching.threshold', 85);
  const r = runScreening(store, { kind: 'batch', user });
  const n = note(runReport({ run: getRun(store, r.runId), ctx }));
  assert.match(n, /<b>1 Method:<\/b> Damerau-Levenshtein on transliterated names/);
  assert.match(n, /<b>Settings:<\/b> customised \(engine /);
  assert.match(n, /alert threshold 85 \(rec\. 82\); changed: Jaro-Winkler similarity off \(rec\. on\); Double Metaphone \(sound-alike\) off \(rec\. on\); Same date of birth \(points added\) 12 \(rec\. 10\)\./);
  store.close();
});

test('case reports and certificates use the settings of the run that raised the alert', () => {
  const store = setup();
  runScreening(store, { kind: 'batch', user });
  const list = listAlerts(store, {});
  const a = (list.rows || list.items)[0];
  const alert = getAlert(store, a.id);
  const run = getRun(store, alert.run_id, { limit: 1 });
  alert.runParams = run.params;
  assert.match(note(alertReport({ alert, ctx })), /1 Method:/);
  const s = store.get('SELECT * FROM subjects WHERE id = ?', alert.subject_id);
  assert.match(note(certificateReport({ subject: { ...s, aliases: [], history: [] }, run, alerts: [], ctx })), /Settings:<\/b> recommended/);
  store.close();
});

test('older runs, unrecorded settings, many changes and ownership findings', () => {
  const old = { threshold: 82, engine: '1.2.0', profile: { version: PROFILE_VERSION, hash: 'abc', custom: true, threshold: 82, changed: [{ key: 'phonetic', label: 'Double Metaphone (sound-alike)', value: false, recommended: true }] } };
  assert.ok(!/1 Method:<\/b>[^<]*Double Metaphone/.test(matchingFootnote(old)), 'a switched-off method is filled in from the recorded changes');
  assert.match(matchingFootnote({ threshold: 80 }), /<b>Settings:<\/b> not recorded for this run; alert threshold 80\./);
  const many = { ...old, profile: { ...old.profile, changed: PARAMS.slice(3, 10).map((p) => ({ key: p.key, label: p.label, value: p.def, recommended: p.def })) } };
  assert.match(matchingFootnote(many), /; 3 more\./);
  assert.match(matchingFootnote(old, { relations: true }), /; ownership rule 50 % or more\./);
});
