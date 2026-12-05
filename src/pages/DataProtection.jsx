import React, { useState } from 'react';
import { Trash2, Printer, Search, Plus } from 'lucide-react';
import { api, useAsync, useAction, useCan, Tabs, Field, Modal, fmtDate, Empty, plural, useConfirm, Status } from '../ui.jsx';

export default function DataProtection() {
  const can = useCan();
  const [tab, setTab] = useState('retention');
  const { data: o, reload } = useAsync(() => api('gdpr.overview'), []);
  if (!o) return null;
  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Data protection</h1><div className="sub">Retention, erasure and data subject requests for the personal data held for screening. The audit trail never stores names or personal details, so it survives erasure intact.</div></div>
        <button className="btn" onClick={() => api('reports.ropa')}><Printer size={15} /> Record of processing</button>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'retention', label: `Retention${o.due.length ? ` (${o.due.length} due)` : ''}` }, { id: 'requests', label: 'Data subject requests' }, { id: 'settings', label: 'Settings' }]} />
      {tab === 'retention' && <Retention o={o} reload={reload} can={can} />}
      {tab === 'requests' && <Requests o={o} reload={reload} can={can} />}
      {tab === 'settings' && <GdprSettings o={o} reload={reload} can={can} />}
    </>
  );
}

function Retention({ o, reload, can }) {
  const [sel, setSel] = useState(new Set());
  const [reason, setReason] = useState('Retention period expired');
  const [run, busy] = useAction();
  const [confirm, confirmEl] = useConfirm();
  const erase = async () => {
    if (!(await confirm({ title: `Erase ${plural(sel.size, 'record')}?`, danger: true, confirm: 'Erase permanently', body: 'Names, dates of birth, identifiers, contact details, comments and evidence files are removed and cannot be restored. Screening outcomes and decisions are kept in anonymised form.' }))) return;
    run(() => api('gdpr.erase', { ids: [...sel], reason }), (r) => `${r.erased} record(s) erased`).then(() => { setSel(new Set()); reload(); });
  };
  return (
    <div className="col gap-lg">
      <div className="figures">
        <div className="figure"><div className="n" style={{ color: o.due.length ? 'var(--review)' : undefined }}>{o.due.length}</div><div className="l">Past retention period</div></div>
        <div className="figure"><div className="n">{o.upcoming}</div><div className="l">Due in the next 90 days</div></div>
        <div className="figure"><div className="n">{o.adhocDue}</div><div className="l">Quick checks older than {o.adhocDays} days</div></div>
        <div className="figure"><div className="n">{o.oldRuns}</div><div className="l">Runs older than {o.resultYears} years</div></div>
      </div>
      <section className="panel flush">
        <div className="panel-head"><h3 className="grow">Records past their retention period</h3>
          {can('gdpr.manage') && sel.size > 0 && <><input className="input" style={{ maxWidth: 280 }} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" /><button className="btn danger solid" disabled={busy} onClick={erase}><Trash2 size={14} /> Erase {sel.size}</button></>}
        </div>
        <div className="panel-body">
          {o.due.length ? (
            <table className="t"><thead><tr><th style={{ width: 30 }}><input type="checkbox" aria-label="Select all" checked={sel.size === o.due.length} onChange={(e) => setSel(e.target.checked ? new Set(o.due.map((d) => d.id)) : new Set())} /></th><th>Party</th><th>Population</th><th>Inactive since</th><th>Retention ended</th><th>Notes</th></tr></thead>
              <tbody>{o.due.map((d) => (
                <tr key={d.id}><td><input type="checkbox" checked={sel.has(d.id)} onChange={(e) => setSel((s) => { const n = new Set(s); e.target.checked ? n.add(d.id) : n.delete(d.id); return n; })} aria-label={`Select ${d.full_name}`} /></td>
                  <td>{d.full_name} <span className="muted">{d.ext_ref}</span></td><td>{d.group_name}</td><td>{fmtDate(d.inactive_since)}</td><td>{fmtDate(d.retention_until)}</td>
                  <td className="small">{d.open_alerts > 0 && <span style={{ color: 'var(--review)' }}>{d.open_alerts} open alert(s) – resolve first. </span>}{d.true_matches > 0 && <span style={{ color: 'var(--match)' }}>Confirmed match – check whether a legal hold applies.</span>}</td></tr>
              ))}</tbody></table>
          ) : <Empty title="Nothing to erase">Parties become due when their relationship has ended and the population's retention period has passed.</Empty>}
        </div>
      </section>
      <div className="callout">For a Swedish government agency, erasure of public records (allmänna handlingar) must also follow the Archives Act and the agency's own retention decisions (gallringsbeslut). Agree the retention periods per population with records management and the data protection officer.</div>
      {can('gdpr.manage') && (
        <div className="row wrap">
          <button className="btn" disabled={busy || !o.adhocDue} onClick={() => run(() => api('gdpr.purgeAdhoc'), (r) => `${r.purged} quick-check record(s) cleared`).then(reload)}>Clear quick checks older than {o.adhocDays} days</button>
          <button className="btn" disabled={busy || !o.oldRuns} onClick={() => run(() => api('gdpr.purgeResults'), (r) => `Match details cleared from ${r.purged} result(s)`).then(reload)}>Clear match details from runs older than {o.resultYears} years</button>
        </div>
      )}
      {confirmEl}
    </div>
  );
}

function Requests({ o, reload, can }) {
  const [q, setQ] = useState({ name: '', dob: '', ref: '' });
  const [res, setRes] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [log, setLog] = useState(null);
  const [run, busy] = useAction();
  return (
    <div className="col gap-lg">
      <section className="panel">
        <div className="panel-head"><h3>Find all data about a person</h3></div>
        <div className="panel-body col">
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <Field label="Name"><input className="input" value={q.name} onChange={(e) => setQ({ ...q, name: e.target.value })} /></Field>
            <Field label="Year or date of birth"><input className="input" value={q.dob} onChange={(e) => setQ({ ...q, dob: e.target.value })} /></Field>
            <Field label="Reference"><input className="input" value={q.ref} onChange={(e) => setQ({ ...q, ref: e.target.value })} /></Field>
            <button className="btn primary" disabled={busy || (!q.name && !q.ref)} onClick={() => run(() => api('gdpr.find', q)).then((r) => { setRes(r); setSel(new Set(r?.subjects.slice(0, 1).map((s) => s.id))); })}><Search size={14} /> Search</button>
          </div>
          {res && (res.subjects.length ? <>
            <table className="t"><thead><tr><th /><th>Name</th><th>Population</th><th>Date of birth</th><th>Similarity</th><th>Status</th></tr></thead>
              <tbody>{res.subjects.map((s) => (
                <tr key={s.id}><td><input type="checkbox" checked={sel.has(s.id)} onChange={(e) => setSel((x) => { const n = new Set(x); e.target.checked ? n.add(s.id) : n.delete(s.id); return n; })} /></td>
                  <td>{s.full_name}</td><td>{s.group_name}</td><td>{s.dob || '—'}</td><td>{s.matchScore}</td><td><Status value={s.status} /></td></tr>))}</tbody></table>
            {res.adhoc.length > 0 && <p className="small muted">The name also appears in {res.adhoc.length} quick check(s).</p>}
            <div className="row">
              <button className="btn primary" disabled={!sel.size || busy} onClick={() => run(() => api('gdpr.accessReport', { ids: [...sel] }), (r) => `Access report ${r.ref} saved (PDF and JSON)`)}>Create access report (Art. 15)</button>
              {can('gdpr.manage') && <button className="btn danger" disabled={!sel.size || busy} onClick={() => run(() => api('gdpr.erase', { ids: [...sel], reason: 'Erasure request (Art. 17)' }), (r) => `${r.erased} record(s) erased`).then(() => setRes(null))}>Erase selected (Art. 17)</button>}
            </div>
          </> : <p className="muted">No records found for this person.</p>)}
        </div>
      </section>
      <section className="panel flush">
        <div className="panel-head"><h3 className="grow">Request log</h3>{can('gdpr.manage') && <button className="btn sm" onClick={() => setLog({ type: 'access', status: 'open' })}><Plus size={13} /> Log a request</button>}</div>
        <div className="panel-body">
          {o.requests.length ? (
            <table className="t"><thead><tr><th>Received</th><th>Type</th><th>About</th><th>Requested by</th><th>Due</th><th>Status</th></tr></thead>
              <tbody>{o.requests.map((r) => (
                <tr key={r.id} className="click" onClick={() => can('gdpr.manage') && setLog(r)}><td>{fmtDate(r.received_at)}</td><td>{r.type}</td><td>{r.subject_ref}</td><td>{r.requester}</td><td style={{ color: r.status === 'open' && r.due_at < new Date().toISOString().slice(0, 10) ? 'var(--match)' : undefined }}>{fmtDate(r.due_at)}</td><td>{r.status === 'open' ? <Status value="open" /> : <Status value="closed" />}</td></tr>
              ))}</tbody></table>
          ) : <p className="muted" style={{ padding: 14 }}>No requests logged. Requests must normally be answered within one month.</p>}
        </div>
      </section>
      {log && <RequestModal r={log} onClose={() => setLog(null)} onSaved={() => { setLog(null); reload(); }} />}
    </div>
  );
}

function RequestModal({ r: init, onClose, onSaved }) {
  const [r, setR] = useState(init);
  const [run, busy] = useAction();
  const set = (k) => (e) => setR({ ...r, [k]: e.target.value });
  return (
    <Modal title={r.id ? 'Data subject request' : 'Log a data subject request'} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={() => run(() => api('gdpr.saveRequest', r), 'Saved').then((x) => x && onSaved())}>Save</button>
    </>}>
      <div className="grid2">
        <Field label="Type"><select className="input" value={r.type} onChange={set('type')}><option value="access">Access (Art. 15)</option><option value="rectification">Rectification (Art. 16)</option><option value="erasure">Erasure (Art. 17)</option><option value="restriction">Restriction (Art. 18)</option><option value="objection">Objection (Art. 21)</option></select></Field>
        <Field label="Status"><select className="input" value={r.status} onChange={set('status')}><option value="open">Open</option><option value="closed">Closed</option></select></Field>
        <Field label="Concerns (name or reference)"><input className="input" value={r.subject_ref || ''} onChange={set('subject_ref')} /></Field>
        <Field label="Requested by"><input className="input" value={r.requester || ''} onChange={set('requester')} /></Field>
        <Field label="Received"><input type="date" className="input" value={r.received_at?.slice(0, 10) || ''} onChange={set('received_at')} /></Field>
        <Field label="Answer due"><input type="date" className="input" value={r.due_at?.slice(0, 10) || ''} onChange={set('due_at')} /></Field>
      </div>
      <Field label="Notes"><textarea className="input" value={r.notes || ''} onChange={set('notes')} /></Field>
    </Modal>
  );
}

function GdprSettings({ o, reload, can }) {
  const [s, setS] = useState(o.settings);
  const [run, busy] = useAction();
  const set = (k) => (e) => setS({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <section className="panel panel-body col" style={{ maxWidth: 760 }}>
      <div className="grid2">
        <Field label="Controller"><input className="input" value={s.controller} onChange={set('controller')} disabled={!can('gdpr.manage')} placeholder="Swedish International Development Cooperation Agency (Sida)" /></Field>
        <Field label="Data protection officer contact"><input className="input" value={s.dpoContact} onChange={set('dpoContact')} disabled={!can('gdpr.manage')} /></Field>
        <Field label="Keep quick checks for (days)"><input className="input" type="number" value={s.adhocRetentionDays} onChange={set('adhocRetentionDays')} disabled={!can('gdpr.manage')} /></Field>
        <Field label="Keep match details of runs for (years)"><input className="input" type="number" value={s.resultRetentionYears} onChange={set('resultRetentionYears')} disabled={!can('gdpr.manage')} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={!!s.accessLogging} onChange={set('accessLogging')} disabled={!can('gdpr.manage')} /><span><b>Log every time someone opens a party's record</b><br /><span className="small muted">Recommended. Lets you answer who has looked at a person's data.</span></span></label>
      {can('gdpr.manage') && <div><button className="btn primary" disabled={busy} onClick={() => run(() => api('gdpr.saveSettings', { ...s, adhocRetentionDays: Number(s.adhocRetentionDays), resultRetentionYears: Number(s.resultRetentionYears) }), 'Saved').then(reload)}>Save</button></div>}
    </section>
  );
}
