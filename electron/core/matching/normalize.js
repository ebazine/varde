// Name normalisation: transliteration, cleaning and token classification.
import anyAscii from 'any-ascii';
import { doubleMetaphone } from 'double-metaphone';
import { DEFAULTS } from './profile.js';

// Company legal forms across many jurisdictions – nearly ignored when matching.
export const LEGAL_FORMS = new Set(`
ltd limited llc llp lp lllp inc incorporated corp plc pllc pc gmbh mbh ag kg kgaa ohg ug ev
sa sas sasu sarl sprl srl spa sapa scs scrl snc sca bv nv vof cv ab hb kb as asa ans oy oyj aps
is ehf hf kft zrt nyrt bt rt sro as doo dd ad ood eood sp zoo sk ooo zao oao pao ao jsc pjsc cjsc ojsc
tov pp fop dp pte pty bhd sdn tbk pt kk yk gk ltda eireli eirl sac saa saic sae sal sl slu sll
fze fzco fzc fzllc fzc dmcc wll spc llc soc sc co ltd est ste cie et cia
`.trim().split(/\s+/));

// Generic words that appear in many organisation names – down-weighted.
export const ORG_COMMON = new Set(`
company companies corporation group holding holdings international intl global general national
trading trade traders services service enterprise enterprises industries industry industrial
import export imports exports investment investments partners associates solutions consulting
consultants consultancy technologies technology tech agency bureau establishment firm foundation
association organisation organization network centre center institute society union federation
cooperative cooperatives management manufacturing logistics shipping supply supplies contractors
construction engineering development projects resources energy commercial business ventures bank
financial finance capital media africa african east west north south rwanda kigali
`.trim().split(/\s+/));

export const STOPWORDS = new Set('the of and for in on at by to a an et der die das le la les du des de van'.split(' '));

export const TITLES = new Set(`
mr mrs ms miss mx dr doctor prof professor sir dame lord lady sheikh shaykh sheik shaikh haji hajji hadji
alhaji mullah mulla maulvi maulavi mawlawi moulvi qari imam general gen col colonel maj major capt captain
lt lieutenant brig brigadier admiral adm hon honourable honorable rev reverend father fr pastor bishop
eng engr excellency he president minister ambassador senator judge justice chief
`.trim().split(/\s+/));

export const PARTICLES = new Set(`
al el ul ad ud ash at az bin ibn bint ben bou abu abou umm um van von der den de da di du del della la le
dos das do y mac st ter ten zu
`.trim().split(/\s+/));

const NON_LATIN = /[^\u0000-ɏḀ-ỿ -⁯]/;

export function normalizeText(s) {
  if (s == null) return '';
  let t = String(s).normalize('NFKC');
  t = t.replace(/[’'`´ʻʼʹ]/g, '');
  const nonLatin = NON_LATIN.test(t);
  t = anyAscii(t);
  if (nonLatin) t = t.replace(/([a-z])([A-Z])/g, '$1 $2'); // split CJK syllables "JinZhengEn"
  t = t.replace(/\b(?:[A-Za-z]\.){2,}/g, (m) => m.replace(/\./g, '')); // S.A. -> SA
  t = t.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  return t.replace(/\s+/g, ' ');
}

export function hasNonLatin(s) {
  return NON_LATIN.test(String(s || ''));
}

const phonCache = new Map();
export function phonetic(tok) {
  let r = phonCache.get(tok);
  if (r) return r;
  if (/\d/.test(tok) || tok.length < 2) r = ['', ''];
  else r = doubleMetaphone(tok);
  if (phonCache.size > 200000) phonCache.clear();
  phonCache.set(tok, r);
  return r;
}

export function guessEntityType(name) {
  const toks = normalizeText(name).split(' ');
  if (toks.some((t) => LEGAL_FORMS.has(t) && t.length > 1 && !['as', 'sa', 'ab', 'co', 'pt', 'is', 'ad', 'do', 'de'].includes(t))) return 'organisation';
  const orgWords = toks.filter((t) => ORG_COMMON.has(t)).length;
  if (orgWords >= 1 && toks.length >= 2) return 'organisation';
  return 'person';
}

// Turn a raw name into weighted, classified tokens. cfg = matching profile (weights).
export function analyzeName(raw, entityType = 'unknown', cfg = DEFAULTS) {
  // a person's dotted initials are separate names ("J.B. Smith" = "J B Smith"); for companies
  // they are usually a legal form (S.A.R.L.) and stay joined
  const pre = entityType === 'person' ? String(raw ?? '').replace(/\b([A-Za-z])\.(?=\s*[A-Za-z]\.)/g, '$1 ') : raw;
  const norm = normalizeText(pre);
  const parts = norm ? norm.split(' ') : [];
  const tokens = [];
  for (const t of parts) {
    let w = 1;
    let cls = 'name';
    if (/\d/.test(t)) cls = 'number';
    if (entityType === 'organisation' || entityType === 'vessel' || entityType === 'aircraft') {
      if (LEGAL_FORMS.has(t)) { w = cfg.wLegal; cls = 'legal'; }
      else if (STOPWORDS.has(t)) { w = 0.1; cls = 'stop'; }
      else if (ORG_COMMON.has(t)) { w = cfg.wCommon; cls = 'common'; }
    } else if (entityType === 'person') {
      if (TITLES.has(t)) { w = cfg.wTitle; cls = 'title'; }
      else if (PARTICLES.has(t)) { w = cfg.wParticle; cls = 'particle'; }
    } else {
      // type unknown: slightly more weight, since the word may be a real name part
      if (LEGAL_FORMS.has(t) && t.length > 2) { w = cfg.wLegal; cls = 'legal'; }
      else if (STOPWORDS.has(t)) { w = 0.1; cls = 'stop'; }
      else if (PARTICLES.has(t)) { w = Math.min(1, cfg.wParticle + 0.05); cls = 'particle'; }
      else if (ORG_COMMON.has(t)) { w = Math.min(1, cfg.wCommon + 0.05); cls = 'common'; }
      else if (TITLES.has(t)) { w = Math.min(1, cfg.wTitle + 0.05); cls = 'title'; }
    }
    tokens.push({ t, w, cls, mp: phonetic(t) });
  }
  return { raw: String(raw ?? ''), norm, tokens };
}

// Blocking keys used by the inverted index for candidate retrieval.
export function blockingKeys(analyzed, cfg = DEFAULTS) {
  const keys = new Set();
  const toks = analyzed.tokens;
  for (let i = 0; i < toks.length; i++) {
    const k = toks[i];
    if (k.w < 0.3 || k.t.length < 2) continue;
    keys.add('t:' + k.t);
    if (cfg.phonetic && k.mp[0] && k.mp[0].length >= 2) keys.add('m:' + k.mp[0]);
    if (k.t.length >= cfg.prefixKey) keys.add('p:' + k.t.slice(0, cfg.prefixKey));
  }
  // compounds: "abdul rahman" <-> "abdulrahman", "al qaida" <-> "alqaida"
  for (let i = 0; cfg.compounds && i < toks.length - 1; i++) {
    const c = toks[i].t + toks[i + 1].t;
    if (c.length >= 4) keys.add('t:' + c);
  }
  // single low-weight token names (e.g. "Global Trading") still need a key
  if (!keys.size && toks.length) for (const k of toks) keys.add('t:' + k.t);
  return keys;
}

export function normalizeId(s) {
  const t = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^IMO\d{7}$/.test(t) ? t.slice(3) : t; // "IMO 9876543" = "9876543"
}
