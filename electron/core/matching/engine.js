// Matching engine: candidate retrieval through an inverted index of blocking keys,
// then explainable multi-algorithm scoring of each candidate.
//
// Score (0–100) = name similarity, adjusted by secondary identifiers:
//   name similarity  – token alignment using Jaro-Winkler + Damerau-Levenshtein,
//                      Double Metaphone phonetic equivalence, initials and compound
//                      tokens ("Abdul Rahman" ~ "Abdulrahman"), order independent,
//                      weighted so titles, particles and legal forms count little.
//   adjustments      – date of birth, nationality/country, identifier numbers,
//                      entity type, gender, alias quality.
import { analyzeName, blockingKeys, normalizeId } from './normalize.js';
import { jaroWinkler, levRatio, trigramDice } from './similarity.js';
import { DEFAULT_PROFILE } from './profile.js';

export const ENGINE_VERSION = '1.2.0';
const r1 = (x) => Math.round(x * 10) / 10;

// Shared name morphemes. Names that share only one of these (Niyonzima / Niyonsaba,
// Mukamana / Mukandoli, Abdullah / Abdulaziz, Ivanovich / Petrovich) are different
// names, but plain edit-distance metrics rate them as close. When both tokens share
// such an affix we compare the remaining stems instead.
const PREFIXES = ['nyira', 'niyon', 'niyo', 'hakizi', 'ntawu', 'nsengi', 'ndayi', 'nzabo', 'nkuru', 'muka', 'habi', 'haki',
  'bizi', 'tuyi', 'mani', 'uwi', 'uwa', 'abdul', 'abdel', 'abdal', 'abd', 'abu'].sort((x, y) => y.length - x.length);
const SUFFIXES = ['poulos', 'ovich', 'evich', 'zadeh', 'ovna', 'evna', 'enko', 'oglu', 'escu', 'sson', 'zada', 'son', 'sen',
  'yan', 'ian', 'ova', 'eva', 'ski', 'ska', 'sky', 'ov', 'ev'].sort((x, y) => y.length - x.length);

// Similarity of two strings with the metrics switched on in the profile.
function strSim(x, y, cfg = DEFAULT_PROFILE) {
  if (cfg.jaroWinkler && cfg.levenshtein) return (jaroWinkler(x, y, cfg.jwPrefix) + levRatio(x, y)) / 2;
  return cfg.jaroWinkler ? jaroWinkler(x, y, cfg.jwPrefix) : levRatio(x, y);
}
const stemSim = strSim;

function affixCap(a, b, cfg) {
  for (const p of PREFIXES) {
    if (a.startsWith(p) && b.startsWith(p) && a.length - p.length >= 2 && b.length - p.length >= 2) {
      return 0.35 + 0.65 * stemSim(a.slice(p.length), b.slice(p.length), cfg);
    }
  }
  for (const sfx of SUFFIXES) {
    if (a.endsWith(sfx) && b.endsWith(sfx) && a.length - sfx.length >= 2 && b.length - sfx.length >= 2) {
      return 0.35 + 0.65 * stemSim(a.slice(0, -sfx.length), b.slice(0, -sfx.length), cfg);
    }
  }
  return 1;
}

export function tokenSim(a, b, cfg = DEFAULT_PROFILE) {
  if (a.t === b.t) return 1;
  if (a.cls === 'number' || b.cls === 'number') return 0;
  const la = a.t.length, lb = b.t.length;
  if (la === 1 || lb === 1) return a.t[0] === b.t[0] ? cfg.initials : 0;
  const lr = levRatio(a.t, b.t);
  let s = Math.min(la, lb) <= 3 && cfg.levenshtein ? lr : strSim(a.t, b.t, cfg);
  // Jaro-Winkler over-rewards a shared beginning when lengths differ a lot (Smith / Smithson)
  if (cfg.trigram && Math.min(la, lb) / Math.max(la, lb) < 0.75) s = Math.min(s, Math.max(lr, trigramDice(a.t, b.t)));
  const pa = a.mp, pb = b.mp;
  if (cfg.phonetic && s >= 0.55 && pa && pb && pa[0] && pb[0] && pa[0].length >= 2
    && (pa[0] === pb[0] || pa[0] === pb[1] || pa[1] === pb[0])) {
    s = Math.max(s, Math.min(0.9, s + cfg.phoneticBoost));
  }
  return cfg.affixGuard ? Math.min(s, affixCap(a.t, b.t, cfg)) : s;
}

// Compare two analysed names. Returns score 0–100 with the token alignment.
export function compareNames(qa, ca, cfg = DEFAULT_PROFILE) {
  const A = qa.tokens, B = ca.tokens;
  if (!A.length || !B.length) return { score: 0, pairs: [], unmatchedA: [], unmatchedB: [] };
  if (qa.norm === ca.norm) {
    return { score: 100, exact: true, pairs: A.map((t) => ({ a: t.t, b: t.t, s: 1 })), unmatchedA: [], unmatchedB: [] };
  }
  if (cfg.compounds && qa.norm.replace(/ /g, '') === ca.norm.replace(/ /g, '')) {
    return { score: 98, exact: true, pairs: [{ a: qa.norm, b: ca.norm, s: 0.98 }], unmatchedA: [], unmatchedB: [] };
  }
  const cands = [];
  for (let i = 0; i < A.length; i++) {
    for (let j = 0; j < B.length; j++) {
      const s = tokenSim(A[i], B[j], cfg);
      if (s >= cfg.tokenMin) cands.push({ ia: [i], ib: [j], s });
    }
  }
  for (let i = 0; cfg.compounds && i < A.length - 1; i++) {
    const joined = A[i].t + A[i + 1].t;
    for (let j = 0; j < B.length; j++) {
      if (B[j].t.length < 4) continue;
      const s = strSim(joined, B[j].t, cfg);
      if (s >= 0.88) cands.push({ ia: [i, i + 1], ib: [j], s });
    }
  }
  for (let j = 0; cfg.compounds && j < B.length - 1; j++) {
    const joined = B[j].t + B[j + 1].t;
    for (let i = 0; i < A.length; i++) {
      if (A[i].t.length < 4) continue;
      const s = strSim(A[i].t, joined, cfg);
      if (s >= 0.88) cands.push({ ia: [i], ib: [j, j + 1], s });
    }
  }
  cands.sort((x, y) => (y.s - x.s) || ((y.ia.length + y.ib.length) - (x.ia.length + x.ib.length)));
  const usedA = new Set(), usedB = new Set();
  const chosen = [];
  for (const c of cands) {
    if (c.ia.some((i) => usedA.has(i)) || c.ib.some((j) => usedB.has(j))) continue;
    chosen.push(c);
    c.ia.forEach((i) => usedA.add(i));
    c.ib.forEach((j) => usedB.add(j));
  }
  let mA = 0, mB = 0, wA = 0, wB = 0, strong = 0;
  for (const c of chosen) {
    const wa = c.ia.reduce((s, i) => s + A[i].w, 0);
    const wb = c.ib.reduce((s, j) => s + B[j].w, 0);
    mA += c.s * wa; mB += c.s * wb; wA += wa; wB += wb;
    if (Math.max(...c.ia.map((i) => A[i].w)) >= 0.35 && Math.max(...c.ib.map((j) => B[j].w)) >= 0.35) strong++;
  }
  const unA = A.map((_, i) => i).filter((i) => !usedA.has(i));
  const unB = B.map((_, j) => j).filter((j) => !usedB.has(j));
  // Extra/missing middle names are common in both directions, so once two real
  // name tokens agree, unmatched tokens weigh half.
  const u = strong >= 2 ? cfg.extraNames : 1;
  const uwA = unA.reduce((s, i) => s + A[i].w, 0);
  const uwB = unB.reduce((s, j) => s + B[j].w, 0);
  const covA = wA + u * uwA > 0 ? mA / (wA + u * uwA) : 0;
  const covB = wB + u * uwB > 0 ? mB / (wB + u * uwB) : 0;
  let score = 100 * (covA + covB) / 2;
  if (strong === 0) score = Math.min(score, cfg.weakCap);
  return {
    score,
    pairs: chosen.map((c) => ({ a: c.ia.map((i) => A[i].t).join(' '), b: c.ib.map((j) => B[j].t).join(' '), s: Math.round(c.s * 100) / 100 })),
    unmatchedA: unA.map((i) => A[i].t),
    unmatchedB: unB.map((j) => B[j].t),
  };
}

function parseDobVal(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})\/(\d{4})$/);
  if (m) return { range: [+m[1], +m[2]] };
  m = s.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/);
  if (!m) return null;
  return { y: +m[1], m: m[2] ? +m[2] : null, d: m[3] ? +m[3] : null };
}

export function dobFactor(qDob, eDobs, cfg = DEFAULT_PROFILE) {
  const q = parseDobVal(qDob);
  if (!q || q.range || !eDobs?.length) return null;
  let best = null;
  const consider = (delta, label) => { if (!best || delta > best.delta) best = { delta, label }; };
  for (const raw of eDobs) {
    const e = parseDobVal(raw);
    if (!e) continue;
    if (e.range) {
      if (q.y >= e.range[0] && q.y <= e.range[1]) consider(4, `Birth year ${q.y} within listed range ${raw}`);
      else if (Math.min(Math.abs(q.y - e.range[0]), Math.abs(q.y - e.range[1])) <= 1) consider(0, `Birth year close to listed range ${raw}`);
      else consider(-Math.round(cfg.dobConflict * 0.8), `Birth year ${q.y} outside listed range ${raw}`);
      continue;
    }
    if (e.y === q.y) {
      if (e.m && q.m) {
        if (e.m === q.m) {
          if (e.d && q.d) consider(e.d === q.d ? cfg.dobExact : -3, e.d === q.d ? `Date of birth identical (${raw})` : `Same year and month, different day (${raw})`);
          else consider(Math.round((cfg.dobExact + cfg.dobYear) / 2 * 0.8), `Same birth year and month (${raw})`);
        } else consider(e.d && q.d ? -2 : 1, `Same birth year, different month (${raw})`);
      } else consider(cfg.dobYear, `Same birth year (${raw})`);
    } else {
      const diff = Math.abs(e.y - q.y);
      if (diff <= 1) consider(0, `Birth year differs by 1 (${raw})`);
      else if (diff === 2) consider(-Math.round(cfg.dobConflict / 3), `Birth year differs by 2 (${raw})`);
      else consider(-cfg.dobConflict, `Date of birth conflicts (${raw})`);
    }
  }
  return best;
}

// --- Index -----------------------------------------------------------------

export function buildIndex(entries, cfg = DEFAULT_PROFILE) {
  const idx = { entries: [], names: [], postings: new Map(), idIndex: new Map(), N: 0, builtAt: Date.now(), cfg };
  const today = new Date().toISOString().slice(0, 10);
  for (const row of entries) {
    const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
    if (data.validUntil && data.validUntil.length === 10 && data.validUntil < today) continue; // expired own-list listing
    const type = row.entity_type || data.entityType || 'unknown';
    const eIdx = idx.entries.length;
    const e = {
      id: row.id,
      sourceId: row.source_id,
      extId: row.ext_id,
      hash: row.content_hash,
      type,
      primary: row.primary_name,
      dobs: data.dobs || [],
      nat: new Set([...(data.nationalities || []), ...(data.countries || [])].filter(Boolean)),
      ids: (data.ids || []).map((x) => normalizeId(x.number)).filter((x) => x.length >= 5),
      gender: data.gender || null,
      programs: data.programs || [],
      names: [],
    };
    idx.entries.push(e);
    const seen = new Set();
    for (const n of data.names || []) {
      if (!n?.full) continue;
      const an = analyzeName(n.full, type, cfg);
      if (!an.norm || seen.has(an.norm)) continue;
      seen.add(an.norm);
      const ni = idx.names.length;
      idx.names.push({ e: eIdx, an, kind: n.kind || 'alias', full: n.full });
      e.names.push(ni);
      for (const k of blockingKeys(an, cfg)) {
        let p = idx.postings.get(k);
        if (!p) { p = []; idx.postings.set(k, p); }
        p.push(ni);
      }
    }
    for (const id of e.ids) {
      let p = idx.idIndex.get(id);
      if (!p) { p = []; idx.idIndex.set(id, p); }
      p.push(eIdx);
    }
  }
  idx.N = idx.names.length;
  return idx;
}

export function prepareQuery(subject, cfg = DEFAULT_PROFILE) {
  const type = subject.entity_type || subject.entityType || 'unknown';
  const names = [subject.full_name || subject.name, ...(subject.aliases || [])].filter(Boolean);
  const seen = new Set();
  const qNames = [];
  for (const n of names) {
    const an = analyzeName(n, type, cfg);
    if (an.norm && !seen.has(an.norm)) { seen.add(an.norm); qNames.push({ an, full: n }); }
  }
  const nat = new Set([
    ...String(subject.nationality || '').split(/[,;\s]+/),
    ...String(subject.country || '').split(/[,;\s]+/),
  ].map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z]{2}$/.test(x)));
  const ids = [
    ...(subject.id_numbers || []).map((x) => (typeof x === 'string' ? x : x.number)),
    subject.registration_no,
  ].map(normalizeId).filter((x) => x.length >= 5);
  return { type, names: qNames, dob: subject.dob || null, nat, ids, gender: subject.gender ? String(subject.gender)[0].toUpperCase() : null };
}

export function scoreEntry(q, idx, eIdx) {
  const cfg = idx.cfg || DEFAULT_PROFILE;
  const e = idx.entries[eIdx];
  let best = null;
  for (const qn of q.names) {
    for (const ni of e.names) {
      const n = idx.names[ni];
      const r = compareNames(qn.an, n.an, cfg);
      let adj = r.score;
      if (n.kind === 'weak') adj -= cfg.weakAlias;
      if (!best || adj > best.adj) best = { adj, r, qn, n };
    }
  }
  if (!best) return null;
  const factors = [];
  if (best.n.kind === 'weak' && cfg.weakAlias) factors.push({ label: 'Matched on a low-quality ("weak") alias', delta: -cfg.weakAlias });
  let score = best.adj;
  const idHit = cfg.idMatch ? q.ids.find((id) => e.ids.includes(id)) : null;
  const dob = q.type !== 'organisation' ? dobFactor(q.dob, e.dobs, cfg) : null;
  if (dob) { factors.push(dob); score += dob.delta; }
  if (q.nat.size && e.nat.size) {
    const overlap = [...q.nat].filter((c) => e.nat.has(c));
    if (overlap.length) { factors.push({ label: `Country / nationality overlap (${overlap.join(', ')})`, delta: cfg.countryMatch }); score += cfg.countryMatch; }
    else { factors.push({ label: `No country / nationality overlap (subject ${[...q.nat].join(', ')}; list ${[...e.nat].slice(0, 4).join(', ')})`, delta: -cfg.countryMismatch }); score -= cfg.countryMismatch; }
  }
  const typesKnown = q.type !== 'unknown' && e.type !== 'unknown';
  if (typesKnown && q.type !== e.type) {
    const d = (e.type === 'vessel' || e.type === 'aircraft') ? -Math.round(cfg.typeMismatch * 1.4) : -cfg.typeMismatch;
    factors.push({ label: `Entity type differs (subject ${q.type}, list ${e.type})`, delta: d });
    score += d;
  }
  if (q.gender && e.gender && q.gender !== e.gender && cfg.genderMismatch) { factors.push({ label: 'Gender differs', delta: -cfg.genderMismatch }); score -= cfg.genderMismatch; }
  if (idHit) {
    factors.push({ label: `Identifier number match (${idHit})`, delta: Math.max(0, 98 - score), strong: true });
    score = Math.max(score, 98);
  }
  score = Math.max(0, Math.min(100, score));
  return {
    entryIdx: eIdx,
    entryId: e.id,
    sourceId: e.sourceId,
    extId: e.extId,
    entryHash: e.hash,
    primaryName: e.primary,
    entityType: e.type,
    programs: e.programs,
    score: r1(score),
    nameScore: r1(best.r.score),
    matchedName: best.n.full,
    matchedKind: best.n.kind,
    queryName: best.qn.full,
    explanation: {
      engine: ENGINE_VERSION,
      profile: cfg.custom ? cfg.hash : 'recommended',
      queryName: best.qn.full,
      matchedName: best.n.full,
      matchedKind: best.n.kind,
      nameScore: r1(best.r.score),
      exact: !!best.r.exact,
      pairs: best.r.pairs,
      unmatchedQuery: best.r.unmatchedA,
      unmatchedList: best.r.unmatchedB,
      factors,
      final: r1(score),
    },
  };
}

// Screen one subject against an index. Returns hits sorted by score, at or above floor.
export function screen(idx, subject, { threshold = 85, floor = null, maxHits = null, maxCandidates = null, sourceFilter = null } = {}) {
  const cfg = idx.cfg || DEFAULT_PROFILE;
  maxHits = maxHits ?? cfg.maxHits;
  maxCandidates = maxCandidates ?? cfg.maxCandidates;
  const q = prepareQuery(subject, cfg);
  const minScore = floor ?? threshold;
  if (!q.names.length) return { hits: [], candidates: 0 };
  const acc = new Map();
  for (const qn of q.names) {
    for (const k of blockingKeys(qn.an, cfg)) {
      const post = idx.postings.get(k);
      if (!post) continue;
      const idf = Math.log(1 + idx.N / post.length);
      for (const ni of post) acc.set(ni, (acc.get(ni) || 0) + idf);
    }
  }
  let max = 0;
  for (const v of acc.values()) if (v > max) max = v;
  const cut = max * cfg.blockingCut;
  const ranked = [];
  for (const [ni, v] of acc) if (v >= cut) ranked.push([ni, v]);
  ranked.sort((a, b) => b[1] - a[1]);
  const entrySet = new Set();
  for (const [ni] of ranked.slice(0, maxCandidates)) entrySet.add(idx.names[ni].e);
  for (const id of q.ids) for (const ei of idx.idIndex.get(id) || []) entrySet.add(ei);
  const hits = [];
  for (const ei of entrySet) {
    if (sourceFilter && !sourceFilter.has(idx.entries[ei].sourceId)) continue;
    const h = scoreEntry(q, idx, ei);
    if (h && h.score >= minScore) hits.push(h);
  }
  hits.sort((a, b) => b.score - a.score);
  return { hits: hits.slice(0, maxHits), candidates: entrySet.size };
}

// Stand-alone comparison of two names for the "name tester" tool.
export function explainPair(nameA, typeA, nameB, typeB, cfg = DEFAULT_PROFILE) {
  const a = analyzeName(nameA, typeA, cfg);
  const b = analyzeName(nameB, typeB, cfg);
  const r = compareNames(a, b, cfg);
  return {
    score: r1(r.score),
    normA: a.norm,
    normB: b.norm,
    tokensA: a.tokens.map((t) => ({ t: t.t, w: t.w, cls: t.cls, phon: t.mp[0] })),
    tokensB: b.tokens.map((t) => ({ t: t.t, w: t.w, cls: t.cls, phon: t.mp[0] })),
    pairs: r.pairs,
    unmatchedA: r.unmatchedA,
    unmatchedB: r.unmatchedB,
  };
}
