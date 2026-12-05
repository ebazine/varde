import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Upload, Download, Trash2, X, FileSpreadsheet, ClipboardPaste, FileJson, Loader2 } from 'lucide-react';
import { api, useAsync, useAction, useCan, useChanged, Modal, Field, Seg, CountrySelect, Pager, Empty, Status, ENTITY, fmtDate, fmtDateTime, shortUser, plural } from '../ui.jsx';

const TYPES = [{ id: 'organisation', label: 'Organisation' }, { id: 'person', label: 'Individual' }, { id: 'vessel', label: 'Vessel' }, { id: 'aircraft', label: 'Aircraft' }];
const NAME_KINDS = { alias: 'Alias', weak: 'Weak alias', script: 'Original script' };
const ID_TYPES = ['Passport', 'National ID', 'Registration number', 'Tax number', 'IMO number', 'Other'];
const LINK_TYPES = ['owned by', 'owner of', 'director', 'controlled by', 'linked to'];
const EMPTY = { entityType: 'organisation', name: '', extId: '', otherNames: [], dobs: [], pob: '', gender: '', nationalities: [], countries: [], ids: [], addresses: [], program: '', listedOn: '', validUntil: '', basis: '', links: [], remarks: '' };

// ------------------------------------------------------------------ entries tab
export function OwnEntries({ src, onChanged }) {
  const can = useCan();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [offset, setOffset] = useState(0);
  const [sel, setSel] = useState(new Set());
  const [edit, setEdit] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { data, reload } = useAsync(() => api('lists.ownEntries', { sourceId: src.id, q, status, limit: 100, offset }), [src.id, q, status, offset, src.current_version_id]);
  useChanged(useCallback(() => reload().catch(() => {}), [reload]), 'lists');
  const refresh = () => { reload(); onChanged(); setSel(new Set()); };
  const editable = can('lists.update');

  return (
    <div className="col">
      <div className="row wrap">
        <input className="input" style={{ maxWidth: 240 }} placeholder="Search names or reference" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        <Seg value={status} onChange={(v) => { setStatus(v); setOffset(0); }} options={[{ id: 'all', label: 'All' }, { id: 'active', label: 'Screened' }, { id: 'expired', label: 'Expired' }]} />
        <span className="grow" />
        {editable && sel.size > 0 && <button className="btn sm danger" onClick={() => setRemoving([...sel])}><Trash2 size={14} /> Remove {sel.size}</button>}
        <button className="btn sm" onClick={() => setExporting(true)}><Download size={13} /> Export</button>
        {editable && <button className="btn sm" onClick={() => setImporting(true)}><Upload size={13} /> Import</button>}
        {editable && <button className="btn sm primary" onClick={() => setEdit({ ...EMPTY })}><Plus size={13} /> Add entry</button>}
      </div>
      <div className="panel flush">
        {data?.rows.length ? (
          <>
            <div className="table-wrap" style={{ maxHeight: 'calc(100vh - 420px)' }}>
              <table className="t">
                <thead><tr>
                  {editable && <th style={{ width: 30 }}><input type="checkbox" aria-label="Select all on this page" checked={data.rows.length > 0 && data.rows.every((r) => sel.has(r.extId))} onChange={(e) => setSel(e.target.checked ? new Set(data.rows.map((r) => r.extId)) : new Set())} /></th>}
                  <th>Name</th><th>Type</th><th>Details</th><th>Reason</th><th>Listing period</th><th>Reference</th>
                </tr></thead>
                <tbody>{data.rows.map((r) => (
                  <tr key={r.extId} className="click" onClick={() => setEdit({ extId: r.extId })} style={{ opacity: r.expired ? 0.6 : 1 }}>
                    {editable && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.name}`} checked={sel.has(r.extId)} onChange={(e) => setSel((s) => { const n = new Set(s); e.target.checked ? n.add(r.extId) : n.delete(r.extId); return n; })} /></td>}
                    <td><b style={{ fontWeight: 600 }}>{r.name}</b>{r.otherNames > 0 && <div className="muted small">+{r.otherNames} other name{r.otherNames === 1 ? '' : 's'}</div>}</td>
                    <td className="nowrap">{ENTITY[r.entityType]}</td>
                    <td className="small">{[r.dobs[0] && `b. ${r.dobs[0]}`, r.countries.join(', ')].filter(Boolean).join(', ') || '—'}</td>
                    <td className="small">{r.programs || <span className="muted">—</span>}</td>
                    <td className="small nowrap">{r.expired ? <Status value="inactive">Ended {r.validUntil}</Status> : <>{r.listedOn || '…'} {r.validUntil ? `to ${r.validUntil}` : <span className="muted">open-ended</span>}</>}</td>
                    <td className="mono small nowrap" title={`Last changed ${fmtDate(r.changedAt)} by ${shortUser(r.changedBy)}`}>{r.extId}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <Pager total={data.total} limit={100} offset={offset} onChange={setOffset} />
          </>
        ) : data && (
          <Empty title={q || status !== 'all' ? 'No entries match' : 'This list has no entries yet'}
            action={editable && !q && status === 'all' && <div className="row" style={{ justifyContent: 'center' }}><button className="btn primary" onClick={() => setEdit({ ...EMPTY })}><Plus size={14} /> Add the first entry</button><button className="btn" onClick={() => setImporting(true)}><Upload size={14} /> Import from a file</button></div>}>
            {q || status !== 'all' ? 'Change the search or filter.' : 'Add entries one by one, or import them from Excel, CSV or JSON. Every change is screened against all active parties straight away.'}
          </Empty>
        )}
      </div>
      {edit && <EntryModal src={src} target={edit} readOnly={!editable} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} onRemove={(id) => { setEdit(null); setRemoving([id]); }} />}
      {removing && <RemoveModal src={src} extIds={removing} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); refresh(); }} />}
      {importing && <ImportEntriesModal src={src} onClose={() => { setImporting(false); refresh(); }} />}
      {exporting && <ExportModal src={src} onClose={() => setExporting(false)} />}
    </div>
  );
}

// ------------------------------------------------------------------ entry form
function Rows({ items, onChange, render, add, addLabel, readOnly }) {
  return (
    <div className="col" style={{ gap: 6 }}>
      {items.map((it, i) => (
        <div className="row" key={i}>
          {render(it, (v) => onChange(items.map((x, k) => (k === i ? v : x))))}
          {!readOnly && <button className="btn ghost icon" aria-label="Remove row" onClick={() => onChange(items.filter((_, k) => k !== i))}><X size={15} /></button>}
        </div>
      ))}
      {!readOnly && <div><button className="btn sm ghost" onClick={() => onChange([...items, add()])}><Plus size={13} /> {addLabel}</button></div>}
    </div>
  );
}

function TagInput({ values, onChange, placeholder, readOnly }) {
  const [v, setV] = useState('');
  const push = () => { const t = v.trim(); if (t) { onChange([...values, ...t.split(/\s*;\s*/).filter(Boolean)]); setV(''); } };
  return (
    <div className="col" style={{ gap: 6 }}>
      {values.length > 0 && <div className="row wrap">{values.map((x, i) => <span key={i} className="tag">{x}{!readOnly && <button className="btn ghost sm" style={{ padding: '0 0 0 4px' }} aria-label={`Remove ${x}`} onClick={() => onChange(values.filter((_, k) => k !== i))}>×</button>}</span>)}</div>}
      {!readOnly && <div className="row"><input className="input" value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); push(); } }} onBlur={push} /></div>}
    </div>
  );
}

function EntryModal({ src, target, readOnly, onClose, onSaved, onRemove }) {
  const isNew = !target.extId || target.name !== undefined;
  const [f, setF] = useState(isNew ? target : null);
  const [history, setHistory] = useState([]);
  const [run, busy] = useAction();
  useEffect(() => {
    if (isNew) return;
    api('lists.ownEntry', { sourceId: src.id, extId: target.extId }).then((r) => { setF({ ...EMPTY, ...r.form }); setHistory(r.history); });
  }, [isNew, src.id, target.extId]);
  if (!f) return null;
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const person = f.entityType === 'person';
  const valid = f.name.trim().length >= 2 && f.program.trim().length > 0;
  const save = () => run(() => api('lists.ownSave', { sourceId: src.id, form: f, isNew }), (r) => (r.noChange ? 'Nothing changed' : `${isNew ? 'Added' : 'Saved'} ${r.extId}${r.screened ? ' – all active parties are being screened against it' : ''}`)).then((r) => r && onSaved());
  const ro = readOnly;
  return (
    <Modal wide title={isNew ? `Add an entry to ${src.name}` : `${f.name} – ${f.extId}`} onClose={onClose} footer={<>
      {!isNew && !ro && <button className="btn danger" onClick={() => onRemove(f.extId)}><Trash2 size={14} /> Remove from list</button>}
      <span className="grow" />
      <button className="btn" onClick={onClose}>{ro ? 'Close' : 'Cancel'}</button>
      {!ro && <button className="btn primary" disabled={busy || !valid} onClick={save}>{isNew ? 'Add to list' : 'Save changes'}</button>}
    </>}>
      <div className="col gap-lg">
        {!isNew && f.validUntil && f.validUntil < new Date().toISOString().slice(0, 10) && <div className="callout">This listing ended on {f.validUntil}. It stays on the list for the record but is no longer screened. Extend the date to screen it again, or remove it.</div>}
        <section className="col">
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <Field label="Type"><Seg value={f.entityType} onChange={ro ? () => {} : set('entityType')} options={TYPES} /></Field>
            <span className="grow" />
            <Field label="Reference" hint={isNew ? 'Left empty, the next OWN- number is used.' : undefined}><input className="input mono" style={{ width: 180 }} value={f.extId} onChange={set('extId')} disabled={!isNew || ro} placeholder="OWN-…" /></Field>
          </div>
          <Field label={person ? 'Full name *' : 'Registered name *'}><input className="input" autoFocus={isNew} value={f.name} onChange={set('name')} disabled={ro} placeholder={person ? 'As on the decision or identity document' : 'Legal name of the organisation'} /></Field>
          <Field label="Other names and spellings" hint="Aliases are matched like the main name. Weak aliases count a little less; original-script names are transliterated.">
            <Rows readOnly={ro} items={f.otherNames} onChange={set('otherNames')} addLabel="Add a name" add={() => ({ full: '', kind: 'alias' })} render={(n, upd) => <>
              <input className="input" value={n.full} onChange={(e) => upd({ ...n, full: e.target.value })} disabled={ro} placeholder="Name" />
              <select className="input" style={{ width: 170 }} value={n.kind} onChange={(e) => upd({ ...n, kind: e.target.value })} disabled={ro}>{Object.entries(NAME_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </>} />
          </Field>
        </section>

        <section className="grid2">
          {person && <Field label="Dates of birth" hint="Full date or year; press Enter after each."><TagInput readOnly={ro} values={f.dobs} onChange={set('dobs')} placeholder="1975-06-02 or 1975" /></Field>}
          {person && <Field label="Place of birth"><input className="input" value={f.pob} onChange={set('pob')} disabled={ro} /></Field>}
          {person && <Field label="Nationality"><CountrySelect multiple value={f.nationalities.join(',')} onChange={(v) => set('nationalities')(v.split(',').filter(Boolean))} /></Field>}
          {person && <Field label="Gender"><select className="input" value={f.gender} onChange={set('gender')} disabled={ro}><option value="">Not recorded</option><option value="F">Female</option><option value="M">Male</option></select></Field>}
          <Field label={person ? 'Country of residence' : 'Country of registration / operation'}><CountrySelect multiple value={f.countries.join(',')} onChange={(v) => set('countries')(v.split(',').filter(Boolean))} /></Field>
        </section>

        <Field label="Identifiers" hint="An identical number gives a near-certain match, whatever the name.">
          <Rows readOnly={ro} items={f.ids} onChange={set('ids')} addLabel="Add an identifier" add={() => ({ type: person ? 'Passport' : 'Registration number', number: '', country: '' })} render={(i, upd) => <>
            <select className="input" style={{ width: 190 }} value={ID_TYPES.includes(i.type) ? i.type : 'Other'} onChange={(e) => upd({ ...i, type: e.target.value })} disabled={ro}>{ID_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            <input className="input mono" value={i.number} onChange={(e) => upd({ ...i, number: e.target.value })} disabled={ro} placeholder="Number" />
            <div style={{ width: 220 }}><CountrySelect value={i.country} onChange={(v) => upd({ ...i, country: v })} placeholder="Issuing country" /></div>
          </>} />
        </Field>

        <Field label="Addresses">
          <Rows readOnly={ro} items={f.addresses} onChange={set('addresses')} addLabel="Add an address" add={() => ''} render={(a, upd) => <input className="input" value={a} onChange={(e) => upd(e.target.value)} disabled={ro} placeholder="Street, city, country" />} />
        </Field>

        <section className="col">
          <h3>Listing</h3>
          <Field label="Reason for listing *" hint="Shown to reviewers when a party matches, e.g. Debarred – fraudulent practice (AfDB)."><input className="input" value={f.program} onChange={set('program')} disabled={ro} /></Field>
          <div className="grid3">
            <Field label="Listed on"><input type="date" className="input" value={f.listedOn} onChange={set('listedOn')} disabled={ro} /></Field>
            <Field label="Valid until" hint="Empty = open-ended. Not screened after this date."><input type="date" className="input" value={f.validUntil} onChange={set('validUntil')} disabled={ro} /></Field>
            <Field label="Basis for listing" hint="Decision, document or link."><input className="input" value={f.basis} onChange={set('basis')} disabled={ro} /></Field>
          </div>
          <Field label="Linked parties">
            <Rows readOnly={ro} items={f.links} onChange={set('links')} addLabel="Add a linked party" add={() => ({ name: '', relation: 'linked to' })} render={(l, upd) => <>
              <select className="input" style={{ width: 170 }} value={l.relation} onChange={(e) => upd({ ...l, relation: e.target.value })} disabled={ro}>{LINK_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
              <input className="input" value={l.name} onChange={(e) => upd({ ...l, name: e.target.value })} disabled={ro} placeholder="Name of the person or company" />
            </>} />
          </Field>
          <Field label="Remarks"><textarea className="input" value={f.remarks} onChange={set('remarks')} disabled={ro} /></Field>
          {person && !f.basis && !ro && <div className="callout warn small">This entry holds personal data about an individual. Record the basis for listing so the processing can be justified to the data protection officer.</div>}
        </section>

        {history.length > 0 && (
          <section>
            <h3>History of this entry</h3>
            <div className="timeline mt">{history.map((h, i) => (
              <div key={i} className="ev">
                <div className="small muted">{fmtDateTime(h.from_at)} · {shortUser(h.from_by)}</div>
                <div>{i === 0 ? 'Added' : 'Changed'}{h.from_note ? ` – ${h.from_note}` : ''} <span className="muted small">(version #{h.valid_from})</span></div>
              </div>
            ))}</div>
          </section>
        )}
      </div>
    </Modal>
  );
}

function RemoveModal({ src, extIds, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [run, busy] = useAction();
  return (
    <Modal title={`Remove ${plural(extIds.length, 'entry', 'entries')} from ${src.name}?`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn danger solid" disabled={busy || !reason.trim()} onClick={() => run(() => api('lists.ownRemove', { sourceId: src.id, extIds, reason }), (r) => `${plural(r.removed, 'entry', 'entries')} removed`).then((r) => r && onDone())}>Remove</button>
    </>}>
      <p>Removed entries are no longer screened. Earlier versions keep them, so past screenings and alerts can still be traced.</p>
      <Field label="Reason (recorded in the list history and audit trail)"><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. debarment period ended, listed in error" /></Field>
    </Modal>
  );
}

// ------------------------------------------------------------------ import
const STEPS = ['Choose source', 'Match columns', 'Check', 'Done'];

function ImportEntriesModal({ src, onClose }) {
  const [step, setStep] = useState(0);
  const [how, setHow] = useState('file');
  const [mode, setMode] = useState('merge');
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState({});
  const [dayFirst, setDayFirst] = useState(true);
  const [check, setCheck] = useState(null);
  const [view, setView] = useState('issues');
  const [result, setResult] = useState(null);
  const { data: fields } = useAsync(() => api('lists.ownFields'), []);
  const [run, busy] = useAction();

  const read = async (filePath = null, sheet = null) => {
    let fp = filePath;
    if (how === 'file' && !fp) { fp = await api('lists.ownPickFile'); if (!fp) return; }
    const p = await run(() => api('lists.ownRead', how === 'file' ? { filePath: fp, sheet } : { text }));
    if (!p) return;
    setPreview({ ...p, filePath: fp });
    setMapping(p.suggested);
    if (p.kind === 'canonical') await doCheck(p, {}); else setStep(1);
  };
  const doCheck = async (p = preview, m = mapping, df = dayFirst) => {
    const c = await run(() => api('lists.ownCheck', { token: p.token, sourceId: src.id, mapping: m, mode, dayFirst: df }));
    if (c) { setCheck(c); setStep(2); }
  };
  const commit = async () => {
    const r = await run(() => api('lists.ownCommit', { token: preview.token, sourceId: src.id }));
    if (r) { setResult(r); setStep(3); }
  };
  const s = check?.summary;
  const rows = check ? check.rows.filter((r) => (view === 'issues' ? r.issues.some((i) => i.severity !== 'info') : view === 'changes' ? r.effect === 'add' || r.effect === 'update' : true)) : [];
  const sample = (h) => preview?.sample.map((r) => r[preview.headers.indexOf(h)]).filter((v) => v !== '' && v != null).slice(0, 3).map(String).join(' | ');
  const applyLabel = s ? [s.add && `add ${s.add}`, s.update && `update ${s.update}`, s.remove && `remove ${s.remove}`].filter(Boolean).join(', ') : '';

  return (
    <Modal wide title={`Import entries into ${src.name}`} onClose={onClose} footer={<>
      {step > 0 && step < 3 && <button className="btn" onClick={() => setStep(step === 2 && preview?.kind === 'canonical' ? 0 : step - 1)}>Back</button>}
      <span className="grow" />
      {step === 0 && <button className="btn primary" disabled={busy || (how === 'paste' && !text.trim())} onClick={() => read()}>{how === 'file' ? 'Choose file…' : 'Read pasted rows'}</button>}
      {step === 1 && <button className="btn primary" disabled={busy || !mapping.name} onClick={() => doCheck()}>Check entries</button>}
      {step === 2 && <button className={`btn ${s?.remove ? 'danger solid' : 'primary'}`} disabled={busy || !applyLabel} onClick={commit}>{applyLabel ? `Apply: ${applyLabel}` : 'Nothing to change'}</button>}
      {step === 3 && <button className="btn primary" onClick={onClose}>Close</button>}
    </>}>
      <div className="steps">{STEPS.map((x, i) => <div key={x} className={`st ${i === step ? 'on' : i < step ? 'done' : ''}`}>{x}</div>)}</div>

      {step === 0 && (
        <div className="col gap-lg">
          <Field label="What should the import do?">
            <div className="col" style={{ gap: 8 }}>
              <label className="check"><input type="radio" name="mode" checked={mode === 'merge'} onChange={() => setMode('merge')} /><span><b>Add and update entries</b><br /><span className="small muted">New entries are added; entries with the same reference (or the same name and birth date) are updated. Everything else on the list stays.</span></span></label>
              <label className="check"><input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} /><span><b>Replace the whole list</b><br /><span className="small muted">The file becomes the complete list. Entries not in the file are removed. Use for a full new copy of a debarment list.</span></span></label>
            </div>
          </Field>
          <Seg value={how} onChange={setHow} options={[{ id: 'file', label: 'From a file' }, { id: 'paste', label: 'Paste from Excel' }]} />
          {how === 'file' ? (
            <div className="panel panel-body row" style={{ padding: 20 }}>
              <FileSpreadsheet size={30} className="muted" />
              <div className="grow"><b>Any Excel file (.xlsx, .xls, .xlsb), OpenDocument (.ods), CSV, TSV, text, JSON or JSON Lines</b><div className="muted small">One row (or JSON object) per entry with a header row. A JSON export from another Varde database (or Sanctions Screener, as Varde was called before) is read as it is – no column matching needed.</div></div>
            </div>
          ) : (
            <Field label="Rows copied from Excel, including the header row"><textarea className="input mono" style={{ minHeight: 180 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Name\tType\tCountry\tReason\nExample Builders Ltd\torganisation\tUganda\tDebarred – fraud'} /></Field>
          )}
          {busy && <div className="row small muted"><Loader2 size={15} className="spin" /> Reading the file – large or older Excel files can take a few seconds.</div>}
          <p className="small muted">Need a starting point? Use Export → template to get an Excel, CSV or JSON file with the right columns and two example rows.</p>
        </div>
      )}

      {step === 1 && preview && fields && (
        <div className="col">
          <div className="row"><b>{preview.fileName}</b><span className="muted">{preview.format ? `${preview.format} · ` : ''}{preview.rowCount} rows</span>
            {preview.sheetNames?.length > 1 && <select className="input" style={{ maxWidth: 200 }} value={preview.sheet || undefined} onChange={(e) => read(preview.filePath, e.target.value)} aria-label="Sheet">{preview.sheetNames.map((x) => <option key={x}>{x}</option>)}</select>}
          </div>
          <div className="mapping">
            <b className="small muted">Field</b><b className="small muted">Column in your data</b><b className="small muted">First values</b>
            {Object.entries(fields).map(([k, fd]) => (
              <React.Fragment key={k}>
                <span title={fd.hint}>{fd.label}{fd.required && <span style={{ color: 'var(--match)' }}> *</span>}</span>
                <select className="input" value={mapping[k] || ''} onChange={(e) => setMapping((m) => ({ ...m, [k]: e.target.value || undefined }))}>
                  <option value="">— not in data —</option>{preview.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
                <span className="small muted mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mapping[k] ? sample(mapping[k]) : ''}</span>
              </React.Fragment>
            ))}
          </div>
          {!mapping.name && <div className="callout warn">Match the name column to continue.</div>}
        </div>
      )}

      {step === 2 && s && (
        <div className="col">
          <div className="figures">
            <div className="figure"><div className="n">{s.rows}</div><div className="l">Rows read</div></div>
            <div className="figure"><div className="n" style={{ color: 'var(--clear)' }}>{s.add}</div><div className="l">New entries</div></div>
            <div className="figure"><div className="n" style={{ color: 'var(--review)' }}>{s.update}</div><div className="l">Updated</div><div className="d">{s.unchanged} unchanged</div></div>
            {mode === 'replace' && <div className="figure"><div className="n" style={{ color: 'var(--match)' }}>{s.remove}</div><div className="l">Removed</div><div className="d">of {s.current} today</div></div>}
            <div className="figure"><div className="n" style={{ color: s.errors ? 'var(--match)' : undefined }}>{s.errors}</div><div className="l">Rejected</div><div className="d">{s.warnings} with warnings</div></div>
          </div>
          {mode === 'replace' && s.remove > 0 && <div className="callout bad"><b>{plural(s.remove, 'entry', 'entries')} will be removed</b> because they are not in the file: {check.removed.slice(0, 8).map((r) => r.name).join(', ')}{check.removed.length > 8 ? '…' : ''}</div>}
          <div className="row wrap">
            <Seg value={view} onChange={setView} options={[{ id: 'issues', label: 'Rows with issues' }, { id: 'changes', label: 'New and updated' }, { id: 'all', label: 'All rows' }]} />
            <span className="grow" />
            {preview.kind !== 'canonical' && <><span className="small muted">03/04/1980 is</span><Seg value={dayFirst ? 'd' : 'm'} onChange={(v) => { setDayFirst(v === 'd'); doCheck(preview, mapping, v === 'd'); }} options={[{ id: 'd', label: 'day first' }, { id: 'm', label: 'month first' }]} /></>}
            <button className="btn sm" onClick={() => run(() => api('lists.ownIssues', { token: preview.token }), (f) => f && `Saved ${f}`)}><Download size={13} /> Save issue list</button>
          </div>
          <div className="panel flush" style={{ maxHeight: 320, overflow: 'auto' }}>
            <table className="t"><thead><tr><th>Row</th><th>Name</th><th>Type</th><th>Read as</th><th>Effect</th><th>Issues</th></tr></thead>
              <tbody>{rows.slice(0, 500).map((r) => (
                <tr key={r.row}>
                  <td className="muted">{r.row}</td><td><b style={{ fontWeight: 600 }}>{r.name || '—'}</b></td><td className="small">{ENTITY[r.type] || ''}</td>
                  <td className="small">{[r.dob, r.countries.join(', '), r.extId].filter(Boolean).join(' – ')}</td>
                  <td>{r.status === 'error' ? <Status value="error">Rejected</Status> : r.effect === 'add' ? <Status value="clear">New</Status> : r.effect === 'update' ? <Status value="potential">Update</Status> : <Status value="closed">Unchanged</Status>}</td>
                  <td>{r.issues.filter((i) => i.severity !== 'info' || view === 'all').map((i, k) => <div key={k} className="issue small"><span className={`sevdot sev-${i.severity}`} />{i.message}</div>)}</td>
                </tr>))}</tbody></table>
            {!rows.length && <p className="muted" style={{ padding: 14 }}>No rows in this view.</p>}
          </div>
        </div>
      )}

      {step === 3 && result && (
        <div className="col">
          {result.noChange ? <div className="callout">The list already matched the file – nothing changed.</div>
            : <div className="callout good"><b>{result.added} added, {result.changed} updated{result.removed ? `, ${result.removed} removed` : ''}.</b> The list now has {result.entries} entries (version #{result.versionId}).</div>}
          {result.screened && <p>All active parties are being screened against the new and updated entries. New possible matches appear under Alerts.</p>}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ export
function ExportModal({ src, onClose }) {
  const [run, busy] = useAction();
  const ex = (format) => run(() => api('lists.ownExport', { sourceId: src.id, format }), (f) => f && `Saved ${f}`);
  const tpl = (format) => run(() => api('lists.ownTemplate', { format }), (f) => f && `Template saved: ${f}`);
  return (
    <Modal title={`Export ${src.name}`} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <div className="col gap-lg">
        <div>
          <h3>Export the list</h3>
          <p className="muted small">Excel and CSV use the same columns as the import, so a list can be edited in Excel and imported back. JSON keeps every detail and moves a list to another Varde database.</p>
          <div className="row wrap">
            <button className="btn" disabled={busy} onClick={() => ex('xlsx')}><FileSpreadsheet size={14} /> Excel</button>
            <button className="btn" disabled={busy} onClick={() => ex('csv')}><ClipboardPaste size={14} /> CSV</button>
            <button className="btn" disabled={busy} onClick={() => ex('json')}><FileJson size={14} /> JSON</button>
          </div>
        </div>
        <div>
          <h3>Download an empty template</h3>
          <p className="muted small">The columns the import recognises, two example rows to replace, and (in Excel) a sheet explaining each column.</p>
          <div className="row wrap">
            <button className="btn" disabled={busy} onClick={() => tpl('xlsx')}><FileSpreadsheet size={14} /> Excel template</button>
            <button className="btn" disabled={busy} onClick={() => tpl('csv')}>CSV template</button>
            <button className="btn" disabled={busy} onClick={() => tpl('json')}>JSON template</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ create list
export function CreateOwnListModal({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', issuer: '', kind: 'internal', description: '' });
  const [run, busy] = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Create your own list" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !f.name.trim()} onClick={() => run(() => api('lists.ownCreate', f), 'List created – add entries or import them').then((id) => id && onDone(id))}>Create list</button>
    </>}>
      <p className="muted">For lists without a machine-readable feed: the AfDB, ADB or EBRD debarment lists, the EU Early Detection and Exclusion System, or your own exclusion and watch lists. You add entries next.</p>
      <div className="col">
        <Field label="List name"><input className="input" autoFocus value={f.name} onChange={set('name')} placeholder="e.g. Embassy exclusion list" /></Field>
        <div className="grid2">
          <Field label="Maintained by / source"><input className="input" value={f.issuer} onChange={set('issuer')} placeholder="e.g. Finance and compliance unit" /></Field>
          <Field label="Kind"><select className="input" value={f.kind} onChange={set('kind')}><option value="internal">Internal exclusion or watch list</option><option value="debarment">Debarment list</option><option value="sanctions">Sanctions list</option></select></Field>
        </div>
        <Field label="Description" hint="Who decides what goes on the list, and why."><textarea className="input" value={f.description} onChange={set('description')} /></Field>
      </div>
    </Modal>
  );
}
