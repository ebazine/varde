import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronUp, ChevronDown, Network, Search, Siren, X } from 'lucide-react';
import { api, useAsync, useApp, useChanged, useAction, useCan, Seg, Status, Empty, Field, Modal, fmtDateTime, shortUser, useSourceNames, ENTITY } from '../ui.jsx';
import { Case, DECISIONS } from './Alerts.jsx';
import { AssignButtons, Due, usePeople } from '../components/Work.jsx';
import { Alignment, Factors } from '../components/Explain.jsx';

const STAGES = {
  signoff: { label: 'Awaiting management sign-off', help: 'Confirmed matches approved by a reviewer wait for a manager' },
  escalated: { label: 'Escalated to management', help: 'An officer asked management for a decision or guidance' },
  approval: { label: 'Awaiting approval', help: 'A decision is proposed and waits for a second officer' },
  first: { label: 'First review', help: 'Possible matches nobody has decided yet' },
  namecheck: { label: 'Name checks', help: 'Manual name checks with possible matches that are not yet recorded' },
  info: { label: 'More information requested', help: 'Kept open while documents are gathered' },
};

export default function Review({ params }) {
  const { info } = useApp();
  const can = useCan();
  const training = info.mode === 'training';
  const [stage, setStage] = useState(params.stage || 'all');
  const [groupId, setGroupId] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [assigned, setAssigned] = useState(params.assigned || 'any');
  // follow links to another part of the queue while the queue is already open
  useEffect(() => { if (params.stage) { setStage(params.stage); setSel(null); } }, [params.stage]);
  useEffect(() => { if (params.assigned) setAssigned(params.assigned); }, [params.assigned]);
  const [highOnly, setHighOnly] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(null);
  const { data, reload } = useAsync(() => api('review.queue', { stage, groupId: groupId || null, sourceId: sourceId || null, assigned: assigned === 'any' ? null : assigned, highOnly, q }),
    [stage, groupId, sourceId, assigned, highOnly, q]);
  const { data: groups } = useAsync(() => (can('population.view') ? api('groups.list') : Promise.resolve([])), []);
  const { data: sources } = useAsync(() => api('lists.sources'), []);
  const people = usePeople();
  const allocate = can('work.allocate');
  useChanged(useCallback(() => reload().catch(() => {}), [reload]), 'alerts');
  const items = data?.items || [];
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => {
    if (!data) return;
    if (!sel && items.length) setSel(items[0].key);
    else if (sel && !items.some((x) => x.key === sel) && !training) setSel(items[0]?.key || null);
  }, [data]); // eslint-disable-line
  const idx = items.findIndex((x) => x.key === sel);
  const lastRef = useRef(null);
  if (idx >= 0) lastRef.current = items[idx];
  // in training the decided item stays on screen so the feedback can be read
  const current = idx >= 0 ? items[idx] : (training && sel && lastRef.current?.key === sel ? lastRef.current : null);
  const move = useCallback((d) => {
    const list = itemsRef.current;
    const i = list.findIndex((x) => x.key === sel);
    const n = list[Math.min(list.length - 1, Math.max(0, i + d))];
    if (n) setSel(n.key);
  }, [sel]);
  useEffect(() => {
    const h = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.querySelector('.overlay')) return;
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [move]);
  // after a decision: go on to the next item (in training, stay to read the feedback)
  const onDecided = useCallback(() => {
    const list = itemsRef.current;
    const i = list.findIndex((x) => x.key === sel);
    reload().then((d) => {
      if (training || !d) return;
      const next = d.items.find((x, j) => j >= i && x.key !== sel && !(x.stage === 'approval' && !x.mine)) || d.items.find((x) => x.key !== sel);
      setSel(next ? next.key : null);
    }).catch(() => {});
  }, [sel, reload, training]);

  const s = data?.summary;
  const grouped = useMemo(() => {
    const out = [];
    let last = null;
    for (const it of items) { if (it.stage !== last) { out.push({ head: it.stage, n: items.filter((x) => x.stage === it.stage).length }); last = it.stage; } out.push(it); }
    return out;
  }, [items]);

  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Review queue</h1><div className="sub">Every flagged hit still waiting for a decision – from screenings, list changes, relationship checks and name checks.</div></div>
        <span className="small muted" style={{ paddingBottom: 3 }}>Move with J / K or the arrow keys</span>
      </div>
      {s && (
        <div className="figures mb">
          {(allocate || s.signoff > 0 || info.signoffRequired) && can('alerts.signoff') && <Fig n={s.signoff} l="Awaiting sign-off" d={`${s.signoffForMe} for you to sign off`} tone={s.signoffForMe ? 'bad' : ''} on={() => setStage('signoff')} active={stage === 'signoff'} />}
          {(allocate || s.escalated > 0) && <Fig n={s.escalated} l="Escalated" d={allocate ? 'Waiting for your answer' : 'With management'} tone={allocate && s.escalated ? 'bad' : ''} on={() => setStage('escalated')} active={stage === 'escalated'} />}
          <Fig n={s.first} l="First review" d={allocate ? `${s.unassigned} not assigned` : 'Not yet decided'} on={() => setStage('first')} active={stage === 'first'} />
          <Fig n={s.approval} l="Awaiting approval" d={can('alerts.approve') ? `${s.approvalForMe} for you to approve` : 'Needs a reviewer'} on={() => setStage(can('alerts.approve') ? 'mine' : 'approval')} active={stage === 'approval' || stage === 'mine'} />
          <Fig n={s.namecheck} l="Name checks" d="Manual checks to record" on={() => setStage('namecheck')} active={stage === 'namecheck'} />
          {!allocate && <Fig n={s.info} l="More information" d="Waiting for documents" on={() => setStage('info')} active={stage === 'info'} />}
          <Fig n={s.overdue} l="Overdue" d={`Past due or over ${s.slaDays} days`} tone={s.overdue ? 'bad' : ''} on={() => setStage('all')} />
        </div>
      )}
      <div className="row wrap mb">
        <Seg value={stage} onChange={(v) => { setStage(v); setSel(null); }} options={[{ id: 'all', label: 'All' },
          ...(s?.signoff || (can('alerts.signoff') && info.signoffRequired) ? [{ id: 'signoff', label: 'Sign-off' }] : []),
          ...(s?.escalated || allocate ? [{ id: 'escalated', label: 'Escalated' }] : []),
          { id: 'first', label: 'First review' }, { id: can('alerts.approve') ? 'mine' : 'approval', label: can('alerts.approve') ? 'To approve' : 'Awaiting approval' }, { id: 'namecheck', label: 'Name checks' }, { id: 'info', label: 'More information' }]} />
        {groups?.length > 0 && <select className="input" style={{ width: 165 }} value={groupId} onChange={(e) => setGroupId(e.target.value)} aria-label="Population"><option value="">All populations</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
        <select className="input" style={{ width: 165 }} value={sourceId} onChange={(e) => setSourceId(e.target.value)} aria-label="List"><option value="">All lists</option>{sources?.filter((x) => x.version_count > 0).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      </div>
      {data && !items.length && !q ? (
        <div className="panel"><Empty title="Nothing waiting for review">{stage === 'all' ? 'Every flagged hit has been decided. New possible matches from screenings and name checks will appear here.' : 'Nothing in this part of the queue. Choose All to see everything that is waiting.'}</Empty></div>
      ) : (
        <div className="alerts-layout review">
          <div className="queue" role="listbox" aria-label="Review queue">
            <div className="queue-search"><Search size={14} className="muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name" aria-label="Filter by name" />{q && <button className="btn ghost icon" onClick={() => setQ('')} aria-label="Clear"><X size={13} /></button>}</div>
            <div className="queue-filters">
              <select className="input sm" value={assigned} onChange={(e) => setAssigned(e.target.value)} aria-label="Assigned to"><option value="any">Anyone's cases</option><option value="me">My cases</option><option value="none">Not assigned</option>
                {allocate && people.length > 0 && <optgroup label="Assigned to">{people.map((p) => <option key={p.username} value={p.username}>{p.display_name || shortUser(p.username)}</option>)}</optgroup>}</select>
              <label className="check small"><input type="checkbox" checked={highOnly} onChange={(e) => setHighOnly(e.target.checked)} /><span>High priority only</span></label>
            </div>
            {grouped.map((it) => it.head ? (
              <div key={`h-${it.head}`} className="queue-head" title={STAGES[it.head]?.help}>{STAGES[it.head]?.label} <span>{it.n}</span></div>
            ) : (
              <div key={it.key} role="option" aria-selected={sel === it.key} className={`queue-item ${sel === it.key ? 'sel' : ''}`} onClick={() => setSel(it.key)}>
                <div className="who row" style={{ gap: 6 }}>{it.kind === 'relation' && <Network size={14} />}{it.type === 'namecheck' && <Search size={13} />}{it.name}</div>
                <div>{it.kind === 'relation' ? <Status value={it.priority === 'high' ? 'high' : 'medium'} /> : it.score != null ? <b style={{ color: it.score >= 95 ? 'var(--match)' : 'var(--review)' }}>{Math.round(it.score)}</b> : null}</div>
                <div className="what">{it.what}{it.stage === 'approval' ? ` · proposed: ${DECISIONS[it.proposed_decision]?.label.toLowerCase() || ''} by ${shortUser(it.proposed_by)}` : ''}{it.stage === 'signoff' ? ` · approved by ${shortUser(it.reviewed_by)}` : ''}{it.stage === 'escalated' ? ` · by ${shortUser(it.escalated_by)}` : ''}</div>
                <div className={`age ${it.overdue ? 'late' : ''}`} title={it.due_at ? `Due ${fmtDateTime(it.due_at)}` : `Raised ${fmtDateTime(it.created_at)}`}>{it.due_at ? (it.overdue ? 'overdue' : `due ${new Date(it.due_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`) : it.ageDays === 0 ? 'today' : `${it.ageDays} d`}</div>
                {it.assigned_to && <div className="assignee" title={`Assigned to ${it.assigned_to}`}>{it.assigned_to.toLowerCase() === info.user.username.toLowerCase() ? 'You' : shortUser(it.assigned_to)}</div>}
              </div>
            ))}
          </div>
          <div className="case-wrap">
            {current && (
              <div className="case-nav">
                <span className="muted small">{idx >= 0 ? `${idx + 1} of ${items.length} · ${STAGES[current.stage]?.label}` : 'Decided – no longer in this part of the queue'}</span>
                <span className="grow" />
                <button className="btn sm" onClick={() => move(-1)} disabled={idx <= 0}><ChevronUp size={14} /> Previous</button>
                <button className="btn sm" onClick={() => move(1)} disabled={idx >= items.length - 1}><ChevronDown size={14} /> Next</button>
              </div>
            )}
            {current?.type === 'alert' && <Case key={current.id} id={current.id} onChanged={() => reload().catch(() => {})} onDecided={onDecided} />}
            {current?.type === 'namecheck' && <NameCheck key={current.key} item={current} onDone={onDecided} onAssigned={() => reload().catch(() => {})} />}

          </div>
        </div>
      )}
    </>
  );
}

function Fig({ n, l, d, on, active, tone }) {
  return (
    <div className={`figure ${active ? 'on' : ''}`}>
      <button onClick={on}><div className="n" style={tone === 'bad' && n ? { color: 'var(--match)' } : undefined}>{n}</div><div className="l">{l}</div><div className="d">{d}</div></button>
    </div>
  );
}

function NameCheck({ item, onDone, onAssigned }) {
  const can = useCan();
  const { go } = useApp();
  const name = useSourceNames();
  const { data, error } = useAsync(() => api('review.nameCheck', { resultId: item.resultId }), [item.resultId]);
  const [closing, setClosing] = useState(false);
  const [open, setOpen] = useState(null);
  const [run, busy] = useAction();
  if (error) return <div className="case"><div className="callout bad">{error.message}</div></div>;
  if (!data) return <div className="case"><p className="muted">Comparing with the current lists…</p></div>;
  const { check, current } = data;
  const th = check.threshold;
  const stored = check.hits.filter((h) => h.sc >= th);
  const cur = new Map(current.hits.map((h) => [`${h.sourceId}|${h.extId}`, h]));
  return (
    <div className="case">
      <div className="case-head">
        <div className="meta"><Status value="open">Not recorded</Status><Due at={item.due_at} overdue={item.overdue} /><span className="muted small">Name check by {shortUser(check.started_by)}, {fmtDateTime(check.started_at)} (run #{check.run_id})</span></div>
        <div className="actions"><AssignButtons itemKey={item.key} assignedTo={item.assigned_to} dueAt={item.due_at} onDone={onAssigned} /></div>
        <div><h2>{check.query.name}</h2><div className="muted" style={{ marginTop: 2 }}>Checked by hand – not a registered party. {stored.length} possible match{stored.length === 1 ? '' : 'es'} at or above {th}.</div></div>
        <div className="bigscore" style={{ color: check.best_score >= 95 ? 'var(--match)' : 'var(--review)' }}><b>{Math.round(check.best_score)}</b><span>best score</span></div>
      </div>
      <div className="callout mb">A name check found possible matches, but nothing records what was concluded. Open them as alerts so that two officers decide, or close the check with a reason – for example that the organisation was never engaged.</div>
      <section className="panel mb">
        <div className="panel-head"><h3 className="grow">What was searched</h3></div>
        <div className="panel-body"><dl className="kv small">
          <dt>Name</dt><dd><b>{check.query.name}</b></dd>
          <dt>Type</dt><dd>{check.query.entity_type && check.query.entity_type !== 'unknown' ? ENTITY[check.query.entity_type] : 'Any'}</dd>
          <dt>Date of birth</dt><dd>{check.query.dob || '—'}</dd>
          <dt>Country</dt><dd>{check.query.country || '—'}</dd>
          {check.query.id_number && <><dt>Identifier</dt><dd className="mono">{check.query.id_number}</dd></>}
        </dl></div>
      </section>
      <section className="panel mb">
        <div className="panel-head"><h3 className="grow">Possible matches</h3><span className="muted small">Score at the time of the check, and today</span></div>
        <table className="t">
          <thead><tr><th>Listed name</th><th>List</th><th className="num">At check</th><th className="num">Today</th><th /></tr></thead>
          <tbody>{stored.map((h) => {
            const c = cur.get(`${h.s}|${h.e}`);
            const k = `${h.s}|${h.e}`;
            return (
              <React.Fragment key={k}>
                <tr><td><b style={{ fontWeight: 600 }}>{h.n}</b></td><td className="small">{name(h.s)}</td><td className="num">{Math.round(h.sc)}</td><td className="num">{c ? Math.round(c.score) : <span className="muted">no longer found</span>}</td>
                  <td className="right">{c && <button className="btn sm ghost" onClick={() => setOpen(open === k ? null : k)}>{open === k ? 'Hide' : 'Why'}</button>}</td></tr>
                {open === k && c && <tr><td colSpan={5}><div className="why" style={{ padding: '8px 0' }}><Alignment ex={c.explanation} topLabel="Searched" bottomLabel="Listed" /><div className="factors"><Factors ex={c.explanation} /></div></div></td></tr>}
              </React.Fragment>
            );
          })}</tbody>
        </table>
      </section>
      <div className="decision-bar">
        {can('alerts.propose') ? (
          <div className="row">
            <button className="btn primary" disabled={busy} onClick={() => run(() => api('review.nameCheckAlerts', { resultId: item.resultId }), (r) => (r.alerts.length ? `${r.alerts.length} alert${r.alerts.length === 1 ? '' : 's'} opened for decision` : 'Nothing matches above the threshold any more – the check is recorded as such')).then((r) => r && onDone())}><Siren size={15} /> Open as alert{stored.length === 1 ? '' : 's'} for decision</button>
            <button className="btn" disabled={busy} onClick={() => setClosing(true)}>Close without an alert…</button>
            <span className="grow" />
            <button className="btn ghost sm" onClick={() => go('check', { name: check.query.name })}>Check the name again</button>
          </div>
        ) : <div className="muted">A screener or reviewer records the outcome of name checks.</div>}
      </div>
      {closing && <CloseModal resultId={item.resultId} onClose={() => setClosing(false)} onDone={() => { setClosing(false); onDone(); }} />}
    </div>
  );
}

function CloseModal({ resultId, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [run, busy] = useAction();
  return (
    <Modal title="Close the name check without an alert" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || note.trim().length < 10} onClick={() => run(() => api('review.closeNameCheck', { resultId, note }), 'Name check closed').then((r) => r && onDone())}>Close name check</button>
    </>}>
      <p className="muted">Only close without an alert when no decision about the party is needed – for example the check was for information and no contract, payment or engagement followed. Otherwise open an alert so two officers decide.</p>
      <Field label="Reason (kept in the audit trail)"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Check made when screening a tender list; the company did not bid." /></Field>
    </Modal>
  );
}
