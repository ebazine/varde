// Team: who does what and who works on which case. Managers allocate casework and
// authority here; administrators can do everything a manager can; auditors can look.
import React, { useCallback, useState } from 'react';
import { UserPlus, Shuffle, KeyRound, CalendarRange, Undo2, Inbox, ShieldCheck } from 'lucide-react';
import { api, useAsync, useApp, useAction, useCan, useChanged, Tabs, Modal, Field, Status, Empty, fmtDate, fmtDateTime, fmtAgo, shortUser, plural } from '../ui.jsx';
import { AssignModal, Due, inDays } from '../components/Work.jsx';
import { RoleChecklist, RoleTags, grantableRoles } from '../components/Roles.jsx';

export default function Team({ params = {} }) {
  const { info, go } = useApp();
  const can = useCan();
  const { data: t, reload } = useAsync(() => api('team.overview'), []);
  useChanged(useCallback(() => reload().catch(() => {}), [reload]), 'alerts');
  const [tab, setTab] = useState(params.tab || 'workload');
  if (!t) return null;
  const s = t.summary;
  const allocate = can('work.allocate');
  const authority = can('authority.grant');
  const tabs = [
    { id: 'workload', label: 'Workload' },
    allocate && { id: 'allocate', label: `Allocate work${t.unassigned.length ? ` (${t.unassigned.length})` : ''}` },
    { id: 'authority', label: `Roles and authority${t.requests.length ? ` (${t.requests.length})` : ''}` },
  ].filter(Boolean);

  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Team</h1><div className="sub">Who does what, and who works on which case. {allocate ? 'Allocate casework, set due dates and decide who holds which authority. Every change is recorded in the audit trail.' : 'Read-only view of the team’s workload and authority.'}</div></div>
      </div>
      <div className="figures mb">
        <Fig n={t.unassigned.length} l="Not assigned" d="Cases nobody is working on" on={allocate ? () => setTab('allocate') : null} />
        <Fig n={t.overdue.length} l="Overdue" d={`Past the due date or older than ${s.slaDays} days`} tone={t.overdue.length ? 'bad' : ''} on={() => setTab('workload')} />
        <Fig n={t.escalated.length} l="Escalated" d="Waiting for a management answer" tone={t.escalated.length ? 'bad' : ''} on={() => go('review', { stage: 'escalated' })} />
        <Fig n={t.signoff.length} l="Awaiting sign-off" d={t.signoffRequired ? 'Confirmed matches for a manager' : 'Sign-off of confirmed matches is off'} tone={t.signoff.length ? 'bad' : ''} on={() => go('review', { stage: 'signoff' })} />
        <Fig n={t.requests.length} l="Access requests" d={`${plural(s.caseworkers, 'caseworker')} of ${s.people} people`} on={() => setTab('authority')} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'workload' && <Workload t={t} reload={reload} />}
      {tab === 'allocate' && allocate && <Allocate t={t} reload={reload} />}
      {tab === 'authority' && <Authority t={t} reload={reload} canGrant={authority} />}
    </>
  );
}

function Fig({ n, l, d, on, tone }) {
  const body = <><div className="n" style={tone === 'bad' && n ? { color: 'var(--match)' } : undefined}>{n}</div><div className="l">{l}</div><div className="d">{d}</div></>;
  return <div className="figure">{on ? <button onClick={on}>{body}</button> : <div>{body}</div>}</div>;
}

// ---------------------------------------------------------------- workload
function Workload({ t, reload }) {
  const { go } = useApp();
  const can = useCan();
  const [assign, setAssign] = useState(null);
  const people = [...t.people].sort((a, b) => (b.casework - a.casework) || (b.work.open - a.work.open));
  return (
    <div className="col gap-lg">
      {(t.escalated.length > 0 || t.signoff.length > 0) && (
        <section className="panel">
          <div className="panel-head"><h3 className="grow">Needs management</h3><button className="btn sm" onClick={() => go('review', { stage: t.signoff.length ? 'signoff' : 'escalated' })}>Open in the review queue</button></div>
          <table className="t"><thead><tr><th>Case</th><th>Why</th><th>From</th><th>Since</th></tr></thead>
            <tbody>
              {t.signoff.map((x) => <tr key={x.key} className="click" onClick={() => go('review', { stage: 'signoff' })}><td><b style={{ fontWeight: 600 }}>{x.name}</b><div className="small muted">{x.what}</div></td><td><Status value="pending_signoff">Confirmed match to sign off</Status></td><td className="small">Proposed by {shortUser(x.proposed_by)}, approved by {shortUser(x.reviewed_by)}</td><td className="small nowrap">{fmtAgo(x.created_at)}</td></tr>)}
              {t.escalated.map((x) => <tr key={x.key} className="click" onClick={() => go('review', { stage: 'escalated' })}><td><b style={{ fontWeight: 600 }}>{x.name}</b><div className="small muted">{x.what}</div></td><td className="small">{x.escalation_note}</td><td className="small">{shortUser(x.escalated_by)}</td><td className="small nowrap">{fmtAgo(x.created_at)}</td></tr>)}
            </tbody></table>
        </section>
      )}
      <section className="panel flush">
        <div className="panel-head"><h3 className="grow">People</h3><span className="small muted">Open cases include name checks still to be recorded. Decisions are counted over the last 30 days.</span></div>
        <table className="t">
          <thead><tr><th>Name</th><th>Roles</th><th className="num">Open cases</th><th className="num">Overdue</th><th className="num">Due in 2 days</th><th className="num">Proposed</th><th className="num">Approved</th><th>Last signed in</th><th /></tr></thead>
          <tbody>{people.map((p) => (
            <tr key={p.id}>
              <td><b style={{ fontWeight: 600 }}>{p.display_name || shortUser(p.username)}</b><div className="small muted mono">{p.username}</div></td>
              <td><RoleTags roles={p.base_roles} delegations={p.delegations} /></td>
              <td className="num">{p.casework ? p.work.open : '—'}</td>
              <td className="num" style={p.work.overdue ? { color: 'var(--match)', fontWeight: 600 } : undefined}>{p.casework ? p.work.overdue : '—'}</td>
              <td className="num">{p.casework ? p.work.dueSoon : '—'}</td>
              <td className="num">{p.casework ? p.done30.proposed : '—'}</td>
              <td className="num">{p.casework || p.done30.approved ? p.done30.approved : '—'}</td>
              <td className="small nowrap">{p.last_login_at ? fmtAgo(p.last_login_at) : 'Never'}</td>
              <td className="right nowrap">{p.work.open > 0 && <button className="btn sm ghost" onClick={() => go('review', { assigned: p.username })}><Inbox size={14} /> Cases</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      </section>
      {t.overdue.length > 0 && (
        <section className="panel flush">
          <div className="panel-head"><h3 className="grow">Overdue cases</h3>{can('work.allocate') && <span className="small muted">Reassign a case to spread the load or move the due date.</span>}</div>
          <table className="t"><thead><tr><th>Case</th><th>With</th><th>Due</th><th className="num">Age</th><th /></tr></thead>
            <tbody>{t.overdue.map((x) => (
              <tr key={x.key}>
                <td><b style={{ fontWeight: 600 }}>{x.name}</b><div className="small muted">{x.what}</div></td>
                <td>{shortUser(x.assigned_to)}</td>
                <td>{x.due_at ? <Due at={x.due_at} overdue /> : <span className="small muted">No date – older than {t.summary.slaDays} days</span>}</td>
                <td className="num">{x.ageDays} d</td>
                <td className="right">{can('work.allocate') && <button className="btn sm" onClick={() => setAssign(x)}>Reassign…</button>}</td>
              </tr>
            ))}</tbody></table>
        </section>
      )}
      {assign && <AssignModal keys={[assign.key]} current={assign.assigned_to} currentDue={assign.due_at} title={`Reassign: ${assign.name}`} onClose={() => setAssign(null)} onDone={() => { setAssign(null); reload(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- allocate
const STAGE_LABEL = { escalated: 'Escalated', approval: 'Awaiting approval', first: 'First review', namecheck: 'Name check', info: 'More information' };

function Allocate({ t, reload }) {
  const [sel, setSel] = useState(new Set());
  const [modal, setModal] = useState(null);
  const items = t.unassigned;
  const keys = [...sel].filter((k) => items.some((x) => x.key === k));
  const toggle = (k) => setSel((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const all = keys.length === items.length && items.length > 0;
  const done = () => { setModal(null); setSel(new Set()); reload(); };
  if (!items.length) return <div className="panel"><Empty title="Every case has someone working on it">New possible matches from screenings and name checks appear here until they are assigned.</Empty></div>;
  return (
    <div className="col">
      <div className="row">
        <span className="small muted grow">{keys.length ? `${plural(keys.length, 'case')} selected` : 'Select the cases to give out, or distribute them all.'}</span>
        <button className="btn" disabled={!keys.length} onClick={() => setModal('assign')}><UserPlus size={15} /> Assign to one person…</button>
        <button className="btn primary" onClick={() => setModal('distribute')}><Shuffle size={15} /> Distribute {keys.length ? 'selected' : 'all'} evenly…</button>
      </div>
      <section className="panel flush">
        <table className="t">
          <thead><tr><th style={{ width: 32 }}><input type="checkbox" aria-label="Select all" checked={all} onChange={(e) => setSel(e.target.checked ? new Set(items.map((x) => x.key)) : new Set())} /></th><th>Party</th><th>Possible match</th><th>Stage</th><th className="num">Score</th><th className="num">Age</th></tr></thead>
          <tbody>{items.map((x) => (
            <tr key={x.key} className="click" onClick={() => toggle(x.key)}>
              <td><input type="checkbox" checked={sel.has(x.key)} onChange={() => toggle(x.key)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${x.name}`} /></td>
              <td><b style={{ fontWeight: 600 }}>{x.name}</b>{x.group && <div className="small muted">{x.group}</div>}</td>
              <td className="small">{x.what}</td>
              <td>{x.stage === 'escalated' ? <Status value="escalated" /> : <span className="small">{STAGE_LABEL[x.stage] || x.stage}</span>}{x.priority === 'high' && <> <Status value="high">High</Status></>}</td>
              <td className="num">{x.score != null ? Math.round(x.score) : '—'}</td>
              <td className="num" style={x.overdue ? { color: 'var(--match)', fontWeight: 600 } : undefined}>{x.ageDays} d</td>
            </tr>
          ))}</tbody>
        </table>
      </section>
      {modal === 'assign' && <AssignModal keys={keys} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'distribute' && <DistributeModal keys={keys.length ? keys : items.map((x) => x.key)} people={t.people.filter((p) => p.casework)} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}

function DistributeModal({ keys, people, onClose, onDone }) {
  const [chosen, setChosen] = useState(() => new Set(people.filter((p) => p.roles.includes('screener')).map((p) => p.username)));
  const [due, setDue] = useState(inDays(5));
  const [run, busy] = useAction();
  const toggle = (u) => setChosen((prev) => { const n = new Set(prev); if (n.has(u)) n.delete(u); else n.add(u); return n; });
  return (
    <Modal title={`Distribute ${plural(keys.length, 'case')}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !chosen.size} onClick={() => run(() => api('work.distribute', { keys, assignees: [...chosen], due: due || null }),
        (r) => `Distributed: ${r.map((x) => `${shortUser(x.username)} ${x.count}`).join(', ')}`).then((r) => r !== undefined && onDone())}>Distribute</button>
    </>}>
      <p className="muted">Cases go to whoever has the fewest open cases, so the load evens out. All open alerts for the same party go to the same person.</p>
      <div className="field"><label>Share among</label>
        {people.map((p) => (
          <label key={p.username} className="check"><input type="checkbox" checked={chosen.has(p.username)} onChange={() => toggle(p.username)} />
            <span><b>{p.display_name || shortUser(p.username)}</b> <span className="small muted">– {plural(p.work.open, 'open case')}{p.work.overdue ? `, ${p.work.overdue} overdue` : ''}</span></span></label>
        ))}
      </div>
      <Field label="Due date (optional)">
        <div className="row"><input type="date" className="input" style={{ maxWidth: 180 }} value={due} min={inDays(0)} onChange={(e) => setDue(e.target.value)} />{due && <button className="btn sm ghost" onClick={() => setDue('')}>No date</button>}</div>
      </Field>
    </Modal>
  );
}

// ---------------------------------------------------------------- authority
function Authority({ t, reload, canGrant }) {
  const { info, go } = useApp();
  const can = useCan();
  const [edit, setEdit] = useState(null);
  const [delegating, setDelegating] = useState(false);
  const [run] = useAction();
  const admin = can('users.manage');
  const me = info.user.username.toLowerCase();
  const editable = (p) => canGrant && (admin || (p.username.toLowerCase() !== me && !p.base_roles.some((r) => ['admin', 'manager', 'dpo'].includes(r))));
  return (
    <div className="col gap-lg">
      <div className={`callout ${t.signoffRequired ? 'good' : ''}`}>
        <ShieldCheck size={15} style={{ verticalAlign: '-3px' }} /> {t.signoffRequired
          ? <><b>Confirmed matches need management sign-off.</b> After a reviewer approves a true match, a manager who took no part in the decision signs it off before it is final.</>
          : <><b>Confirmed matches do not need management sign-off.</b> A reviewer's approval is final.</>}
        {' '}{admin ? <a href="#/settings?tab=general">Change under Settings</a> : 'An administrator can change this.'}
        {t.signoffRequired && t.summary.managers === 0 && <div className="mt"><b>No manager is appointed.</b> Only administrators can sign off until someone holds the manager role.</div>}
      </div>

      {t.requests.length > 0 && (
        <section className="panel flush">
          <div className="panel-head"><h3 className="grow">Access requests</h3><span className="small muted">Colleagues who opened the database and asked for access.</span></div>
          <table className="t"><thead><tr><th>Name</th><th>Windows account</th><th>Requested</th><th /></tr></thead>
            <tbody>{t.requests.map((r) => (
              <tr key={r.id}><td><b style={{ fontWeight: 600 }}>{r.display_name}</b>{r.email && <div className="small muted">{r.email}</div>}</td><td className="mono small">{r.username}</td><td className="small">{fmtDateTime(r.access_requested_at)}</td>
                <td className="right">{canGrant && <button className="btn sm primary" onClick={() => setEdit({ ...r, base_roles: [], request: true })}>Grant access…</button>}</td></tr>
            ))}</tbody></table>
        </section>
      )}

      <section className="panel flush">
        <div className="panel-head"><h3 className="grow">Who may do what</h3>
          {canGrant && <button className="btn sm" onClick={() => setDelegating(true)}><CalendarRange size={14} /> Delegate authority…</button>}
          {admin && <button className="btn sm" onClick={() => go('settings', { tab: 'users' })}>All users…</button>}
        </div>
        <table className="t"><thead><tr><th>Name</th><th>Permanent roles</th><th>Delegated</th><th /></tr></thead>
          <tbody>{t.people.map((p) => (
            <tr key={p.id}>
              <td><b style={{ fontWeight: 600 }}>{p.display_name || shortUser(p.username)}</b><div className="small muted mono">{p.username}</div></td>
              <td><RoleTags roles={p.base_roles} /></td>
              <td>{p.delegations.length ? <RoleTags delegations={p.delegations} /> : <span className="muted small">—</span>}</td>
              <td className="right">{editable(p)
                ? <button className="btn sm" onClick={() => setEdit(p)}><KeyRound size={14} /> Change roles…</button>
                : canGrant && <span className="small muted">{p.username.toLowerCase() === me ? 'Your own roles' : 'Set by an administrator'}</span>}</td>
            </tr>
          ))}</tbody></table>
      </section>

      <section className="panel flush">
        <div className="panel-head"><h3 className="grow">Delegations</h3><span className="small muted">Temporary authority, for example an acting reviewer while a colleague is on leave. It ends by itself on the end date.</span></div>
        {t.delegations.length ? (
          <table className="t"><thead><tr><th>Person</th><th>Role</th><th>From</th><th>Until</th><th>Reason</th><th>Granted by</th><th /></tr></thead>
            <tbody>{t.delegations.map((d) => (
              <tr key={d.id}>
                <td><b style={{ fontWeight: 600 }}>{d.display_name || shortUser(d.username)}</b></td>
                <td>{info.allRoles[d.role]?.label || d.role}</td>
                <td className="small nowrap">{d.current ? <Status value="active">In force</Status> : fmtDate(d.starts_at)}</td>
                <td className="small nowrap">{fmtDate(d.ends_at)}</td>
                <td className="small">{d.reason}</td>
                <td className="small">{shortUser(d.granted_by)}</td>
                <td className="right">{canGrant && (admin || (d.role !== 'manager' && d.role !== 'dpo')) && <button className="btn sm ghost" onClick={() => run(() => api('team.revokeDelegation', { id: d.id }), 'Delegation withdrawn').then((r) => r !== undefined && reload())}><Undo2 size={14} /> Withdraw</button>}</td>
              </tr>
            ))}</tbody></table>
        ) : <div className="panel-body muted small">No delegations in force or planned.</div>}
      </section>
      {edit && <RolesModal p={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
      {delegating && <DelegateModal people={t.people} onClose={() => setDelegating(false)} onDone={() => { setDelegating(false); reload(); }} />}
    </div>
  );
}

function RolesModal({ p, onClose, onDone }) {
  const [roles, setRoles] = useState(p.base_roles);
  const [active, setActive] = useState(true);
  const [run, busy] = useAction();
  const isScreenerAndReviewer = roles.includes('screener') && roles.includes('reviewer');
  return (
    <Modal title={p.request ? `Grant access: ${p.display_name}` : `Roles: ${p.display_name || shortUser(p.username)}`} onClose={onClose} footer={<>
      {!p.request && <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => setActive(!active)}>{active ? 'Remove access…' : 'Keep access'}</button>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className={`btn ${active ? 'primary' : 'danger solid'}`} disabled={busy || (active && !roles.length)} onClick={() => run(() => api('team.setRoles', { id: p.id, roles, active: active ? 1 : 0 }), active ? (p.request ? 'Access granted' : 'Roles saved') : 'Access removed').then((r) => r !== undefined && onDone())}>
        {!active ? 'Remove access' : p.request ? 'Grant access' : 'Save roles'}</button>
    </>}>
      {!active ? <div className="callout warn">{p.display_name} will no longer be able to open this database. Their decisions and the audit trail stay as they are. Cases assigned to them stay assigned – reassign them on the Workload tab.</div> : (
        <div className="col">
          <RoleChecklist value={roles} onChange={setRoles} />
          {isScreenerAndReviewer && <div className="small muted">A person who is both screener and reviewer can still never approve their own proposals.</div>}
        </div>
      )}
    </Modal>
  );
}

function DelegateModal({ people, onClose, onDone }) {
  const { info } = useApp();
  const me = info.user.username.toLowerCase();
  const allowed = grantableRoles(info).filter((r) => r !== 'admin');
  const candidates = people.filter((p) => info.permissions.includes('users.manage') || p.username.toLowerCase() !== me);
  const [who, setWho] = useState('');
  const [role, setRole] = useState(allowed.includes('reviewer') ? 'reviewer' : allowed[0]);
  const [from, setFrom] = useState(inDays(0));
  const [until, setUntil] = useState(inDays(14));
  const [reason, setReason] = useState('');
  const [run, busy] = useAction();
  const person = candidates.find((p) => p.username === who);
  const already = person?.base_roles.includes(role);
  return (
    <Modal title="Delegate authority" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !who || already || reason.trim().length < 5 || !until} onClick={() => run(() => api('team.delegate', { username: who, role, from, until, reason }), 'Delegation recorded').then((r) => r !== undefined && onDone())}>Delegate</button>
    </>}>
      <p className="muted">The person holds the role from the start date until the end of the end date, then it lapses by itself. Delegations last at most {info.maxDelegationDays} days; for longer, change the person's roles.</p>
      <div className="grid2">
        <Field label="Person"><select className="input" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose…</option>{candidates.map((p) => <option key={p.username} value={p.username}>{p.display_name || shortUser(p.username)}</option>)}</select></Field>
        <Field label="Role"><select className="input" value={role} onChange={(e) => setRole(e.target.value)}>{allowed.map((r) => <option key={r} value={r}>{info.allRoles[r].label}</option>)}</select></Field>
        <Field label="From"><input type="date" className="input" value={from} min={inDays(0)} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Until"><input type="date" className="input" value={until} min={from} max={inDays(info.maxDelegationDays)} onChange={(e) => setUntil(e.target.value)} /></Field>
      </div>
      {already && <div className="callout warn mt">{person.display_name} already holds this role permanently.</div>}
      <Field label="Reason (kept in the audit trail)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Acting reviewer while Rob is on leave" /></Field>
    </Modal>
  );
}
