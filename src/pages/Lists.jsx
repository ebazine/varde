import React, { useCallback, useState } from 'react';
import { RefreshCw, Upload, Plus, Printer, Pencil, ExternalLink, Trash2 } from 'lucide-react';
import { api, useAsync, useChanged, Status, fmtDateTime, fmtAgo, useAction, useCan, Modal, Field, Tabs, Drawer, Pager, ENTITY, useConfirm } from '../ui.jsx';
import { EntryFacts } from './QuickCheck.jsx';
import { OwnEntries, CreateOwnListModal } from './OwnList.jsx';
import { ListImport } from '../components/ListProgress.jsx';

export default function Lists() {
  const can = useCan();
  const { data: sources, reload } = useAsync(() => api('lists.sources'), []);
  const [sel, setSel] = useState(null);
  const [custom, setCustom] = useState(false);
  const [run, busy] = useAction();
  useChanged(useCallback(() => reload().catch(() => {}), [reload]));
  const src = sources?.find((s) => s.id === sel) || sources?.[0];
  const updateAll = () => run(() => api('lists.update', {}), (r) => {
    const failed = r.filter((x) => x.error);
    return failed.length ? `${r.length - failed.length} lists checked, ${failed.length} failed – see the red lists` : `${r.length} lists checked`;
  }).then(reload);

  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Sanctions lists</h1><div className="sub">Each update is kept as a version with its file fingerprint, so any screening can be traced to the exact list content it used. If a download is blocked by the network, download the file in a browser and use "Import file".</div></div>
        {can('lists.manage') && <button className="btn" onClick={() => setCustom(true)}><Plus size={15} /> Create own list</button>}
        {can('lists.update') && <button className="btn primary" disabled={busy} onClick={updateAll}><RefreshCw size={15} /> {busy ? 'Updating…' : 'Update all'}</button>}
      </div>
      <div className="split" style={{ gridTemplateColumns: '360px minmax(0,1fr)' }}>
        <div className="panel" style={{ alignSelf: 'start', overflow: 'hidden' }}>
          {sources?.map((s) => {
            const state = !s.enabled ? 'off' : s.last_error && (!s.last_success_at || s.last_checked_at > s.last_success_at) ? 'error' : !s.fetched_at ? 'never' : 'ok';
            return (
              <button key={s.id} className={`list-btn ${src?.id === s.id ? 'on' : ''}`} onClick={() => setSel(s.id)} style={{ opacity: s.enabled ? 1 : 0.55 }}>
                <span><b style={{ fontWeight: 600 }}>{s.name}</b><br /><span className="small muted">{s.parser === 'custom' ? `Own list${s.issuer && s.issuer !== 'Own list' ? ` – ${s.issuer}` : ''}` : s.issuer}{s.kind === 'debarment' ? ' – debarment' : ''}</span></span>
                <span className="right small nowrap">
                  {state === 'off' ? <span className="muted">off</span> : state === 'never' ? <span className="muted">not loaded</span> : state === 'error' ? <span style={{ color: 'var(--match)' }}>failed</span> : <>{s.entry_count?.toLocaleString()}<br /><span className="muted">{fmtAgo(s.last_success_at || s.fetched_at)}</span></>}
                </span>
              </button>
            );
          })}
        </div>
        {src && <SourceDetail key={src.id} src={src} reload={reload} />}
      </div>
      {custom && <CreateOwnListModal onClose={() => setCustom(false)} onDone={(id) => { setCustom(false); reload(); setSel(id); }} />}
    </>
  );
}

function SourceDetail({ src, reload }) {
  const can = useCan();
  const isOwn = src.parser === 'custom';
  const [tab, setTab] = useState(isOwn ? 'entries' : 'versions');
  const [edit, setEdit] = useState(false);
  const [diff, setDiff] = useState(null);
  const [forceErr, setForceErr] = useState(null);
  const [progress, setProgress] = useState(null);
  const [run, busy] = useAction();
  const [confirm, confirmEl] = useConfirm();
  const { data: versions, reload: reloadV } = useAsync(() => api('lists.versions', { sourceId: src.id }), [src.id, src.current_version_id]);
  const done = (r) => (r?.unchanged ? 'No change since the last version' : r ? `New version: +${r.added} added, ${r.changed} changed, −${r.removed} removed` : null);
  const after = () => { reload(); reloadV(); };
  const doUpdate = async (force = false) => {
    try { const r = await api('lists.update', { sourceId: src.id, force }); if (r[0]?.error) throw new Error(r[0].error); after(); return r[0]; } catch (e) { if (/not applied/.test(e.message)) setForceErr(e.message); throw e; }
  };
  return (
    <div className="col">
      <section className="panel panel-body">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div className="grow" style={{ minWidth: 0 }}>
            <h2>{src.name}</h2>
            <p className="muted" style={{ marginTop: 4 }}>{src.description}</p>
            {src.license_note && <div className="callout warn small" style={{ marginBottom: 8 }}>{src.license_note}</div>}
            <dl className="kv small">
              <dt>Status</dt><dd>{!src.enabled ? 'Disabled – not used in screening' : src.last_error ? <span style={{ color: 'var(--match)' }}>Last attempt failed: {src.last_error}</span> : src.fetched_at ? `Up to date as of ${fmtDateTime(src.last_success_at || src.fetched_at)}` : 'Not loaded yet'}</dd>
              <dt>Current version</dt><dd>{src.current_version_id ? `#${src.current_version_id} – ${src.entry_count?.toLocaleString()} entries${src.published_at ? `, published ${src.published_at}` : ''}` : '—'}</dd>
              {src.file_sha256 && <><dt>File SHA-256</dt><dd className="mono small" style={{ wordBreak: 'break-all' }}>{src.file_sha256}</dd></>}
              {isOwn ? <><dt>Maintained by</dt><dd>{src.issuer || 'Your team'} – entries are added, edited and imported here</dd></>
                : <><dt>Source</dt><dd className="small" style={{ wordBreak: 'break-all' }}>{src.url || 'Manual file import'}</dd>
                  <dt>Automatic update</dt><dd>{src.auto_update && src.url ? 'Daily' : 'Off'}</dd></>}
            </dl>
          </div>
          <div className="col" style={{ gap: 6, flex: 'none' }}>
            {can('lists.update') && src.url && src.parser !== 'custom' && <button className="btn primary sm" disabled={busy} onClick={() => setProgress({ mode: 'update' })}><RefreshCw size={13} /> Update now</button>}
            {can('lists.update') && !isOwn && <button className="btn sm" disabled={busy} onClick={async () => { const f = await api('lists.chooseFile'); if (f) setProgress({ mode: 'import', file: f }); }}><Upload size={13} /> Import file</button>}
            {src.page && <button className="btn sm ghost" onClick={() => api('app.openUrl', { url: src.page })}><ExternalLink size={13} /> Publisher's page</button>}
            {can('lists.manage') && <button className="btn sm" onClick={() => setEdit(true)}><Pencil size={13} /> Settings</button>}
            {can('lists.manage') && !src.builtin && <button className="btn sm danger" onClick={async () => { if (await confirm({ title: `Delete ${src.name}?`, body: 'All versions of this list are removed. Lists with alerts cannot be deleted – disable them instead.', confirm: 'Delete list', danger: true })) run(() => api('lists.deleteSource', { id: src.id }), 'List deleted').then(reload); }}><Trash2 size={13} /> Delete</button>}
          </div>
        </div>
        {forceErr && (
          <div className="callout bad mt">{forceErr}<div className="row mt"><button className="btn sm danger" onClick={() => run(() => doUpdate(true), done).then(() => setForceErr(null))}>Import anyway</button><button className="btn sm" onClick={() => setForceErr(null)}>Keep current version</button></div></div>
        )}
      </section>
      <Tabs value={tab} onChange={setTab} tabs={isOwn ? [{ id: 'entries', label: `Entries${src.entry_count != null ? ` (${src.entry_count})` : ''}` }, { id: 'versions', label: 'Versions and changes' }] : [{ id: 'versions', label: 'Versions and changes' }, { id: 'browse', label: 'Browse entries' }]} />
      {tab === 'entries' && isOwn && <OwnEntries src={src} onChanged={after} />}
      {tab === 'versions' && (
        <div className="panel flush">
          {versions?.length ? (
            <table className="t"><thead><tr><th>Version</th><th>Received</th><th>How</th><th className="num">Entries</th><th className="num">Added</th><th className="num">Changed</th><th className="num">Removed</th><th>Status</th></tr></thead>
              <tbody>{versions.map((v) => (
                <tr key={v.id} className="click" onClick={() => setDiff(v.id)}>
                  <td>#{v.id}</td><td className="nowrap">{fmtDateTime(v.fetched_at)}</td><td className="small">{v.origin === 'download' ? 'Downloaded' : v.origin === 'manual' ? `${v.note || 'Edited in the app'} –` : v.origin === 'file' ? `File: ${v.file_name || 'pasted rows'}` : v.origin} by {v.fetched_by}</td>
                  <td className="num">{v.entry_count?.toLocaleString()}</td><td className="num" style={{ color: v.added ? 'var(--clear)' : undefined }}>{v.added}</td><td className="num" style={{ color: v.changed ? 'var(--review)' : undefined }}>{v.changed}</td><td className="num" style={{ color: v.removed ? 'var(--match)' : undefined }}>{v.removed}</td>
                  <td>{v.status === 'active' ? <span className="status s-clear">Current</span> : <span className="status s-neutral">Superseded</span>}</td>
                </tr>))}</tbody></table>
          ) : <p className="muted" style={{ padding: 16 }}>No versions yet. Update or import the list.</p>}
        </div>
      )}
      {tab === 'browse' && <Browse sourceId={src.id} />}
      {edit && <SourceModal src={src} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
      {diff && <DiffDrawer versionId={diff} onClose={() => setDiff(null)} />}
      {progress && <ListImport src={src} mode={progress.mode} file={progress.file} onClose={() => setProgress(null)} onDone={after} />}
      {confirmEl}
    </div>
  );
}

function Browse({ sourceId }) {
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(null);
  const { data } = useAsync(() => api('lists.search', { q, sourceId, limit: 50, offset }), [q, sourceId, offset]);
  return (
    <div className="col">
      <input className="input" style={{ maxWidth: 360 }} placeholder="Search names and aliases" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
      <div className="panel flush">
        <table className="t"><thead><tr><th>Name</th><th>Type</th><th>Programme</th><th>Listed</th><th>Reference</th></tr></thead>
          <tbody>{data?.rows.map((r) => (
            <React.Fragment key={r.id}>
              <tr className="click" onClick={() => setOpen(open === r.id ? null : r.id)}><td><b style={{ fontWeight: 600 }}>{r.primary_name}</b></td><td>{ENTITY[r.entity_type]}</td><td className="small">{r.programs}</td><td className="nowrap">{r.listed_on || '—'}</td><td className="mono small">{r.ext_id}</td></tr>
              {open === r.id && <tr><td colSpan={5} style={{ background: 'var(--paper)' }}><EntryFacts entryId={r.id} /></td></tr>}
            </React.Fragment>
          ))}</tbody></table>
        {data && <Pager total={data.total} limit={50} offset={offset} onChange={setOffset} />}
      </div>
    </div>
  );
}

function DiffDrawer({ versionId, onClose }) {
  const { data: d } = useAsync(() => api('lists.diff', { versionId }), [versionId]);
  const [run] = useAction();
  const [tab, setTab] = useState('added');
  if (!d) return null;
  const rows = d[tab];
  return (
    <Drawer title={`Changes in version #${versionId}`} sub={`Received ${fmtDateTime(d.version.fetched_at)}`} onClose={onClose}
      actions={<button className="btn sm" onClick={() => run(() => api('reports.listChange', { versionId }), (r) => `Report ${r.ref} saved`)}><Printer size={13} /> Change report</button>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'added', label: `Added (${d.added.length})` }, { id: 'changed', label: `Changed (${d.changed.length})` }, { id: 'removed', label: `Removed (${d.removed.length})` }]} />
      {rows.length ? (
        <div className="panel flush"><table className="t"><thead><tr><th>Name</th><th>Type</th><th>Programme</th><th>Reference</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td>{r.primary_name}</td><td>{ENTITY[r.entity_type]}</td><td className="small">{r.programs}</td><td className="mono small">{r.ext_id}</td></tr>)}</tbody></table></div>
      ) : <p className="muted">None.</p>}
      {tab !== 'removed' && rows.length > 0 && <p className="small muted mt">Added and changed entries are screened automatically against all active parties ("list change" runs) when that option is on in Settings.</p>}
    </Drawer>
  );
}

function SourceModal({ src, onClose, onSaved }) {
  const [s, setS] = useState({ ...src, headersText: src.headers ? JSON.stringify(src.headers) : '' });
  const [run, busy] = useAction();
  return (
    <Modal title={`Settings – ${src.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={() => run(() => api('lists.saveSource', { ...s, enabled: !!s.enabled, auto_update: !!s.auto_update, headers: s.headersText ? JSON.parse(s.headersText) : null }), 'Saved').then((r) => r && onSaved())}>Save</button>
    </>}>
      <div className="col">
        <label className="check"><input type="checkbox" checked={!!s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /><span><b>Use this list in screening</b></span></label>
        <label className="check"><input type="checkbox" checked={!!s.auto_update} onChange={(e) => setS({ ...s, auto_update: e.target.checked })} /><span>Download a new version automatically every day</span></label>
        {src.parser !== 'custom' && <Field label="Download address" hint="Change this if the publisher moves the file."><input className="input" value={s.url || ''} onChange={(e) => setS({ ...s, url: e.target.value })} /></Field>}
        {src.parser !== 'custom' && <Field label="Extra request headers (JSON)" hint='For feeds that need a key, e.g. {"apikey": "…"}'><input className="input mono" value={s.headersText} onChange={(e) => setS({ ...s, headersText: e.target.value })} /></Field>}
        {src.url && <a href={src.url} target="_blank" rel="noreferrer" className="small"><ExternalLink size={12} /> Open the source address in your browser</a>}
      </div>
    </Modal>
  );
}
