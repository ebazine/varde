// Test bench for matching settings. ALL NAMES ARE FICTIONAL.
// "Variants" are records that refer to a listed party and must be flagged.
// "Look-alikes" are different people or companies that must not be flagged.
// The recommended settings flag every variant and no look-alike; a draft profile
// is scored against the same cases so the effect of a change is visible before saving.
import { buildEntry } from '../lists/parsers/common.js';
import { buildIndex, screen } from './engine.js';
import { DEFAULT_PROFILE } from './profile.js';

const P = 'person', O = 'organisation';
const n = (full, kind) => ({ full, kind });

const ENTRIES = [
  { extId: 'B01', entityType: P, names: [n('Mohammed Abdel Karim AL-QADDAFI', 'primary')], dobs: ['1971-05-04'], nationalities: ['LY'] },
  { extId: 'B02', entityType: P, names: [n('Viktor Sergeyevich PETRENKOV', 'primary'), n('Виктор Сергеевич Петренков', 'script')], dobs: ['1965-02-11'], nationalities: ['RU'] },
  { extId: 'B03', entityType: P, names: [n('Abdul Rahman Hassan AL-BAGHDADI', 'primary')], dobs: ['1979'], nationalities: ['IQ'] },
  { extId: 'B04', entityType: P, names: [n('Jean-Baptiste NSENGIYUMVA', 'primary')], dobs: ['1970-08-15'], nationalities: ['CD'] },
  { extId: 'B05', entityType: P, names: [n('ZHANG Weiming', 'primary'), n('张伟明', 'script')], dobs: ['1968'], nationalities: ['CN'] },
  { extId: 'B06', entityType: P, names: [n('Osama Ibrahim Mahmoud SHARIF', 'primary')], dobs: ['1983-12-01'], nationalities: ['EG'] },
  { extId: 'B07', entityType: O, names: [n('Horizon Gulf General Trading LLC', 'primary')], countries: ['AE'], ids: [{ type: 'Registration', number: 'CN-1122334' }] },
  { extId: 'B08', entityType: O, names: [n('Great Lakes Mineral Exports SARL', 'primary')], countries: ['CD'] },
  { extId: 'B09', entityType: O, names: [n('Al-Amanah Charitable Society', 'primary')], countries: ['SO'] },
  { extId: 'B10', entityType: O, names: [n('Sea Breeze Shipping Company Limited', 'primary')], countries: ['MM'] },
  { extId: 'B11', entityType: P, names: [n('Ekaterina Ivanovna SOKOLOVA', 'primary')], dobs: ['1977-09-23'], nationalities: ['RU'] },
  { extId: 'B12', entityType: P, names: [n('Pierre-Claver NDAYISHIMIYE', 'primary')], dobs: ['1966'], nationalities: ['BI'] },
  { extId: 'B13', entityType: O, names: [n('Phoenix Petroleum Holdings Ltd', 'primary')], countries: ['IR'] },
  { extId: 'B14', entityType: 'vessel', names: [n('MARIA STAR', 'primary')], ids: [{ type: 'IMO', number: '9876543' }] },
  { extId: 'B15', entityType: P, names: [n('Philippe Kabongo MWAMBA', 'primary')], dobs: ['1974-03-30'], nationalities: ['CD'] },
  { extId: 'B16', entityType: O, names: [n('Golden Crest Construction Ltd', 'primary')], countries: ['UG'] },
];

// [label, what it tests, subject, expected entry]
export const VARIANTS = [
  ['Mohamed Abdelkarim Qadhafi', 'Transliteration and joined name', { full_name: 'Mohamed Abdelkarim Qadhafi', entity_type: P, dob: '1971-05-04', nationality: 'LY' }, 'B01'],
  ['Muhammad Abdul Karim Gaddafi', 'Transliteration of every part', { full_name: 'Muhammad Abdul Karim Gaddafi', entity_type: P, nationality: 'LY' }, 'B01'],
  ['Viktor Petrenkov', 'Missing middle name', { full_name: 'Viktor Petrenkov', entity_type: P, dob: '1965', nationality: 'RU' }, 'B02'],
  ['Victor Petrenkow', 'Spelling variant (c/k, v/w)', { full_name: 'Victor Petrenkow', entity_type: P }, 'B02'],
  ['Петренков Виктор', 'Cyrillic script, surname first', { full_name: 'Петренков Виктор', entity_type: P }, 'B02'],
  ['Abdulrahman Al Baghdadi', 'Joined first name', { full_name: 'Abdulrahman Al Baghdadi', entity_type: P, dob: '1979-04-10', nationality: 'IQ' }, 'B03'],
  ['Nsengiyumva Jean Baptiste', 'Surname first, hyphen dropped', { full_name: 'Nsengiyumva Jean Baptiste', entity_type: P, nationality: 'CD' }, 'B04'],
  ['J.B. Nsengiyumva', 'Initials', { full_name: 'J.B. Nsengiyumva', entity_type: P, dob: '1970-08-15' }, 'B04'],
  ['Zhang Wei Ming', 'Chinese given name split', { full_name: 'Zhang Wei Ming', entity_type: P, nationality: 'CN' }, 'B05'],
  ['张伟明', 'Chinese script', { full_name: '张伟明', entity_type: P }, 'B05'],
  ['Usama Ibrahim Sharif', 'Vowel variant, missing name', { full_name: 'Usama Ibrahim Sharif', entity_type: P, nationality: 'EG' }, 'B06'],
  ['Horizon Gulf Gen. Trading L.L.C.', 'Abbreviations and punctuation', { full_name: 'Horizon Gulf Gen. Trading L.L.C.', entity_type: O, country: 'AE' }, 'B07'],
  ['HG Trading FZE (reg. CN-1122334)', 'Different name, same registration number', { full_name: 'HG Trading FZE', entity_type: O, registration_no: 'CN-1122334' }, 'B07'],
  ['Great Lakes Minerals Export S.A.R.L.', 'Plural and singular forms', { full_name: 'Great Lakes Minerals Export S.A.R.L.', entity_type: O, country: 'CD' }, 'B08'],
  ['Al Amana Charitable Society', 'Spelling of the Arabic name', { full_name: 'Al Amana Charitable Society', entity_type: O }, 'B09'],
  ['Seabreeze Shipping Co. Ltd', 'Joined words, abbreviated legal form', { full_name: 'Seabreeze Shipping Co. Ltd', entity_type: O }, 'B10'],
  ['Yekaterina Sokolova', 'Ye/E transliteration', { full_name: 'Yekaterina Sokolova', entity_type: P, dob: '1977-09-23' }, 'B11'],
  ['Pierre Claver Ndayishimiye', 'Hyphen dropped', { full_name: 'Pierre Claver Ndayishimiye', entity_type: P, nationality: 'BI' }, 'B12'],
  ['Phoenix Petroleum Holding Limited', 'Legal form and plural differ', { full_name: 'Phoenix Petroleum Holding Limited', entity_type: O }, 'B13'],
  ['Maria Star (IMO 9876543)', 'Vessel by IMO number', { full_name: 'M/V Maria Star', entity_type: 'vessel', id_numbers: [{ number: 'IMO 9876543' }] }, 'B14'],
  ['Filip Mwamba Kabongo', 'Sound-alike first name, order changed', { full_name: 'Filip Mwamba Kabongo', entity_type: P, nationality: 'CD' }, 'B15'],
  ['Goldencrest Construction Limited', 'Joined brand name', { full_name: 'Goldencrest Construction Limited', entity_type: O, country: 'UG' }, 'B16'],
];

export const LOOKALIKES = [
  ['Mohammed Karim (born 1990)', 'Common names, different birth year', { full_name: 'Mohammed Karim', entity_type: P, dob: '1990-02-02', nationality: 'LY' }, 'B01'],
  ['Viktor Petrenko (born 1990, UA)', 'Different surname and birth year', { full_name: 'Viktor Petrenko', entity_type: P, dob: '1990-01-01', nationality: 'UA' }, 'B02'],
  ['Jean-Baptiste Nsengimana', 'Shared Kinyarwanda name prefix', { full_name: 'Jean-Baptiste Nsengimana', entity_type: P, nationality: 'RW' }, 'B04'],
  ['Pierre Ndayisenga', 'Shared Kirundi name prefix', { full_name: 'Pierre Ndayisenga', entity_type: P, nationality: 'BI' }, 'B12'],
  ['Zhang Wei (born 1990)', 'Very common shorter name, different birth year', { full_name: 'Zhang Wei', entity_type: P, dob: '1990-03-03' }, 'B05'],
  ['Osama Sharif (born 1995)', 'Same short name, different birth year', { full_name: 'Osama Sharif', entity_type: P, dob: '1995-06-06', nationality: 'EG' }, 'B06'],
  ['Horizon Gulf Real Estate LLC', 'Shared brand words, different business', { full_name: 'Horizon Gulf Real Estate LLC', entity_type: O, country: 'OM' }, 'B07'],
  ['Great Lakes Logistics Ltd', 'Shared place name', { full_name: 'Great Lakes Logistics Ltd', entity_type: O, country: 'RW' }, 'B08'],
  ['Sea Star Shipping', 'Shared common words', { full_name: 'Sea Star Shipping', entity_type: O }, 'B10'],
  ['Ekaterina Smirnova', 'Same first name only', { full_name: 'Ekaterina Smirnova', entity_type: P }, 'B11'],
  ['Sokolov Trading Company', 'Surname used as company name', { full_name: 'Sokolov Trading Company', entity_type: O }, 'B11'],
  ['Golden Crescent Consulting Ltd', 'Similar brand, different firm', { full_name: 'Golden Crescent Consulting Ltd', entity_type: O, country: 'KE' }, 'B16'],
  ['Philippe Mwambutsa', 'Shared first name and surname prefix', { full_name: 'Philippe Mwambutsa', entity_type: P, nationality: 'BI' }, 'B15'],
  ['Dr Ibrahim Mahmoud', 'Title and two shared middle names', { full_name: 'Dr Ibrahim Mahmoud', entity_type: P, dob: '1960-01-01', nationality: 'SD' }, 'B06'],
];

let ROWS = null;
function rows() {
  if (ROWS) return ROWS;
  ROWS = ENTRIES.map((e, i) => {
    const b = buildEntry({ ...e, programs: ['TEST'] });
    return { id: i + 1, source_id: 'bench', ext_id: e.extId, content_hash: String(i), entity_type: b.entityType, primary_name: b.names[0].full, data: b };
  });
  return ROWS;
}

function scoreFor(idx, subject, extId) {
  const { hits } = screen(idx, subject, { threshold: 0, floor: 0, maxHits: 50 });
  const h = hits.find((x) => x.extId === extId);
  return h ? h.score : 0;
}

// Evaluate a profile on the test bench.
export function runBenchmark(cfg = DEFAULT_PROFILE) {
  const idx = buildIndex(rows(), cfg);
  const th = cfg.threshold;
  const variants = VARIANTS.map(([label, what, subject, extId]) => { const s = scoreFor(idx, subject, extId); return { label, what, score: s, flagged: s >= th }; });
  const lookalikes = LOOKALIKES.map(([label, what, subject, extId]) => { const s = scoreFor(idx, subject, extId); return { label, what, score: s, flagged: s >= th }; });
  return {
    threshold: th,
    variants: { total: variants.length, caught: variants.filter((v) => v.flagged).length, rows: variants },
    lookalikes: { total: lookalikes.length, flagged: lookalikes.filter((v) => v.flagged).length, rows: lookalikes },
  };
}
