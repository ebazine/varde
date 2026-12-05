// Shared helpers: countries, dates, misc.
import countries from 'i18n-iso-countries';

const EXTRA = {
  'russia': 'RU', 'russian federation': 'RU', 'iran islamic republic of': 'IR', 'iran': 'IR',
  'north korea': 'KP', 'dprk': 'KP', 'democratic peoples republic of korea': 'KP', 'korea north': 'KP',
  'south korea': 'KR', 'republic of korea': 'KR', 'korea south': 'KR',
  'syria': 'SY', 'syrian arab republic': 'SY', 'laos': 'LA', 'vietnam': 'VN', 'viet nam': 'VN',
  'drc': 'CD', 'dr congo': 'CD', 'rdc': 'CD', 'congo democratic republic': 'CD', 'congo drc': 'CD',
  'democratic republic of the congo': 'CD', 'democratic republic of congo': 'CD', 'congo kinshasa': 'CD',
  'republique democratique du congo': 'CD', 'congo brazzaville': 'CG', 'republic of the congo': 'CG', 'congo republic': 'CG',
  'tanzania': 'TZ', 'tanzania united republic of': 'TZ', 'bolivia': 'BO', 'venezuela': 'VE',
  'moldova': 'MD', 'palestine': 'PS', 'palestinian territories': 'PS', 'gaza': 'PS', 'west bank': 'PS',
  'burma': 'MM', 'myanmar': 'MM', 'ivory coast': 'CI', 'cote divoire': 'CI', 'uk': 'GB', 'united kingdom': 'GB',
  'great britain': 'GB', 'england': 'GB', 'usa': 'US', 'united states': 'US', 'united states of america': 'US',
  'uae': 'AE', 'united arab emirates': 'AE', 'turkey': 'TR', 'turkiye': 'TR', 'czech republic': 'CZ', 'czechia': 'CZ',
  'macedonia': 'MK', 'north macedonia': 'MK', 'swaziland': 'SZ', 'eswatini': 'SZ', 'cape verde': 'CV', 'cabo verde': 'CV',
  'kosovo': 'XK', 'crimea': 'UA', 'hong kong': 'HK', 'macau': 'MO', 'taiwan': 'TW', 'vatican': 'VA', 'holy see': 'VA',
  'brunei': 'BN', 'micronesia': 'FM', 'south sudan': 'SS', 'sudan': 'SD', 'the gambia': 'GM', 'gambia': 'GM',
  'the bahamas': 'BS', 'bahamas': 'BS', 'east timor': 'TL', 'timor leste': 'TL', 'netherlands the': 'NL', 'holland': 'NL',
  'sverige': 'SE', 'ouganda': 'UG', 'tanzanie': 'TZ', 'kenya': 'KE', 'burundi': 'BI', 'rwanda': 'RW', 'u.s.a.': 'US',
};

// Demonyms used in some list "citizenship" fields.
const DEMONYMS = {
  iraqi: 'IQ', iranian: 'IR', syrian: 'SY', russian: 'RU', afghan: 'AF', afghani: 'AF', pakistani: 'PK', saudi: 'SA',
  yemeni: 'YE', libyan: 'LY', sudanese: 'SD', 'south sudanese': 'SS', somali: 'SO', 'north korean': 'KP', korean: 'KP',
  belarusian: 'BY', ukrainian: 'UA', chinese: 'CN', lebanese: 'LB', egyptian: 'EG', jordanian: 'JO', kuwaiti: 'KW',
  qatari: 'QA', emirati: 'AE', turkish: 'TR', malian: 'ML', nigerian: 'NG', congolese: 'CD', rwandan: 'RW', burundian: 'BI',
  ugandan: 'UG', kenyan: 'KE', tanzanian: 'TZ', ethiopian: 'ET', eritrean: 'ER', 'central african': 'CF', zimbabwean: 'ZW',
  venezuelan: 'VE', cuban: 'CU', nicaraguan: 'NI', burmese: 'MM', bosnian: 'BA', serbian: 'RS', moldovan: 'MD',
  georgian: 'GE', azerbaijani: 'AZ', uzbek: 'UZ', tajik: 'TJ', kazakh: 'KZ', algerian: 'DZ', tunisian: 'TN',
  moroccan: 'MA', mauritanian: 'MR', british: 'GB', american: 'US', french: 'FR', german: 'DE', belgian: 'BE',
  dutch: 'NL', swedish: 'SE', indonesian: 'ID', malaysian: 'MY', filipino: 'PH', indian: 'IN', bangladeshi: 'BD',
  'sri lankan': 'LK', haitian: 'HT', guinean: 'GN', ivorian: 'CI', nigerien: 'NE', chadian: 'TD', cameroonian: 'CM',
  bahraini: 'BH', omani: 'OM', palestinian: 'PS', israeli: 'IL', kyrgyz: 'KG', turkmen: 'TM', armenian: 'AM',
};

const keyOf = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();

const cache = new Map();
export function toIso2(value) {
  if (value == null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (cache.has(raw)) return cache.get(raw);
  let out = null;
  if (/^[A-Za-z]{2}$/.test(raw) && countries.isValid(raw.toUpperCase())) out = raw.toUpperCase();
  else if (/^[A-Za-z]{3}$/.test(raw) && countries.alpha3ToAlpha2(raw.toUpperCase())) out = countries.alpha3ToAlpha2(raw.toUpperCase());
  else {
    const k = keyOf(raw);
    out = EXTRA[k] || DEMONYMS[k] || null;
    if (!out) {
      for (const lang of ['en', 'fr', 'sv', 'es', 'de', 'pt']) {
        const c = countries.getAlpha2Code(raw, lang) || countries.getAlpha2Code(k, lang);
        if (c) { out = c; break; }
      }
    }
    if (!out) {
      // "Kigali, Rwanda" style – try last comma part
      const parts = raw.split(/[,;(]/).map((x) => x.trim()).filter(Boolean);
      if (parts.length > 1) out = toIso2(parts[parts.length - 1].replace(/\)$/, ''));
    }
  }
  cache.set(raw, out);
  return out;
}

export function countryName(iso2) {
  if (!iso2) return '';
  return countries.getName(iso2, 'en', { select: 'official' }) || iso2;
}

export function allCountries() {
  const names = countries.getNames('en', { select: 'official' });
  return Object.entries(names).map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  janv: 1, fevr: 2, fev: 2, mars: 3, avr: 4, mai: 5, juin: 6, juil: 7, aout: 8, okt: 10, maj: 5, dez: 12 };
const pad = (n) => String(n).padStart(2, '0');

function validYmd(y, m, d) {
  if (y < 1850 || y > 2100) return false;
  if (m < 1 || m > 12) return false;
  if (d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1;
}

// Flexible date parser. Returns { value, precision, ambiguous } where value is
// YYYY-MM-DD | YYYY-MM | YYYY | YYYY/YYYY (range). dayFirst decides 01/02/1980.
export function parseDate(input, { dayFirst = true } = {}) {
  if (input == null || input === '') return null;
  if (input instanceof Date && !isNaN(input)) {
    return { value: `${input.getUTCFullYear()}-${pad(input.getUTCMonth() + 1)}-${pad(input.getUTCDate())}`, precision: 'day' };
  }
  if (typeof input === 'number' && input > 1000 && input < 80000) {
    if (input >= 1850 && input <= 2100) return { value: String(input), precision: 'year' };
    // Excel serial date
    const d = new Date(Date.UTC(1899, 11, 30) + input * 86400000);
    return { value: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, precision: 'day' };
  }
  let s = String(input).trim().toLowerCase().replace(/^(circa|ca\.?|approximately|approx\.?|about|c\.)\s*/, '');
  s = s.replace(/(\d)(st|nd|rd|th)\b/g, '$1');
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:t.*)?$/))) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return validYmd(y, mo, d) ? { value: `${y}-${pad(mo)}-${pad(d)}`, precision: 'day' } : null;
  }
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})$/))) return { value: `${m[1]}-${pad(+m[2])}`, precision: 'month' };
  if ((m = s.match(/^(\d{4})$/))) return { value: m[1], precision: 'year' };
  if ((m = s.match(/^(\d{4})\s*(?:-|to|–|and|\/)\s*(\d{4})$/))) return { value: `${m[1]}/${m[2]}`, precision: 'range' };
  if ((m = s.match(/^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4})$/))) {
    let a = +m[1], b = +m[2];
    const y = +m[3];
    const ambiguous = a <= 12 && b <= 12 && a !== b;
    let d = dayFirst ? a : b, mo = dayFirst ? b : a;
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    return validYmd(y, mo, d) ? { value: `${y}-${pad(mo)}-${pad(d)}`, precision: 'day', ambiguous } : null;
  }
  if ((m = s.match(/^(?:dd|00|xx)[/.\-](\d{1,2}|mm|xx)[/.\-](\d{4})$/))) {
    return /^\d+$/.test(m[1]) ? { value: `${m[2]}-${pad(+m[1])}`, precision: 'month' } : { value: m[2], precision: 'year' };
  }
  if ((m = s.match(/^(\d{1,2})[\s\-/.]+([a-z]{3,9})\.?[\s\-/.,]+(\d{4})$/))) {
    const mo = MONTHS[m[2].slice(0, 4)] || MONTHS[m[2].slice(0, 3)];
    if (mo && validYmd(+m[3], mo, +m[1])) return { value: `${m[3]}-${pad(mo)}-${pad(+m[1])}`, precision: 'day' };
  }
  if ((m = s.match(/^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/))) {
    const mo = MONTHS[m[1].slice(0, 4)] || MONTHS[m[1].slice(0, 3)];
    if (mo && validYmd(+m[3], mo, +m[2])) return { value: `${m[3]}-${pad(mo)}-${pad(+m[2])}`, precision: 'day' };
  }
  if ((m = s.match(/^([a-z]{3,9})\.?\s+(\d{4})$/))) {
    const mo = MONTHS[m[1].slice(0, 4)] || MONTHS[m[1].slice(0, 3)];
    if (mo) return { value: `${m[2]}-${pad(mo)}`, precision: 'month' };
  }
  if ((m = s.match(/\b(1[89]\d\d|20\d\d)\b/))) return { value: m[1], precision: 'year', loose: true };
  return null;
}

export function yearOf(v) {
  const m = String(v || '').match(/^(\d{4})/);
  return m ? +m[1] : null;
}

export const uniq = (arr) => [...new Set(arr.filter((x) => x != null && x !== ''))];

export function splitList(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v.flatMap(splitList);
  return String(v).split(/[;|\n]+/).map((x) => x.trim()).filter(Boolean);
}

export function arr(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

export function text(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if ('#text' in v) return String(v['#text']).trim();
    return '';
  }
  return String(v).trim();
}
