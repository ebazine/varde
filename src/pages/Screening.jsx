import React, { useCallback, useEffect, useState } from 'react';
import { Play, Printer, Download, Plus, Trash2, Clock, Pencil } from 'lucide-react';
import { api, useAsync, useApp, useChanged, Status, ScoreBar, fmtDateTime, useAction, useCan, Modal, Field, Tabs, Drawer, Seg, KIND, Empty, plural, useConfirm } from '../ui.jsx';

export default function Screening({ params }) {
  const can = useCan();
  const { go } = useApp();
  const [tab, setTab] = useState(params.tab || 'runs');
  const [newRun, setNewRun] = useState(!!params.new);
  const [runId, setRunId] = useState(params.run ? Number(params.run) : null);
  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Screening runs</h1><div className="sub">Every run records who started it, the threshold, the engine version and the exact version of each list – enough to reproduce or defend the result later.</div></div>
        {can('screening.run') && <button className="btn primary" onClick={() => setNewRun(true)}><Play size={15} /> New screening</button>}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'runs', label: 'Runs' }, { id: 'schedules', label: 'Schedules' }]} />
      {tab === 'runs' ? <Runs onOpen={setRunId} /> : <Schedules />}
      {newRun && <NewRunModal onClose={() => { setNewRun(false); if (params.new) go('screening'); }} />}
      {runId && <RunDrawer id={runId} onClose={() => { setRunId(null); if (params.run) go('screening'); }} />}
    </>
  );
}

function Runs({ onOpen }) {
  const [kind, setKind] = useState('');
  const { data, reload } = useAsync(() => api('screening.runs', { kind: kind || null, limit: 200 }), [kind]);
  useChanged(useCallback(() => reload().catch(() => {}), [reload]));
  return (
    <div className="col">
      <Seg value={kind} onChange={setKind} options={[{ id: '', label: 'All except quick checks' }, { id: 'scheduled', label: 'Scheduled' }, { id: 'batch', label: 'Manual' }, { id: 'delta', label: 'List changes' }, { id: 'adhoc', label: 'Quick checks' }]} />
      <div className="panel flush">
        {data?.rows.length ? (
          <table className="t"><thead><tr><th>Run</th><th>Type</th><th>Started</th><th>By</th><th className="num">Parties</th><th className="num">Possible matches</th><th className="num">New alerts</th><th className="num">Suppressed</th><th>Threshold</th><th>Status</th></tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={r.id} className="click" onClick={() => onOpen(r.id)}>
                <td>#{r.id} <span className="muted">{r.label}</span></td><td>{KIND[r.kind]}</td><td className="nowrap">{fmtDateTime(r.started_at)}</td><td>{r.started_by}</td>
                <td className="num">{r.subjects_screened}</td><td className="num">{r.potential_matches}</td><td className="num">{r.alerts_created}</td><td className="num">{r.suppressed}</td><td>{r.params.threshold}</td>
                <td><Status value={r.status} />{r.error && <div className="small" style={{ color: 'var(--match)' }}>{r.error}</div>}</td>
              </tr>))}</tbody></table>
        ) : data && <Empty title="No runs yet">Start a screening, or set up a monthly schedule.</Empty>}
      </div>
    </div>
  );
}

function NewRunModal({ onClose }) {
  const { info } = useApp();
  const { data: groups } = useAsync(() => api('groups.list'), []);
  const { data: sources } = useAsync(() => api('lists.sources'), []);
  const [sel, setSel] = useState(null);
  const [lists, setLists] = useState([]);
  const [threshold, setThreshold] = useState('');
  const [run, busy] = useAction();
  useEffect(() => { if (groups && !sel) setSel(groups.filter((g) => g.active).map((g) => g.id)); }, [groups, sel]);
  const loaded = sources?.filter((s) => s.enabled && s.current_version_id) || [];
  const count = groups?.filter((g) => sel?.includes(g.id)).reduce((s, g) => s + g.active_count, 0) || 0;
  return (
    <Modal title="New screening" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !sel?.length || !loaded.length} onClick={() => run(() => api('screening.start', { groupIds: sel, sources: lists.length ? lists : null, threshold: threshold || null, label: 'Manual run' }), 'Screening started – progress is shown at the top').then((r) => r && onClose())}>Screen {plural(count, 'party', 'parties')}</button>
    </>}>
      {!loaded.length && <div className="callout warn mb">No lists are loaded. Update the lists first.</div>}
      <Field label="Populations">
        <div className="col" style={{ gap: 6 }}>{groups?.map((g) => (
          <label key={g.id} className="check"><input type="checkbox" checked={!!sel?.includes(g.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, g.id] : s.filter((x) => x !== g.id)))} /><span>{g.name} <span className="muted">({g.active_count} active)</span></span></label>
        ))}</div>
      </Field>
      <div className="field mt"><label>Lists</label><div className="hint">Leave empty to use each population's own list selection, or all enabled lists.</div>
        <div className="grid2" style={{ marginTop: 6 }}>{loaded.map((s) => (
          <label key={s.id} className="check"><input type="checkbox" checked={lists.includes(s.id)} onChange={(e) => setLists((l) => (e.target.checked ? [...l, s.id] : l.filter((x) => x !== s.id)))} /><span>{s.name}</span></label>
        ))}</div>
      </div>
      <Field label={`Threshold (default ${info.threshold})`}><input className="input" type="number" min="50" max="100" value={threshold} onChange={(e) => setThreshold(e.target.value)} placeholder={String(info.threshold)} style={{ maxWidth: 140 }} /></Field>
    </Modal>
  );
}

function RunDrawer({ id, onClose }) {
  const { go, info } = useApp();
  const [filter, setFilter] = useState('');
  const { data: r } = useAsync(() => api('screening.run', { id, result: filter || null }), [id, filter]);
  const [run] = useAction();
  if (!r) return null;
  const adhoc = r.kind === 'adhoc';
  return (
    <Drawer title={`Run #${r.id} – ${KIND[r.kind]}`} sub={`${fmtDateTime(r.started_at)} by ${r.started_by}${r.label ? ` – ${r.label}` : ''}`} onClose={onClose} actions={<>
      {!adhoc && <button className="btn sm" onClick={() => run(() => api('reports.run', { runId: id }), (x) => `Report ${x.ref} saved`)}><Printer size={13} /> Run report</button>}
      <button className="btn sm" onClick={() => run(() => api('screening.exportRun', { id }), (f) => f && `Exported to ${f}`)}><Download size={13} /> Excel</button>
    </>}>
      <div className="figures mb">
        <div className="figure"><div className="n">{r.subjects_screened}</div><div className="l">Screened</div></div>
        <div className="figure"><div className="n">{r.potential_matches}</div><div className="l">With possible matches</div></div>
        <div className="figure"><div className="n">{r.alerts_created}</div><div className="l">New alerts</div></div>
        <div className="figure"><div className="n">{r.suppressed}</div><div className="l">Suppressed</div><div className="d">reviewed earlier, unchanged</div></div>
      </div>
      {r.error && <div className="callout bad mb">{r.error}</div>}
      <section className="panel flush mb">
        <div className="panel-head"><h3 className="grow">Lists used</h3><span className="muted small">Threshold {r.params.threshold} · engine {r.params.engine}</span></div>
        <table className="t"><thead><tr><th>List</th><th>Version</th><th>Received</th><th className="num">Entries</th><th>SHA-256</th></tr></thead>
          <tbody>{r.versions.map((v) => <tr key={v.sourceId}><td>{v.name || v.sourceId}</td><td>#{v.versionId}</td><td className="nowrap">{fmtDateTime(v.fetched_at)}</td><td className="num">{v.entry_count}</td><td className="mono small">{v.file_sha256?.slice(0, 16)}…</td></tr>)}</tbody></table>
      </section>
      {!adhoc && <div className="row mb"><Seg value={filter} onChange={setFilter} options={[{ id: '', label: 'All results' }, { id: 'potential', label: 'Possible matches' }, { id: 'match', label: 'Confirmed' }, { id: 'clear', label: 'No match' }]} /></div>}
      <section className="panel flush">
        <table className="t"><thead><tr><th>Party</th><th>Population</th><th>Result</th><th>Best score</th><th>Closest listed names</th></tr></thead>
          <tbody>{r.results.map((x) => (
            <tr key={x.id} className={x.subject_id ? 'click' : ''} onClick={() => { if (x.subject_id) { onClose(); go('populations', { subject: x.subject_id }); } }}>
              <td><b style={{ fontWeight: 600 }}>{x.full_name || x.query?.name || '[removed]'}</b> <span className="muted">{x.ext_ref}</span></td><td className="muted">{x.group_name}</td>
              <td><Status value={x.result} /></td><td><ScoreBar score={x.best_score} threshold={info.threshold} /></td>
              <td className="small">{x.hits.slice(0, 2).map((h) => `${h.n} (${h.s})`).join('; ')}</td>
            </tr>))}</tbody></table>
      </section>
    </Drawer>
  );
}

const FREQ = { monthly: 'Monthly', quarterly: 'Quarterly', weekly: 'Weekly', daily: 'Daily' };
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function Schedules() {
  const can = useCan();
  const { data, reload } = useAsync(() => api('schedules.list'), []);
  const { data: groups } = useAsync(() => api('groups.list'), []);
  const { data: task, reload: reloadTask } = useAsync(() => api('scheduler.taskStatus'), []);
  const [edit, setEdit] = useState(null);
  const [run, busy] = useAction();
  const [confirm, confirmEl] = useConfirm();
  return (
    <div className="col">
      <div className="callout">
        Schedules run while Varde is open on any team member's computer (it keeps running in the system tray). Only one computer runs each job.
        {task?.supported && (task.registered
          ? <> A Windows scheduled task also starts it daily – next run {task.nextRun}. </>
          : <> To run jobs even when nobody has the app open, register a daily Windows task under Settings. </>)}
      </div>
      <div className="row">
        <span className="grow" />
        {can('screening.run') && <button className="btn" disabled={busy} onClick={() => run(() => api('scheduler.runNow'), 'Due jobs checked').then(() => { reload(); reloadTask(); })}><Clock size={15} /> Run due jobs now</button>}
        {can('schedules.manage') && <button className="btn primary" onClick={() => setEdit({ name: 'Monthly screening of all parties', frequency: 'monthly', day_of_month: 1, hour: 7, group_ids: [] })}><Plus size={15} /> New schedule</button>}
      </div>
      <div className="panel flush">
        {data?.length ? (
          <table className="t"><thead><tr><th>Schedule</th><th>Frequency</th><th>Populations</th><th>Next run</th><th>Last run</th><th>Status</th><th /></tr></thead>
            <tbody>{data.map((s) => (
              <tr key={s.id}>
                <td><b style={{ fontWeight: 600 }}>{s.name}</b></td>
                <td>{FREQ[s.frequency]}{s.frequency === 'weekly' ? `, ${WD[s.weekday]}` : s.frequency !== 'daily' ? `, day ${s.day_of_month}` : ''} at {String(s.hour).padStart(2, '0')}:00</td>
                <td className="small">{s.group_ids.length ? s.group_ids.map((g) => groups?.find((x) => x.id === g)?.name).join(', ') : 'All active populations'}</td>
                <td className="nowrap">{s.active ? fmtDateTime(s.next_run_at) : '—'}</td><td className="nowrap">{s.last_run_at ? `${fmtDateTime(s.last_run_at)} (#${s.last_run_id})` : 'never'}</td>
                <td>{s.active ? <Status value="active" /> : <Status value="inactive">Paused</Status>}</td>
                <td className="right nowrap">{can('schedules.manage') && <>
                  <button className="btn ghost sm" onClick={() => setEdit(s)} aria-label="Edit"><Pencil size={13} /></button>
                  <button className="btn ghost sm" aria-label="Delete" onClick={async () => { if (await confirm({ title: 'Delete schedule?', body: `"${s.name}" will no longer run.`, confirm: 'Delete', danger: true })) run(() => api('schedules.delete', { id: s.id }), 'Schedule deleted').then(reload); }}><Trash2 size={13} /></button>
                </>}</td>
              </tr>))}</tbody></table>
        ) : <Empty title="No schedules">Most organisations re-screen all active parties monthly and screen list changes daily.</Empty>}
      </div>
      {edit && <ScheduleModal s={edit} groups={groups || []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {confirmEl}
    </div>
  );
}

function ScheduleModal({ s: initial, groups, onClose, onSaved }) {
  const [s, setS] = useState({ active: 1, ...initial });
  const [run, busy] = useAction();
  const set = (k) => (e) => setS((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  return (
    <Modal title={s.id ? 'Edit schedule' : 'New schedule'} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={() => run(() => api('schedules.save', s), 'Schedule saved').then((id) => id && onSaved())}>Save</button>
    </>}>
      <div className="col">
        <Field label="Name"><input className="input" value={s.name} onChange={set('name')} /></Field>
        <div className="grid3">
          <Field label="Frequency"><select className="input" value={s.frequency} onChange={set('frequency')}>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          {s.frequency === 'weekly' ? <Field label="Day"><select className="input" value={s.weekday} onChange={set('weekday')}>{WD.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
            : s.frequency !== 'daily' && <Field label="Day of month"><input className="input" type="number" min="1" max="31" value={s.day_of_month} onChange={set('day_of_month')} /></Field>}
          <Field label="Hour"><input className="input" type="number" min="0" max="23" value={s.hour} onChange={set('hour')} /></Field>
        </div>
        <Field label="Populations" hint="Leave all unticked to screen every active population.">
          <div className="col" style={{ gap: 6 }}>{groups.map((g) => (
            <label key={g.id} className="check"><input type="checkbox" checked={s.group_ids?.includes(g.id)} onChange={(e) => setS((x) => ({ ...x, group_ids: e.target.checked ? [...(x.group_ids || []), g.id] : x.group_ids.filter((y) => y !== g.id) }))} /><span>{g.name}</span></label>
          ))}</div>
        </Field>
        <label className="check"><input type="checkbox" checked={!!s.active} onChange={(e) => setS((x) => ({ ...x, active: e.target.checked ? 1 : 0 }))} /><span>Active</span></label>
      </div>
    </Modal>
  );
}
