// Finding parties (people and organisations) in free text: a pasted list of names, an e-mail,
// meeting minutes, a procurement report, or the text of a PDF or Word document without tables.
// Rule-based and transparent: every candidate keeps the line it came from and a confidence,
// and nothing is imported until a person has reviewed the list.
import countries from 'i18n-iso-countries';
import { parseDate } from './util.js';
import { sniffDelimiter, parseDelimited } from './tables.js';

const ORG_SUFFIX = /\b(ltd|limited|llc|l\.l\.c|inc|incorporated|corp|corporation|co|company|plc|pty|gmbh|ag|sa|s\.a|sarl|s\.a\.r\.l|sas|srl|spa|bv|nv|ab|as|oy|aps|kg|lp|llp|ltda|cie|et\s+cie|cooperative|co-?op|coop|cooperatives?|association|associations|asbl|foundation|fondation|trust|ngo|ong|society|union|federation|network|council|alliance|initiative|institute|institution|university|college|school|academy|hospital|clinic|bank|ministry|agency|authority|commission|office|enterprises?|holdings?|group|partners|trading|traders|services|solutions|consult(?:ing|ants|ancy)?|construction|builders|engineering|logistics|transport|motors|supplies|suppliers|distributors?|industries|international|investments?|ventures|hotel|lodge|restaurant|catering|pharmacy|printers|printing|media|security|travel|tours|agencies|centre|center|church|mission|project|programme|program|fund)\.?$/i;
const ORG_WORD = /\b(ltd|limited|llc|inc|plc|gmbh|sarl|s\.a\.|cooperative|coop|association|foundation|trust|ngo|ministry|bank|university|hospital|company|enterprises?|holdings|trading|services|solutions|consulting|construction|logistics|supplies|network|council|federation|union|alliance|institute|agency|authority|commission|hotel|pharmacy)\b/i;
const HONORIFIC = /^(mr|mrs|ms|miss|mx|dr|prof|eng|hon|rev|fr|sr|sir|madam|mme|mlle|m|me|dame|lady|lord|amb|ambassador|gen|col|maj|capt|lt|sgt|chief|sheikh|sheik|mullah|maulavi|haji)\.?$/i;
const ROLE = /\b(consultants?|contractors?|suppliers?|vendors?|directors?|board members?|chair(?:person|man|woman)?|treasurer|secretary|trustees?|managers?|officers?|accountants?|coordinators?|drivers?|guards?|cleaners?|staff|employees?|volunteers?|interns?|partners?|grantees?|sub-?grantees?|beneficiar(?:y|ies)|landlords?|auditors?|lawyers?|advisers?|advisors?|trainers?|facilitators?|translators?|interpreters?)\b/i;
const NOISE = /^(present|attendees|participants|apologies|absent|agenda|minutes|item|items|dear|hi|hello|regards|kind regards|best regards|best|thanks|thank you|sincerely|yours|cc|bcc|from|to|sent|date|subject|re|fw|fwd|attachments?|page \d+|total|subtotal|amount|signed|signature|approved by|prepared by|reviewed by|annex|appendix|table|figure|note|notes|source)\b/i;
const GENERIC = new Set(['finance', 'administration', 'admin', 'procurement', 'programme', 'programmes', 'program', 'programs', 'operations', 'human', 'resources', 'hr', 'department', 'unit', 'team', 'office', 'management', 'logistics', 'communications', 'monitoring', 'evaluation', 'accounts', 'accounting', 'legal', 'compliance', 'audit', 'internal', 'board', 'committee', 'director', 'directors', 'staff', 'list', 'vendors', 'suppliers', 'consultants', 'partners', 'contracts', 'contract', 'register', 'annex', 'schedule', 'summary', 'report', 'quarter', 'q1', 'q2', 'q3', 'q4', 'total', 'name', 'names', 'country', 'date', 'signed', 'approved', 'yes', 'no', 'n/a', 'na', 'and', '&', 'of', 'the']);
const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATE_RE = new RegExp(`\\b(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4}|\\d{1,2}\\s+(?:${MONTHS})\\.?\\s+\\d{4}|(?:${MONTHS})\\.?\\s+\\d{1,2},?\\s+\\d{4})\\b`, 'i');
const MONTH_YEAR = new RegExp(`^(?:\\d{1,2}\\s+)?(?:${MONTHS})\\.?,?\\s+\\d{2,4}$`, 'i');
const DOB_RE = new RegExp(`\\b(?:born(?:\\s+on)?|b\\.|dob|d\\.o\\.b\\.?|date of birth)\\s*[:\\-]?\\s*(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4}|\\d{1,2}\\s+(?:${MONTHS})\\.?\\s+\\d{4}|(?:${MONTHS})\\.?\\s+\\d{1,2},?\\s+\\d{4}|(?:19|20)\\d{2})`, 'i');
const ID_RE = /\b(tin|tax\s*(?:id|no|number)|vat(?:\s*no)?|reg(?:istration)?\.?\s*(?:no\.?|number|#)?|rdb\s*(?:no|number)?|company\s*(?:no|number)|passport(?:\s*(?:no|number))?|national\s*id(?:\s*(?:no|number))?|nid|id\s*(?:no|number|#)|licen[cs]e\s*(?:no|number))\s*[:#.\-]?\s*([A-Z0-9][A-Z0-9\-/.]{3,24})/i;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const PHONE_RE = /(?:\+|00)?\d[\d\s().-]{7,}\d/g;

// Country names in English (plus a few common short forms), longest first.
const COUNTRY_NAMES = (() => {
  const out = [];
  const names = countries.getNames('en', { select: 'all' });
  for (const [code, list] of Object.entries(names)) for (const n of [].concat(list)) out.push([n.toLowerCase(), code]);
  for (const [n, c] of [['drc', 'CD'], ['dr congo', 'CD'], ['congo-kinshasa', 'CD'], ['congo-brazzaville', 'CG'], ['uk', 'GB'], ['great britain', 'GB'], ['england', 'GB'], ['usa', 'US'], ['u.s.', 'US'], ['united states', 'US'], ['uae', 'AE'], ['ivory coast', 'CI'], ['tanzania', 'TZ'], ['south sudan', 'SS'], ['burma', 'MM'], ['russia', 'RU'], ['syria', 'SY'], ['iran', 'IR'], ['north korea', 'KP'], ['south korea', 'KR'], ['laos', 'LA'], ['vietnam', 'VN'], ['bolivia', 'BO'], ['venezuela', 'VE'], ['moldova', 'MD'], ['palestine', 'PS'], ['eswatini', 'SZ'], ['swaziland', 'SZ'], ['czech republic', 'CZ'], ['türkiye', 'TR'], ['turkey', 'TR']]) out.push([n, c]);
  return out.sort((a, b) => b[0].length - a[0].length);
})();

const SHORT_COUNTRY = new Set(['drc', 'uk', 'usa', 'uae']);
export function findCountry(s) {
  const t = ` ${String(s || '').toLowerCase().replace(/[^a-zÀ-ɏ .'-]/g, ' ').replace(/\s+/g, ' ')} `;
  for (const [n, c] of COUNTRY_NAMES) if ((n.length > 3 || SHORT_COUNTRY.has(n)) && t.includes(` ${n} `)) return { code: c, name: n };
  return null;
}

const cap = (w) => /^[A-ZÀ-ɏ]/.test(w);
const isUpperWord = (w) => w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w);
const CONNECT = /^(and|&|of|de|du|des|la|le|les|del|della|van|von|der|den|da|do|dos|das|bin|ibn|al|el|y|e|et|for|the|pour|wa)$/i;

// Guess whether a name is a person or an organisation.
export function guessType(name) {
  const n = String(name).trim();
  const words = n.split(/\s+/);
  if (ORG_SUFFIX.test(n) || ORG_WORD.test(n)) return 'organisation';
  if (/\d/.test(n) && words.length <= 4) return 'organisation';
  if (words.length >= 2 && words.length <= 5 && words.every((w) => cap(w) || CONNECT.test(w) || /^[A-Z]\.?$/.test(w))) return 'person';
  return 'unknown';
}

// A plausible party name: starts with a capital, has letters, is not a sentence.
function looksLikeName(s) {
  const n = String(s || '').trim();
  if (n.length < 3 || n.length > 90) return false;
  if (!/[A-Za-zÀ-ɏ]{2}/.test(n)) return false;
  if (NOISE.test(n)) return false;
  if (DATE_RE.test(n) && n.replace(DATE_RE, '').trim().length < 3) return false;
  if (MONTH_YEAR.test(n)) return false;
  const words = n.split(/\s+/);
  if (words.length > 9) return false;
  if (!cap(words[0]) && !/^\d/.test(words[0])) return false;
  if (words.every((w) => GENERIC.has(w.toLowerCase().replace(/[^a-z&/0-9]/g, '')))) return false;
  // mostly capitalised words (allowing connectors)
  const capd = words.filter((w) => cap(w) || /^\d/.test(w) || CONNECT.test(w) || /^[&.,()-]+$/.test(w)).length;
  return capd / words.length >= 0.7;
}

function cleanName(s) {
  return String(s || '')
    .replace(EMAIL_RE, ' ').replace(PHONE_RE, ' ')
    .replace(/\s*\((?:the\s+)?(?:supplier|vendor|consultant|contractor|partner)\)\s*/gi, ' ')
    .replace(/^[\s"'“”‘’(\[]+|[\s"'“”‘’)\],;:.\-–—]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripBullet(line) {
  return line.replace(/^\s*(?:[-*•·▪◦–—>]+|\(?\d{1,3}[.)]|\(?[a-z][.)]|[ivx]{1,4}[.)])\s+/i, '').trim();
}

function attributes(text, name) {
  const rest = ` ${String(text).replace(name, ' ')} `;
  const out = {};
  const dob = DOB_RE.exec(rest);
  if (dob) out.dob = parseDate(dob[1], { dayFirst: true })?.value || dob[1];
  const id = ID_RE.exec(rest);
  if (id) {
    const kind = /passport|national|nid|^id/i.test(id[1]) ? 'id_number' : 'registration_no';
    out[kind] = id[2].replace(/[.,;]$/, '');
  }
  const c = findCountry(rest);
  if (c) out.country = c.code;
  const role = ROLE.exec(rest);
  if (role) out.role = role[1].replace(/s$/i, '').toLowerCase();
  return out;
}

// Names in running prose: organisations ending in a legal form, and people introduced by a
// title or a role ("consultant Jean Bosco Habimana", "Dr. Amina Okafor").
function fromProse(line) {
  const found = [];
  const tokens = line.replace(EMAIL_RE, ' ').split(/(\s+|[,;:()"“”])/).filter((t) => t && t.trim() && !/^[,;:()"“”]$/.test(t));
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i].replace(/[.,;:]+$/, '');
    // organisations: a run of capitalised words that ends in a legal form or org word
    if (cap(w) || isUpperWord(w)) {
      let j = i;
      const run = [];
      while (j < tokens.length) {
        const t = tokens[j].replace(/[,;:]+$/, '');
        // "… Foods Ltd and Great Lakes Ltd": a legal form ends the name
        if (run.length && CONNECT.test(t) && ORG_SUFFIX.test(run[run.length - 1])) break;
        if (cap(t) || isUpperWord(t) || /^\d/.test(t) || (run.length && CONNECT.test(t) && tokens[j + 1] && cap(tokens[j + 1]) && !HONORIFIC.test(tokens[j + 1].replace(/\.$/, '')))) { run.push(t); j++; } else break;
        if (/[,;:]$/.test(tokens[j - 1])) break;
      }
      // trim to the last legal-form word
      for (let k = run.length; k >= 2; k--) {
        const cand = run.slice(0, k).join(' ').replace(/[.]+$/, '');
        const prevTok = (tokens[i - 1] || '').replace(/[.,]$/, '');
        const introduced = ROLE.test(prevTok) || HONORIFIC.test(prevTok) || HONORIFIC.test(run[0].replace(/\.$/, ''));
        // "consultant Samuel Mugisha of Bright Path Builders Ltd": the person, then their company
        const ofIdx = run.slice(0, k).findIndex((x, n) => n >= 2 && /^(of|at|from|for|with)$/i.test(x));
        if (ORG_SUFFIX.test(cand) && (!HONORIFIC.test(run[0].replace(/\.$/, '')) || ofIdx > 0)) {
          let start = run.findIndex((x) => !/^(the|a|an|our|their|messrs)$/i.test(x));
          // "consultant Jean Bosco Habimana and Kigali Fresh Foods Ltd": a person, then the organisation
          const lastAnd = run.slice(0, k).map((x) => x.toLowerCase()).lastIndexOf('and');
          if (lastAnd > 0 && introduced && k - lastAnd - 1 >= 2) start = lastAnd + 1;
          if (ofIdx > 0 && introduced && k - ofIdx - 1 >= 2) start = Math.max(start, ofIdx + 1);
          const name = run.slice(Math.max(0, start), k).join(' ');
          if (name.split(' ').length >= 2) found.push({ name, type: 'organisation', confidence: 'high', how: 'legal form' });
          break;
        }
      }
      // people: honorific or role + two to four capitalised words
      const prev = (tokens[i - 1] || '').replace(/[.,]$/, '');
      if (HONORIFIC.test(w) || ROLE.test(prev)) {
        const startIdx = HONORIFIC.test(w) ? i + 1 : i;
        const nm = [];
        for (let k = startIdx; k < tokens.length && nm.length < 5; k++) {
          const t = tokens[k].replace(/[.,;:]+$/, '');
          if ((cap(t) || isUpperWord(t)) && !ORG_WORD.test(t) && !HONORIFIC.test(t)) nm.push(t); else if (nm.length && /^(de|du|van|von|der|bin|ibn|al|el|da|dos)$/i.test(t) && tokens[k + 1] && cap(tokens[k + 1])) nm.push(t); else break;
          if (/[,;:]$/.test(tokens[k])) break;
        }
        while (nm.length && CONNECT.test(nm[nm.length - 1])) nm.pop();
        // "partner Inzira Civil Society Network" is an organisation, found above
        const ahead = tokens.slice(startIdx, startIdx + nm.length + 2).map((x) => x.replace(/[.,;:]+$/, '')).join(' ');
        if (nm.length >= 2 && !ORG_SUFFIX.test(ahead) && !ORG_WORD.test(ahead)) found.push({ name: nm.join(' '), type: 'person', confidence: HONORIFIC.test(w) ? 'high' : 'medium', how: HONORIFIC.test(w) ? 'title' : `after "${prev}"` });
      }
      i = Math.max(i, j - 1);
    }
  }
  return found;
}

// Is the text a table (rows copied from Excel, a CSV, tab-separated text)?
export function looksTabular(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return null;
  const tabs = lines.filter((l) => l.includes('\t')).length;
  if (tabs / lines.length >= 0.6) return { delimiter: '\t' };
  const { delimiter } = sniffDelimiter(lines.slice(0, 25).join('\n'));
  if (delimiter === ',' ) {
    // commas are common in prose and names ("Smith, John"): require a consistent column count of three or more
    const counts = lines.slice(0, 25).map((l) => parseDelimited(l, ',')[0]?.length || 1);
    const same = counts.filter((c) => c === counts[0]).length / counts.length;
    if (counts[0] >= 3 && same >= 0.8) return { delimiter: ',' };
    return null;
  }
  const counts = lines.slice(0, 25).map((l) => l.split(delimiter).length);
  const same = counts.filter((c) => c === counts[0]).length / counts.length;
  return counts[0] >= 2 && same >= 0.8 ? { delimiter } : null;
}

// Main entry: text in, candidate parties out.
// A few words either side of a name, for the review list.
function snippetAround(line, name) {
  const at = line.indexOf(name);
  if (at < 0) return line;
  const from = Math.max(0, line.lastIndexOf(' ', Math.max(0, at - 40)));
  const to = line.indexOf(' ', Math.min(line.length, at + name.length + 45));
  return `${from > 0 ? '…' : ''}${line.slice(from, to < 0 ? line.length : to).trim()}${to > 0 ? '…' : ''}`;
}

// Join lines that a PDF or an e-mail client wrapped in the middle of a sentence.
function reflow(lines) {
  const out = [];
  for (const l of lines) {
    const t = l.trim();
    const prev = out[out.length - 1];
    const bullet = /^\s*(?:[-*•·▪◦–—>]+|\(?\d{1,3}[.)]|\(?[a-z][.)])\s+/i.test(l);
    const labelled = /^[A-Z][\w ()/-]{0,30}:\s/.test(t) || /^\d{1,3}[.)]\s/.test(t);
    // short "Name – Company – Role" rows are complete items, not wrapped sentences
    const listRow = prev && /\s[–—|]\s|\t/.test(prev) && prev.trim().split(/\s+/).length <= 14 && !/^[a-z]/.test(t);
    if (prev && t && !bullet && !labelled && !listRow && prev.trim().length >= 45 && !/[.:;!?]$/.test(prev.trim()) && !/^(dear|kind|best|regards)\b/i.test(t)) out[out.length - 1] = `${prev.trim()} ${t}`;
    else out.push(l);
  }
  return out;
}

const LIST_LABEL = /^(present|attendees|participants|members|board members?|board|directors|signatories|trustees|consultants|suppliers|vendors|contractors|partners|staff|team|panel|evaluation committee|committee members|beneficiaries|shareholders|owners)\s*(?:\([^)]*\))?\s*:\s*(.+)$/i;

export function extractParties(text, { source = 'text' } = {}) {
  const raw = String(text || '').replace(/\r/g, '').replace(/\u00a0/g, ' ');
  // "Present: A (Finance), B and C" – each name becomes a list item
  const lines = reflow(raw.split('\n')).flatMap((l) => {
    const m = LIST_LABEL.exec(stripBullet(l).trim());
    if (!m) return [l];
    return m[2].replace(/\.$/, '').split(/\s*(?:,|;|\band\b|&)\s*(?![^()]*\))/).map((x) => x.trim()).filter(Boolean).map((x) => `- ${x}`);
  });
  const out = new Map();
  const add = (c, line, lineNo) => {
    const name = cleanName(c.name);
    if (!looksLikeName(name)) return;
    const key = name.toLowerCase().replace(/[^a-z0-9À-ɏ]+/g, ' ').trim();
    if (!key || key.length < 3) return;
    // details are read near the name: the whole item in a list, the same clause in prose
    let ctx = line;
    if (c.how !== 'list item') {
      const at = line.indexOf(c.name);
      if (at >= 0) {
        const pre = line.slice(Math.max(0, at - 30), at);
        const cut = Math.max(pre.lastIndexOf(' and '), pre.lastIndexOf(', '), pre.lastIndexOf('. '));
        ctx = pre.slice(cut >= 0 ? cut + 2 : 0) + line.slice(at, at + c.name.length + 70).split(/\s(?:and|or)\s|[.;](?:\s|$)/)[0];
      }
    }
    const attrs = attributes(ctx, c.name);
    const type = c.type && c.type !== 'unknown' ? c.type : guessType(name);
    const prev = out.get(key);
    if (prev) { prev.mentions++; for (const [k, v] of Object.entries(attrs)) if (!prev[k]) prev[k] = v; return; }
    out.set(key, {
      name, entity_type: type, ...attrs, ...(c.company ? { company: c.company } : {}), confidence: c.confidence || (type === 'unknown' ? 'low' : 'medium'), how: c.how || 'line',
      line: lineNo + 1, source: (c.how === 'list item' ? String(line) : snippetAround(line, c.name)).trim().slice(0, 180), mentions: 1,
    });
  };
  // a header row such as "Name | Country" in a short list is skipped
  lines.forEach((rawLine, i) => {
    const line = stripBullet(rawLine).replace(/\s+/g, ' ').trim();
    if (!line || line.length < 3) return;
    const words = line.split(' ');
    const plain = line.replace(/\b(mr|mrs|ms|dr|prof|eng|hon|rev|st|no|ltd|inc|co|corp|jr|sr)\./gi, '$1');
    const sentence = words.length > 12 || /[.!?]\s+[A-Z]/.test(plain) || /^(we|i|our|the|this|please|kindly|in|on|at|for|as|it|they|he|she)\b/i.test(line);
    if (!sentence) {
      // list item: the name is the first part, details follow after a separator or in brackets
      const parts = line.replace(/\s*\(([^)]*)\)?/g, ' – $1').split(/\s*(?:\t|\s\|\s|;|\s[–—-]\s|:\s)\s*/).filter(Boolean);
      let first = parts[0];
      // "Surname, First names" is kept together when both halves look like names
      const comma = first.split(/\s*,\s*/);
      if (comma.length === 2 && looksLikeName(comma[0]) && looksLikeName(comma[1]) && comma[0].split(' ').length <= 2 && !ORG_SUFFIX.test(first)) first = `${comma[1]} ${comma[0]}`;
      else if (comma.length >= 2) {
        // "Kigali Fresh Foods Ltd, Kigali, Rwanda": keep "Ltd, Kigali"-style legal suffix parts
        first = ORG_SUFFIX.test(comma.slice(0, 2).join(' ')) && comma[1].split(' ').length === 1 && ORG_SUFFIX.test(comma[1]) ? comma.slice(0, 2).join(', ') : comma[0];
      }
      if (HONORIFIC.test(first.split(' ')[0])) first = first.split(' ').slice(1).join(' ');
      if (looksLikeName(first)) {
        // "Jean Uwimana – Imena Consulting Ltd – lead consultant": the company in the same item
        const company = guessType(first) === 'person' ? parts.slice(1).map((x) => cleanName(x)).find((x) => ORG_SUFFIX.test(x) && looksLikeName(x)) : null;
        add({ name: first, confidence: guessType(first) === 'unknown' ? 'low' : 'high', how: 'list item', company }, line, i);
        return;
      }
    }
    for (const c of fromProse(line)) add(c, line, i);
  });
  const result = [...out.values()];
  // a person and a company named in the same sentence are probably linked: the nearest company wins
  for (const p of result) {
    if (p.entity_type !== 'person' || p.company) continue;
    const text = stripBullet(lines[p.line - 1] || '').replace(/\s+/g, ' ');
    const at = text.indexOf(p.name);
    if (at < 0) continue;
    // only a company right next to the person: "X of Y Ltd", "X (Y Ltd)", "Y Ltd's director X"
    const gap = (o) => {
      const ot = text.indexOf(o.name);
      const g = ot > at ? text.slice(at + p.name.length, ot) : text.slice(ot + o.name.length, at);
      return g.length <= 32 && !/\b(and|together|while|whereas|but|also)\b|[.;]/i.test(g) ? g.length : Infinity;
    };
    const orgs = result.filter((o) => o.entity_type === 'organisation' && o.line === p.line && text.includes(o.name) && gap(o) < Infinity);
    if (!orgs.length) continue;
    orgs.sort((a, b) => gap(a) - gap(b));
    p.company = orgs[0].name;
  }
  return result;
}

export const CANDIDATE_HEADERS = ['Name', 'Type', 'Date of birth', 'Country', 'Passport / national ID', 'Registration no', 'Role', 'Linked company', 'Notes'];

// Candidates (as reviewed by the user) to a table the normal import understands.
export function candidatesToTable(candidates, { sourceLabel = 'pasted text' } = {}) {
  const typeLabel = { person: 'Individual', organisation: 'Organisation' };
  const rows = candidates.filter((c) => c.name && c.include !== false).map((c) => [
    c.name.trim(), typeLabel[c.entity_type] || '', c.dob || '', c.country || '', c.id_number || '', c.registration_no || '', c.role || '', c.company || '',
    `Added from ${sourceLabel}${c.line ? `, line ${c.line}` : ''}${c.page ? `, page ${c.page}` : ''}`,
  ]);
  return { headers: CANDIDATE_HEADERS, rows };
}
