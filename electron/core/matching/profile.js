// Matching profile: every tunable parameter of the name matching engine and the
// relationship assessment, with the recommended value, the allowed range and the
// direction of risk when it is changed.
//
// risk: what happens when the value goes DOWN / UP (or is switched OFF for toggles)
//   'miss'  – listed parties may no longer be flagged (compliance risk)
//   'noise' – more false alerts for reviewers (workload risk)
//   'slow'  – screening takes longer
//   null    – no material effect in that direction
import crypto from 'node:crypto';

export const PROFILE_VERSION = 'recommended-2026.12';

export const GROUPS = [
  { id: 'alerting', label: 'Alert threshold', desc: 'When a possible match becomes an alert.' },
  { id: 'algorithms', label: 'Name comparison methods', desc: 'The algorithms that decide how alike two names are.' },
  { id: 'weights', label: 'Weight of name parts', desc: 'How much titles, particles and company words count. 1 = a full name part, 0 = ignored.' },
  { id: 'factors', label: 'Supporting information', desc: 'Points added or deducted when dates of birth, countries, identifiers, type or gender agree or differ.' },
  { id: 'search', label: 'Candidate search', desc: 'How widely the list index is searched before names are compared in detail.' },
  { id: 'relations', label: 'Relationship assessment', desc: 'Ownership and control rules used to find parties owned or controlled by listed persons.' },
];

// type: 'number' | 'bool' | 'choice'
export const PARAMS = [
  // --- alerting
  { key: 'threshold', group: 'alerting', type: 'number', def: 82, min: 60, max: 99, step: 1, label: 'Alert threshold',
    help: 'Overall score (0–100) at which a possible match becomes an alert. 82 catches common transliteration variants such as Qaddafi / Gadhafi.',
    down: 'noise', up: 'miss', upText: 'Spelling and transliteration variants that score below the new threshold are no longer flagged.', downText: 'More weak similarities become alerts.' },
  { key: 'nearMissGap', group: 'alerting', type: 'number', def: 15, min: 0, max: 30, step: 1, label: 'Near misses shown in name checks (points below threshold)',
    help: 'A name check also lists entries scoring up to this many points below the threshold, so officers see what nearly matched.',
    down: null, up: null },
  { key: 'maxHits', group: 'alerting', type: 'number', def: 15, min: 5, max: 50, step: 1, label: 'Maximum possible matches kept per party',
    help: 'Only the highest-scoring entries are kept for each party in a screening run.',
    down: 'miss', up: 'noise', downText: 'A party resembling many listed entries may have lower-scoring true matches cut off.' },

  // --- algorithms
  { key: 'jaroWinkler', group: 'algorithms', type: 'bool', def: true, label: 'Jaro-Winkler similarity',
    help: 'Rewards names that agree in their first letters and tolerates typing errors. Averaged with Damerau-Levenshtein.',
    off: 'miss', offText: 'Spelling variants and typing errors score lower.' },
  { key: 'jwPrefix', group: 'algorithms', type: 'number', def: 0.1, min: 0, max: 0.25, step: 0.01, label: 'Jaro-Winkler prefix bonus',
    help: 'Extra credit for a shared beginning (0.1 is the standard value; 0.25 is the mathematical maximum).',
    down: 'miss', up: 'noise' },
  { key: 'levenshtein', group: 'algorithms', type: 'bool', def: true, label: 'Damerau-Levenshtein edit distance',
    help: 'Counts inserted, deleted, replaced and swapped letters. Keeps short names and names with a shared beginning from looking more alike than they are.',
    off: 'noise', offText: 'Names that only share their first letters (Smith / Smithers) score higher.' },
  { key: 'phonetic', group: 'algorithms', type: 'bool', def: true, label: 'Double Metaphone (sound-alike)',
    help: 'Treats names that sound alike as close (Mohamed / Muhammad, Philips / Filipps) and uses sound keys to find candidates.',
    off: 'miss', offText: 'Sound-alike spellings score lower and some are no longer found at all.' },
  { key: 'phoneticBoost', group: 'algorithms', type: 'number', def: 0.1, min: 0, max: 0.2, step: 0.01, label: 'Sound-alike bonus',
    help: 'How much a shared sound key raises the similarity of two name parts.',
    down: 'miss', up: 'noise' },
  { key: 'trigram', group: 'algorithms', type: 'bool', def: true, label: 'Trigram check for names of different length',
    help: 'Stops a short name being rated as nearly identical to a longer name that merely starts the same way (Smith / Smithson).',
    off: 'noise', offText: 'Short names inside longer ones are rated as close matches.' },
  { key: 'affixGuard', group: 'algorithms', type: 'bool', def: true, label: 'Shared name-part guard',
    help: 'Names sharing only a common prefix or ending (Niyonzima / Niyonsaba, Mukamana / Mukandoli, Ivanovich / Petrovich) are compared on the remaining part.',
    off: 'noise', offText: 'Different names that share a common prefix or ending are rated as near-identical – frequent false alerts for Great Lakes, Arabic and Slavic names.' },
  { key: 'compounds', group: 'algorithms', type: 'bool', def: true, label: 'Joined and split names',
    help: 'Matches names written together or apart (Abdul Rahman / Abdulrahman, Sea Breeze / Seabreeze).',
    off: 'miss', offText: 'Joined and split spellings of the same name are no longer matched.' },
  { key: 'initials', group: 'algorithms', type: 'number', def: 0.72, min: 0, max: 0.9, step: 0.01, label: 'Similarity of an initial to a full name',
    help: 'How alike "J." and "Jean" are considered.',
    down: 'miss', up: 'noise' },
  { key: 'tokenMin', group: 'algorithms', type: 'number', def: 0.7, min: 0.5, max: 0.9, step: 0.01, label: 'Minimum similarity for two name parts to count as a pair',
    help: 'Below this, two name parts are treated as different names.',
    down: 'noise', up: 'miss' },
  { key: 'extraNames', group: 'algorithms', type: 'number', def: 0.5, min: 0, max: 1, step: 0.05, label: 'Weight of extra names once two names agree',
    help: 'Middle names and extra family names often appear on one side only. Once two real name parts agree, unmatched parts count this much.',
    down: 'noise', up: 'miss', upText: 'A missing middle name lowers the score more, so incomplete records are missed.' },
  { key: 'weakCap', group: 'algorithms', type: 'number', def: 45, min: 30, max: 70, step: 1, label: 'Maximum score when no real name part agrees',
    help: 'Caps the score when only titles, particles, legal forms or common company words agree.',
    down: null, up: 'noise' },

  // --- weights
  { key: 'wTitle', group: 'weights', type: 'number', def: 0.05, min: 0, max: 1, step: 0.05, label: 'Titles (Dr, Sheikh, General)', down: null, up: 'noise' },
  { key: 'wParticle', group: 'weights', type: 'number', def: 0.25, min: 0, max: 1, step: 0.05, label: 'Particles (al, bin, van, de)', down: null, up: 'noise' },
  { key: 'wLegal', group: 'weights', type: 'number', def: 0.05, min: 0, max: 1, step: 0.05, label: 'Legal forms (Ltd, SARL, LLC)',
    down: null, up: 'miss', upText: 'A company registered under a different legal form (FZE / LLC) scores lower.' },
  { key: 'wCommon', group: 'weights', type: 'number', def: 0.35, min: 0, max: 1, step: 0.05, label: 'Common company words (Trading, Services, General)',
    down: 'miss', up: 'noise' },
  { key: 'weakAlias', group: 'weights', type: 'number', def: 8, min: 0, max: 30, step: 1, label: 'Deduction for matching a low-quality alias (points)',
    help: 'Lists mark some aliases as weak or low quality.', down: 'noise', up: 'miss' },

  // --- supporting information
  { key: 'dobExact', group: 'factors', type: 'number', def: 10, min: 0, max: 25, step: 1, label: 'Same date of birth (points added)', down: 'miss', up: 'noise' },
  { key: 'dobYear', group: 'factors', type: 'number', def: 5, min: 0, max: 15, step: 1, label: 'Same year of birth (points added)', down: 'miss', up: 'noise' },
  { key: 'dobConflict', group: 'factors', type: 'number', def: 15, min: 0, max: 40, step: 1, label: 'Clearly different date of birth (points deducted)',
    help: 'Applied when birth years differ by three years or more.', down: 'noise', up: 'miss', upText: 'A wrong or false date of birth in your records can hide a true match.' },
  { key: 'countryMatch', group: 'factors', type: 'number', def: 3, min: 0, max: 15, step: 1, label: 'Shared nationality or country (points added)', down: 'miss', up: 'noise' },
  { key: 'countryMismatch', group: 'factors', type: 'number', def: 4, min: 0, max: 20, step: 1, label: 'No shared nationality or country (points deducted)',
    down: 'noise', up: 'miss', upText: 'Listed persons often hold several nationalities or operate through other countries.' },
  { key: 'typeMismatch', group: 'factors', type: 'number', def: 25, min: 0, max: 60, step: 1, label: 'Individual versus organisation (points deducted)',
    down: 'noise', up: 'miss', upText: 'A party recorded with the wrong type in your data can no longer be matched.' },
  { key: 'genderMismatch', group: 'factors', type: 'number', def: 6, min: 0, max: 20, step: 1, label: 'Different gender (points deducted)', down: 'noise', up: 'miss' },
  { key: 'idMatch', group: 'factors', type: 'bool', def: true, label: 'Same passport, registration or IMO number raises the score to 98',
    off: 'miss', offText: 'A party whose name was changed or misspelt is no longer caught by its identifier number.' },

  // --- candidate search
  { key: 'maxCandidates', group: 'search', type: 'number', def: 400, min: 50, max: 3000, step: 50, label: 'Candidates compared per name',
    down: 'miss', up: 'slow', downText: 'Common names are compared with fewer list entries, so a true match can be skipped.' },
  { key: 'blockingCut', group: 'search', type: 'number', def: 0.35, min: 0.1, max: 0.8, step: 0.05, label: 'Candidate cut-off (share of the best candidate\'s key score)',
    down: 'slow', up: 'miss' },
  { key: 'prefixKey', group: 'search', type: 'number', def: 5, min: 3, max: 8, step: 1, label: 'Letters used for the prefix search key',
    down: 'slow', up: 'miss' },

  // --- relationships
  { key: 'relOwnershipPct', group: 'relations', type: 'number', def: 50, min: 10, max: 100, step: 1, label: 'Ownership share that makes an entity count as listed (%)',
    help: 'The EU, UK and US treat an entity owned 50 % or more by listed persons as subject to the same restrictions.',
    down: 'noise', up: 'miss' },
  { key: 'relRule', group: 'relations', type: 'choice', def: 'gte', label: 'How the ownership share is applied',
    options: [{ id: 'gte', label: '50 % or more (US OFAC – catches exactly 50 %)' }, { id: 'gt', label: 'More than 50 % (EU and UK wording)' }],
    changeRisk: 'miss', changeText: 'An entity owned exactly at the threshold is no longer flagged – OFAC would still treat it as blocked.' },
  { key: 'relMinorityPct', group: 'relations', type: 'number', def: 25, min: 0, max: 50, step: 1, label: 'Significant minority ownership flagged for information (%)', down: 'noise', up: 'miss' },
  { key: 'relAggregate', group: 'relations', type: 'bool', def: true, label: 'Add up holdings of several listed owners',
    off: 'miss', offText: 'Two listed owners with 30 % and 25 % are no longer treated as owning 55 %.' },
  { key: 'relIndirect', group: 'relations', type: 'bool', def: true, label: 'Follow ownership through companies that count as listed',
    off: 'miss', offText: 'Subsidiaries of companies owned by listed persons are no longer found.' },
  { key: 'relPotential', group: 'relations', type: 'bool', def: true, label: 'Warn about owners with unresolved possible matches',
    off: 'miss', offText: 'Ownership by parties whose alerts are still open is not reported until those alerts are decided.' },
  { key: 'relControl', group: 'relations', type: 'bool', def: true, label: 'Flag control (directors, managers, signatories, beneficial owners)',
    off: 'miss', offText: 'Entities controlled – but not owned – by listed persons are no longer flagged.' },
  { key: 'relWork', group: 'relations', type: 'bool', def: true, label: 'Flag work links (employees, consultants, agents, subcontractors)',
    off: 'miss', offText: 'A consultant or employee working through a listed company – or a company engaging a listed person – is no longer flagged.' },
  { key: 'relAssociations', group: 'relations', type: 'bool', def: true, label: 'Report family members and close associates', off: 'miss' },
  { key: 'relScreenExternal', group: 'relations', type: 'bool', def: true, label: 'Screen related parties that are not in a population by name',
    off: 'miss', offText: 'Owners and directors entered only as names are no longer checked against the lists.' },
];

export const PARAM_BY_KEY = Object.fromEntries(PARAMS.map((p) => [p.key, p]));
export const DEFAULTS = Object.freeze(Object.fromEntries(PARAMS.map((p) => [p.key, p.def])));

function clean(p, v) {
  if (v === undefined || v === null || v === '') return p.def;
  if (p.type === 'bool') return v === true || v === 'true' || v === 1;
  if (p.type === 'choice') return p.options.some((o) => o.id === v) ? v : p.def;
  const n = Number(v);
  if (!Number.isFinite(n)) return p.def;
  return Math.min(p.max, Math.max(p.min, n));
}

// Full profile from stored overrides (only keys that differ from the default are stored).
export function resolveProfile(overrides = {}, threshold = undefined) {
  const cfg = {};
  for (const p of PARAMS) cfg[p.key] = clean(p, overrides?.[p.key]);
  if (threshold !== undefined && threshold !== null) cfg.threshold = clean(PARAM_BY_KEY.threshold, threshold);
  // at least one string metric must remain
  if (!cfg.jaroWinkler && !cfg.levenshtein) cfg.levenshtein = true;
  cfg.hash = profileHash(cfg);
  cfg.custom = changedKeys(cfg).length > 0;
  return Object.freeze(cfg);
}

export function changedKeys(cfg) {
  return PARAMS.filter((p) => cfg[p.key] !== p.def).map((p) => p.key);
}

export function overridesOf(cfg) {
  return Object.fromEntries(changedKeys(cfg).filter((k) => k !== 'threshold').map((k) => [k, cfg[k]]));
}

export function profileHash(cfg) {
  const s = PARAMS.filter((p) => p.key !== 'threshold').map((p) => `${p.key}=${cfg[p.key]}`).join(';');
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);
}

export const DEFAULT_PROFILE = resolveProfile({});

// Read the profile in force from the database settings.
export function getProfile(store) {
  return resolveProfile(store.getSetting('matching.profile', {}) || {}, store.getSetting('matching.threshold', DEFAULTS.threshold));
}

// Warnings for a draft compared with the recommended values.
export function assessRisk(cfg) {
  const out = [];
  for (const p of PARAMS) {
    const v = cfg[p.key];
    if (v === p.def) continue;
    let risk = null, text = null;
    if (p.type === 'bool') {
      if (!v) { risk = p.off || null; text = p.offText || null; } else { risk = null; }
    } else if (p.type === 'choice') {
      risk = p.changeRisk || null; text = p.changeText || null;
    } else if (v > p.def) { risk = p.up; text = p.upText; } else { risk = p.down; text = p.downText; }
    out.push({
      key: p.key, group: p.group, label: p.label, value: v, recommended: p.def, risk,
      text: text || (risk === 'miss' ? 'Listed parties may no longer be flagged.' : risk === 'noise' ? 'Expect more false alerts to review.' : risk === 'slow' ? 'Screening runs take longer.' : 'Minor effect.'),
    });
  }
  const order = { miss: 0, noise: 1, slow: 2 };
  out.sort((a, b) => (order[a.risk] ?? 3) - (order[b.risk] ?? 3));
  return out;
}

// One line for run records and reports.
export function profileSummary(cfg) {
  const keys = changedKeys(cfg);
  return {
    version: PROFILE_VERSION,
    hash: cfg.hash,
    custom: keys.length > 0,
    threshold: cfg.threshold,
    changed: keys.map((k) => ({ key: k, label: PARAM_BY_KEY[k].label, value: cfg[k], recommended: PARAM_BY_KEY[k].def })),
    // every value in force, so reports can state the full method even if the recommended values change later
    values: Object.fromEntries(PARAMS.map((p) => [p.key, cfg[p.key]])),
  };
}

export function describeValue(p, v) {
  if (p.type === 'bool') return v ? 'On' : 'Off';
  if (p.type === 'choice') return p.options.find((o) => o.id === v)?.label || v;
  return String(v);
}

// Metadata for the interface (no functions).
export function profileMeta() {
  return { version: PROFILE_VERSION, groups: GROUPS, params: PARAMS, defaults: DEFAULTS };
}
