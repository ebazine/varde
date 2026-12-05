// Screening runs: batch, scheduled, single-subject, ad-hoc and delta (list change) screening.
// Every run records the exact list versions, parameters and engine version used.
import { nowIso, parseJson } from './db.js';
import { audit } from './audit.js';
import { buildIndex, screen, ENGINE_VERSION } from './matching/engine.js';
import { getProfile, profileSummary, DEFAULTS } from './matching/profile.js';
import { hydrateSubject } from './population.js';

export const DEFAULT_THRESHOLD = DEFAULTS.threshold;

let INDEX_CACHE = { key: null, idx: null };

export function enabledSources(store) {
  return store.all('SELECT id, current_version_id, parser, name FROM list_sources WHERE enabled = 1 AND current_version_id IS NOT NULL ORDER BY id');
}

export function resolveSources(store, requested) {
  const all = enabledSources(store);
  if (!requested || !requested.length) return all;
  const set = new Set(requested);
  return all.filter((s) => set.has(s.id));
}

export function loadIndex(store, sources, { delta = null, cfg = null } = {}) {
  cfg = cfg || getProfile(store);
  const key = (delta ? 'delta:' : 'full:') + cfg.hash + ':' + sources.map((s) => `${s.id}@${s.current_version_id}`).join(',');
  if (!delta && INDEX_CACHE.key === key) return INDEX_CACHE.idx;
  const rows = [];
  for (const s of sources) {
    if (delta) {
      rows.push(...store.all('SELECT id, source_id, ext_id, content_hash, entity_type, primary_name, data FROM list_entries WHERE source_id = ? AND valid_from = ?', s.id, s.current_version_id));
    } else {
      rows.push(...store.all('SELECT id, source_id, ext_id, content_hash, entity_type, primary_name, data FROM list_entries WHERE source_id = ? AND valid_to IS NULL', s.id));
    }
  }
  const idx = buildIndex(rows, cfg);
  if (!delta) INDEX_CACHE = { key, idx };
  return idx;
}

export function invalidateIndex() { INDEX_CACHE = { key: null, idx: null }; }

function isSuppressed(store, subject, hit) {
  const s = store.get(`SELECT id FROM suppressions WHERE subject_id = ? AND source_id = ? AND entry_ext_id = ? AND active = 1
      AND entry_hash = ? AND subject_hash = ? AND (expires_at IS NULL OR expires_at > ?)`,
  subject.id, hit.sourceId, hit.extId, hit.entryHash, subject.data_hash || '', nowIso());
  return !!s;
}

function existingAlert(store, subjectId, hit) {
  return store.get(`SELECT id, status, decision FROM alerts WHERE subject_id = ? AND source_id = ? AND entry_ext_id = ? AND kind = 'name'
      ORDER BY id DESC LIMIT 1`, subjectId, hit.sourceId, hit.extId);
}

function createAlert(store, runId, subject, hit) {
  const priority = hit.score >= 95 || hit.explanation.factors.some((f) => f.strong) ? 'high' : 'normal';
  const id = store.insert('alerts', {
    kind: 'name', run_id: runId, subject_id: subject.id, source_id: hit.sourceId, entry_id: hit.entryId, entry_ext_id: hit.extId,
    entry_hash: hit.entryHash, subject_hash: subject.data_hash, score: hit.score, matched_name: hit.matchedName, subject_name: subject.full_name,
    explanation: JSON.stringify(hit.explanation), status: 'open', priority, created_at: nowIso(), updated_at: nowIso(),
  });
  store.insert('alert_events', { alert_id: id, ts: nowIso(), username: 'system', event: 'created', text: `Score ${hit.score} against ${hit.sourceId} ${hit.extId} (run #${runId})` });
  return id;
}

// Screen subjects. opts: { kind, groupIds, subjectIds, sources, threshold, user, scheduleId, delta, label }
export function runScreening(store, opts, onProgress = () => {}) {
  const user = opts.user || 'system';
  const sources = resolveSources(store, opts.sources);
  if (!sources.length) throw new Error('No sanctions lists are loaded yet. Update or import at least one list first.');
  const cfg = getProfile(store);
  const threshold = Number(opts.threshold || cfg.threshold);
  const versions = Object.fromEntries(sources.map((s) => [s.id, s.current_version_id]));

  // subjects to screen
  let subjects;
  if (opts.subjectIds?.length) {
    subjects = opts.subjectIds.map((id) => hydrateSubject(store.get('SELECT * FROM subjects WHERE id = ?', id))).filter((s) => s && s.status !== 'erased');
  } else {
    const groupIds = opts.groupIds?.length ? opts.groupIds : store.all('SELECT id FROM groups WHERE active = 1').map((g) => g.id);
    subjects = groupIds.length
      ? store.all(`SELECT * FROM subjects WHERE status = 'active' AND group_id IN (${groupIds.map(() => '?').join(',')})`, ...groupIds).map(hydrateSubject)
      : [];
  }
  const groupThresholds = new Map(store.all('SELECT id, threshold, lists FROM groups').map((g) => [g.id, { threshold: g.threshold, lists: parseJson(g.lists, null) }]));

  const runId = store.insert('runs', {
    kind: opts.kind || 'batch', label: opts.label || null, group_ids: JSON.stringify(opts.groupIds || []), schedule_id: opts.scheduleId || null,
    status: 'running', started_at: nowIso(), started_by: user,
    params: JSON.stringify({ threshold, engine: ENGINE_VERSION, profile: profileSummary(cfg), delta: !!opts.delta, sources: sources.map((s) => s.id) }),
    list_versions: JSON.stringify(versions),
  });
  audit(store, user, 'screening.started', 'run', runId, { kind: opts.kind, subjects: subjects.length, sources: Object.keys(versions) });

  try {
    onProgress({ runId, phase: 'index', done: 0, total: subjects.length });
    const idx = loadIndex(store, sources, { delta: opts.delta, cfg });
    let done = 0, potential = 0, alertsCreated = 0, suppressedCount = 0;
    const BATCH = 100;
    for (let i = 0; i < subjects.length; i += BATCH) {
      const batch = subjects.slice(i, i + BATCH);
      store.tx(() => {
        for (const subject of batch) {
          const g = groupThresholds.get(subject.group_id) || {};
          const th = g.threshold || threshold;
          const filter = g.lists && g.lists.length ? new Set(g.lists) : null;
          const { hits } = screen(idx, subject, { threshold: th, sourceFilter: filter });
          let open = 0, suppressed = 0, confirmed = 0;
          for (const h of hits) {
            if (isSuppressed(store, subject, h)) { suppressed++; continue; }
            const ex = existingAlert(store, subject.id, h);
            if (ex && ex.status === 'closed' && ex.decision === 'true_match') { confirmed++; continue; }
            if (ex && ex.status !== 'closed') {
              open++;
              store.run('UPDATE alerts SET score = ?, explanation = ?, entry_hash = ?, updated_at = ? WHERE id = ?', h.score, JSON.stringify(h.explanation), h.entryHash, nowIso(), ex.id);
              continue;
            }
            createAlert(store, runId, subject, h);
            alertsCreated++;
            open++;
          }
          suppressedCount += suppressed;
          const result = confirmed ? 'match' : open ? 'potential' : 'clear';
          if (open || confirmed) potential++;
          store.insert('run_results', {
            run_id: runId, subject_id: subject.id, result, best_score: hits[0]?.score ?? null, hit_count: hits.length,
            hits: JSON.stringify(hits.map((h) => ({ s: h.sourceId, e: h.extId, id: h.entryId, sc: h.score, n: h.matchedName }))),
          });
          if (!opts.delta || result !== 'clear') {
            store.run('UPDATE subjects SET last_screened_at = ?, last_result = ?, last_best_score = ? WHERE id = ?', nowIso(), result, hits[0]?.score ?? null, subject.id);
          } else {
            store.run('UPDATE subjects SET last_screened_at = ? WHERE id = ?', nowIso(), subject.id);
          }
          done++;
        }
      });
      onProgress({ runId, phase: 'screening', done, total: subjects.length });
    }
    store.update('runs', runId, {
      status: 'completed', finished_at: nowIso(), subjects_screened: done, potential_matches: potential, alerts_created: alertsCreated, suppressed: suppressedCount,
    });
    audit(store, user, 'screening.completed', 'run', runId, { subjects: done, potential, alertsCreated, suppressed: suppressedCount });
    onProgress({ runId, phase: 'done', done, total: subjects.length });
    return { runId, subjects: done, potential, alertsCreated, suppressed: suppressedCount };
  } catch (e) {
    store.update('runs', runId, { status: 'failed', finished_at: nowIso(), error: String(e.message || e) });
    audit(store, user, 'screening.failed', 'run', runId, { error: String(e.message || e).slice(0, 300) });
    throw e;
  }
}

// Ad-hoc ("quick check") screening of a name that is not in a population.
// Which lists a name check covers: every enabled list, only official (published) lists, only
// the organisation's own lists, or a hand-picked set.
export function sourcesForScope(store, { lists = 'all', sources = null } = {}) {
  const all = enabledSources(store).filter((s) => s.current_version_id);
  if (Array.isArray(sources) && sources.length) { const set = new Set(sources); return all.filter((s) => set.has(s.id)); }
  if (lists === 'official') return all.filter((s) => s.parser !== 'custom');
  if (lists === 'own') return all.filter((s) => s.parser === 'custom');
  return all;
}

// ---- the organisation's own records (screened parties: vendors, staff, consultants, partners)
let RECORD_CACHE = { key: null, idx: null };
export function invalidateRecordIndex() { RECORD_CACHE = { key: null, idx: null }; }

function recordIndex(store, cfg) {
  const sig = store.get("SELECT COUNT(*) n, MAX(COALESCE(updated_at, created_at)) t, SUM(id) s FROM subjects WHERE status != 'erased' AND erased_at IS NULL");
  const key = `${cfg.hash}:${sig.n}:${sig.t}:${sig.s}`;
  if (RECORD_CACHE.key === key) return RECORD_CACHE.idx;
  const rows = store.all("SELECT * FROM subjects WHERE status != 'erased' AND erased_at IS NULL").map((r) => {
    const s = hydrateSubject(r);
    const ids = [...(s.id_numbers || []).map((x) => (typeof x === 'string' ? x : x?.number)), s.registration_no].filter(Boolean);
    return {
      id: s.id, source_id: `group:${s.group_id}`, ext_id: String(s.id), content_hash: s.data_hash || '', entity_type: s.entity_type, primary_name: s.full_name,
      data: {
        names: [{ full: s.full_name, kind: 'primary' }, ...(s.aliases || []).map((a) => ({ full: a, kind: 'alias' }))],
        dobs: s.dob ? [s.dob] : [], nationalities: [s.nationality].filter(Boolean), countries: [s.country].filter(Boolean),
        ids: ids.map((n) => ({ number: String(n) })), gender: s.gender || null,
      },
    };
  });
  const idx = buildIndex(rows, cfg);
  RECORD_CACHE = { key, idx };
  return idx;
}

// Search the organisation's own records for a name, with the same matching rules as the lists.
export function findRecords(store, subject, { groupIds = null, threshold, floor, cfg }) {
  const idx = recordIndex(store, cfg);
  const filter = groupIds?.length ? new Set(groupIds.map((g) => `group:${g}`)) : null;
  const { hits } = screen(idx, subject, { threshold, floor, maxHits: 25, sourceFilter: filter });
  const searched = store.get(`SELECT COUNT(*) c FROM subjects WHERE status != 'erased' AND erased_at IS NULL${groupIds?.length ? ` AND group_id IN (${groupIds.map(() => '?').join(',')})` : ''}`, ...(groupIds || [])).c;
  const rows = hits.map((h) => {
    const s = store.get('SELECT s.id, s.full_name, s.ext_ref, s.entity_type, s.dob, s.nationality, s.country, s.status, s.role, s.last_result, s.last_screened_at, s.group_id, g.name AS group_name FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.id = ?', h.entryId);
    return s ? { ...s, score: h.score, matchedName: h.matchedName, explanation: h.explanation } : null;
  }).filter(Boolean);
  return { hits: rows, searched };
}

// Name check. scope: { lists: 'all' | 'official' | 'own' | 'none', records: boolean, groupIds }
export function quickCheck(store, { query, sources, threshold, user, save = true, floor = null, scope = null }) {
  const sc = { lists: 'all', records: false, groupIds: null, ...(scope || {}) };
  const searchLists = sc.lists !== 'none';
  if (!searchLists && !sc.records) throw new Error('Choose where to search: the lists, your records, or both.');
  const src = searchLists ? sourcesForScope(store, { lists: sc.lists, sources }) : [];
  if (searchLists && !src.length && !sc.records) {
    throw new Error(sc.lists === 'own' ? 'There are no own lists with entries yet. Create one under Sanctions lists, or search the official lists.'
      : sc.lists === 'official' ? 'No official sanctions or debarment list is loaded yet. Update or import one under Sanctions lists, or search your own lists.'
        : 'No sanctions lists are loaded yet. Update or import at least one list first.');
  }
  const cfg = getProfile(store);
  const th = Number(threshold || cfg.threshold);
  const fl = floor ?? Math.max(50, th - cfg.nearMissGap);
  const subject = {
    full_name: query.name, aliases: query.aliases || [], entity_type: query.entity_type || 'unknown', dob: query.dob || null,
    nationality: query.country || null, country: query.country || null, id_numbers: query.id_number ? [{ number: query.id_number }] : [],
  };
  let hits = [], candidates = 0;
  if (src.length) ({ hits, candidates } = screen(loadIndex(store, src, { cfg }), subject, { threshold: th, floor: fl, maxHits: 25 }));
  const records = sc.records ? findRecords(store, subject, { groupIds: sc.groupIds, threshold: th, floor: fl, cfg }) : null;
  let runId = null;
  if (save) {
    store.tx(() => {
      runId = store.insert('runs', {
        kind: 'adhoc', label: src.length ? 'Quick check' : 'Quick check (own records only)', status: 'completed', started_at: nowIso(), finished_at: nowIso(), started_by: user,
        params: JSON.stringify({ threshold: th, engine: ENGINE_VERSION, profile: profileSummary(cfg), scope: { lists: searchLists ? sc.lists : 'none', sources: sources || null, records: !!sc.records, groupIds: sc.groupIds || null },
          records: records ? { searched: records.searched, hits: records.hits.map((r) => ({ id: r.id, sc: r.score })) } : undefined }),
        list_versions: JSON.stringify(Object.fromEntries(src.map((s) => [s.id, s.current_version_id]))),
        subjects_screened: 1, potential_matches: hits.some((h) => h.score >= th) ? 1 : 0,
      });
      // only list hits are possible sanctions matches that must be recorded in the review queue
      if (src.length) {
        store.insert('run_results', {
          run_id: runId, subject_id: null, query: JSON.stringify(query), result: hits.some((h) => h.score >= th) ? 'potential' : 'clear',
          best_score: hits[0]?.score ?? null, hit_count: hits.filter((h) => h.score >= th).length,
          hits: JSON.stringify(hits.map((h) => ({ s: h.sourceId, e: h.extId, id: h.entryId, sc: h.score, n: h.matchedName }))),
        });
      }
      audit(store, user, 'screening.quick_check', 'run', runId, { hits: hits.length, lists: searchLists ? sc.lists : 'none', records: records ? records.hits.length : null });
    });
  }
  return {
    runId, threshold: th, candidates, hits, versions: Object.fromEntries(src.map((s) => [s.id, s.current_version_id])),
    scope: { lists: searchLists ? sc.lists : 'none', records: !!sc.records, groupIds: sc.groupIds || null, sources: sources || null }, records,
  };
}

export function listRuns(store, { limit = 100, offset = 0, kind = null } = {}) {
  const w = kind ? 'WHERE kind = ?' : "WHERE kind != 'adhoc'";
  const p = kind ? [kind] : [];
  return {
    total: store.get(`SELECT COUNT(*) c FROM runs ${w}`, ...p).c,
    rows: store.all(`SELECT * FROM runs ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, ...p, limit, offset).map((r) => ({ ...r, params: parseJson(r.params, {}), list_versions: parseJson(r.list_versions, {}), group_ids: parseJson(r.group_ids, []) })),
  };
}

export function getRun(store, id, { resultFilter = null, limit = 5000 } = {}) {
  const r = store.get('SELECT * FROM runs WHERE id = ?', id);
  if (!r) return null;
  const run = { ...r, params: parseJson(r.params, {}), list_versions: parseJson(r.list_versions, {}), group_ids: parseJson(r.group_ids, []) };
  const w = resultFilter ? 'AND rr.result = ?' : '';
  const p = resultFilter ? [resultFilter] : [];
  run.results = store.all(`SELECT rr.*, s.full_name, s.ext_ref, s.entity_type, g.name AS group_name FROM run_results rr
      LEFT JOIN subjects s ON s.id = rr.subject_id LEFT JOIN groups g ON g.id = s.group_id WHERE rr.run_id = ? ${w} ORDER BY rr.best_score DESC NULLS LAST, s.full_name LIMIT ?`, id, ...p, limit)
    .map((x) => ({ ...x, hits: parseJson(x.hits, []), query: parseJson(x.query, null) }));
  run.alerts = store.all('SELECT id, subject_id, subject_name, matched_name, source_id, score, status, decision FROM alerts WHERE run_id = ? ORDER BY score DESC', id);
  run.versions = Object.entries(run.list_versions).map(([sourceId, vid]) => {
    const v = store.get('SELECT v.id, v.fetched_at, v.published_at, v.entry_count, v.file_sha256, s.name FROM list_versions v JOIN list_sources s ON s.id = v.source_id WHERE v.id = ?', vid);
    return { sourceId, versionId: vid, ...v };
  });
  return run;
}

// Preview of a draft matching profile on the organisation's own parties: screens every
// active party with the settings in force and with the draft, and lists the differences.
// Earlier false-positive decisions are not applied, so the counts are raw possible matches.
export function compareProfiles(store, draftCfg, onProgress = () => {}) {
  const cur = getProfile(store);
  const sources = enabledSources(store);
  if (!sources.length) throw new Error('No sanctions lists are loaded yet.');
  onProgress({ phase: 'index', done: 0, total: 0 });
  const idxNow = loadIndex(store, sources, { cfg: cur });
  const idxDraft = draftCfg.hash === cur.hash ? idxNow : (() => {
    const rows = [];
    for (const s of sources) rows.push(...store.all('SELECT id, source_id, ext_id, content_hash, entity_type, primary_name, data FROM list_entries WHERE source_id = ? AND valid_to IS NULL', s.id));
    return buildIndex(rows, draftCfg);
  })();
  const groups = new Map(store.all('SELECT id, threshold, lists FROM groups').map((g) => [g.id, { threshold: g.threshold, lists: parseJson(g.lists, null) }]));
  const subjects = store.all("SELECT * FROM subjects WHERE status = 'active'").map(hydrateSubject);
  const confirmed = new Set(store.all("SELECT subject_id, source_id, entry_ext_id FROM alerts WHERE decision = 'true_match' AND status = 'closed'").map((a) => `${a.subject_id}|${a.source_id}|${a.entry_ext_id}`));
  const openAlerts = new Set(store.all("SELECT subject_id, source_id, entry_ext_id FROM alerts WHERE status != 'closed'").map((a) => `${a.subject_id}|${a.source_id}|${a.entry_ext_id}`));
  let nowCount = 0, draftCount = 0, partiesNow = 0, partiesDraft = 0;
  const lost = [], gained = [];
  subjects.forEach((s, i) => {
    const g = groups.get(s.group_id) || {};
    const filter = g.lists && g.lists.length ? new Set(g.lists) : null;
    const a = screen(idxNow, s, { threshold: g.threshold || cur.threshold, sourceFilter: filter }).hits;
    const b = screen(idxDraft, s, { threshold: g.threshold || draftCfg.threshold, sourceFilter: filter }).hits;
    nowCount += a.length; draftCount += b.length;
    if (a.length) partiesNow++;
    if (b.length) partiesDraft++;
    const ka = new Map(a.map((h) => [`${h.sourceId}|${h.extId}`, h]));
    const kb = new Map(b.map((h) => [`${h.sourceId}|${h.extId}`, h]));
    for (const [k, h] of ka) {
      if (kb.has(k)) continue;
      const key = `${s.id}|${k}`;
      lost.push({ subject: s.full_name, subjectId: s.id, listed: h.matchedName, sourceId: h.sourceId, scoreNow: h.score, confirmed: confirmed.has(key), openAlert: openAlerts.has(key) });
    }
    for (const [k, h] of kb) if (!ka.has(k)) gained.push({ subject: s.full_name, subjectId: s.id, listed: h.matchedName, sourceId: h.sourceId, scoreDraft: h.score });
    if (i % 200 === 0) onProgress({ phase: 'screening', done: i, total: subjects.length });
  });
  lost.sort((x, y) => (y.confirmed - x.confirmed) || (y.openAlert - x.openAlert) || (y.scoreNow - x.scoreNow));
  gained.sort((x, y) => y.scoreDraft - x.scoreDraft);
  return {
    parties: subjects.length, possibleNow: nowCount, possibleDraft: draftCount, partiesNow, partiesDraft,
    lostConfirmed: lost.filter((x) => x.confirmed).length, lostOpen: lost.filter((x) => x.openAlert).length,
    lost: lost.slice(0, 200), lostTotal: lost.length, gained: gained.slice(0, 200), gainedTotal: gained.length,
  };
}
