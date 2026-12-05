import React, { useCallback, useEffect, useState } from 'react';
import { Printer, Paperclip, RotateCcw, Download, Network, GraduationCap, Flag } from 'lucide-react';
import { api, useAsync, useApp, useChanged, Status, ScoreBar, Seg, fmtDateTime, fmtAgo, shortUser, useAction, useCan, Empty, ENTITY, Modal, Field } from '../ui.jsx';
import { Alignment, Factors } from '../components/Explain.jsx';
import { AssignButtons, Due, usePeople, inDays } from '../components/Work.jsx';

export const EVENT_LABELS = {
  created: 'Alert raised', proposed: 'Decision proposed', approved: 'Decision approved', rejected: 'Proposal rejected', comment: 'Comment', attachment: 'Evidence attached',
  assigned: 'Assignment', reopened: 'Reopened', inconclusive: 'More information needed', escalated: 'Escalated to management', escalation_answered: 'Management answered',
  reviewed: 'Approved by the reviewer', signed_off: 'Signed off by management', signoff_refused: 'Sign-off refused',
};

export const DECISIONS = {
  false_positive: { label: 'False positive', help: 'Not the listed party – identifiers or context differ.' },
  true_match: { label: 'True match', help: 'Confirmed as the listed party. Dealings must stop pending legal advice.' },
  inconclusive: { label: 'Need more information', help: 'Keep open and gather documents (passport copy, registration certificate…).' },
};

export default function Alerts({ params }) {
  const { info } = useApp();
  const [status, setStatus] = useState(params.status || 'active');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(params.id ? Number(params.id) : null);
  const [checked, setChecked] = useState(new Set());
  const [bulk, setBulk] = useState(false);
  const { data, reload } = useAsync(() => api('alerts.list', { status, q, limit: 500 }), [status, q]);
  useChanged(useCallback(() => reload().catch(() => {}), [reload]), 'alerts');
  useEffect(() => { if (!sel && data?.rows?.length) setSel(data.rows[0].id); }, [data, sel]);
  const [run] = useAction();

  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>All alerts</h1><div className="sub">The register of every alert and its decision. Each possible match is decided by one officer and approved by a second{info.fourEyes ? '' : ' (four-eyes is currently switched off)'}. To work through what is waiting, use the review queue.</div></div>
        {checked.size > 0 && <button className="btn" onClick={() => setBulk(true)}>Propose false positive for {checked.size}</button>}
        <button className="btn" onClick={() => run(() => api('alerts.export', { status, q }), (f) => f && `Exported to ${f}`)}><Download size={15} /> Export</button>
      </div>
      <div className="row mb">
        <Seg value={status} onChange={(v) => { setStatus(v); setSel(null); setChecked(new Set()); }} options={[{ id: 'active', label: 'To do' }, { id: 'pending_approval', label: 'Awaiting approval' }, ...(info.signoffRequired ? [{ id: 'pending_signoff', label: 'Awaiting sign-off' }] : []), { id: 'closed', label: 'Closed' }, { id: 'all', label: 'All' }]} />
        <input className="input" style={{ maxWidth: 300 }} placeholder="Filter by name" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted">{data ? `${data.total} alert${data.total === 1 ? '' : 's'}` : ''}</span>
      </div>
      {data && !data.rows.length ? (
        <div className="panel"><Empty title={status === 'active' ? 'No alerts to work on' : 'No alerts here'}>{status === 'active' ? 'Possible matches from screenings appear here for review.' : 'Change the filter to see other alerts.'}</Empty></div>
      ) : (
        <div className="alerts-layout">
          <div className="queue" role="listbox" aria-label="Alert queue">
            {data?.rows.map((a) => (
              <div key={a.id} role="option" aria-selected={sel === a.id} className={`queue-item ${sel === a.id ? 'sel' : ''}`} onClick={() => setSel(a.id)}>
                <div className="who row" style={{ gap: 8 }}>
                  {a.status !== 'closed' && <input type="checkbox" checked={checked.has(a.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setChecked((s) => { const n = new Set(s); e.target.checked ? n.add(a.id) : n.delete(a.id); return n; })} aria-label="Select" />}
                  {a.kind === 'relation' && <Network size={14} />}{a.subject_name}
                </div>
                <div>{a.kind === 'relation' ? <Status value={a.priority === 'high' ? 'high' : 'medium'} /> : <b style={{ color: a.score >= 95 ? 'var(--match)' : 'var(--review)' }}>{Math.round(a.score)}</b>}</div>
                <div className="what">{a.kind === 'relation' ? 'Relationship finding' : `${a.matched_name} – ${a.source_name || a.source_id}`}</div>
                <div className="small muted nowrap">{a.status === 'closed' ? <Status value={a.decision} /> : a.status === 'pending_approval' || a.status === 'pending_signoff' ? <Status value={a.status} /> : a.escalated_at ? <Status value="escalated" /> : fmtAgo(a.created_at)}</div>
              </div>
            ))}
          </div>
          {sel ? <Case key={sel} id={sel} onChanged={() => reload()} /> : <div />}
        </div>
      )}
      {bulk && <BulkModal ids={[...checked]} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setChecked(new Set()); reload(); }} />}
    </>
  );
}

function BulkModal({ ids, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [run, busy] = useAction();
  return (
    <Modal title={`Propose false positive for ${ids.length} alerts`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || reason.trim().length < 10} onClick={() => run(() => api('alerts.bulkPropose', { ids, decision: 'false_positive', reason }), (r) => `${r.filter((x) => !x.error).length} proposals sent for approval`).then((r) => r && onDone())}>Propose</button>
    </>}>
      <p className="muted">Use this only when the same reason applies to every selected alert, for example "Common name; birth dates differ by more than 20 years".</p>
      <Field label="Rationale"><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  );
}

export function Case({ id, onChanged, onDecided = null, footerExtra = null }) {
  const { info, go, refreshCounts } = useApp();
  const can = useCan();
  const { data: a, reload } = useAsync(() => api('alerts.get', { id }), [id]);
  const [decision, setDecision] = useState('false_positive');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [comment, setComment] = useState('');
  const [applyAll, setApplyAll] = useState(true);
  const [escalating, setEscalating] = useState(false);
  const [run, busy] = useAction();
  if (!a) return <div className="case" />;
  const siblings = a.related.filter((r) => r.status === 'open' || r.status === 'in_review');
  const refresh = () => { reload(); onChanged(); };
  const decided = () => { reload(); refreshCounts?.(); if (onDecided) onDecided(); else onChanged(); };
  const me = info.user.username.toLowerCase();
  const isProposer = a.proposed_by && a.proposed_by.toLowerCase() === me;
  const isReviewer = a.reviewed_by && a.reviewed_by.toLowerCase() === me;
  const toSignoff = info.signoffRequired && a.proposed_decision === 'true_match';
  const s = a.subject;
  const e = a.entry?.data;
  const ex = a.explanation;

  return (
    <div className="case">
      <div className="case-head">
        <div className="meta"><Status value={a.status} />{a.priority === 'high' && <Status value="high">High priority</Status>}{a.escalated_at && <Status value="escalated" />}<Due at={a.status !== 'closed' && a.due_at} overdue={a.due_at && new Date(a.due_at) < new Date()} /><span className="muted small">Alert #{a.id}, raised {fmtDateTime(a.created_at)}{a.run_id ? ` in run #${a.run_id}` : ''}</span></div>
        <div className="actions">
          {a.status !== 'closed' && a.status !== 'pending_signoff' && <AssignButtons itemKey={`a${id}`} assignedTo={a.assigned_to} dueAt={a.due_at} onDone={refresh} />}
          {can('alerts.escalate') && !a.escalated_at && a.status !== 'closed' && a.status !== 'pending_signoff' && <button className="btn sm" onClick={() => setEscalating(true)} title="Ask management for a decision or guidance"><Flag size={14} /> Escalate</button>}
          <button className="btn sm" onClick={() => run(() => api('reports.alert', { alertId: id }), (r) => `Case report ${r.ref} saved`)}><Printer size={14} /> Case report</button>
        </div>
        <div>
          <h2>{a.kind === 'relation' ? `Relationship finding: ${a.subject_name}` : <>{a.subject_name} <span className="muted" style={{ fontWeight: 400 }}>compared with</span> {a.matched_name}</>}</h2>
          {a.kind !== 'relation' && <div className="muted" style={{ marginTop: 2 }}>{a.source_name}, entry {a.entry_ext_id}</div>}
        </div>
        {a.kind !== 'relation' && <div className="bigscore" style={{ color: a.score >= 95 ? 'var(--match)' : 'var(--review)' }}><b>{Math.round(a.score)}</b><span>score of 100</span></div>}
      </div>

      {a.training && !a.training.pending && (
        <div className={`callout ${a.training.correct ? 'good' : 'bad'} mb training-fb`}>
          <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}><GraduationCap size={17} style={{ flex: 'none', marginTop: 2 }} />
            <div><b>{a.training.correct ? 'Well judged.' : 'Look again.'}</b> You chose <b>{a.training.labels[a.training.yours]}</b>; the model answer is <b>{a.training.labels[a.training.expected]}</b>. {a.training.why}</div></div>
        </div>
      )}
      {a.escalated_at && <Escalation a={a} onDone={refresh} />}
      {a.entry_status === 'removed_from_list' && <div className="callout good mb">This entry has since been <b>removed</b> from the list (delisted). Consider closing as no longer applicable.</div>}
      {a.entry_status === 'changed_since_alert' && <div className="callout warn mb">The list entry has <b>changed</b> since this alert was raised. The comparison below shows the version that triggered the alert.</div>}

      {a.kind === 'relation' ? (
        <div className="panel panel-body mb"><p>{ex.relation?.text}</p>{s && <button className="btn sm" onClick={() => go('relations', { subject: s.id })}><Network size={14} /> Open relationship graph</button>}</div>
      ) : (
        <>
          <div className="compare mb">
            <div>
              <h4>{s ? `Your record · ${s.group_name}` : a.query ? 'Name check' : 'Your record'}</h4>
              <div className="name">{s?.full_name || a.subject_name}</div>
              {!s && a.query && <dl className="kv small" style={{ marginTop: 10 }}>
                <dt>Type</dt><dd>{ENTITY[a.query.entity_type] || 'Not given'}</dd>
                <dt>Date of birth</dt><dd>{a.query.dob || <span className="muted">not given</span>}</dd>
                <dt>Country</dt><dd>{a.query.country || '—'}</dd>
                {a.query.id_number && <><dt>Identifier</dt><dd className="mono">{a.query.id_number}</dd></>}
                <dt>Checked</dt><dd>Run #{a.run_id} – not a registered party</dd>
              </dl>}
              {s && <dl className="kv small" style={{ marginTop: 10 }}>
                <dt>Type</dt><dd>{ENTITY[s.entity_type]}</dd>
                <dt>Reference</dt><dd>{s.ext_ref || '—'}</dd>
                {s.aliases?.length > 0 && <><dt>Other names</dt><dd>{s.aliases.join('; ')}</dd></>}
                {s.entity_type === 'person' && <><dt>Date of birth</dt><dd>{s.dob || <span className="muted">not recorded</span>}</dd><dt>Nationality</dt><dd>{s.nationality || '—'}</dd></>}
                <dt>Country</dt><dd>{s.country || '—'}</dd>
                {(s.id_numbers?.length > 0 || s.registration_no) && <><dt>Identifiers</dt><dd className="mono">{[...(s.id_numbers || []).map((x) => x.number), s.registration_no].filter(Boolean).join('; ')}</dd></>}
                {s.role && <><dt>Role</dt><dd>{s.role}</dd></>}
              </dl>}
            </div>
            <div>
              <h4>Listed entry · {a.source_id}</h4>
              <div className="name">{a.entry?.primary_name || a.matched_name}</div>
              {e && <dl className="kv small" style={{ marginTop: 10 }}>
                <dt>Type</dt><dd>{ENTITY[e.entityType]}</dd>
                <dt>Other names</dt><dd>{e.names.filter((n) => n.full !== a.entry.primary_name).slice(0, 8).map((n, i) => <span key={i} className="tag">{n.full}{n.kind !== 'alias' ? ` (${n.kind})` : ''}</span>)}</dd>
                {e.dobs?.length > 0 && <><dt>Date of birth</dt><dd>{e.dobs.join(', ')}</dd></>}
                {e.nationalities?.length > 0 && <><dt>Nationality</dt><dd>{e.nationalities.join(', ')}</dd></>}
                {e.countries?.length > 0 && <><dt>Country</dt><dd>{e.countries.join(', ')}</dd></>}
                {e.ids?.length > 0 && <><dt>Identifiers</dt><dd className="mono">{e.ids.map((x) => `${x.type || ''} ${x.number}`).join('; ')}</dd></>}
                {e.programs?.length > 0 && <><dt>Programme</dt><dd>{e.programs.join('; ')}</dd></>}
                {e.listedOn && <><dt>Listed on</dt><dd>{e.listedOn}</dd></>}
                {e.remarks && <><dt>Remarks</dt><dd>{e.remarks.slice(0, 600)}</dd></>}
              </dl>}
            </div>
          </div>

          <section className="panel mb">
            <div className="panel-head"><h3 className="grow">Why this was flagged</h3><span className="muted small">Engine {ex.engine}</span></div>
            <div className="panel-body why">
              <Alignment ex={ex} topLabel="Your record" bottomLabel="Listed" />
              <div className="factors"><Factors ex={ex} /></div>
            </div>
          </section>
        </>
      )}

      <section className="panel mb">
        <div className="panel-head"><h3 className="grow">Case history</h3>
          {can('alerts.propose') && <button className="btn sm" onClick={() => run(() => api('alerts.attach', { id }), (n) => n && `${n} file(s) attached`).then(refresh)}><Paperclip size={14} /> Attach evidence</button>}
        </div>
        <div className="panel-body">
          <div className="timeline">
            {a.events.map((v) => (
              <div key={v.id} className={`ev ${v.event}`}>
                <div className="small muted">{fmtDateTime(v.ts)} · {shortUser(v.username)}</div>
                <div><b>{EVENT_LABELS[v.event] || v.event}</b>{v.text ? ` – ${v.text}` : ''}</div>
              </div>
            ))}
          </div>
          {a.attachments.length > 0 && <div className="row wrap mt">{a.attachments.map((f) => <button key={f.id} className="btn sm" onClick={() => api('alerts.openAttachment', { id: f.id })}><Paperclip size={13} /> {f.file_name}</button>)}</div>}
          {can('alerts.propose') && (
            <div className="row mt">
              <input className="input" placeholder="Add a comment for the file" value={comment} onChange={(ev) => setComment(ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Enter' && comment.trim()) run(() => api('alerts.comment', { id, text: comment })).then(() => { setComment(''); refresh(); }); }} />
              <button className="btn" disabled={!comment.trim()} onClick={() => run(() => api('alerts.comment', { id, text: comment })).then(() => { setComment(''); refresh(); })}>Add</button>
            </div>
          )}
          {a.related.length > 0 && <p className="small muted mt">Other alerts for this party: {a.related.map((r) => `#${r.id} ${r.source_id} (${r.decision || r.status})`).join(', ')}</p>}
        </div>
      </section>

      <div className="decision-bar">
        {a.status === 'closed' ? (
          <div className="row">
            <Status value={a.decision} />
            <span className="grow">{a.decision_reason} <span className="muted small">– proposed by {shortUser(a.proposed_by)}, {a.reviewed_by ? `approved by ${shortUser(a.reviewed_by)}, signed off by ${shortUser(a.decided_by)}` : `approved by ${shortUser(a.decided_by)}`} {fmtDateTime(a.decided_at)}</span></span>
            {can('alerts.approve') && <button className="btn sm" onClick={() => run(() => api('alerts.reopen', { id, reason: 'Reopened for review' }), 'Alert reopened').then(refresh)}><RotateCcw size={14} /> Reopen</button>}
          </div>
        ) : a.status === 'pending_signoff' ? (
          <div className="col">
            <div><b>Confirmed match – waiting for management sign-off.</b> Proposed by {shortUser(a.proposed_by)}, approved by {shortUser(a.reviewed_by)} {fmtDateTime(a.reviewed_at)} – {a.proposed_reason}</div>
            {can('alerts.signoff') && !isProposer && !isReviewer ? (
              <div className="row">
                <input className="input" placeholder="Note for the record, e.g. payments suspended, donor informed (required to refuse)" value={note} onChange={(ev) => setNote(ev.target.value)} />
                <button className="btn" disabled={busy || !note.trim()} onClick={() => run(() => api('alerts.refuseSignoff', { id, note }), 'Sent back for a new decision').then((r) => r && decided())}>Refuse</button>
                <button className="btn danger solid" disabled={busy} onClick={() => run(() => api('alerts.signoff', { id, note }), 'Confirmed match signed off').then((r) => r && decided())}>Sign off confirmed match</button>
              </div>
            ) : <div className="muted">{can('alerts.signoff') ? 'You took part in this decision, so another manager must sign it off.' : 'A manager signs off confirmed matches before they are final.'}</div>}
          </div>
        ) : a.status === 'pending_approval' ? (
          <div className="col">
            <div><b>Proposed: {DECISIONS[a.proposed_decision]?.label}</b> by {shortUser(a.proposed_by)} – {a.proposed_reason}</div>
            {can('alerts.approve') && !isProposer ? (
              <div className="row">
                <input className="input" placeholder="Note for the record (required to reject)" value={note} onChange={(ev) => setNote(ev.target.value)} />
                <button className="btn" disabled={busy || !note.trim()} onClick={() => run(() => api('alerts.reject', { id, note }), 'Sent back to the proposer').then((r) => r && decided())}>Reject</button>
                <button className={`btn ${a.proposed_decision === 'true_match' ? 'danger solid' : 'primary'}`} disabled={busy} onClick={() => run(() => api('alerts.approve', { id, note }), toSignoff ? 'Approved – sent to management for sign-off' : 'Decision approved').then((r) => r && decided())}>{toSignoff ? 'Approve and send for sign-off' : `Approve ${DECISIONS[a.proposed_decision]?.label.toLowerCase()}`}</button>
              </div>
            ) : <div className="muted">{isProposer ? 'Waiting for a second officer – you proposed this decision, so you cannot approve it yourself.' : 'Waiting for a reviewer to approve.'}</div>}
            {toSignoff && <div className="small muted">Confirmed matches also need management sign-off before they are final.</div>}
          </div>
        ) : can('alerts.propose') ? (
          <div className="col">
            <div className="row">
              <Seg value={decision} onChange={setDecision} options={Object.entries(DECISIONS).map(([k, v]) => ({ id: k, label: v.label }))} />
              <span className="small muted">{DECISIONS[decision].help}</span>
            </div>
            <div className="row">
              <input className="input" placeholder="Rationale – what evidence supports this decision?" value={reason} onChange={(ev) => setReason(ev.target.value)} />
              <button className={`btn ${decision === 'true_match' ? 'danger solid' : 'primary'}`} disabled={busy || reason.trim().length < 10} onClick={() => run(() => (applyAll && siblings.length
                ? api('alerts.bulkPropose', { ids: [id, ...siblings.map((x) => x.id)], decision, reason })
                : api('alerts.propose', { id, decision, reason })), info.fourEyes && decision !== 'inconclusive' ? 'Proposal sent for second review' : 'Saved').then((r) => { if (r === undefined) return; setReason(''); decided(); })}>
                {decision === 'inconclusive' ? 'Save' : info.fourEyes ? 'Propose for approval' : 'Close alert'}
              </button>
            </div>
            {siblings.length > 0 && <label className="check small"><input type="checkbox" checked={applyAll} onChange={(ev) => setApplyAll(ev.target.checked)} /><span>Apply the same decision and rationale to this party's {siblings.length} other open alert{siblings.length === 1 ? '' : 's'} ({siblings.map((x) => x.source_id).join(', ')})</span></label>}
          </div>
        ) : <div className="muted">You can view this alert but not decide on it.</div>}
        {footerExtra}
      </div>
      {escalating && <EscalateModal id={id} onClose={() => setEscalating(false)} onDone={() => { setEscalating(false); refresh(); }} />}
    </div>
  );
}

function EscalateModal({ id, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [run, busy] = useAction();
  return (
    <Modal title="Escalate to management" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || note.trim().length < 10} onClick={() => run(() => api('alerts.escalate', { id, note }), 'Escalated to management').then((r) => r !== undefined && onDone())}>Escalate</button>
    </>}>
      <p className="muted">Escalate when the case needs a management decision or guidance – for example a key supplier or partner, a donor to inform, a sensitive person, or a case you are not sure how to handle. The case stays in the queue and a manager answers in the case file.</p>
      <Field label="What does management need to decide or know?"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. This is our main fuel supplier in the north; stopping payment would halt field activities. How should we proceed while we gather documents?" autoFocus /></Field>
    </Modal>
  );
}

function Escalation({ a, onDone }) {
  const can = useCan();
  const people = usePeople();
  const [note, setNote] = useState('');
  const [who, setWho] = useState('keep');
  const [due, setDue] = useState('');
  const [run, busy] = useAction();
  return (
    <div className="callout bad mb">
      <div><b>Escalated to management</b> by {shortUser(a.escalated_by)}, {fmtDateTime(a.escalated_at)}: {a.escalation_note}</div>
      {can('work.allocate') ? (
        <div className="col mt" style={{ gap: 8 }}>
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Guidance or decision for the case file" />
          <div className="row wrap">
            <select className="input" style={{ width: 230 }} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Who works on the case next">
              <option value="keep">{a.assigned_to ? `Keep with ${shortUser(a.assigned_to)}` : 'Leave unassigned'}</option>
              {people.map((p) => <option key={p.username} value={p.username}>Give to {p.display_name || shortUser(p.username)}</option>)}
            </select>
            {who !== 'keep' && <input type="date" className="input" style={{ width: 160 }} value={due} min={inDays(0)} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />}
            <span className="grow" />
            <button className="btn primary" disabled={busy || note.trim().length < 10} onClick={() => run(() => api('alerts.answerEscalation', { id: a.id, note, ...(who === 'keep' ? {} : { assignee: who, due: due || null }) }), 'Answer recorded').then((r) => r !== undefined && onDone())}>Answer and return the case</button>
          </div>
        </div>
      ) : <div className="small mt">A manager will answer in the case history.</div>}
    </div>
  );
}
