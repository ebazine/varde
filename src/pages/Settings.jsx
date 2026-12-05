import React, { useState } from 'react';
import { FolderOpen, UserPlus } from 'lucide-react';
import { api, useAsync, useApp, useAction, useCan, Tabs, Field, Modal, fmtDateTime, Seg, Status, useConfirm } from '../ui.jsx';
import { UpdatePanel } from '../components/Update.jsx';
import { Alignment } from '../components/Explain.jsx';
import MatchingSettings from './MatchingSettings.jsx';
import { RoleChecklist, RoleTags } from '../components/Roles.jsx';
import Branding from './Branding.jsx';

export default function Settings({ params = {} }) {
  const can = useCan();
  const tabs = [
    { id: 'general', label: 'General' },
    can('screening.view') && { id: 'matching', label: 'Matching' },
    { id: 'branding', label: 'Branding' },
    can('users.manage') && { id: 'users', label: 'Users and roles' },
    { id: 'jobs', label: 'Automation' },
    can('backup.run') && { id: 'backup', label: 'Backup' },
    can('screening.run') && { id: 'tester', label: 'Name matching tester' },
    { id: 'about', label: 'Database' },
  ].filter(Boolean);
  const [tab, setTab] = useState(params.tab || 'general');
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Settings</h1><div className="sub">Settings apply to everyone using this database. Changes are recorded in the audit trail.</div></div></div>
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'general' && <General go={setTab} />}
      {tab === 'matching' && <MatchingSettings />}
      {tab === 'branding' && <Branding />}
      {tab === 'users' && <Users />}
      {tab === 'jobs' && <Jobs />}
      {tab === 'backup' && <Backup />}
      {tab === 'tester' && <Tester />}
      {tab === 'about' && <About />}
    </>
  );
}

function General({ go }) {
  const can = useCan();
  const { reloadInfo } = useApp();
  const { data, setData } = useAsync(() => api('settings.get'), []);
  const [run, busy] = useAction();
  if (!data) return null;
  const ro = !can('settings.manage');
  const set = (k) => (e) => setData({ ...data, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
  return (
    <section className="panel panel-body col gap-lg" style={{ maxWidth: 820 }}>
      <Field label="Organisation name on reports" hint="The letterhead, logo and report colours are set under Branding."><input className="input" value={data.orgName} onChange={set('orgName')} disabled={ro} /></Field>
      <div>
        <h3>Matching</h3>
        <div className="grid2 mt">
          <Field label="Alert threshold"><div className="row"><b>{data.threshold}</b><button className="btn sm" onClick={() => go('matching')}>Matching settings…</button></div><div className="hint">The threshold and the name matching methods are changed under Matching, where each change is tested and its risk shown.</div></Field>
          <Field label="Ambiguous dates in imports (03/04/1980)"><Seg value={data.dayFirst ? 'd' : 'm'} onChange={(v) => setData({ ...data, dayFirst: v === 'd' })} options={[{ id: 'd', label: 'Day first (3 April)' }, { id: 'm', label: 'Month first (4 March)' }]} /></Field>
        </div>
      </div>
      <div>
        <h3>Alert review</h3>
        <div className="col mt">
          <label className="check"><input type="checkbox" checked={!!data.fourEyes} onChange={set('fourEyes')} disabled={ro} /><span><b>Four-eyes principle</b><br /><span className="small muted">Decisions proposed by one officer must be approved by another. Switch off only if a single person does all screening – the audit trail records the change.</span></span></label>
          <label className="check"><input type="checkbox" checked={!!data.signoffTrueMatch} onChange={set('signoffTrueMatch')} disabled={ro} /><span><b>Confirmed matches need management sign-off</b><br /><span className="small muted">After a reviewer approves a true match, a manager who took no part in the decision signs it off before it is final – usually the point where payments stop and the donor is told. Needs at least one person with the manager role.</span></span></label>
          <div className="grid2">
            <Field label="Re-check reviewed false positives after (months, 0 = only when data or list entry changes)"><input className="input" type="number" min="0" value={data.suppressionMonths} onChange={set('suppressionMonths')} disabled={ro} style={{ maxWidth: 140 }} /></Field>
            <Field label="Mark items in the review queue as overdue after (days)"><input className="input" type="number" min="1" max="90" value={data.reviewSlaDays} onChange={set('reviewSlaDays')} disabled={ro} style={{ maxWidth: 140 }} /></Field>
          </div>
        </div>
      </div>
      <div>
        <h3>Lists</h3>
        <div className="col mt">
          <label className="check"><input type="checkbox" checked={!!data.autoUpdate} onChange={set('autoUpdate')} disabled={ro} /><span><b>Download new list versions automatically</b></span></label>
          <label className="check"><input type="checkbox" checked={!!data.deltaScreen} onChange={set('deltaScreen')} disabled={ro} /><span><b>Screen everyone against new and changed list entries as soon as a list changes</b><br /><span className="small muted">Catches a newly listed vendor within a day instead of at the next monthly run.</span></span></label>
          <div className="grid2">
            <Field label="Check for new list versions every (hours)"><input className="input" type="number" min="1" value={data.updateIntervalHours} onChange={set('updateIntervalHours')} disabled={ro} /></Field>
            <Field label="Warn when a list is older than (days)"><input className="input" type="number" min="1" value={data.staleDays} onChange={set('staleDays')} disabled={ro} /></Field>
          </div>
        </div>
      </div>
      <div>
        <h3>Varde updates</h3>
        <p className="small muted" style={{ margin: '4px 0 10px' }}>New versions of the program itself (not the lists). Each person installs an update on their own computer; no administrator rights are needed.</p>
        <UpdatePanel />
      </div>
      <label className="check"><input type="checkbox" checked={!!data.closeToTray} onChange={set('closeToTray')} /><span><b>Keep running in the system tray when the window is closed</b><br /><span className="small muted">This computer only. Needed for schedules to run while you work in other programs.</span></span></label>
      {!ro && <div><button className="btn primary" disabled={busy} onClick={() => run(() => api('settings.save', { ...data, reviewSlaDays: Number(data.reviewSlaDays), suppressionMonths: Number(data.suppressionMonths), updateIntervalHours: Number(data.updateIntervalHours), staleDays: Number(data.staleDays) }), 'Settings saved').then(reloadInfo)}>Save settings</button></div>}
    </section>
  );
}

function Users() {
  const { info } = useApp();
  const { data, reload } = useAsync(() => api('users.list'), []);
  const [edit, setEdit] = useState(null);
  return (
    <div className="col">
      <div className="callout">People sign in with their Windows account. Colleagues who open the database without access appear here as requests. Give each person only the roles they need. Administrators appoint managers, administrators and the data protection officer; managers can grant and delegate casework and oversight roles on the Team page.</div>
      <div className="row"><span className="grow" /><button className="btn" onClick={() => setEdit({ username: '', display_name: '', roles: ['screener'], active: 1, isNew: true })}><UserPlus size={15} /> Add user</button></div>
      <div className="panel flush">
        <table className="t"><thead><tr><th>Name</th><th>Windows account</th><th>Roles</th><th>Last signed in</th><th>Status</th></tr></thead>
          <tbody>{data?.map((u) => (
            <tr key={u.id} className="click" onClick={() => setEdit({ ...u, roles: u.roles.split(',').filter(Boolean) })}>
              <td><b style={{ fontWeight: 600 }}>{u.display_name}</b>{u.email && <div className="small muted">{u.email}</div>}</td><td className="mono small">{u.username}</td>
              <td><RoleTags roles={u.roles.split(',').filter(Boolean)} delegations={u.delegations || []} /></td>
              <td className="nowrap small">{u.last_login_at ? `${fmtDateTime(u.last_login_at)} on ${u.last_machine}` : '—'}</td>
              <td>{u.active ? <Status value="active" /> : u.access_requested_at ? <Status value="pending_approval">Requested access</Status> : <Status value="inactive" />}</td>
            </tr>))}</tbody></table>
      </div>
      {edit && <UserModal u={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function UserModal({ u: init, onClose, onSaved }) {
  const { info } = useApp();
  const [u, setU] = useState(init);
  const [run, busy] = useAction();
  const save = () => run(() => (u.isNew ? api('users.add', u) : api('users.save', { ...u, active: !!u.active })), 'User saved').then((r) => r !== undefined && onSaved());
  return (
    <Modal title={u.isNew ? 'Add user' : u.display_name || u.username} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !u.username} onClick={save}>{u.isNew ? 'Add user' : 'Save'}</button></>}>
      <div className="col">
        {u.isNew && <Field label="Windows account" hint="DOMAIN\username, as shown on the colleague's access request."><input className="input mono" value={u.username} onChange={(e) => setU({ ...u, username: e.target.value })} /></Field>}
        <Field label="Display name"><input className="input" value={u.display_name || ''} onChange={(e) => setU({ ...u, display_name: e.target.value })} /></Field>
        <div className="field"><label>Roles</label>
          <RoleChecklist value={u.roles} onChange={(roles) => setU({ ...u, roles })} />
          {u.roles.includes('admin') && <div className="small muted mt">An administrator can do everything, so other roles are only needed if the person should keep them after losing administrator rights.</div>}
        </div>
        {!u.isNew && <label className="check"><input type="checkbox" checked={!!u.active} onChange={(e) => setU({ ...u, active: e.target.checked ? 1 : 0 })} /><span><b>Access granted</b></span></label>}
      </div>
    </Modal>
  );
}

function Jobs() {
  const can = useCan();
  const { data: task, reload, setData } = useAsync(() => api('scheduler.taskStatus'), []);
  const [time, setTime] = useState('06:30');
  const [run, busy] = useAction();
  return (
    <section className="panel panel-body col" style={{ maxWidth: 820 }}>
      <h3>Windows scheduled task</h3>
      <p className="muted">While the app is open on any team member's computer, it updates lists daily and runs due screenings. A Windows scheduled task on one computer makes this happen even if nobody opens the app – it starts the app in the background, runs due jobs and closes it again. The task runs when that user is signed in to Windows.</p>
      {!task ? null : !task.supported ? <div className="callout warn">Available when the app runs on Windows.</div> : task.registered ? (
        <div className="callout good">Registered on this computer. Next run: {task.nextRun || '—'} ({task.status}).</div>
      ) : <div className="callout">Not registered on this computer.</div>}
      {task?.supported && can('settings.manage') && (
        <div className="row">
          <Field label="Daily at"><input type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          <button className="btn primary" style={{ alignSelf: 'flex-end' }} disabled={busy} onClick={() => run(() => api('scheduler.registerTask', { time }), 'Scheduled task registered').then((r) => r && setData(r))}>{task.registered ? 'Update task' : 'Register task'}</button>
          {task.registered && <button className="btn danger" style={{ alignSelf: 'flex-end' }} disabled={busy} onClick={() => run(() => api('scheduler.unregisterTask'), 'Scheduled task removed').then(reload)}>Remove</button>}
        </div>
      )}
      <p className="small muted">Screening schedules themselves are set under Screening runs → Schedules.</p>
    </section>
  );
}

function Backup() {
  const { data } = useAsync(() => api('settings.get'), []);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [dec, setDec] = useState('');
  const [run, busy] = useAction();
  return (
    <section className="panel panel-body col gap-lg" style={{ maxWidth: 820 }}>
      <div>
        <h3>Back up the database</h3>
        <p className="muted">Creates a consistent copy while others keep working. Encrypt it when it is stored outside the protected network share – it contains personal data.</p>
        <p className="small">Backup folder: <span className="mono">{data?.backupFolder || 'asked at first backup'}</span></p>
        <div className="grid2">
          <Field label="Passphrase (leave empty for an unencrypted copy)"><input className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} /></Field>
          <Field label="Repeat passphrase"><input className="input" type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} /></Field>
        </div>
        <div className="mt"><button className="btn primary" disabled={busy || pass !== pass2} onClick={() => run(() => api('backup.run', { passphrase: pass }), (r) => r && `Backup saved: ${r.file}`)}>Back up now</button></div>
        {pass && pass.length < 12 && <p className="small" style={{ color: 'var(--review)' }}>Use at least 12 characters and keep the passphrase in the team's password safe. A lost passphrase cannot be recovered.</p>}
      </div>
      <div>
        <h3>Open an encrypted backup</h3>
        <p className="muted">Decrypts a .ssbk backup to a database file next to it. Connect to that file from the start screen to inspect or restore it.</p>
        <div className="row"><input className="input" type="password" placeholder="Passphrase" value={dec} onChange={(e) => setDec(e.target.value)} style={{ maxWidth: 300 }} /><button className="btn" disabled={busy || !dec} onClick={() => run(() => api('backup.decrypt', { passphrase: dec }), (f) => f && `Decrypted to ${f}`)}>Choose backup…</button></div>
      </div>
    </section>
  );
}

function Tester() {
  const [a, setA] = useState('Muhammad Qaddafi');
  const [b, setB] = useState('Mohammed Gadhafi');
  const [ta, setTa] = useState('person');
  const [r, setR] = useState(null);
  const [run] = useAction();
  const go = () => run(() => api('tools.compare', { a, b, typeA: ta, typeB: ta })).then(setR);
  return (
    <section className="panel panel-body col" style={{ maxWidth: 920 }}>
      <p className="muted">Compare two names to see how the engine normalises, transliterates and aligns them. Useful for tuning the threshold and for explaining a decision to an auditor.</p>
      <div className="grid2">
        <Field label="Name A"><input className="input" value={a} onChange={(e) => setA(e.target.value)} /></Field>
        <Field label="Name B"><input className="input" value={b} onChange={(e) => setB(e.target.value)} /></Field>
      </div>
      <div className="row"><Seg value={ta} onChange={setTa} options={[{ id: 'person', label: 'Persons' }, { id: 'organisation', label: 'Organisations' }, { id: 'unknown', label: 'Unknown' }]} /><button className="btn primary" onClick={go}>Compare</button></div>
      {r && (
        <div className="col mt">
          <h2>Name similarity {r.score}{r.recommendedScore !== r.score && <span className="muted" style={{ fontWeight: 400, fontSize: 'var(--fs-md)' }}> (recommended settings: {r.recommendedScore})</span>}</h2>
          <Alignment ex={{ pairs: r.pairs, unmatchedQuery: r.unmatchedA, unmatchedList: r.unmatchedB }} topLabel="A" bottomLabel="B" />
          <div className="grid2 small">
            <div><b>A normalised:</b> <span className="mono">{r.normA}</span><div>{r.tokensA.map((t, i) => <span key={i} className="tag" title={`weight ${t.w}, ${t.cls}`}>{t.t} <span className="muted">{t.phon}</span>{t.w < 1 ? ` ×${t.w}` : ''}</span>)}</div></div>
            <div><b>B normalised:</b> <span className="mono">{r.normB}</span><div>{r.tokensB.map((t, i) => <span key={i} className="tag" title={`weight ${t.w}, ${t.cls}`}>{t.t} <span className="muted">{t.phon}</span>{t.w < 1 ? ` ×${t.w}` : ''}</span>)}</div></div>
          </div>
          <p className="small muted">Grey codes are Double Metaphone phonetic keys. Titles, particles (al, bin, van…) and company legal forms carry reduced weight. Date of birth, nationality and identifiers adjust the final score during screening.</p>
        </div>
      )}
    </section>
  );
}

function About() {
  const can = useCan();
  const { info, reloadInfo } = useApp();
  const [run, busy] = useAction();
  const [confirm, confirmEl] = useConfirm();
  return (
    <section className="panel panel-body col gap-lg" style={{ maxWidth: 820 }}>
      <dl className="kv">
        <dt>Version</dt><dd>Varde {info.version} (schema {info.schema}) · <a href="#/about">About Varde</a></dd>
        <dt>Database</dt><dd className="mono small">{info.dbPath}</dd>
        <dt>Files folder</dt><dd className="mono small">{info.filesDir}<div className="small muted" style={{ fontFamily: 'var(--font)' }}>Archived list files and PDF reports. Same access rights as the database.</div></dd>
        <dt>Database id</dt><dd className="mono small">{info.dbId}</dd>
        <dt>Signed in as</dt><dd>{info.user.username} – {info.roles.join(', ')}</dd>
      </dl>
      <div className="row wrap">
        <button className="btn" onClick={() => api('shell.openFolder', { which: 'db' })}><FolderOpen size={14} /> Open database folder</button>
        <button className="btn" onClick={async () => { if (await confirm({ title: 'Disconnect from this database?', body: 'You can connect again from the start screen. Nothing is deleted.', confirm: 'Disconnect' })) { await api('setup.disconnect'); reloadInfo(); } }}>Connect to another database</button>
      </div>
      {can('settings.manage') && (
        <div>
          <h3>Demo data</h3>
          <p className="muted">Adds a fictional sanctions list and fictional vendors, consultants, staff and partners with planted matches and ownership links, so the team can practise. Disable the "DEMO" list and delete the demo populations before real use – or use a separate demo database.</p>
          <button className="btn" disabled={busy} onClick={() => run(() => api('demo.load'), (r) => `Demo loaded: ${r.entries} list entries, ${r.subjects} parties. Run a screening to see alerts.`).then(reloadInfo)}>Load demo data</button>
        </div>
      )}
      {confirmEl}
    </section>
  );
}
