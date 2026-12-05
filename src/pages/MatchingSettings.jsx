import React, { useMemo, useState } from 'react';
import { Lock, Unlock, RotateCcw, FlaskConical, ShieldCheck, AlertTriangle, Users } from 'lucide-react';
import { api, useAsync, useApp, useAction, useCan, Modal, Field, Seg, fmtDateTime, shortUser, onEvent } from '../ui.jsx';

const RISK = {
  miss: { label: 'Risk of missed matches', cls: 'risk-miss' },
  noise: { label: 'More false alerts', cls: 'risk-noise' },
  slow: { label: 'Slower screening', cls: 'risk-slow' },
};

const fmt = (p, v) => (p.type === 'bool' ? (v ? 'On' : 'Off') : p.type === 'choice' ? p.options.find((o) => o.id === v)?.label : String(v));

export default function MatchingSettings() {
  const { go, reloadInfo, info } = useApp();
  const can = useCan();
  const { data, setData } = useAsync(() => api('matching.get'), []);
  const [draft, setDraft] = useState(null);
  const [unlocked, setUnlocked] = useState(false);
  const [show, setShow] = useState(false);
  const [askUnlock, setAskUnlock] = useState(false);
  const [test, setTest] = useState(null);
  const [preview, setPreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const [run, busy] = useAction();
  const [progress, setProgress] = useState(null);

  const values = draft || data?.values;
  const params = data?.meta.params || [];
  const byKey = useMemo(() => Object.fromEntries(params.map((p) => [p.key, p])), [params]);
  const dirty = data && draft ? params.filter((p) => draft[p.key] !== data.values[p.key]).map((p) => p.key) : [];
  const draftRisks = useMemo(() => (values ? params.filter((p) => values[p.key] !== p.def).map((p) => ({ p, risk: riskOf(p, values[p.key]) })) : []), [values, params]);
  if (!data) return null;
  const editable = data.canEdit && unlocked;
  const set = (k, v) => { setDraft({ ...(draft || data.values), [k]: v }); setTest(null); setPreview(null); };

  const doTest = () => run(() => api('matching.test', { values })).then((r) => r && setTest(r));
  const doPreview = () => {
    setProgress({ phase: 'index' });
    const off = onEvent('progress', (p) => { if (p.kind === 'compare') setProgress(p); });
    return run(() => api('matching.preview', { values })).then((r) => { off(); setProgress(null); if (r) setPreview(r); });
  };

  return (
    <div className="col gap-lg" style={{ maxWidth: 980, paddingBottom: dirty.length ? 70 : 0 }}>
      <StatusPanel data={data} onRestore={data.canEdit && data.custom ? () => setSaving('restore') : null} />

      <section className="panel">
        <div className="panel-head">
          <div className="grow"><h3>Advanced settings</h3><div className="small muted">Name comparison methods, weights, supporting information and relationship rules.</div></div>
          {!show && !unlocked && <button className="btn sm" onClick={() => setShow(true)}>Show advanced settings</button>}
          {show && !unlocked && <button className="btn sm ghost" onClick={() => setShow(false)}>Hide</button>}
          {data.canEdit && (unlocked
            ? <button className="btn sm" onClick={() => { setUnlocked(false); setDraft(null); setTest(null); setPreview(null); }}><Lock size={14} /> Lock and discard changes</button>
            : <button className="btn sm" onClick={() => setAskUnlock(true)}><Unlock size={14} /> Unlock to change</button>)}
        </div>
        {!unlocked && <div className="panel-body"><p className="muted" style={{ margin: 0 }}>
          {show ? 'Shown read-only. Each value has a recommended setting; changing it alters how every party is screened.' : 'Most organisations never need these. They are kept here for transparency and for specialists who must tune matching for a particular population.'}
          {!data.canEdit && ' Only an administrator can change them.'}</p></div>}
      </section>

      {(show || unlocked) && data.meta.groups.map((g) => (
        <section key={g.id} className="panel">
          <div className="panel-head"><div className="grow"><h3>{g.label}</h3><div className="small muted">{g.desc}</div></div></div>
          <div className="params">
            {params.filter((p) => p.group === g.id).map((p) => (
              <Param key={p.key} p={p} v={values[p.key]} saved={data.values[p.key]} editable={editable} onChange={(v) => set(p.key, v)} />
            ))}
          </div>
        </section>
      ))}

      {(test || preview || progress) && <TestPanel test={test} preview={preview} progress={progress} canPreview={data.canEdit} onPreview={doPreview} busy={busy} go={go} />}

      {editable && dirty.length > 0 && (
        <div className="savebar">
          <span><b>{dirty.length} change{dirty.length === 1 ? '' : 's'}</b> not saved{draftRisks.some((r) => r.risk === 'miss') ? <span className="risk-pill risk-miss" style={{ marginLeft: 10 }}>Risk of missed matches</span> : null}</span>
          <span className="grow" />
          <button className="btn" onClick={() => { setDraft(null); setTest(null); setPreview(null); }}>Discard</button>
          <button className="btn" disabled={busy} onClick={doTest}><FlaskConical size={15} /> Test changes</button>
          <button className="btn primary" disabled={busy} onClick={() => setSaving('save')}>Save…</button>
        </div>
      )}
      {editable && !dirty.length && (
        <div className="row"><button className="btn" disabled={busy} onClick={doTest}><FlaskConical size={15} /> Test the current settings</button><span className="small muted">Runs the built-in test bench of fictional name variants and look-alikes.</span></div>
      )}

      {askUnlock && <UnlockModal onClose={() => setAskUnlock(false)} onOk={() => { setAskUnlock(false); setUnlocked(true); setShow(true); }} />}
      {saving && <SaveModal mode={saving} data={data} values={saving === 'restore' ? data.meta.defaults : values} params={params} byKey={byKey} test={test}
        onClose={() => setSaving(false)} onSaved={(r) => { setSaving(false); setData(r); setDraft(null); setTest(null); setPreview(null); setUnlocked(false); reloadInfo(); }} go={go} />}
    </div>
  );
}

export function riskOf(p, v) {
  if (v === p.def) return null;
  if (p.type === 'bool') return v ? null : p.off || null;
  if (p.type === 'choice') return p.changeRisk || null;
  return v > p.def ? p.up : p.down;
}

function StatusPanel({ data, onRestore }) {
  const misses = data.risks.filter((r) => r.risk === 'miss');
  if (!data.custom) {
    return (
      <div className="status-panel good">
        <ShieldCheck size={22} />
        <div className="grow"><b>Recommended settings in use</b>
          <div className="small">Tuned to catch spelling, transliteration, word-order and script variants (Qaddafi / Gadhafi, Abdul Rahman / Abdulrahman, Петренков / Petrenkov) while keeping look-alike names out of the review queue. Alert threshold {data.values.threshold}.</div>
          {data.changed?.at && <div className="small muted">Restored by {shortUser(data.changed.by)}, {fmtDateTime(data.changed.at)}.</div>}
        </div>
      </div>
    );
  }
  return (
    <div className={`status-panel ${misses.length ? 'bad' : 'warn'}`}>
      <AlertTriangle size={22} />
      <div className="grow">
        <b>Customised settings in use – {data.risks.length} value{data.risks.length === 1 ? '' : 's'} differ{data.risks.length === 1 ? 's' : ''} from the recommendation</b>
        {data.changed && <div className="small">Changed by {shortUser(data.changed.by)}, {fmtDateTime(data.changed.at)}: “{data.changed.reason}”</div>}
        <ul className="risk-list">{data.risks.map((r) => <li key={r.key}><span className={`risk-pill ${RISK[r.risk]?.cls || 'risk-slow'}`}>{RISK[r.risk]?.label || 'Changed'}</span> {r.label}: <b>{String(r.value === true ? 'On' : r.value === false ? 'Off' : r.value)}</b> (recommended {String(r.recommended === true ? 'On' : r.recommended === false ? 'Off' : r.recommended)}). {r.text}</li>)}</ul>
        <div className="small">Screening runs and certificates record that customised settings were used.</div>
      </div>
      {onRestore && <button className="btn" onClick={onRestore}><RotateCcw size={15} /> Restore recommended</button>}
    </div>
  );
}

function Param({ p, v, saved, editable, onChange }) {
  const changed = v !== p.def;
  const risk = riskOf(p, v);
  const pending = v !== saved;
  return (
    <div className={`param ${changed ? 'changed' : ''} ${pending ? 'pending' : ''}`}>
      <div className="param-text">
        <div className="param-label">{p.label}</div>
        {p.help && <div className="small muted">{p.help}</div>}
        {changed && risk && <div className="small param-risk"><span className={`risk-pill ${RISK[risk].cls}`}>{RISK[risk].label}</span> {p.type === 'bool' ? p.offText : p.type === 'choice' ? p.changeText : (v > p.def ? p.upText : p.downText) || ''}</div>}
      </div>
      <div className="param-ctl">
        {p.type === 'bool' ? (
          <label className="switch"><input type="checkbox" checked={!!v} disabled={!editable} onChange={(e) => onChange(e.target.checked)} /><span>{v ? 'On' : 'Off'}</span></label>
        ) : p.type === 'choice' ? (
          <select className="input" value={v} disabled={!editable} onChange={(e) => onChange(e.target.value)}>{p.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        ) : (
          <div className="row" style={{ gap: 8 }}>
            <input type="range" min={p.min} max={p.max} step={p.step} value={v} disabled={!editable} onChange={(e) => onChange(Number(e.target.value))} aria-label={p.label} />
            <input className="input num-in" type="number" min={p.min} max={p.max} step={p.step} value={v} disabled={!editable}
              onChange={(e) => onChange(e.target.value === '' ? p.def : Math.min(p.max, Math.max(p.min, Number(e.target.value))))} aria-label={`${p.label} value`} />
          </div>
        )}
        <div className="small rec">{changed ? <>Recommended {fmt(p, p.def)}{editable && <button className="btn ghost sm" onClick={() => onChange(p.def)} title="Back to the recommended value"><RotateCcw size={12} /></button>}</> : <span className="muted">Recommended</span>}</div>
      </div>
    </div>
  );
}

function UnlockModal({ onClose, onOk }) {
  const [ok, setOk] = useState(false);
  return (
    <Modal title="Change the matching settings?" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn danger solid" disabled={!ok} onClick={onOk}>Unlock advanced settings</button></>}>
      <div className="col">
        <p>These settings decide whether a party on your lists is recognised as a listed person or company. The recommended values are tested against spelling, transliteration and look-alike cases.</p>
        <div className="callout bad"><b>Changing them can cause listed parties to be missed.</b> That is a compliance failure: payments or contracts could go to sanctioned or debarred parties. Changes in the other direction flood reviewers with false alerts.</div>
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>Changes apply to everyone who uses this database and to every future screening.</li>
          <li>Nothing is saved until you test the changes and give a reason. The reason and every value are written to the audit trail.</li>
          <li>Screening runs and certificates show that customised settings were used. You can restore the recommended settings at any time.</li>
        </ul>
        <label className="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /><span>I understand the risk and will test changes before saving them.</span></label>
      </div>
    </Modal>
  );
}

function SaveModal({ mode, data, values, params, byKey, test, onClose, onSaved, go }) {
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [run, busy] = useAction();
  const restoring = mode === 'restore';
  const changes = params.filter((p) => values[p.key] !== data.values[p.key]);
  const misses = params.filter((p) => riskOf(p, values[p.key]) === 'miss');
  const needAck = !restoring && misses.length > 0;
  const bench = test?.bench;
  return (
    <Modal wide title={restoring ? 'Restore the recommended settings?' : 'Save the matching settings'} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className={`btn ${needAck ? 'danger solid' : 'primary'}`} disabled={busy || (!restoring && reason.trim().length < 10) || (needAck && !ack)}
        onClick={() => run(() => api('matching.save', { values, reason, acknowledged: ack }), restoring ? 'Recommended settings restored' : 'Matching settings saved').then((r) => r && onSaved(r))}>
        {restoring ? 'Restore recommended settings' : 'Save settings'}</button>
    </>}>
      <div className="col">
        <table className="t">
          <thead><tr><th>Setting</th><th>Now</th><th>New</th><th>Recommended</th><th>Effect</th></tr></thead>
          <tbody>{changes.map((p) => { const r = riskOf(p, values[p.key]); return (
            <tr key={p.key}><td>{p.label}</td><td>{fmt(p, data.values[p.key])}</td><td><b>{fmt(p, values[p.key])}</b></td><td className="muted">{fmt(p, p.def)}</td>
              <td>{r ? <span className={`risk-pill ${RISK[r].cls}`}>{RISK[r].label}</span> : <span className="muted small">Back to recommended</span>}</td></tr>); })}</tbody>
        </table>
        {!restoring && !bench && <div className="callout warn">You have not tested these changes. Close this dialog and press <b>Test changes</b> to see which known variants would be missed.</div>}
        {!restoring && bench && (bench.draft.variants.caught < bench.recommended.variants.caught
          ? <div className="callout bad">In the test bench these settings miss <b>{bench.recommended.variants.caught - bench.draft.variants.caught}</b> of {bench.draft.variants.total} known variants of listed names that the recommended settings catch.</div>
          : bench.draft.lookalikes.flagged > bench.recommended.lookalikes.flagged
            ? <div className="callout warn">In the test bench these settings flag <b>{bench.draft.lookalikes.flagged}</b> look-alike names that the recommended settings leave out.</div>
            : <div className="callout good">In the test bench these settings find every known variant the recommended settings find, without extra look-alike alerts.</div>)}
        {!restoring && <Field label="Reason for the change (kept in the audit trail)"><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Raise the threshold for the vendor population of 40 000 records after a test showed no missed variants – agreed with the head of administration 2026-12-02." /></Field>}
        {needAck && <label className="check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /><span><b>I understand that with these settings listed parties can be missed</b>, and that the change is recorded in my name.</span></label>}
        {!restoring && <p className="small muted">After saving, run a full screening so that every party is screened with the new settings. Earlier screenings keep a record of the settings they used.</p>}
      </div>
    </Modal>
  );
}

function TestPanel({ test, preview, progress, canPreview, onPreview, busy, go }) {
  const b = test?.bench;
  const [tab, setTab] = useState('variants');
  return (
    <section className="panel">
      <div className="panel-head"><FlaskConical size={17} /><h3 className="grow">Test results</h3><span className="small muted">Nothing has been saved</span></div>
      <div className="panel-body col">
        {b && <>
          <div className="figures">
            <BenchFig label="Known variants found" draft={b.draft.variants.caught} rec={b.recommended.variants.caught} total={b.draft.variants.total} worseIf="lower" />
            <BenchFig label="Look-alikes wrongly flagged" draft={b.draft.lookalikes.flagged} rec={b.recommended.lookalikes.flagged} total={b.draft.lookalikes.total} worseIf="higher" />
          </div>
          <Seg value={tab} onChange={setTab} options={[{ id: 'variants', label: 'Variants of listed names' }, { id: 'lookalikes', label: 'Look-alikes' }]} />
          <table className="t">
            <thead><tr><th>{tab === 'variants' ? 'Variant (should be flagged)' : 'Look-alike (should not be flagged)'}</th><th>What it tests</th><th className="num">Recommended</th><th className="num">Your settings</th><th /></tr></thead>
            <tbody>{(tab === 'variants' ? b.draft.variants.rows : b.draft.lookalikes.rows).map((r, i) => {
              const rec = (tab === 'variants' ? b.recommended.variants.rows : b.recommended.lookalikes.rows)[i];
              const bad = tab === 'variants' ? !r.flagged : r.flagged;
              return (<tr key={r.label} className={bad ? 'bad-row' : ''}><td>{r.label}</td><td className="small muted">{r.what}</td><td className="num">{Math.round(rec.score)}</td><td className="num"><b>{Math.round(r.score)}</b></td>
                <td>{bad ? <span className="risk-pill risk-miss">{tab === 'variants' ? 'Missed' : 'Flagged'}</span> : <span className="small muted">{tab === 'variants' ? 'Found' : 'Not flagged'}</span>}</td></tr>);
            })}</tbody>
          </table>
          <p className="small muted">The test bench uses fictional names built from real naming patterns (Arabic, Slavic, Chinese, Great Lakes and company names). Threshold used: {b.draft.threshold}.</p>
        </>}
        {canPreview && (
          <div className="row">
            <button className="btn" disabled={busy} onClick={onPreview}><Users size={15} /> Compare on our own parties</button>
            <span className="small muted">Screens every active party with the saved settings and with these settings, and lists what would change. Takes up to a minute for large populations.</span>
          </div>
        )}
        {progress && <div className="row small muted"><span>{progress.phase === 'index' ? 'Preparing list indexes…' : `Screening ${progress.done} of ${progress.total} parties…`}</span><div className="progress" style={{ flex: 1, maxWidth: 260 }}><div style={{ width: `${progress.total ? (100 * progress.done) / progress.total : 5}%` }} /></div></div>}
        {preview && <Preview p={preview} go={go} />}
      </div>
    </section>
  );
}

function BenchFig({ label, draft, rec, total, worseIf }) {
  const worse = worseIf === 'lower' ? draft < rec : draft > rec;
  return (
    <div className="figure">
      <div className="n" style={{ color: worse ? 'var(--match)' : undefined }}>{draft}<span className="muted" style={{ fontSize: 'var(--fs-md)', fontWeight: 500 }}> / {total}</span></div>
      <div className="l">{label}</div>
      <div className="d">Recommended settings: {rec} / {total}</div>
    </div>
  );
}

function Preview({ p, go }) {
  return (
    <div className="col">
      <h3>On your parties ({p.parties} active)</h3>
      {p.lostConfirmed > 0 && <div className="callout bad"><b>{p.lostConfirmed} confirmed true match{p.lostConfirmed === 1 ? '' : 'es'} would no longer be found.</b> Do not save these settings.</div>}
      {p.lostConfirmed === 0 && p.lostOpen > 0 && <div className="callout warn"><b>{p.lostOpen} possible match{p.lostOpen === 1 ? '' : 'es'} with an open alert</b> would no longer be raised.</div>}
      <div className="figures">
        <div className="figure"><div className="n">{p.possibleNow} → {p.possibleDraft}</div><div className="l">Possible matches before earlier decisions</div><div className="d">{p.partiesNow} → {p.partiesDraft} parties affected</div></div>
        <div className="figure"><div className="n" style={{ color: p.lostTotal ? 'var(--match)' : undefined }}>{p.lostTotal}</div><div className="l">No longer flagged</div><div className="d">Possible matches the new settings drop</div></div>
        <div className="figure"><div className="n" style={{ color: p.gainedTotal ? 'var(--review)' : undefined }}>{p.gainedTotal}</div><div className="l">Newly flagged</div><div className="d">Extra possible matches to review</div></div>
      </div>
      {p.lost.length > 0 && <>
        <h4>No longer flagged</h4>
        <table className="t"><thead><tr><th>Party</th><th>Listed name</th><th>List</th><th className="num">Score now</th><th /></tr></thead>
          <tbody>{p.lost.slice(0, 50).map((x, i) => <tr key={i} className={x.confirmed ? 'bad-row' : ''}><td>{x.subject}</td><td>{x.listed}</td><td className="small">{x.sourceId}</td><td className="num">{Math.round(x.scoreNow)}</td><td>{x.confirmed ? <span className="risk-pill risk-miss">Confirmed match</span> : x.openAlert ? <span className="risk-pill risk-noise">Open alert</span> : null}</td></tr>)}</tbody></table>
      </>}
      {p.gained.length > 0 && <>
        <h4>Newly flagged</h4>
        <table className="t"><thead><tr><th>Party</th><th>Listed name</th><th>List</th><th className="num">New score</th></tr></thead>
          <tbody>{p.gained.slice(0, 50).map((x, i) => <tr key={i}><td>{x.subject}</td><td>{x.listed}</td><td className="small">{x.sourceId}</td><td className="num">{Math.round(x.scoreDraft)}</td></tr>)}</tbody></table>
      </>}
      {!p.lost.length && !p.gained.length && <p className="muted">No difference for your current parties.</p>}
    </div>
  );
}
