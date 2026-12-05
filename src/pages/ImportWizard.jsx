import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText, ClipboardPaste, Download, Loader2, Plus, X } from 'lucide-react';
import { api, useAsync, useAction, Modal, Field, Seg, Status, CountrySelect, Empty, useCan } from '../ui.jsx';
import { useRelTypes } from '../components/Links.jsx';

// the usual link for each kind of population, when the file does not say
const LINK_DEFAULT = { consultant: 'contractor', staff: 'employee', board: 'director' };

const CONF = { high: ['s-clear', 'Clear'], medium: ['s-review', 'Likely'], low: ['s-neutral', 'Unsure'] };

export default function ImportWizard({ groups, groupId, onClose }) {
  const [step, setStep] = useState(0);
  const [gid, setGid] = useState(groupId || groups[0]?.id);
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState({});
  const [dayFirst, setDayFirst] = useState(true);
  const [updateExisting, setUpdateExisting] = useState(true);
  const [includeWarnings, setIncludeWarnings] = useState(true);
  const [qc, setQc] = useState(null);
  const [view, setView] = useState('problems');
  const [result, setResult] = useState(null);
  const { data: meta } = useAsync(() => api('subjects.fields'), []);
  const [run, busy] = useAction();
  const group = groups.find((g) => g.id === gid);
  const [source, setSource] = useState('file');
  const [text, setText] = useState('');
  const [found, setFound] = useState(null); // { token, label, note, fileName, candidates }
  const STEPS = ['Choose a source', found ? 'Review names' : 'Match columns', 'Check quality', 'Done'];
  const can = useCan();
  const rt = useRelTypes();
  const [linkType, setLinkType] = useState(LINK_DEFAULT[group?.category] || 'employee');
  const [linkGroup, setLinkGroup] = useState('linked');
  useEffect(() => { setLinkType(LINK_DEFAULT[group?.category] || 'employee'); }, [group?.category]);

  // a table from any source goes to column matching
  const useTable = (p, extra = {}) => {
    setFound(null);
    setPreview({ ...p, ...extra });
    setMapping(group?.import_mapping && Object.values(group.import_mapping).every((h) => !h || p.headers.includes(h)) ? group.import_mapping : p.suggested);
    setStep(1);
  };
  const fromResult = (r, extra) => {
    if (!r) return;
    if (r.kind === 'table') { useTable(r, extra); return; }
    setPreview(null);
    setFound({ ...r, candidates: r.candidates.map((c, i) => ({ ...c, key: i, include: c.confidence !== 'low' })) });
    setStep(1);
  };
  const readDocument = async () => {
    const filePath = await api('import.pickDocument');
    if (!filePath) return;
    fromResult(await run(() => api('import.readDocument', { filePath })));
  };
  const readText = async () => fromResult(await run(() => api('import.readText', { text })));
  const continueWithNames = async () => {
    const p = await run(() => api('import.fromCandidates', { token: found.token, candidates: found.candidates }));
    if (!p) return;
    setPreview(p);
    setMapping(p.suggested);
    const r = await run(() => api('import.qc', { token: p.token, groupId: gid, mapping: p.suggested, dayFirst, updateExisting, linkType }));
    if (r) { setQc(r); setStep(2); }
  };
  const editCand = (key, patch) => setFound((f) => ({ ...f, candidates: f.candidates.map((c) => (c.key === key ? { ...c, ...patch } : c)) }));
  const picked = found ? found.candidates.filter((c) => c.include && c.name.trim()).length : 0;

  const choose = async (sheet = null, path = null) => {
    const filePath = path || (await api('import.pickFile'));
    if (!filePath) return;
    const p = await run(() => api('import.preview', { filePath, sheet }));
    if (!p) return;
    setFound(null);
    setPreview({ ...p, filePath });
    setMapping(group?.import_mapping && Object.values(group.import_mapping).every((h) => !h || p.headers.includes(h)) ? group.import_mapping : p.suggested);
    setStep(1);
  };
  const check = async () => {
    const r = await run(() => api('import.qc', { token: preview.token, groupId: gid, mapping, dayFirst, updateExisting, linkType }));
    if (r) { setQc(r); setStep(2); }
  };
  useEffect(() => { if (step === 2) check(); /* eslint-disable-next-line */ }, [dayFirst, updateExisting]);
  const commit = async () => {
    const r = await run(() => api('import.commit', { token: preview.token, groupId: gid, includeWarnings, updateExisting, linkGroupId: linkGroup }));
    if (r) { setResult(r); setStep(3); }
  };
  const nameMapped = mapping.full_name || mapping.first_name || mapping.last_name;
  const sample = (h) => preview?.sample.map((r) => r[preview.headers.indexOf(h)]).filter((v) => v !== '' && v != null).slice(0, 3).map(String).join(' | ');
  const rows = qc ? qc.rows.filter((r) => (view === 'problems' ? r.status !== 'ok' : view === 'errors' ? r.status === 'error' : true)) : [];
  const willImport = qc ? qc.summary.ok + (includeWarnings ? qc.summary.warnings : 0) : 0;

  return (
    <Modal wide xwide={step === 1 && !!found} title="Add parties" onClose={onClose} footer={<>
      {step > 0 && step < 3 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
      <span className="grow" />
      {step === 1 && !found && <button className="btn primary" disabled={!nameMapped || busy} onClick={check}>Check data quality</button>}
      {step === 1 && found && <button className="btn primary" disabled={!picked || busy} onClick={continueWithNames}>Continue with {picked} {picked === 1 ? 'party' : 'parties'}</button>}
      {step === 2 && <button className="btn primary" disabled={busy || !willImport} onClick={commit}>Import {willImport} {willImport === 1 ? 'row' : 'rows'}</button>}
      {step === 3 && <button className="btn primary" onClick={onClose}>Close</button>}
    </>}>
      <div className="steps">{STEPS.map((s, i) => <div key={s} className={`st ${i === step ? 'on' : i < step ? 'done' : ''}`}>{s}</div>)}</div>

      {step === 0 && (
        <div className="col">
          <Field label="Add to population"><select className="input" value={gid} onChange={(e) => setGid(Number(e.target.value))}>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
          <div className="sources" role="radiogroup" aria-label="Where the parties come from">
            {[
              { id: 'file', icon: FileSpreadsheet, title: 'Spreadsheet or CSV', text: 'Any Excel version, OpenDocument or CSV – exports from your finance, HR or agreement system.' },
              { id: 'document', icon: FileText, title: 'PDF, Word or e-mail', text: 'A supplier register, board list or staff list in a document – or minutes, letters and e-mails that mention names.' },
              { id: 'paste', icon: ClipboardPaste, title: 'Paste text', text: 'Rows copied from Excel, a list of names, or the text of an e-mail or report.' },
            ].map((o) => (
              <button key={o.id} type="button" role="radio" aria-checked={source === o.id} className={`source ${source === o.id ? 'on' : ''}`} onClick={() => setSource(o.id)}>
                <o.icon size={22} /><b>{o.title}</b><span>{o.text}</span>
              </button>
            ))}
          </div>
          {source === 'file' && (
            <div className="row">
              <span className="grow small muted">One row per party with a header row. CSV files with semicolons and older Excel versions work as they are.</span>
              <button className="btn primary" disabled={busy} onClick={() => choose()}>{busy ? 'Reading…' : 'Choose file…'}</button>
            </div>
          )}
          {source === 'document' && (
            <div className="row">
              <span className="grow small muted">PDF (with text, not a scan), Word (.docx), e-mail (.eml), web page or text file. Tables are matched like a spreadsheet; otherwise the names are found and shown to you for review before anything is imported.</span>
              <button className="btn primary" disabled={busy} onClick={readDocument}>{busy ? 'Reading…' : 'Choose document…'}</button>
            </div>
          )}
          {source === 'paste' && (
            <div className="col" style={{ gap: 8 }}>
              <textarea className="input" style={{ minHeight: 170 }} value={text} onChange={(e) => setText(e.target.value)} autoFocus
                placeholder={'For example:\nKigali Fresh Foods Ltd – Rwanda – TIN 102345678\nJean Bosco Habimana, consultant, born 12 March 1975\nDr. Amina Okafor (Nigeria)\n\n…or rows copied from Excel, or a whole e-mail.'} />
              <div className="row"><span className="grow small muted">Rows copied from Excel are matched by column. Other text is read for names of people and organisations, which you review next.</span>
                <button className="btn primary" disabled={busy || !text.trim()} onClick={readText}>{busy ? 'Reading…' : 'Find parties'}</button></div>
            </div>
          )}
          {busy && <div className="row small muted"><Loader2 size={15} className="spin" /> Reading – large documents and older Excel files can take a few seconds.</div>}
          <p className="small muted">Only bring in what screening needs – name, other names, date of birth, nationality, country, ID or registration number and your reference. Leave out salaries, bank details and other personal data.</p>
        </div>
      )}

      {step === 1 && found && (
        <div className="col">
          <div className="row wrap"><b>{found.fileName === 'pasted text' ? 'Pasted text' : found.fileName}</b><span className="muted small">{found.label} · {found.note}</span></div>
          {found.candidates.length ? (
            <>
              <div className="row wrap">
                <span className="grow small">Found <b>{found.candidates.length}</b> possible {found.candidates.length === 1 ? 'party' : 'parties'}. Untick anything that is not a party, correct the names and add what you know – nothing is imported until the next step.</span>
                <button className="btn sm" onClick={() => setFound((f) => ({ ...f, candidates: f.candidates.map((c) => ({ ...c, include: true })) }))}>Tick all</button>
                <button className="btn sm" onClick={() => setFound((f) => ({ ...f, candidates: f.candidates.map((c) => ({ ...c, include: false })) }))}>Untick all</button>
              </div>
              <div className="panel flush review-grid" style={{ maxHeight: 380, overflow: 'auto' }}>
                <table className="t">
                  <colgroup><col style={{ width: 34 }} /><col style={{ width: '22%' }} /><col style={{ width: 152 }} /><col style={{ width: 150 }} /><col style={{ width: 108 }} /><col style={{ width: 120 }} /><col style={{ width: '16%' }} /><col /><col style={{ width: 34 }} /></colgroup>
                  <thead><tr><th /><th>Name</th><th>Type</th><th>Country</th><th>Date of birth</th><th>ID / reg. no.</th><th>Linked company</th><th>Found in</th><th /></tr></thead>
                  <tbody>{found.candidates.map((c) => (
                    <tr key={c.key} className={c.include ? '' : 'off'}>
                      <td><input type="checkbox" checked={!!c.include} onChange={(e) => editCand(c.key, { include: e.target.checked })} aria-label={`Include ${c.name}`} /></td>
                      <td><input className="input sm" value={c.name} onChange={(e) => editCand(c.key, { name: e.target.value })} aria-label="Name" /></td>
                      <td><select className="input sm" value={c.entity_type || 'unknown'} onChange={(e) => editCand(c.key, { entity_type: e.target.value })} aria-label="Type"><option value="person">Person</option><option value="organisation">Organisation</option><option value="unknown">Not sure</option></select></td>
                      <td><div className="cs-sm"><CountrySelect value={c.country || ''} onChange={(v) => editCand(c.key, { country: v })} placeholder="—" /></div></td>
                      <td><input className="input sm" value={c.dob || ''} onChange={(e) => editCand(c.key, { dob: e.target.value })} placeholder={c.entity_type === 'organisation' ? '' : 'e.g. 1975'} disabled={c.entity_type === 'organisation'} aria-label="Date of birth" /></td>
                      <td><input className="input sm" value={c.entity_type === 'person' ? c.id_number || '' : c.registration_no || c.id_number || ''} onChange={(e) => editCand(c.key, c.entity_type === 'person' ? { id_number: e.target.value } : { registration_no: e.target.value })} aria-label="Identifier" /></td>
                      <td><input className="input sm" list="found-orgs" value={c.company || ''} onChange={(e) => editCand(c.key, { company: e.target.value })} disabled={c.entity_type === 'organisation'} placeholder={c.entity_type === 'organisation' ? '' : '—'} aria-label="Linked company" title="The company this person works for or through" /></td>
                      <td className="small found-in"><span className={`status ${CONF[c.confidence]?.[0] || 's-neutral'}`} title={c.how}>{CONF[c.confidence]?.[1] || ''}</span>{c.role ? <span className="muted"> {c.role}</span> : null}<div className="muted snippet" title={c.source}>{c.line ? `Line ${c.line}: ` : ''}{c.source}</div></td>
                      <td>{c.manual && <button className="btn ghost icon sm" onClick={() => setFound((f) => ({ ...f, candidates: f.candidates.filter((x) => x.key !== c.key) }))} aria-label="Remove row"><X size={14} /></button>}</td>
                    </tr>
                  ))}</tbody>
                </table>
                <datalist id="found-orgs">{found.candidates.filter((x) => x.entity_type === 'organisation' && x.name.trim()).map((x) => <option key={x.key} value={x.name} />)}</datalist>
              </div>
            </>
          ) : <div className="panel"><Empty title="No names found">Nothing that looks like the name of a person or organisation was found. Paste a list with one name per line, or add rows by hand.</Empty></div>}
          <div><button className="btn sm" onClick={() => setFound((f) => ({ ...f, candidates: [...f.candidates, { key: Date.now(), name: '', entity_type: 'unknown', include: true, confidence: 'high', how: 'added by hand', source: 'added by hand', manual: true }] }))}><Plus size={14} /> Add a row</button></div>
          <div className="small muted">"Clear" means the name has a legal form (Ltd, SARL, Cooperative…) or a title, or stood on its own line; "Likely" was found in a sentence; "Unsure" could be something else and is unticked.</div>
        </div>
      )}

      {step === 1 && !found && preview && meta && (
        <div className="col">
          <div className="row"><b>{preview.fileName}</b><span className="muted">{preview.format ? `${preview.format} · ` : ''}{preview.rowCount} rows, {preview.headers.length} columns{preview.note ? ` · ${preview.note}` : ''}</span>
            {preview.sheetNames?.length > 1 && <select className="input" style={{ maxWidth: 200 }} value={preview.sheet || undefined} onChange={(e) => choose(e.target.value, preview.filePath)} aria-label="Sheet">{preview.sheetNames.map((s) => <option key={s}>{s}</option>)}</select>}
          </div>
          <div className="mapping">
            <b className="small muted">Field</b><b className="small muted">Column in your file</b><b className="small muted">First values</b>
            {Object.entries(meta.fields).filter(([, f]) => !f.link || can('relations.edit')).map(([k, f]) => (
              <React.Fragment key={k}>
                {k === 'link_name' && <div className="map-sub">Linked company or person <span className="small muted" style={{ fontWeight: 400 }}>– optional: the employer or consulting firm of each person, or an owner or director of each organisation</span></div>}
                <span>{f.label}{k === 'full_name' && <span style={{ color: 'var(--match)' }}> *</span>}</span>
                <select className="input" value={mapping[k] || ''} onChange={(e) => setMapping((m) => ({ ...m, [k]: e.target.value || undefined }))}>
                  <option value="">— not in file —</option>{preview.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
                <span className="small muted mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mapping[k] ? sample(mapping[k]) : ''}</span>
              </React.Fragment>
            ))}
          </div>
          {mapping.link_name && rt && (
            <div className="grid2">
              <Field label="Link type when the file does not say" hint={'Read first from "How they are linked", then from the column name (e.g. "Director") and the role.'}>
                <select className="input" value={linkType} onChange={(e) => setLinkType(e.target.value)}>{['contractor', 'employee', 'director', 'owner', 'controller', 'agent', 'subcontractor', 'partner', 'other'].map((k) => <option key={k} value={k}>{rt.types[k].label}</option>)}</select>
              </Field>
              <Field label="New linked companies and people go to" hint="Existing parties are matched by registration number or name and linked, not added again.">
                <select className="input" value={linkGroup} onChange={(e) => setLinkGroup(e.target.value === 'linked' || e.target.value === 'same' ? e.target.value : Number(e.target.value))}>
                  <option value="linked">Linked companies and people</option><option value="same">The same population ({group?.name})</option>
                  {groups.filter((g) => g.id !== gid && g.name !== 'Linked companies and people').map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </Field>
            </div>
          )}
          {!nameMapped && <div className="callout warn">Match at least the name column (full name, or first and last name).</div>}
        </div>
      )}

      {step === 2 && qc && (
        <div className="col">
          <div className="figures">
            <div className="figure"><div className="n">{qc.summary.rows}</div><div className="l">Rows</div></div>
            <div className="figure"><div className="n" style={{ color: 'var(--clear)' }}>{qc.summary.ok}</div><div className="l">Clean</div></div>
            <div className="figure"><div className="n" style={{ color: 'var(--review)' }}>{qc.summary.warnings}</div><div className="l">With warnings</div></div>
            <div className="figure"><div className="n" style={{ color: 'var(--match)' }}>{qc.summary.errors}</div><div className="l">Rejected</div></div>
            <div className="figure"><div className="n">{qc.summary.completeness}%</div><div className="l">Completeness</div><div className="d">{qc.summary.withDob} of {qc.summary.persons} persons with birth date</div></div>
            {qc.summary.links > 0 && <div className="figure"><div className="n">{qc.summary.links}</div><div className="l">Links</div><div className="d">{qc.summary.linkedNew} new linked {qc.summary.linkedNew === 1 ? 'party' : 'parties'}</div></div>}
          </div>
          <div className="row wrap">
            <label className="check"><input type="checkbox" checked={includeWarnings} onChange={(e) => setIncludeWarnings(e.target.checked)} /> Import rows with warnings</label>
            <label className="check"><input type="checkbox" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} /> Update parties that already exist (same reference)</label>
            <span className="grow" />
            <span className="small muted">Dates like 03/04/1980 are</span>
            <Seg value={dayFirst ? 'd' : 'm'} onChange={(v) => setDayFirst(v === 'd')} options={[{ id: 'd', label: 'day first' }, { id: 'm', label: 'month first' }]} />
          </div>
          <div className="row">
            <Seg value={view} onChange={setView} options={[{ id: 'problems', label: 'Rows with issues' }, { id: 'errors', label: 'Rejected only' }, { id: 'all', label: 'All rows' }]} />
            <span className="grow" />
            <button className="btn sm" onClick={() => run(() => api('import.exportQc', { token: preview.token }), (f) => f && `Saved ${f}`)}><Download size={13} /> Save issue list</button>
          </div>
          <div className="panel flush" style={{ maxHeight: 340, overflow: 'auto' }}>
            <table className="t"><thead><tr><th>Row</th><th>Name</th><th>Type</th><th>Read as</th><th>Issues</th></tr></thead>
              <tbody>{rows.slice(0, 400).map((r) => (
                <tr key={r.row}><td className="muted">{r.row}</td><td><b style={{ fontWeight: 600 }}>{r.record.full_name || '—'}</b></td><td className="small">{r.record.entity_type}</td>
                  <td className="small">{[r.record.dob, r.record.nationality || r.record.country].filter(Boolean).join(' · ')}</td>
                  <td>{r.issues.length ? r.issues.map((i, k) => <div key={k} className="issue small"><span className={`sevdot sev-${i.severity}`} />{i.message}</div>) : <Status value="clear">OK</Status>}</td></tr>
              ))}</tbody></table>
            {!rows.length && <p className="muted" style={{ padding: 14 }}>No rows in this view.</p>}
          </div>
        </div>
      )}

      {step === 3 && result && (
        <div className="col">
          <div className="callout good"><b>{result.imported} added, {result.updated} updated</b>{result.rejected ? `, ${result.rejected} not imported` : ''} in {group?.name}.
            {result.linksAdded > 0 && <> {result.linksAdded} {result.linksAdded === 1 ? 'link' : 'links'} recorded{result.linkedPartiesCreated ? `, and ${result.linkedPartiesCreated} linked ${result.linkedPartiesCreated === 1 ? 'party' : 'parties'} added` : ''}.</>}</div>
          <p>New parties are screened at the next scheduled run. Screen the population now from the population header to see results straight away.</p>
        </div>
      )}
    </Modal>
  );
}
