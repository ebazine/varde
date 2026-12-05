import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, ArrowUpCircle, ExternalLink, ShieldCheck, Database } from 'lucide-react';
import { api, onEvent, useAction, useCan, useAsync, Modal, Field, fmtDate, fmtDateTime } from '../ui.jsx';

// This computer's update state, kept live from the main process.
export function useUpdate() {
  const [s, setS] = useState(null);
  useEffect(() => {
    api('updates.state').then(setS).catch(() => {});
    return onEvent('update', setS);
  }, []);
  return s;
}

const mb = (n) => `${(n / 1048576).toFixed(n > 10485760 ? 0 : 1)} MB`;
const pct = (s) => (s.total ? Math.min(100, Math.floor((s.done / s.total) * 100)) : 0);

// In the sidebar: shown only when there is something to do.
export function UpdateBadge() {
  const s = useUpdate();
  const [open, setOpen] = useState(false);
  if (!s) return null;
  const show = (s.status === 'available' && s.notify !== false) || s.status === 'downloading' || s.status === 'ready';
  if (!show && !open) return null;
  return (
    <>
      {show && (
        <button className="update-badge" onClick={() => setOpen(true)}>
          <ArrowUpCircle size={15} />
          <span className="grow">{s.status === 'downloading' ? `Downloading update · ${pct(s)} %` : s.status === 'ready' ? `Install Varde ${s.feed.version}` : `Varde ${s.feed.version} is available`}</span>
        </button>
      )}
      {open && <UpdateModal onClose={() => setOpen(false)} />}
    </>
  );
}

export function UpdateModal({ onClose }) {
  const s = useUpdate();
  const [run, busy] = useAction();
  if (!s) return null;
  const f = s.feed;
  if (!f) {
    return (
      <Modal title="Updates" onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
        <p>{s.status === 'current' ? `Varde ${s.current} is the newest version.` : s.error || 'No update information yet.'}</p>
      </Modal>
    );
  }
  const windows = s.platform === 'win32';
  return (
    <Modal wide title={`Varde ${f.version} is available`} onClose={onClose} footer={<>
      <button className="btn ghost" onClick={() => api('updates.skip', { version: f.version }).then(onClose)} disabled={s.status === 'downloading'}>Skip this version</button>
      <span className="grow" />
      <button className="btn" onClick={onClose}>{s.status === 'downloading' ? 'Hide' : 'Later'}</button>
      {!windows && <button className="btn primary" onClick={() => api('updates.openPage', { which: 'website' })}><ExternalLink size={14} /> Open the download page</button>}
      {windows && s.status !== 'ready' && <button className="btn primary" disabled={busy || s.status === 'downloading'} onClick={() => run(() => api('updates.download'))}><Download size={14} /> {s.status === 'downloading' ? `Downloading… ${pct(s)} %` : s.status === 'error' ? 'Try again' : 'Download update'}</button>}
      {windows && s.status === 'ready' && <button className="btn primary" disabled={busy} onClick={() => run(() => api('updates.install'))}><ArrowUpCircle size={14} /> Install and restart</button>}
    </>}>
      <div className="col">
        <p className="muted" style={{ margin: 0 }}>You have {s.current}. {f.released ? `${f.version} was released on ${fmtDate(f.released)}.` : ''} The installer is {mb(f.size)}.</p>
        {f.notes.length > 0 && (
          <div>
            <h3 style={{ marginBottom: 6 }}>What is new</h3>
            <ul className="update-notes">{f.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            {f.notesUrl && <button className="btn sm ghost" onClick={() => api('app.openUrl', { url: f.notesUrl })}><ExternalLink size={13} /> Full release notes</button>}
          </div>
        )}
        {s.upgradesDatabase && (
          <div className="callout warn">
            <Database size={15} style={{ verticalAlign: -2 }} /> <b>This update upgrades the shared database.</b> When the first person opens it with {f.version}, colleagues still on {s.current} can no longer open the database until they update too. Agree a moment with your team, and make a backup first (Settings → Backup).
          </div>
        )}
        {s.status === 'downloading' && <div className="update-progress" role="progressbar" aria-valuenow={pct(s)} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${pct(s)}%` }} /><span>{mb(s.done)} of {mb(s.total)}</span></div>}
        {s.status === 'ready' && <div className="callout good"><ShieldCheck size={15} style={{ verticalAlign: -2 }} /> Downloaded and checked: the installer matches the SHA-256 fingerprint published for {f.version}. Varde will close, the installer will update it – your database and settings are kept – and you can start it again from the last page.</div>}
        {s.status === 'error' && <div className="callout bad">{s.error}</div>}
        <p className="small muted" style={{ margin: 0 }}>The installer comes from Varde's releases on GitHub and is only run when its fingerprint matches. No administrator rights are needed.</p>
      </div>
    </Modal>
  );
}

// "Updates" card for the About page and Settings: check now, and the team settings for administrators.
export function UpdatePanel({ compact = false }) {
  const s = useUpdate();
  const can = useCan();
  const [run, busy] = useAction();
  const [open, setOpen] = useState(false);
  const [feed, setFeed] = useState('');
  useEffect(() => { if (s && !feed) setFeed(s.feedUrl); }, [s?.feedUrl]); // eslint-disable-line
  if (!s) return null;
  const admin = !compact && can('settings.manage');
  const status = {
    idle: s.lastCheck ? `Last checked ${fmtDateTime(s.lastCheck)}.` : 'Not checked yet.',
    checking: 'Checking…',
    current: `Varde ${s.current} is the newest version.`,
    available: s.feed ? `Varde ${s.feed.version} is available.` : '',
    downloading: `Downloading the update · ${pct(s)} %`,
    ready: s.feed ? `Varde ${s.feed.version} is downloaded and checked, ready to install.` : '',
    error: s.error,
  }[s.status];
  return (
    <div className="col" style={{ gap: 10 }}>
      <p className={`small ${s.status === 'error' ? 'bad-text' : ''}`} style={{ margin: 0 }}>{status}</p>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn sm" disabled={busy || s.status === 'checking' || s.status === 'downloading'} onClick={() => run(() => api('updates.check'), (r) => (r.status === 'current' ? `Varde ${r.current} is up to date` : null))}><RefreshCw size={13} /> Check for updates</button>
        {(s.status === 'available' || s.status === 'ready' || s.status === 'downloading') && <button className="btn sm primary" onClick={() => setOpen(true)}><ArrowUpCircle size={13} /> {s.status === 'ready' ? 'Install' : 'See the update'}</button>}
        <button className="btn sm ghost" onClick={() => api('updates.openPage', { which: 'website' })}><ExternalLink size={13} /> Website and manual</button>
      </div>
      {admin && (
        <div className="col" style={{ gap: 8, borderTop: '1px solid var(--rule)', paddingTop: 10 }}>
          <label className="check"><input type="checkbox" checked={s.auto} onChange={(e) => run(() => api('updates.settings', { auto: e.target.checked }), e.target.checked ? 'Varde will look for updates once a day' : 'Automatic update checks are off for the whole team')} /> Look for updates automatically, once a day, on every computer</label>
          <Field label="Update feed" hint="Leave the default unless your organisation publishes Varde from its own server (https only).">
            <div className="row" style={{ gap: 6 }}>
              <input className="input" value={feed} onChange={(e) => setFeed(e.target.value)} />
              <button className="btn sm" disabled={busy || feed === s.feedUrl} onClick={() => run(() => api('updates.settings', { feed }), 'Update feed saved')}>Save</button>
              {s.feedUrl !== s.defaultFeed && <button className="btn sm ghost" onClick={() => { setFeed(s.defaultFeed); run(() => api('updates.settings', { feed: s.defaultFeed }), 'Default feed restored'); }}>Default</button>}
            </div>
          </Field>
        </div>
      )}
      {!compact && can('team.view') && <VersionsInUse current={s.current} latest={s.feed?.version} />}
      {open && <UpdateModal onClose={() => setOpen(false)} />}
    </div>
  );
}

function VersionsInUse({ current, latest }) {
  const { data } = useAsync(() => api('updates.versions'), []);
  if (!data?.length) return null;
  const newest = latest || current;
  return (
    <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 10 }}>
      <div className="small" style={{ fontWeight: 650, marginBottom: 4 }}>Versions in use (last 90 days)</div>
      <table className="t compact"><thead><tr><th>Person</th><th>Computer</th><th>Version</th><th>Last opened</th></tr></thead>
        <tbody>{data.map((r, i) => (
          <tr key={i}><td>{r.username}</td><td>{r.machine || '—'}</td><td>{r.version || 'before 1.5'}{r.version && r.version !== newest ? <span className="tag" style={{ marginLeft: 6 }}>older</span> : null}</td><td>{fmtDateTime(r.last_seen)}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}
