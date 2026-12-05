import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
// Printable reports (rendered to PDF by the main process). Pure HTML builders.
import { parseJson } from './db.js';
import { countryName } from './util.js';
import { DECISIONS } from './alerts.js';
import { REL_TYPES } from './relations.js';
import { PARAM_BY_KEY, DEFAULTS, PROFILE_VERSION, describeValue } from './matching/profile.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dt = (s) => (s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const d = (s) => (s ? new Date(s).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : '—');
const RESULT = { clear: 'No match', potential: 'Possible match – under review', match: 'Confirmed match' };

function letterhead(b) {
  if (!b) return '';
  if (b.letterhead === 'image' && b.letterheadImage) return `<div class="lh-img"><img src="${b.letterheadImage}" alt=""></div>`;
  const logo = b.letterhead === 'logo' && b.logo ? `<img class="lh-logo" src="${b.logo}" alt="">` : '';
  const lines = [b.unit, b.address, b.contact].filter(Boolean).map((x) => `<div>${esc(x).replace(/\n/g, '<br>')}</div>`).join('');
  if (!logo && !b.orgName && !lines) return '';
  return `<div class="lh ${b.logoPlacement === 'right' ? 'rev' : ''}">${logo}<div class="lh-text">${b.orgName ? `<div class="lh-org">${esc(b.orgName)}</div>` : ''}${lines}</div></div>`;
}

export function signLines(ctx, a = 'Prepared by', b = 'Reviewed by') {
  return ctx?.branding?.signatureLines === false ? '' : `<div class="sign"><div>${esc(a)}</div><div>${esc(b)}</div></div>`;
}

// The report typeface (Schibsted Grotesk, SIL OFL) is loaded from the application folder.
const FONT_DIR = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'fonts')).href;

const keepShortTables = (html) => html.replace(/<table>([\s\S]*?)<\/table>/g, (m, inner) =>
  ((inner.match(/<tr[\s>]/g) || []).length <= 12 ? `<table class="keep">${inner}</table>` : m));

function shell({ title, subtitle, ref, org, user, body, confidential = true, branding = null, training = false }) {
  body = keepShortTables(body);
  const b = branding || { orgName: org };
  const accent = /^#[0-9a-f]{6}$/i.test(b.accentHex || '') ? b.accentHex : '#1f5a63';
  const cls = confidential ? (b.classification ?? 'CONFIDENTIAL – contains personal data') : '';
  const lh = letterhead(b);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  @page { size: ${b.pageSize === 'Letter' ? 'Letter' : 'A4'}; margin: 16mm 14mm 18mm 14mm; }
  * { box-sizing: border-box; }
  @font-face { font-family: 'Schibsted Grotesk'; font-weight: 400 900; src: url('${FONT_DIR}/schibsted-grotesk-latin-wght-normal.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2212; }
  @font-face { font-family: 'Schibsted Grotesk'; font-weight: 400 900; src: url('${FONT_DIR}/schibsted-grotesk-latin-ext-wght-normal.woff2') format('woff2'); unicode-range: U+0100-024F, U+1E00-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF; }
  :root { --accent: ${accent}; }
  body { font-family: 'Schibsted Grotesk', 'Segoe UI', Arial, sans-serif; color: #1b2a2c; font-size: 9.5pt; line-height: 1.45; margin: 0; }
  .lh { display: flex; align-items: center; gap: 14px; margin-bottom: 12px; }
  .lh.rev { flex-direction: row-reverse; justify-content: space-between; }
  .lh-logo { max-height: 22mm; max-width: 60mm; object-fit: contain; }
  .lh-text { font-size: 8.5pt; color: #51606f; line-height: 1.35; }
  .lh.rev .lh-text { text-align: left; }
  .lh-org { font-size: 11pt; color: #1c2430; font-weight: 600; }
  .lh-img img { width: 100%; max-height: 40mm; object-fit: contain; object-position: left center; display: block; margin-bottom: 10px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid var(--accent); padding-bottom: 8px; margin-bottom: 14px; }
  header .org { font-size: 9.5pt; color: #475a5b; font-weight: 600; }
  h1 { font-size: 17pt; margin: 2px 0 2px; color: var(--accent); font-weight: 600; }
  .sub { color: #51606f; font-size: 10pt; }
  .meta { text-align: right; font-size: 8.5pt; color: #51606f; }
  .meta b { color: #1c2430; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 8.5pt; font-weight: 600; }
  .b-clear { background: #e3f4ea; color: #1d6b3b; } .b-potential { background: #fff2d9; color: #8a5a00; } .b-match { background: #fde4e4; color: #a12424; }
  h2 { font-size: 11.5pt; color: var(--accent); margin: 18px 0 6px; border-bottom: 1px solid #d5dde6; padding-bottom: 3px; }
  table { width: 100%; border-collapse: collapse; margin: 4px 0 8px; }
  th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #e4e9ef; vertical-align: top; }
  th { background: #f1f4f8; font-weight: 600; font-size: 8.5pt; color: #3a4757; }
  td.num, th.num { text-align: right; }
  .kv { display: grid; grid-template-columns: 170px 1fr; gap: 3px 12px; }
  .kv div:nth-child(odd) { color: #51606f; }
  .statement { background: #f2f5f3; border: 1px solid #d3dbd6; border-radius: 6px; padding: 8px 12px; margin: 10px 0; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 30px; margin-top: 28px; }
  .sign div { border-top: 1px solid #8795a6; padding-top: 4px; color: #51606f; font-size: 8.5pt; }
  footer { display: none; }
  h2, h3, .keep-next { break-after: avoid; page-break-after: avoid; }
  tr, .kv > div, .statement, .sign { break-inside: avoid; page-break-inside: avoid; }
  thead { display: table-header-group; }
  table.keep { break-inside: avoid; page-break-inside: avoid; }
  p:has(+ table), .kv:has(+ table) { break-after: avoid; page-break-after: avoid; }
  .small { font-size: 8pt; color: #61707f; }
  sup.fn { font-size: 6.5pt; color: var(--accent); font-weight: 600; margin-left: 1px; }
  .mfn { margin-top: 18px; border-top: 1px solid #b9c4cf; padding-top: 5px; font-size: 7.5pt; line-height: 1.45; color: #4a5866; break-inside: avoid; page-break-inside: avoid; }
  .mfn b { color: #1c2430; font-weight: 600; }
  .mono { font-family: Consolas, monospace; font-size: 8pt; }
  .pill { display:inline-block; background:#eef2f6; border-radius:4px; padding:0 5px; margin:1px 2px 1px 0; font-size:8pt; }
  .training { border: 2px dashed #b5791c; background: #fbf0dc; color: #6b4507; padding: 6px 10px; margin-bottom: 12px; font-weight: 600; text-align: center; }
  @media screen { body { padding: 16mm 14mm 12mm; } footer { display: flex; justify-content: space-between; gap: 16px; margin-top: 18px; font-size: 7.5pt; color: #7a8796; } .wm { position: absolute; top: 380px; } }
  .wm { position: fixed; top: 42%; left: -10%; right: -10%; text-align: center; white-space: nowrap; transform: rotate(-28deg); font-size: 36pt; font-weight: 700; color: rgba(181, 121, 28, 0.13); z-index: -1; letter-spacing: .05em; }
  </style></head><body>
  ${training ? '<div class="wm">TRAINING – FICTIONAL</div><div class="training">TRAINING REPORT – fictional data from the training workspace. Not a record of a real screening.</div>' : ''}
  ${lh}
  <header><div>${lh ? '' : `<div class="org">${esc(b.orgName || org || 'Varde')}</div>`}<h1>${esc(title)}</h1>${subtitle ? `<div class="sub">${esc(subtitle)}</div>` : ''}</div>
  <div class="meta">Report <b>${esc(ref)}</b><br>Generated ${dt(new Date().toISOString())}<br>by ${esc(user)}${cls ? `<br><b>${esc(cls)}</b>` : ''}</div></header>
  ${body}
  <footer><span>${esc(ref)}${b.footerText ? ` · ${esc(b.footerText)}` : ''}</span><span>Integrity: the SHA-256 of this PDF is recorded in the report register and can be verified in the application.</span></footer>
  </body></html>`;
}

// Footer printed in the bottom margin of every PDF page. Chromium draws it outside the page
// body, so it can never overlap content (a fixed-position HTML footer can).
export function pdfFooterTemplate({ ref, title, branding, training }) {
  const clean = (x) => String(x || '').replace(/[<>&"]/g, '');
  const left = [ref, training ? 'TRAINING' : null, branding?.orgName || 'Varde', title, branding?.footerText]
    .filter(Boolean).map(clean).join(' · ');
  return `<div style="font-family:'Schibsted Grotesk','Segoe UI',Arial,sans-serif;font-size:7px;line-height:1.5;color:#6b7a86;width:100%;padding:0 14mm 5mm;">
    <div style="display:flex;justify-content:space-between;gap:12px"><span>${left}</span><span style="white-space:nowrap">Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>
    <div>Integrity: the SHA-256 of this PDF is recorded in the report register and can be verified in the application.</div></div>`;
}

// Sample report for the branding preview.
export function sampleReport({ ctx }) {
  const body = `<h2>Screened party</h2><div class="kv"><div>Name</div><div><b>Example Supplies Ltd</b></div><div>Reference</div><div>V-0001</div><div>Type</div><div>Organisation</div><div>Country</div><div>Rwanda</div></div>
  <h2>Result</h2><p><span class="badge b-clear">No match</span> &nbsp; Last screened ${dt(new Date().toISOString())}</p>
  <div class="statement">This is a sample page showing your letterhead, colours and footer. Real reports use the same layout.</div>
  <h2>Lists screened</h2><table><thead><tr><th>List</th><th>Version</th><th class="num">Entries</th></tr></thead><tbody><tr><td>UN Security Council Consolidated List</td><td>#12</td><td class="num">1 004</td></tr><tr><td>EU Consolidated Financial Sanctions List</td><td>#9</td><td class="num">5 412</td></tr></tbody></table>
  ${signLines(ctx, 'Screened / prepared by', 'Reviewed by')}`;
  return shell({ title: 'Sanctions screening certificate', subtitle: 'Example Supplies Ltd', ...ctx, body });
}

// The settings a run used. Runs from 1.5 store every value; earlier runs store only the
// values that differed from the recommended ones, which are filled in from the recommended
// values of the same settings version.
function runSettings(params) {
  const p = params?.profile;
  if (!p) return { values: null, how: 'none', p: null };
  if (p.values) return { values: p.values, how: 'recorded', p };
  if (!p.version || p.version === PROFILE_VERSION) {
    const values = { ...DEFAULTS };
    for (const c of p.changed || []) values[c.key] = c.value;
    if (p.threshold != null) values.threshold = p.threshold;
    return { values, how: 'reconstructed', p };
  }
  return { values: null, how: 'partial', p };
}

const FN = '<sup class="fn">1</sup>';

// Two-line note at the end of every report that rests on name matching: the method used,
// then the settings (recommended or customised, with what was changed).
export function matchingFootnote(params, { relations = false } = {}) {
  const { values: v, p } = runSettings(params);
  const on = (k) => !v || v[k];
  const th = v?.threshold ?? params?.threshold ?? p?.threshold;
  const metrics = [on('jaroWinkler') && 'Jaro-Winkler', on('levenshtein') && 'Damerau-Levenshtein', on('phonetic') && 'Double Metaphone']
    .filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1');
  const line1 = `<b>1 Method:</b> ${metrics} on transliterated names, adjusted for birth date, country, ID, type, gender.`;
  const fmt = (key, val) => { const x = PARAM_BY_KEY[key]; return x ? describeValue(x, val).toLowerCase() : String(val); };
  const changed = (p?.custom ? p.changed : []).filter((c) => c.key !== 'threshold');
  const thChanged = p?.custom && p.changed.some((c) => c.key === 'threshold');
  const shown = changed.slice(0, 4).map((c) => `${c.label} ${fmt(c.key, c.value)} (rec. ${fmt(c.key, c.recommended)})`);
  if (changed.length > 4) shown.push(`${changed.length - 4} more`);
  const rel = relations && v ? `; ownership rule ${v.relRule === 'gt' ? `more than ${v.relOwnershipPct} %` : `${v.relOwnershipPct} % or more`}` : '';
  const settings = !p ? 'not recorded for this run'
    : `${p.custom ? 'customised' : 'recommended'} (engine ${esc(params?.engine || '—')}, settings ${esc(p.version || PROFILE_VERSION)}, fingerprint <span class="mono">${esc(p.hash || '—')}</span>)`;
  const line2 = `<b>Settings:</b> ${settings}; alert threshold ${esc(th ?? '—')}${thChanged ? ` (rec. ${DEFAULTS.threshold})` : ''}${shown.length ? `; changed: ${esc(shown.join('; '))}` : ''}${rel}.`;
  return `<div class="mfn">${line1}<br>${line2}</div>`;
}

function versionsTable(versions) {
  if (!versions?.length) return '<p class="small">No list information recorded.</p>';
  return `<table><thead><tr><th>List</th><th>Version</th><th>Downloaded</th><th>Published</th><th class="num">Entries</th><th>File SHA-256</th></tr></thead><tbody>
  ${versions.map((v) => `<tr><td>${esc(v.name || v.sourceId)}</td><td>#${esc(v.versionId)}</td><td>${dt(v.fetched_at)}</td><td>${esc((v.published_at || '—').slice(0, 10))}</td><td class="num">${v.entry_count ?? ''}</td><td class="mono">${esc((v.file_sha256 || '').slice(0, 16))}${v.file_sha256 ? '…' : ''}</td></tr>`).join('')}
  </tbody></table>`;
}

function subjectBlock(s) {
  return `<div class="kv">
    <div>Name</div><div><b>${esc(s.full_name)}</b></div>
    <div>Reference</div><div>${esc(s.ext_ref || '—')}</div>
    <div>Type</div><div>${s.entity_type === 'person' ? 'Individual' : 'Organisation'}</div>
    <div>Population</div><div>${esc(s.group_name || '')}</div>
    ${s.entity_type === 'person' ? `<div>Date of birth</div><div>${esc(s.dob || '—')}</div><div>Nationality</div><div>${esc((s.nationality || '').split(',').filter(Boolean).map(countryName).join(', ') || '—')}</div>` : `<div>Registration no.</div><div>${esc(s.registration_no || '—')}</div>`}
    <div>Country</div><div>${esc((s.country || '').split(',').filter(Boolean).map(countryName).join(', ') || '—')}</div>
    ${s.aliases?.length ? `<div>Other names</div><div>${s.aliases.map((a) => `<span class="pill">${esc(a)}</span>`).join('')}</div>` : ''}
  </div>`;
}

export function certificateReport({ subject, run, alerts, ctx }) {
  const result = subject.last_result || 'clear';
  const statement = result === 'clear'
    ? `On ${d(run?.started_at)} the party above was screened against the lists listed below. No match at or above the alert threshold of ${run?.params?.threshold ?? '—'}${FN} was found, and any earlier possible matches have been reviewed and closed as false positives by two officers.`
    : result === 'match'
      ? 'The party above has been CONFIRMED as matching an entry on a sanctions or debarment list. Do not enter into or continue any dealings without legal advice and, where applicable, a licence.'
      : 'One or more possible matches are under review. Do not finalise dealings with this party until the review is completed.';
  const body = `
  <h2>Screened party</h2>${subjectBlock(subject)}
  <h2>Result</h2><p><span class="badge b-${esc(result)}">${esc(RESULT[result] || result)}</span> &nbsp; Last screened ${dt(subject.last_screened_at)}</p>
  <div class="statement">${statement}</div>
  <h2>Lists screened (run #${esc(run?.id ?? '—')}, ${esc(run?.kind ?? '')})</h2>${versionsTable(run?.versions)}
  <h2>Possible matches and decisions</h2>
  ${alerts.length ? `<table><thead><tr><th>#</th><th>List</th><th>Listed name</th><th class="num">Score${FN}</th><th>Decision</th><th>Proposed by</th><th>Approved by</th><th>Date</th></tr></thead><tbody>
    ${alerts.map((a) => `<tr><td>${a.id}</td><td>${esc(a.source_id)}</td><td>${esc(a.matched_name)}</td><td class="num">${a.score}</td><td>${esc(a.decision ? DECISIONS[a.decision] : STATUS_LABELS[a.status] || 'Open')}</td><td>${esc(a.proposed_by || '—')}</td><td>${esc(a.decided_by || '—')}</td><td>${d(a.decided_at)}</td></tr>`).join('')}
  </tbody></table>` : '<p>No possible matches were generated for this party.</p>'}
  ${signLines(ctx, 'Screened / prepared by', 'Reviewed by')}
  ${run ? matchingFootnote(run.params) : ''}`;
  return shell({ title: 'Sanctions screening certificate', subtitle: subject.full_name, ...ctx, body });
}

export function quickCheckReport({ query, result, versions, params, ctx }) {
  const hits = result.hits || [];
  const th = result.threshold;
  const above = hits.filter((h) => h.score >= th);
  const scope = result.scope || { lists: 'all', records: false };
  const lists = scope.lists !== 'none';
  const recs = result.records;
  const listScope = { all: 'All enabled lists', official: 'Official sanctions and debarment lists', own: 'Own lists only', none: 'Not searched' }[scope.lists] || 'Selected lists';
  const body = `
  <h2>Search</h2><div class="kv"><div>Name searched</div><div><b>${esc(query.name)}</b></div><div>Type</div><div>${esc(query.entity_type || 'any')}</div>
  <div>Date of birth</div><div>${esc(query.dob || '—')}</div><div>Country</div><div>${esc(query.country ? countryName(query.country) : '—')}</div><div>Identifier</div><div>${esc(query.id_number || '—')}</div>
  <div>Searched in</div><div>${esc([lists ? listScope : null, scope.records ? `Own records${recs ? ` (${recs.searched} parties)` : ''}` : null].filter(Boolean).join('; '))}</div></div>
  ${lists ? `<h2>Result against the lists</h2><p><span class="badge b-${above.length ? 'potential' : 'clear'}">${above.length ? `${above.length} possible match(es) at or above ${th}` : `No match at or above ${th}`}</span>${FN}</p>
  <h2>Lists searched</h2>${versionsTable(versions)}
  ${hits.length ? `<h2>Closest list entries</h2><table><thead><tr><th>List</th><th>Listed name</th><th>Matched on</th><th class="num">Score${FN}</th><th>Key factors</th></tr></thead><tbody>
  ${hits.slice(0, 15).map((h) => `<tr><td>${esc(h.sourceId)}</td><td>${esc(h.primaryName)}</td><td>${esc(h.matchedName)}</td><td class="num">${h.score}</td><td class="small">${esc(h.explanation.factors.map((f) => f.label).join('; ') || 'Name similarity only')}</td></tr>`).join('')}
  </tbody></table>` : ''}` : ''}
  ${scope.records && recs ? `<h2>Own records</h2>
  ${recs.hits.length ? `<p>${recs.hits.filter((r) => r.score >= th).length} record(s) at or above ${th}; similar records below the threshold are listed for information.</p>
  <table><thead><tr><th>Name</th><th>Population</th><th>Reference</th><th>Status</th><th>Last screening</th><th class="num">Score${FN}</th></tr></thead><tbody>
  ${recs.hits.slice(0, 20).map((r) => `<tr><td>${esc(r.full_name)}</td><td>${esc(r.group_name)}</td><td>${esc(r.ext_ref || '—')}</td><td>${esc(r.status)}</td><td>${esc({ clear: 'No match', potential: 'Possible match', match: 'Confirmed match' }[r.last_result] || 'Not screened')}</td><td class="num">${r.score}</td></tr>`).join('')}
  </tbody></table>` : '<p>No similar name among the organisation\'s own records.</p>'}` : ''}
  ${signLines(ctx, 'Searched by', 'Reviewed by')}
  ${matchingFootnote(params || { threshold: th })}`;
  return shell({ title: lists ? 'Ad-hoc sanctions check' : 'Ad-hoc check of own records', subtitle: query.name, ...ctx, body });
}

export function runReport({ run, ctx }) {
  const counts = { clear: 0, potential: 0, match: 0 };
  for (const r of run.results) counts[r.result] = (counts[r.result] || 0) + 1;
  const body = `
  <h2>Run</h2><div class="kv"><div>Run</div><div>#${run.id} – ${esc(run.kind)}${run.label ? ` (${esc(run.label)})` : ''}</div><div>Started</div><div>${dt(run.started_at)} by ${esc(run.started_by)}</div>
  <div>Finished</div><div>${dt(run.finished_at)}</div><div>Status</div><div>${esc(run.status)}</div><div>Threshold</div><div>${esc(run.params?.threshold)}${FN}</div>
  <div>Parties screened</div><div>${run.subjects_screened}</div><div>No match</div><div>${counts.clear}</div><div>Possible matches</div><div>${counts.potential}</div><div>Confirmed matches</div><div>${counts.match}</div>
  <div>New alerts</div><div>${run.alerts_created}</div><div>Suppressed (reviewed earlier)</div><div>${run.suppressed}</div>
  <div>Matching settings</div><div>${run.params?.profile?.custom ? `Customised – ${esc(run.params.profile.changed.map((c) => `${c.label}: ${c.value} (recommended ${c.recommended})`).join('; '))}` : 'Recommended'} – see note 1</div></div>
  <h2>Lists screened</h2>${versionsTable(run.versions)}
  <h2>Possible matches</h2>
  ${run.alerts.length ? `<table><thead><tr><th>Alert</th><th>Party</th><th>Listed name</th><th>List</th><th class="num">Score${FN}</th><th>Status</th></tr></thead><tbody>
  ${run.alerts.map((a) => `<tr><td>${a.id}</td><td>${esc(a.subject_name)}</td><td>${esc(a.matched_name)}</td><td>${esc(a.source_id)}</td><td class="num">${a.score}</td><td>${esc(a.decision ? DECISIONS[a.decision] : a.status)}</td></tr>`).join('')}
  </tbody></table>` : '<p>No new possible matches in this run.</p>'}
  <h2>All screened parties</h2>
  <table><thead><tr><th>Party</th><th>Ref.</th><th>Population</th><th>Result</th><th class="num">Best score</th></tr></thead><tbody>
  ${run.results.map((r) => `<tr><td>${esc(r.full_name || r.query?.name || '')}</td><td>${esc(r.ext_ref || '')}</td><td>${esc(r.group_name || '')}</td><td><span class="badge b-${esc(r.result)}">${esc(RESULT[r.result] || r.result)}</span></td><td class="num">${r.best_score ?? ''}</td></tr>`).join('')}
  </tbody></table>
  ${matchingFootnote(run.params)}`;
  return shell({ title: 'Screening run report', subtitle: `Run #${run.id} · ${d(run.started_at)}`, ...ctx, body });
}

const STATUS_LABELS = { open: 'Open', in_review: 'In review', pending_approval: 'Awaiting approval', pending_signoff: 'Awaiting management sign-off', closed: 'Closed' };
const EVENT_LABELS = {
  created: 'Alert raised', proposed: 'Decision proposed', approved: 'Decision approved', rejected: 'Proposal rejected', comment: 'Comment', attachment: 'Evidence attached',
  assigned: 'Assignment', reopened: 'Reopened', inconclusive: 'More information needed', escalated: 'Escalated to management', escalation_answered: 'Management answered',
  reviewed: 'Approved by reviewer', signed_off: 'Signed off by management', signoff_refused: 'Sign-off refused',
};

export function alertReport({ alert, ctx }) {
  const ex = alert.explanation || {};
  const e = alert.entry?.data || {};
  const s = alert.subject;
  const who = (u, at) => (u ? `${esc(u)}${at ? `, ${dt(at)}` : ''}` : '—');
  const body = `
  <h2>Alert</h2><div class="kv"><div>Alert</div><div>#${alert.id} (${esc(alert.kind)})</div><div>Created</div><div>${dt(alert.created_at)}</div><div>Status</div><div>${esc(STATUS_LABELS[alert.status] || alert.status)}${alert.escalated_at ? ' – escalated to management' : ''}</div>
  <div>Decision</div><div>${esc(alert.decision ? DECISIONS[alert.decision] : alert.proposed_decision ? `${DECISIONS[alert.proposed_decision]} (proposed)` : '—')}</div><div>Score</div><div>${alert.score ?? '—'}${FN}</div><div>List</div><div>${esc(alert.source_name || alert.source_id || '')} – ${esc(alert.entry_ext_id || '')}</div>
  ${alert.entry_status && alert.entry_status !== 'current' ? `<div>List entry now</div><div><b>${esc(alert.entry_status.replace(/_/g, ' '))}</b></div>` : ''}
  ${alert.assigned_to && alert.status !== 'closed' ? `<div>Assigned to</div><div>${esc(alert.assigned_to)}${alert.due_at ? `, due ${d(alert.due_at)}` : ''}</div>` : ''}</div>
  ${alert.proposed_by || alert.decided_by ? `<h2>Decision trail</h2><div class="kv">
    <div>Proposed by</div><div>${who(alert.proposed_by, alert.proposed_at)}</div>
    ${alert.reviewed_by ? `<div>Approved by (reviewer)</div><div>${who(alert.reviewed_by, alert.reviewed_at)}</div>
    <div>Signed off by (management)</div><div>${alert.status === 'closed' ? who(alert.decided_by, alert.decided_at) : 'Waiting for sign-off'}</div>`
    : `<div>Approved by</div><div>${alert.status === 'closed' ? who(alert.decided_by, alert.decided_at) : 'Waiting for approval'}</div>`}
    <div>Rationale</div><div>${esc(alert.decision_reason || alert.proposed_reason || '—')}</div></div>` : ''}
  ${alert.escalated_at ? `<div class="statement"><b>Escalated to management</b> by ${esc(alert.escalated_by)}, ${dt(alert.escalated_at)}: ${esc(alert.escalation_note || '')}</div>` : ''}
  ${s ? `<h2>Screened party</h2>${subjectBlock(s)}` : ''}
  ${alert.entry ? `<h2>Listed entry</h2><div class="kv"><div>Names</div><div>${(e.names || []).map((n) => `<span class="pill">${esc(n.full)}${n.kind !== 'primary' ? ` (${esc(n.kind)})` : ''}</span>`).join('')}</div>
    <div>Type</div><div>${esc(e.entityType)}</div><div>Dates of birth</div><div>${esc((e.dobs || []).join(', ') || '—')}</div><div>Nationalities</div><div>${esc((e.nationalities || []).map(countryName).join(', ') || '—')}</div>
    <div>Identifiers</div><div>${esc((e.ids || []).map((i) => `${i.type || ''} ${i.number}`).join('; ') || '—')}</div><div>Programmes</div><div>${esc((e.programs || []).join('; ') || '—')}</div>
    <div>Listed on</div><div>${esc(e.listedOn || '—')}</div><div>Remarks</div><div class="small">${esc(e.remarks || '—')}</div></div>` : ''}
  ${ex.relation ? `<h2>Relationship finding</h2><p>${esc(ex.relation.text)}</p>` : `<h2>Why it matched</h2>
  <p>Name similarity <b>${ex.nameScore ?? ''}</b>${FN} between “${esc(ex.queryName)}” and “${esc(ex.matchedName)}” (${esc(ex.matchedKind || '')}).</p>
  <table><thead><tr><th>Screened token</th><th>Listed token</th><th class="num">Similarity (of 100)</th></tr></thead><tbody>
  ${(ex.pairs || []).map((p) => `<tr><td>${esc(p.a)}</td><td>${esc(p.b)}</td><td class="num">${typeof p.s === 'number' && p.s <= 1 ? Math.round(p.s * 100) : esc(p.s)}</td></tr>`).join('')}
  </tbody></table>
  ${(ex.unmatchedQuery?.length || ex.unmatchedList?.length) ? `<p class="small">Unmatched – screened: ${esc((ex.unmatchedQuery || []).join(', ') || '—')}; listed: ${esc((ex.unmatchedList || []).join(', ') || '—')}</p>` : ''}
  <table><thead><tr><th>Secondary factor</th><th class="num">Effect</th></tr></thead><tbody>
  ${(ex.factors || []).map((f) => `<tr><td>${esc(f.label)}</td><td class="num">${f.delta > 0 ? '+' : ''}${Math.round(f.delta)}</td></tr>`).join('') || '<tr><td colspan="2">None available</td></tr>'}
  </tbody></table>`}
  <h2>Case history</h2>
  <table><thead><tr><th>When</th><th>Who</th><th>Event</th><th>Details</th></tr></thead><tbody>
  ${alert.events.map((v) => `<tr><td>${dt(v.ts)}</td><td>${esc(v.username)}</td><td>${esc(EVENT_LABELS[v.event] || v.event)}</td><td>${esc(v.text || '')}</td></tr>`).join('')}
  </tbody></table>
  ${alert.attachments.length ? `<h2>Evidence</h2><table><thead><tr><th>File</th><th>Added</th><th>SHA-256</th></tr></thead><tbody>${alert.attachments.map((a) => `<tr><td>${esc(a.file_name)}</td><td>${dt(a.added_at)} ${esc(a.added_by)}</td><td class="mono">${esc(a.sha256.slice(0, 24))}…</td></tr>`).join('')}</tbody></table>` : ''}
  ${matchingFootnote(alert.runParams, { relations: !!ex.relation })}`;
  return shell({ title: 'Alert case report', subtitle: `${alert.subject_name || ''} ↔ ${alert.matched_name || ''}`, ...ctx, body });
}

export function listChangeReport({ source, diff, ctx }) {
  const v = diff.version;
  const tbl = (rows) => (rows.length ? `<table><thead><tr><th>ID</th><th>Name</th><th>Type</th><th>Programme</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="mono">${esc(r.ext_id)}</td><td>${esc(r.primary_name)}</td><td>${esc(r.entity_type)}</td><td class="small">${esc(r.programs || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="small">None.</p>');
  const body = `<h2>Version</h2><div class="kv"><div>List</div><div>${esc(source.name)}</div><div>Version</div><div>#${v.id} (${esc(v.origin)})</div><div>Downloaded</div><div>${dt(v.fetched_at)} by ${esc(v.fetched_by)}</div>
  <div>Published</div><div>${esc(v.published_at || '—')}</div><div>Entries</div><div>${v.entry_count}</div><div>File SHA-256</div><div class="mono">${esc(v.file_sha256 || '—')}</div></div>
  <h2>Added (${diff.added.length})</h2>${tbl(diff.added)}<h2>Changed (${diff.changed.length})</h2>${tbl(diff.changed)}<h2>Removed (${diff.removed.length})</h2>${tbl(diff.removed)}`;
  return shell({ title: 'List change report', subtitle: source.name, ...ctx, body, confidential: false });
}

export function alertRegisterReport({ rows, from, to, ctx }) {
  const body = `<p>Alerts created ${esc(from || 'from the start')} – ${esc(to || 'today')}: <b>${rows.length}</b></p>
  <table><thead><tr><th>#</th><th>Created</th><th>Party</th><th>Listed name</th><th>List</th><th class="num">Score</th><th>Status / decision</th><th>Decided by</th></tr></thead><tbody>
  ${rows.map((a) => `<tr><td>${a.id}</td><td>${d(a.created_at)}</td><td>${esc(a.subject_name)}</td><td>${esc(a.matched_name)}</td><td>${esc(a.source_id || a.kind)}</td><td class="num">${a.score ?? ''}</td><td>${esc(a.decision ? DECISIONS[a.decision] : STATUS_LABELS[a.status] || a.status)}</td><td>${esc(a.decided_by || '')}</td></tr>`).join('')}
  </tbody></table>`;
  return shell({ title: 'Alert register', subtitle: `${from || '…'} – ${to || '…'}`, ...ctx, body });
}

export function auditReport({ rows, verify, from, to, ctx }) {
  const body = `<div class="statement">Audit chain verification: <b>${verify.ok ? 'INTACT' : `BROKEN at entry #${verify.brokenAt}`}</b> – ${verify.count} entries checked. Last hash <span class="mono">${esc(verify.lastHash.slice(0, 24))}…</span></div>
  <table><thead><tr><th>#</th><th>Time</th><th>User</th><th>Machine</th><th>Action</th><th>Object</th><th>Details</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td>${r.id}</td><td>${dt(r.ts)}</td><td>${esc(r.username)}</td><td>${esc(r.machine)}</td><td>${esc(r.action)}</td><td>${esc(r.object_type || '')} ${esc(r.object_id || '')}</td><td class="small mono">${esc((r.details || '').slice(0, 160))}</td></tr>`).join('')}
  </tbody></table>`;
  return shell({ title: 'Audit trail extract', subtitle: `${from || '…'} – ${to || '…'}`, ...ctx, body, confidential: false });
}

export function ropaReport({ ropa, ctx }) {
  const body = `<div class="kv"><div>Controller</div><div>${esc(ropa.controller || '— set in Settings → Data protection —')}</div><div>Data protection officer</div><div>${esc(ropa.dpo || '—')}</div>
  <div>System</div><div>${esc(ropa.system)}</div><div>Recipients</div><div>${esc(ropa.recipients)}</div><div>Third-country transfers</div><div>${esc(ropa.transfers)}</div><div>Security measures</div><div>${esc(ropa.security)}</div>
  <div>Ad-hoc search retention</div><div>${ropa.adhocRetentionDays} days</div><div>Screening result retention</div><div>${ropa.resultRetentionYears} years</div></div>
  <h2>Processing activities per population</h2>
  <table><thead><tr><th>Population</th><th>Purpose</th><th>Lawful basis</th><th>Data categories</th><th class="num">Retention (months after end)</th><th class="num">Active records</th></tr></thead><tbody>
  ${ropa.groups.map((g) => `<tr><td>${esc(g.name)}</td><td>${esc(g.purpose || '—')}</td><td>${esc(g.lawful_basis_text)}</td><td class="small">${esc(g.data_categories || 'Name, aliases, date of birth, nationality, country, ID/registration numbers, address, role')}</td><td class="num">${g.retention_months ?? ''}</td><td class="num">${g.active_count}</td></tr>`).join('')}
  </tbody></table>
  <h2>Lists used</h2><p>${ropa.lists.map((l) => `<span class="pill">${esc(l.name)}</span>`).join(' ')}</p>
  <p class="small">Prepared under Art. 30 GDPR. Confirm lawful basis, retention and archiving rules (for Swedish authorities: Arkivlagen and the agency's information management plan) with the data protection officer and records management.</p>`;
  return shell({ title: 'Record of processing activities', subtitle: 'Sanctions and debarment screening', ...ctx, body, confidential: false });
}

export function accessPackageReport({ pkg, ctx }) {
  const body = `<p>This report lists all personal data held about the data subject in the sanctions screening system, the purposes and lawful basis of processing, and the screening history (Art. 15 GDPR).</p>
  ${pkg.records.map((r) => `<h2>${esc(r.personalData.full_name)} – ${esc(r.personalData.group_name)}</h2>
  <div class="kv">${Object.entries(r.personalData).filter(([k, v]) => v != null && v !== '' && !['id', 'group_id', 'relations', 'history', 'alerts'].includes(k) && !(Array.isArray(v) && !v.length)).map(([k, v]) => `<div>${esc(k.replace(/_/g, ' '))}</div><div>${esc(Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? x.number : x)).join(', ') : v)}</div>`).join('')}</div>
  <p><b>Purpose:</b> ${esc(r.purpose || '—')}<br><b>Lawful basis:</b> ${esc(r.lawfulBasis || '—')}<br><b>Retention:</b> ${esc(r.retentionMonths)} months after the relationship ends</p>
  <table><thead><tr><th>Screened</th><th>Type</th><th>Result</th><th class="num">Score</th></tr></thead><tbody>${r.screenings.map((x) => `<tr><td>${dt(x.started_at)}</td><td>${esc(x.kind)}</td><td>${esc(RESULT[x.result] || x.result)}</td><td class="num">${x.best_score ?? ''}</td></tr>`).join('') || '<tr><td colspan="4">No screenings recorded</td></tr>'}</tbody></table>
  ${r.relations.length ? `<p><b>Recorded relations:</b> ${r.relations.map((x) => esc(`${REL_TYPES[x.rel_type]?.label || x.rel_type} ${x.to_name || ''} ${x.ownership_pct != null ? x.ownership_pct + '%' : ''}`)).join('; ')}</p>` : ''}`).join('')}
  <p class="small">Controller: ${esc(pkg.controller || '—')} · DPO: ${esc(pkg.dpo || '—')}</p>`;
  return shell({ title: 'Data subject access report', subtitle: pkg.records.map((r) => r.personalData.full_name).join(', '), ...ctx, body });
}

export function relationsReport({ findings, ctx }) {
  const body = `<p>Assessment of ownership (aggregated, direct and indirect – 50 % rule), control and associations, based on alert decisions and recorded relations.</p>
  <table><thead><tr><th>Level</th><th>Party</th><th>Type</th><th>Finding</th></tr></thead><tbody>
  ${findings.map((f) => `<tr><td><span class="badge b-${f.level === 'high' ? 'match' : f.level === 'medium' ? 'potential' : 'clear'}">${esc(f.level)}</span></td><td>${esc(f.subjectName)}</td><td>${esc(f.kind)}</td><td>${esc(f.text)}</td></tr>`).join('') || '<tr><td colspan="4">No findings.</td></tr>'}
  </tbody></table>`;
  return shell({ title: 'Relationship assessment', ...ctx, body });
}

export { parseJson };
