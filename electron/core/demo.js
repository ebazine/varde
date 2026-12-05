// Demo data so the tool can be explored without network access.
// ALL NAMES ARE FICTIONAL. The demo list is a separate source ("DEMO – fictional list").
import { nowIso } from './db.js';
import { buildEntry } from './lists/parsers/common.js';
import { applyListVersion } from './lists/versioning.js';
import { saveGroup, saveSubject } from './population.js';
import { addRelation } from './relations.js';
import { audit } from './audit.js';

const P = 'person', O = 'organisation';
const LIST = [
  { extId: 'D-001', entityType: P, names: [{ full: 'Viktor Andreyevich KORNILOV' }, { full: 'Victor Kornilov' }, { full: 'Viktor Kornilow', kind: 'weak' }, { full: 'Виктор Андреевич Корнилов', kind: 'script' }], dobs: ['1961-03-14'], nationalities: ['RU'], ids: [{ type: 'Passport', number: '7712345678' }], programs: ['DEMO-RUS'], remarks: 'Fictional demo entry.' },
  { extId: 'D-002', entityType: P, names: [{ full: 'Abdul Rahman Yusuf AL-MANSOORI' }, { full: 'Abdulrahman al Mansuri' }, { full: 'Abu Yusuf', kind: 'weak' }], dobs: ['1975'], nationalities: ['YE'], programs: ['DEMO-CT'], remarks: 'Fictional demo entry.' },
  { extId: 'D-003', entityType: P, names: [{ full: 'Jean-Pierre MUHOZI KAYIRANGA' }, { full: 'J.P. Muhozi' }], dobs: ['1968/1970'], nationalities: ['CD'], programs: ['DEMO-COD'], remarks: 'Fictional demo entry. Armed group financier (fictional).' },
  { extId: 'D-004', entityType: P, names: [{ full: 'Amira Haddad SALEH' }, { full: 'Amira Salih' }], dobs: ['1980-02-02'], nationalities: ['SY'], programs: ['DEMO-SYR'], remarks: 'Fictional demo entry.' },
  { extId: 'D-005', entityType: P, names: [{ full: 'Samuel Okello MUGISHA' }], dobs: ['1972-11-30'], nationalities: ['UG'], programs: ['DEMO-DEBAR'], remarks: 'Fictional demo debarment – fraudulent practice.' },
  { extId: 'D-006', entityType: P, names: [{ full: 'Li WEIGUO' }, { full: '李卫国', kind: 'script' }], dobs: ['1966'], nationalities: ['CN'], programs: ['DEMO-NPWMD'], remarks: 'Fictional demo entry.' },
  { extId: 'D-101', entityType: O, names: [{ full: 'GOLDEN HORIZON TRADING FZE' }, { full: 'Golden Horizon General Trading LLC' }], countries: ['AE'], ids: [{ type: 'Registration', number: 'FZE-55821' }], programs: ['DEMO-GHR'], remarks: 'Fictional demo entry.', links: [{ name: 'Horizon Holdings Ltd', relation: 'parent company' }] },
  { extId: 'D-102', entityType: O, names: [{ full: 'Lakeview Minerals SARL' }, { full: 'Lakeview Mining Company' }], countries: ['CD'], programs: ['DEMO-COD'], remarks: 'Fictional demo entry.', links: [{ name: 'Jean-Pierre MUHOZI KAYIRANGA', relation: 'owned by' }] },
  { extId: 'D-103', entityType: O, names: [{ full: 'Kivu Gold Exporters Ltd' }, { full: 'KGE', kind: 'weak' }], countries: ['CD'], programs: ['DEMO-COD'], remarks: 'Fictional demo entry. (Linked To: LAKEVIEW MINERALS SARL)', links: [{ name: 'Lakeview Minerals SARL', relation: 'linked to' }] },
  { extId: 'D-104', entityType: O, names: [{ full: 'Al-Noor Charitable Foundation' }, { full: 'Noor Relief Organisation' }], countries: ['SO'], programs: ['DEMO-CT'], remarks: 'Fictional demo entry.' },
  { extId: 'D-105', entityType: O, names: [{ full: 'Northern Star Shipping Co Ltd' }], countries: ['MM'], programs: ['DEMO-MMR'], remarks: 'Fictional demo entry.' },
  { extId: 'D-106', entityType: O, names: [{ full: 'Bright Path Construction Ltd' }, { full: 'Bright Path Builders' }], countries: ['UG'], programs: ['DEMO-DEBAR'], remarks: 'Fictional demo debarment – collusive practice.' },
  { extId: 'D-107', entityType: O, names: [{ full: 'Atlas Petroleum Holding' }, { full: 'Atlas Petrol' }], countries: ['IR', 'AE'], programs: ['DEMO-IRN'], remarks: 'Fictional demo entry.' },
  { extId: 'D-201', entityType: 'vessel', names: [{ full: 'OCEAN PEARL' }], ids: [{ type: 'IMO', number: '9123456' }], programs: ['DEMO-IRN'], remarks: 'Fictional demo vessel.' },
];

const GROUPS = [
  { key: 'vendors', name: 'Vendors & suppliers', category: 'vendor', purpose: 'Sanctions and debarment screening of suppliers before contracting and during the contract period', lawful_basis: 'legal_obligation', retention_months: 60 },
  { key: 'consultants', name: 'Consultants', category: 'consultant', purpose: 'Screening of individual consultants before engagement', lawful_basis: 'legal_obligation', retention_months: 36 },
  { key: 'staff', name: 'Local staff', category: 'staff', purpose: 'Screening of locally employed staff', lawful_basis: 'public_task', retention_months: 24 },
  { key: 'partners', name: 'Implementing partners', category: 'partner', purpose: 'Screening of cooperation partners, their board members and key persons', lawful_basis: 'public_task', retention_months: 120 },
];

const SUBJECTS = [
  { g: 'vendors', ext_ref: 'V-1001', full_name: 'Golden Horizon General Trading L.L.C.', entity_type: O, country: 'AE', registration_no: 'FZE-55821', city: 'Dubai' },
  { g: 'vendors', ext_ref: 'V-1002', full_name: 'Lake View Minerals S.A.R.L.', entity_type: O, country: 'CD', city: 'Bukavu' },
  { g: 'vendors', ext_ref: 'V-1003', full_name: 'Kigali Fresh Foods Ltd', entity_type: O, country: 'RW', city: 'Kigali', registration_no: '102938475' },
  { g: 'vendors', ext_ref: 'V-1004', full_name: 'Inyange Office Supplies', entity_type: O, country: 'RW', city: 'Kigali' },
  { g: 'vendors', ext_ref: 'V-1005', full_name: 'Kivu Ventures Ltd', entity_type: O, country: 'RW', city: 'Rubavu' },
  { g: 'vendors', ext_ref: 'V-1006', full_name: 'Brightpath Construction Limited', entity_type: O, country: 'UG', city: 'Kampala' },
  { g: 'vendors', ext_ref: 'V-1007', full_name: 'Akagera Car Rental', entity_type: O, country: 'RW' },
  { g: 'vendors', ext_ref: 'V-1008', full_name: 'Great Lakes Security Services', entity_type: O, country: 'RW' },
  { g: 'consultants', ext_ref: 'C-201', full_name: 'Victor Kornilov', entity_type: P, dob: '1961-03-14', nationality: 'RU', role: 'Mining sector adviser' },
  { g: 'consultants', ext_ref: 'C-202', full_name: 'Abdulrahman Almansoori', entity_type: P, dob: '1975-06-02', nationality: 'YE' },
  { g: 'consultants', ext_ref: 'C-203', full_name: 'Grace Mukamana', entity_type: P, dob: '1984-07-21', nationality: 'RW', role: 'Gender consultant' },
  { g: 'consultants', ext_ref: 'C-204', full_name: 'Samuel Mugisha', entity_type: P, dob: '1990-01-05', nationality: 'UG', role: 'Evaluator' },
  { g: 'consultants', ext_ref: 'C-205', full_name: 'Eric Niyonzima', entity_type: P, dob: '1987-09-12', nationality: 'RW' },
  { g: 'consultants', ext_ref: 'C-301', full_name: 'Imena Consulting Ltd', entity_type: O, country: 'RW', registration_no: '108833221', city: 'Kigali', role: 'Consulting firm' },
  { g: 'staff', ext_ref: 'S-01', full_name: 'Marie Claire Uwimana', entity_type: P, dob: '1989-04-17', nationality: 'RW', role: 'Programme officer' },
  { g: 'staff', ext_ref: 'S-02', full_name: 'Jean Paul Habimana', entity_type: P, dob: '1979-12-01', nationality: 'RW', role: 'Driver' },
  { g: 'staff', ext_ref: 'S-03', full_name: 'Amina Saleh', entity_type: P, dob: '1993-03-03', nationality: 'KE', role: 'Finance assistant' },
  { g: 'partners', ext_ref: 'P-01', full_name: 'Inzozi Development Network', entity_type: O, country: 'RW' },
  { g: 'partners', ext_ref: 'P-02', full_name: 'Twese Hamwe Cooperative Union', entity_type: O, country: 'RW' },
  { g: 'partners', ext_ref: 'P-03', full_name: 'Jean Pierre Muhozi', entity_type: P, dob: '1969', nationality: 'CD', role: 'Board member, Inzozi Development Network' },
];

export function loadDemo(store, user) {
  const exists = store.get("SELECT id FROM list_sources WHERE id = 'demo'");
  if (!exists) {
    store.insert('list_sources', {
      id: 'demo', name: 'DEMO – fictional sanctions list', issuer: 'Demo data (fictional)', kind: 'sanctions', region: 'Demo', parser: 'custom',
      url: null, enabled: 1, auto_update: 0, builtin: 0, description: 'Fictional entries for training and testing. Disable or delete before production use.', created_at: nowIso(),
    });
  }
  const entries = LIST.map((e) => buildEntry({ ...e, names: e.names.map((n, i) => ({ full: n.full, kind: n.kind || (i === 0 ? 'primary' : 'alias') })) }));
  applyListVersion(store, 'demo', { entries, publishedAt: nowIso().slice(0, 10), format: 'Demo' }, { user, origin: 'demo', force: true });
  const gid = {};
  for (const g of GROUPS) {
    const ex = store.get('SELECT id FROM groups WHERE name = ?', g.name);
    gid[g.key] = ex ? ex.id : saveGroup(store, user, g);
  }
  const sid = {};
  for (const s of SUBJECTS) {
    const ex = store.get('SELECT id FROM subjects WHERE group_id = ? AND ext_ref = ?', gid[s.g], s.ext_ref);
    sid[s.ext_ref] = ex ? ex.id : saveSubject(store, user, { ...s, group_id: gid[s.g] });
  }
  const rel = (from, to, rel_type, pct = null, to_name = null, more = {}) => {
    try { addRelation(store, user, { from_subject_id: sid[from], to_subject_id: to ? sid[to] : null, to_name, rel_type, ownership_pct: pct, ...more }); } catch { /* duplicate */ }
  };
  if (!store.get('SELECT id FROM relations LIMIT 1')) {
    rel('C-201', 'V-1005', 'owner', 30);
    rel('C-202', 'V-1005', 'owner', 25);
    rel('V-1005', null, 'owner', 45, 'Rubavu Family Holdings');
    rel('P-03', 'P-01', 'director');
    rel('P-01', null, 'ubo', null, 'Amira Haddad Saleh');
    rel('S-03', null, 'family', null, 'Amira Saleh');
    rel('V-1002', null, 'owner', 60, 'Kivu Gold Exporters Ltd');
  }
  // consultants and the companies they work through (added in 1.5)
  if (!store.get("SELECT id FROM relations WHERE rel_type IN ('contractor', 'employee') LIMIT 1")) {
    rel('C-203', 'C-301', 'contractor', null, null, { role: 'Lead consultant', since: '2024-03', source: 'Consultancy contract 2024/117' });
    rel('C-205', null, 'contractor', null, 'Bright Path Builders Ltd', { ext_dir: 'out', ext_type: O, ext_country: 'UG', role: 'Associate consultant', source: 'CV' });
    rel('C-204', 'V-1006', 'director', null, null, { role: 'Managing director', since: '2019', source: 'Company register extract, Uganda' });
    rel('S-02', null, 'employee', null, 'Akagera Car Rental', { ext_dir: 'out', ext_type: O, ext_country: 'RW', role: 'Driver (former)', since: '2015', until: '2021-06' });
  }
  audit(store, user, 'demo.loaded', null, null, { entries: entries.length, subjects: SUBJECTS.length });
  return { entries: entries.length, subjects: SUBJECTS.length };
}
