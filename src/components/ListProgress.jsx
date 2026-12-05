// Progress window for downloading or importing a list version: shows each step as the
// background worker reports it, then the outcome or what went wrong.
import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleDashed, Loader2, XCircle, ExternalLink } from 'lucide-react';
import { api, onEvent, Modal } from '../ui.jsx';

const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
const pct = (d, t) => (t ? Math.min(100, Math.round((100 * d) / t)) : 0);

export function ListImport({ src, mode, file = null, onClose, onDone }) {
  // mode: 'import' (file given) or 'update' (download)
  const [steps, setSteps] = useState({});
  const [state, setState] = useState('running'); // running | done | error
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [forceable, setForceable] = useState(false);
  const started = useRef(false);

  const start = (force = false) => {
    setState('running'); setError(null); setForceable(false); setSteps(mode === 'update' ? { download: { s: 'run' } } : {});
    const call = mode === 'update'
      ? api('lists.update', { sourceId: src.id, force }).then((r) => { if (r[0]?.error) throw new Error(r[0].error); return r[0]; })
      : api('lists.importFile', { sourceId: src.id, filePath: file.filePath, force });
    call.then((r) => { setResult(r); setState('done'); onDone?.(r); })
      .catch((e) => { setError(e.message); setForceable(/not applied/.test(e.message)); setState('error'); });
  };

  useEffect(() => onEvent('progress', (p) => {
    if (p.kind !== 'list' || p.sourceId !== src.id) return;
    setSteps((s) => {
      const n = { ...s };
      if (p.phase === 'downloading') n.download = { s: 'run' };
      if (p.phase === 'reading') {
        if (n.download) n.download = { s: 'ok', size: p.size };
        n.read = { s: p.rows != null ? 'ok' : 'run', label: p.label || n.read?.label, size: p.size || n.read?.size, rows: p.rows, sheet: p.sheet };
      }
      if (p.phase === 'parsing') { n.read = { ...(n.read || {}), s: 'ok' }; n.parse = { s: 'run', done: p.done, total: p.total, entries: p.entries }; }
      if (p.phase === 'parsed') { n.read = { ...(n.read || {}), s: 'ok', label: n.read?.label || p.format }; n.parse = { ...(n.parse || {}), s: 'ok', entries: p.entries, format: p.format, published: p.publishedAt }; }
      if (p.phase === 'applying') { n.parse = { ...(n.parse || {}), s: 'ok' }; n.apply = { s: 'run', done: p.done, total: p.total }; }
      if (p.phase === 'done') { for (const k of Object.keys(n)) n[k] = { ...n[k], s: 'ok' }; if (!n.apply && p.result?.unchanged) n.apply = { s: 'ok', unchanged: true }; }
      if (p.phase === 'error') { for (const k of Object.keys(n)) if (n[k].s === 'run') n[k] = { ...n[k], s: 'bad' }; }
      return n;
    });
  }), [src.id]);
  useEffect(() => { if (!started.current) { started.current = true; start(false); } }, []); // eslint-disable-line

  const Step = ({ k, title, children }) => {
    const st = steps[k];
    const icon = !st ? <CircleDashed size={17} className="muted" /> : st.s === 'run' ? <Loader2 size={17} className="spin" /> : st.s === 'bad' ? <XCircle size={17} style={{ color: 'var(--match)' }} /> : <CheckCircle2 size={17} style={{ color: 'var(--clear)' }} />;
    return <div className={`imp-step ${st ? st.s : 'wait'}`}>{icon}<div className="grow"><b>{title}</b>{st && children}</div></div>;
  };
  const r = result;
  return (
    <Modal title={`${mode === 'update' ? 'Updating' : 'Importing'}: ${src.name}`} onClose={state === 'running' ? undefined : onClose} footer={<>
      {state === 'error' && src.page && <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => api('app.openUrl', { url: src.page })}><ExternalLink size={14} /> Open the publisher's page</button>}
      {state === 'error' && forceable && <button className="btn danger" onClick={() => start(true)}>Import anyway</button>}
      <button className="btn primary" disabled={state === 'running'} onClick={onClose}>{state === 'running' ? 'Working…' : 'Close'}</button>
    </>}>
      <div className="imp-steps">
        {mode === 'update' && <Step k="download" title="Download"><div className="small muted">{steps.download?.s === 'run' ? `From ${src.url ? new URL(src.url).host : 'the publisher'}…` : steps.download?.size ? kb(steps.download.size) : ''}</div></Step>}
        {mode === 'import' && <div className="imp-step ok"><CheckCircle2 size={17} style={{ color: 'var(--clear)' }} /><div className="grow"><b>File chosen</b><div className="small muted">{file.fileName} · {kb(file.size)}</div></div></div>}
        <Step k="read" title="Read the file"><div className="small muted">{[steps.read?.label, steps.read?.rows != null ? `${steps.read.rows.toLocaleString()} rows${steps.read.sheet ? ` on sheet "${steps.read.sheet}"` : ''}` : 'Reading…'].filter(Boolean).join(' · ')}</div></Step>
        <Step k="parse" title="Find the listed people and organisations">
          {steps.parse?.s === 'run' && steps.parse.total ? <Bar done={steps.parse.done} total={steps.parse.total} unit="rows" /> : null}
          {steps.parse?.entries != null && <div className="small muted">{steps.parse.entries.toLocaleString()} entries{steps.parse.published ? ` · newest entry dated ${steps.parse.published}` : ''}</div>}
        </Step>
        <Step k="apply" title="Compare with the current version and save">
          {steps.apply?.s === 'run' && <Bar done={steps.apply.done} total={steps.apply.total} unit="entries" />}
          {steps.apply?.unchanged && <div className="small muted">Same file as the current version – nothing to change.</div>}
        </Step>
      </div>
      {state === 'done' && r && (
        <div className="mt">
          {r.unchanged ? <div className="callout good">The list is up to date: this file is identical to the current version.</div> : (
            <div className="callout good"><b>Version #{r.versionId} is now in use</b> – {r.entries?.toLocaleString()} entries: {r.added} new, {r.changed} changed, {r.removed} removed, {r.unchanged_count} unchanged.
              {r.screening ? ' Your parties are being screened against the new and changed entries; any possible matches will appear in the review queue.' : ''}</div>
          )}
          {r.staleWarning && <div className="callout warn mt">{r.staleWarning}</div>}
        </div>
      )}
      {state === 'error' && <div className="callout bad mt">{error}</div>}
    </Modal>
  );
}

function Bar({ done = 0, total = 0, unit }) {
  return (
    <div className="imp-bar"><div className="progress"><div style={{ width: `${pct(done, total)}%` }} /></div><span className="small muted">{done.toLocaleString()} of {total.toLocaleString()} {unit}</span></div>
  );
}
