import React, { useCallback } from 'react';
import { CheckCircle2, Circle, RotateCcw } from 'lucide-react';
import { api, useAsync, useApp, useAction, useChanged, useConfirm, Status } from '../ui.jsx';

export default function Training() {
  const { go, reloadInfo, info } = useApp();
  const { data, reload } = useAsync(() => api('training.progress'), []);
  useChanged(useCallback(() => reload().catch(() => {}), [reload]));
  const [run, busy] = useAction();
  const [confirm, el] = useConfirm();
  if (!data) return null;
  const pct = Math.round((100 * data.done) / data.total);
  const reset = async () => {
    if (!(await confirm({ title: 'Start the training again?', body: 'All screenings, decisions, reports and changes in the training workspace are deleted and the fictional data is loaded again. The live database is not touched.', confirm: 'Reset training', danger: true }))) return;
    const r = await run(() => api('training.reset'), 'Training workspace reset');
    if (r) { reloadInfo(); reload(); }
  };
  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Training exercises</h1><div className="sub">Practise the whole screening workflow on fictional parties and a fictional sanctions list. Progress is read from what you do in this workspace – there is nothing to submit.</div></div>
        <button className="btn" disabled={busy} onClick={reset}><RotateCcw size={15} /> Start again</button>
      </div>
      <div className="train-progress mb">
        <div className="row"><b>{data.done} of {data.total} exercises done</b><span className="grow" />{data.score.decided > 0 && <span>Decisions: <b>{data.score.correct} of {data.score.decided}</b> in line with the model answers</span>}</div>
        <div className="progress" style={{ height: 8, marginTop: 8 }}><div style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="dash" style={{ marginTop: 0 }}>
        <section className="panel">
          <div className="panel-head"><h3 className="grow">Exercises</h3><span className="small muted">In this order – later ones build on earlier ones</span></div>
          <ol className="exercises">
            {data.steps.map((s) => (
              <li key={s.id} className={s.done ? 'done' : ''}>
                <span className="ex-icon">{s.done ? <CheckCircle2 size={20} /> : <Circle size={20} />}</span>
                <div className="grow">
                  <b>{s.title}</b>{s.detail && <span className="small muted"> – {s.detail}</span>}
                  <p className="small" style={{ margin: '3px 0 0' }}>{s.text}</p>
                </div>
                {!s.done && <button className="btn sm" onClick={() => go(s.page, s.page === 'check' ? { name: 'Golden Horizon Trading' } : s.page === 'settings' ? { tab: 'matching' } : {})}>Open</button>}
              </li>
            ))}
          </ol>
        </section>
        <div className="col gap-lg">
          <section className="panel panel-body">
            <h3>How this workspace works</h3>
            <ul className="small" style={{ paddingLeft: 18, margin: '8px 0 0' }}>
              <li>A separate database on this computer – {info.training?.me?.username ? 'only you' : 'only this user'} can see it. Nothing reaches the live, shared database.</li>
              <li>Four-eyes needs two people. Switch <b>Acting as</b> in the amber bar to approve your own proposals as the second officer.</li>
              <li>Reports are numbered TR-… and carry a TRAINING watermark. Exported files start with "TRAINING".</li>
              <li>Real sanctions lists are switched off here. You can switch one on under Sanctions lists to practise list updates.</li>
              <li>Settings you change here – including the matching settings – apply only to the training workspace.</li>
            </ul>
          </section>
          <section className="panel">
            <div className="panel-head"><h3 className="grow">Your decisions and the model answers</h3></div>
            {data.decisions.length === 0 ? <p className="panel-body muted" style={{ margin: 0 }}>Run the first screening to get possible matches to decide.</p> : (
              <table className="t">
                <thead><tr><th>Party</th><th>Yours</th><th>Model answer</th></tr></thead>
                <tbody>{data.decisions.map((d) => (
                  <tr key={d.alertId} className="click" onClick={() => go('review')} title={d.why || 'Decide this alert in the review queue'}>
                    <td><b style={{ fontWeight: 600 }}>{d.party}</b><div className="small muted">vs {d.listed}</div>{d.why && <div className="small" style={{ marginTop: 3 }}>{d.why}</div>}</td>
                    <td className="nowrap">{d.yours ? <Status value={d.correct ? 'active' : 'error'}>{d.labels[d.yours]}</Status> : <span className="muted small">Not decided</span>}</td>
                    <td className="nowrap small">{d.yours ? d.labels[d.expected] : <span className="muted">Shown after you decide</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </section>
        </div>
      </div>
      {el}
    </>
  );
}
