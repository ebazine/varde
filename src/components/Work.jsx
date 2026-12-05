// Work allocation controls shared by the review queue, the case view and the Team page.
import React, { useState } from 'react';
import { UserCheck, UserPlus, UserMinus, CalendarClock } from 'lucide-react';
import { api, useAsync, useApp, useAction, useCan, Modal, Field, shortUser, fmtDate } from '../ui.jsx';

export const isoDay = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
export const inDays = (n) => isoDay(new Date(Date.now() + n * 86400000));

export function usePeople() {
  const { data } = useAsync(() => api('work.people'), []);
  return data || [];
}

export function personName(people, username) {
  const p = people.find((x) => String(x.username).toLowerCase() === String(username || '').toLowerCase());
  return p?.display_name || shortUser(username);
}

// "Due 12 Dec" chip; red when overdue.
export function Due({ at, overdue }) {
  if (!at) return null;
  return <span className={`due ${overdue ? 'late' : ''}`} title={overdue ? 'Overdue' : 'Due date set by a manager'}><CalendarClock size={12} /> {overdue ? 'Overdue' : 'Due'} {fmtDate(at).replace(/ \d{4}$/, '')}</span>;
}

// Buttons for one case: managers assign to anyone with a due date; officers take free
// work or release their own.
export function AssignButtons({ itemKey, assignedTo, dueAt, onDone, compact = false }) {
  const { info } = useApp();
  const can = useCan();
  const [open, setOpen] = useState(false);
  const [run, busy] = useAction();
  const me = info.user.username.toLowerCase();
  const mine = assignedTo && assignedTo.toLowerCase() === me;
  const allocate = can('work.allocate');
  const assign = (assignee) => run(() => api('work.assign', { keys: [itemKey], assignee }), assignee ? 'Case taken' : 'Case released').then((r) => r !== undefined && onDone?.());
  if (allocate) {
    return (
      <>
        <button className="btn sm" onClick={() => setOpen(true)}><UserPlus size={14} /> {assignedTo ? (compact ? shortUser(assignedTo) : `Assigned: ${shortUser(assignedTo)}`) : 'Assign…'}</button>
        {open && <AssignModal keys={[itemKey]} current={assignedTo} currentDue={dueAt} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone?.(); }} />}
      </>
    );
  }
  if (!can('alerts.propose')) return assignedTo ? <span className="small muted">Assigned to {shortUser(assignedTo)}</span> : null;
  if (!assignedTo) return <button className="btn sm" disabled={busy} onClick={() => assign('me')}><UserCheck size={14} /> Take this case</button>;
  if (mine) return <button className="btn sm" disabled={busy} onClick={() => assign(null)} title="Give the case back to the unassigned pool"><UserMinus size={14} /> Yours – release</button>;
  return <span className="small muted nowrap"><UserCheck size={13} style={{ verticalAlign: '-2px' }} /> {shortUser(assignedTo)}</span>;
}

export function AssignModal({ keys, current = null, currentDue = null, title, onClose, onDone }) {
  const people = usePeople();
  const [who, setWho] = useState(current || '');
  const [due, setDue] = useState(isoDay(currentDue) || '');
  const [run, busy] = useAction();
  const n = keys.length;
  const save = (assignee) => run(() => api('work.assign', { keys, assignee, due: assignee ? due || null : null }),
    assignee ? `${n === 1 ? 'Case' : `${n} cases`} assigned to ${personName(people, assignee)}` : `${n === 1 ? 'Case' : `${n} cases`} unassigned`)
    .then((r) => r !== undefined && onDone?.());
  return (
    <Modal title={title || (n === 1 ? 'Assign the case' : `Assign ${n} cases`)} onClose={onClose} footer={<>
      {current && <button className="btn ghost" disabled={busy} onClick={() => save(null)} style={{ marginRight: 'auto' }}>Unassign</button>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !who} onClick={() => save(who)}>Assign</button>
    </>}>
      <div className="col">
        <Field label="Give to" hint="Only people with a casework role (screener or reviewer, including delegations in force) can be given cases.">
          <select className="input" value={who} onChange={(e) => setWho(e.target.value)} autoFocus>
            <option value="">Choose a person…</option>
            {people.map((p) => <option key={p.username} value={p.username}>{p.display_name || shortUser(p.username)} – {p.roles.filter((r) => r === 'screener' || r === 'reviewer').join(', ') || 'casework'}</option>)}
          </select>
        </Field>
        <Field label="Due date (optional)" hint="Overdue cases are marked in the queue and on the Team page. Without a date, the general limit under Settings applies.">
          <div className="row">
            <input type="date" className="input" style={{ maxWidth: 180 }} value={due} min={inDays(0)} onChange={(e) => setDue(e.target.value)} />
            {[2, 5, 10].map((d) => <button key={d} type="button" className="btn sm ghost" onClick={() => setDue(inDays(d))}>In {d} days</button>)}
            {due && <button type="button" className="btn sm ghost" onClick={() => setDue('')}>No date</button>}
          </div>
        </Field>
      </div>
    </Modal>
  );
}
