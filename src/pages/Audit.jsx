import React, { useState } from 'react';
import { ShieldCheck, Download } from 'lucide-react';
import { api, useAsync, useAction, fmtDateTime, Pager, Field } from '../ui.jsx';

export default function Audit() {
  const [f, setF] = useState({ from: '', to: '', user: '', action: '', offset: 0 });
  const { data } = useAsync(() => api('audit.query', { ...f, limit: 100 }), [f]);
  const [verify, setVerify] = useState(null);
  const [run, busy] = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value, offset: 0 });
  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Audit trail</h1><div className="sub">Every action, by whom and from which computer. Entries are chained with SHA-256 hashes: changing or deleting any entry breaks the chain, and verification will show where.</div></div>
        <button className="btn" onClick={() => run(() => api('audit.export', f), (x) => x && `Exported to ${x}`)}><Download size={15} /> Export</button>
        <button className="btn primary" disabled={busy} onClick={() => run(() => api('audit.verify')).then(setVerify)}><ShieldCheck size={15} /> Verify integrity</button>
      </div>
      {verify && (verify.ok
        ? <div className="callout good mb"><b>The audit trail is intact.</b> {verify.count.toLocaleString()} entries verified; latest hash <span className="mono">{verify.lastHash.slice(0, 20)}…</span></div>
        : <div className="callout bad mb"><b>The audit trail has been altered at entry #{verify.brokenAt}.</b> Report this to the system owner and internal audit.</div>)}
      <div className="row mb" style={{ alignItems: 'flex-end' }}>
        <Field label="From"><input type="date" className="input" value={f.from} onChange={set('from')} /></Field>
        <Field label="To"><input type="date" className="input" value={f.to} onChange={set('to')} /></Field>
        <Field label="User"><input className="input" value={f.user} onChange={set('user')} /></Field>
        <Field label="Action contains"><input className="input" value={f.action} onChange={set('action')} placeholder="alert, gdpr, list…" /></Field>
      </div>
      <div className="panel flush">
        <div className="table-wrap">
          <table className="t"><thead><tr><th>#</th><th>Time</th><th>User</th><th>Computer</th><th>Action</th><th>Object</th><th>Details</th></tr></thead>
            <tbody>{data?.rows.map((r) => (
              <tr key={r.id}><td className="muted">{r.id}</td><td className="nowrap">{fmtDateTime(r.ts)}</td><td>{r.username}</td><td className="muted">{r.machine}</td><td><b style={{ fontWeight: 600 }}>{r.action}</b></td>
                <td className="small">{r.object_type} {r.object_id}</td><td className="small mono" style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.details}>{r.details}</td></tr>
            ))}</tbody></table>
        </div>
        {data && <Pager total={data.total} limit={100} offset={f.offset} onChange={(o) => setF({ ...f, offset: o })} />}
      </div>
    </>
  );
}
