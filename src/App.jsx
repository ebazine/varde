import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard, Search, Siren, Users, Network, ListChecks, Play, FileText, ShieldCheck, ScrollText, Settings as Cog,
  Database, Moon, Sun, FolderOpen, PlugZap, Inbox, GraduationCap, LogOut, UsersRound,
} from 'lucide-react';
import { Cairn, Wordmark, FellScene } from './brand.jsx';
import About from './pages/About.jsx';
import { api, AppCtx, ToastHost, onEvent, useAction, shortUser, Seg, useConfirm } from './ui.jsx';
import { UpdateBadge, UpdatePanel } from './components/Update.jsx';
import Review from './pages/Review.jsx';
import Training from './pages/Training.jsx';
import Dashboard from './pages/Dashboard.jsx';
import QuickCheck from './pages/QuickCheck.jsx';
import Alerts from './pages/Alerts.jsx';
import Populations from './pages/Populations.jsx';
import Relations from './pages/Relations.jsx';
import Lists from './pages/Lists.jsx';
import Screening from './pages/Screening.jsx';
import Reports from './pages/Reports.jsx';
import DataProtection from './pages/DataProtection.jsx';
import Audit from './pages/Audit.jsx';
import Settings from './pages/Settings.jsx';
import Team from './pages/Team.jsx';

const NAV = [
  { id: 'training', label: 'Training exercises', icon: GraduationCap, perm: 'dashboard.view', el: Training, trainingOnly: true },
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, perm: 'dashboard.view', el: Dashboard },
  { id: 'check', label: 'Check a name', icon: Search, perm: 'screening.run', el: QuickCheck },
  { id: 'review', label: 'Review queue', icon: Inbox, perm: 'alerts.view', el: Review },
  { id: 'alerts', label: 'All alerts', icon: Siren, perm: 'alerts.view', el: Alerts },
  { sep: true, label: 'Records' },
  { id: 'populations', label: 'Screened parties', icon: Users, perm: 'population.view', el: Populations },
  { id: 'relations', label: 'Relations', icon: Network, perm: 'population.view', el: Relations },
  { id: 'screening', label: 'Screening runs', icon: Play, perm: 'screening.view', el: Screening },
  { id: 'lists', label: 'Sanctions lists', icon: ListChecks, perm: 'lists.view', el: Lists },
  { sep: true, label: 'Oversight' },
  { id: 'team', label: 'Team', icon: UsersRound, perm: 'team.view', el: Team },
  { id: 'reports', label: 'Reports', icon: FileText, perm: 'reports.generate', el: Reports },
  { id: 'gdpr', label: 'Data protection', icon: ShieldCheck, perm: 'gdpr.view', el: DataProtection },
  { id: 'audit', label: 'Audit trail', icon: ScrollText, perm: 'audit.view', el: Audit },
  { id: 'settings', label: 'Settings', icon: Cog, perm: 'dashboard.view', el: Settings },
  { id: 'about', label: 'About Varde', perm: 'dashboard.view', el: About, hidden: true },
];

function parseHash() {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [page, q] = h.split('?');
  const params = Object.fromEntries(new URLSearchParams(q || ''));
  return { page: page || 'dashboard', params };
}

function applyTheme(t, branding, mode) {
  const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.mode = mode === 'training' ? 'training' : 'live';
  const a = branding?.accents?.[branding.accent];
  for (const [v, l, d] of [['--blue', 'light', 'dark'], ['--blue-hover', 'hover', 'darkHover'], ['--blue-soft', 'soft', 'darkSoft']]) {
    if (a && branding.accent !== 'tjarn') root.style.setProperty(v, dark ? a[d] : a[l]); else root.style.removeProperty(v);
  }
}

export default function App() {
  const [info, setInfo] = useState(null);
  const [route, setRoute] = useState(parseHash());
  const [counts, setCounts] = useState({});
  const [progress, setProgress] = useState(null);

  const loadInfo = useCallback(async () => {
    const i = await api('app.info');
    setInfo(i);
    applyTheme(i.theme || 'system', i.branding, i.mode);
    return i;
  }, []);
  useEffect(() => { loadInfo(); }, [loadInfo]);
  useEffect(() => { const h = () => setRoute(parseHash()); window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h); }, []);

  const go = useCallback((page, params = {}) => {
    const q = new URLSearchParams(params).toString();
    window.location.hash = `/${page}${q ? `?${q}` : ''}`;
  }, []);

  const refreshCounts = useCallback(async () => {
    if (!info?.permissions?.includes('alerts.view')) return;
    try {
      const [d, r] = await Promise.all([api('dashboard.get'), api('review.counts')]);
      setCounts({ review: r.total, high: r.high, stale: d.sources.filter((s) => s.state !== 'fresh').length,
        team: d.team ? d.team.unassigned + d.team.escalated + (d.myQueue.toSignoff || 0) : 0, teamUrgent: d.team ? d.team.escalated + (d.myQueue.toSignoff || 0) > 0 : false });
    } catch { /* ignore */ }
  }, [info]);
  useEffect(() => { refreshCounts(); const t = setInterval(refreshCounts, 60000); return () => clearInterval(t); }, [refreshCounts]);
  useEffect(() => onEvent('changed', () => refreshCounts()), [refreshCounts]);
  useEffect(() => onEvent('progress', (p) => {
    if (p.kind === 'run') setProgress(p.phase === 'done' ? null : p);
    if (p.kind === 'list') setProgress(p.phase === 'done' || p.phase === 'error' ? null : p);
  }), []);

  if (!info) return null;
  if (info.setupNeeded) return <ToastHost><Setup onDone={loadInfo} identity={info.identity} trainingAvailable={info.trainingAvailable} openError={info.openError} /></ToastHost>;
  if (!info.user || !info.user.active) return <ToastHost><AccessPending info={info} reload={loadInfo} /></ToastHost>;

  const training = info.mode === 'training';
  const allowed = NAV.filter((n) => (n.sep || info.permissions.includes(n.perm)) && (!n.trainingOnly || training));
  const shown = allowed.filter((n, i) => !n.hidden && !(n.sep && (!allowed[i + 1] || allowed[i + 1].sep || allowed[i + 1].hidden)));
  const current = allowed.find((n) => n.id === route.page) || allowed.find((n) => !n.sep);
  const Page = current.el;

  return (
    <AppCtx.Provider value={{ info, reloadInfo: loadInfo, go, route, refreshCounts }}>
      <ToastHost>
        <div className="app">
          <nav className="rail" aria-label="Main">
            <div className="brand">
              {info.branding?.logo
                ? <div className="wordmark"><div className="brand-logo"><img src={info.branding.logo} alt="" /></div><div><b>Varde</b><span>{info.orgName || 'Screening workspace'}</span></div></div>
                : <Wordmark size={32} sub={info.orgName || 'Screening workspace'} />}
            </div>
            {training && <div className="rail-mode">Training workspace</div>}
            {shown.map((n, i) => n.sep ? <div key={`s${i}`} className="nav-group">{n.label}</div> : (
              <button key={n.id} className={`nav-item ${current.id === n.id ? 'active' : ''}`} onClick={() => go(n.id)} aria-current={current.id === n.id ? 'page' : undefined}>
                <n.icon size={17} /> {n.label}
                {n.id === 'review' && counts.review > 0 && <span className={`count ${counts.high ? 'red' : ''}`}>{counts.review}</span>}
                {n.id === 'lists' && counts.stale > 0 && <span className="count">{counts.stale}</span>}
                {n.id === 'team' && counts.team > 0 && <span className={`count ${counts.teamUrgent ? 'red' : ''}`}>{counts.team}</span>}
              </button>
            ))}
            <div className="rail-foot">
              <WorkspaceSwitch info={info} reload={loadInfo} go={go} />
              {!training && <div className="db"><Database size={13} style={{ flex: 'none', marginTop: 2 }} /><span title={info.dbPath}>{info.shared ? 'Shared database' : 'Local database'}<br />{info.dbPath}</span></div>}
              <UpdateBadge />
              <button className={`about-link ${current.id === 'about' ? 'active' : ''}`} onClick={() => go('about')}><Cairn size={16} /> About Varde <span className="muted" style={{ marginLeft: 'auto' }}>{info.version}</span></button>
            </div>
          </nav>
          <div className="main">
            {training && <TrainingBar info={info} reload={loadInfo} go={go} />}
            <TopBar info={info} go={go} reloadInfo={loadInfo} />
            {progress && (
              <div className="runbanner" role="status">
                {progress.kind === 'run'
                  ? <><b>Screening run #{progress.runId}</b><span>{progress.phase === 'index' ? 'Preparing list index…' : `${progress.done} of ${progress.total} parties`}</span>
                      <div className="progress"><div style={{ width: `${progress.total ? (100 * progress.done) / progress.total : 5}%` }} /></div></>
                  : <><b>Updating {progress.sourceId}</b><span>{{ downloading: 'Downloading…', reading: 'Reading the file…', parsing: progress.total ? `Reading rows: ${progress.done} of ${progress.total}` : 'Reading rows…', parsed: `${progress.entries || ''} entries found`, applying: progress.total ? `Saving: ${progress.done} of ${progress.total} entries` : 'Comparing with the current version…' }[progress.phase] || progress.phase}</span>
                      {progress.total ? <div className="progress"><div style={{ width: `${(100 * (progress.done || 0)) / progress.total}%` }} /></div> : null}</>}
              </div>
            )}
            <main className="content" key={`${current.id}-${info.mode}-${info.user.username}`}>
              <Page params={route.params} />
            </main>
          </div>
        </div>
      </ToastHost>
    </AppCtx.Provider>
  );
}

function TrainingBar({ info, reload, go }) {
  const [run, busy] = useAction();
  const t = info.training;
  return (
    <div className="trainbar" role="status">
      <GraduationCap size={17} />
      <div className="grow"><b>Training workspace</b> – fictional parties and lists on this computer only. Nothing here reaches the live database.</div>
      <span className="small">Acting as</span>
      <Seg value={t.actingAs} onChange={(v) => run(() => api('training.actAs', { who: v })).then((r) => r && reload())}
        options={[{ id: 'me', label: 'You (screener)' }, { id: 'second', label: 'Second officer (reviewer)' }]} />
      <button className="btn sm" disabled={busy} onClick={() => go('training')}>Exercises</button>
    </div>
  );
}

function WorkspaceSwitch({ info, reload, go }) {
  const [run, busy] = useAction();
  const [confirm, el] = useConfirm();
  const training = info.mode === 'training';
  const switchTo = async (to) => {
    if (to === 'training' && !(await confirm({ title: 'Open the training workspace?', body: <><p>The training workspace is a separate database on this computer with fictional parties, a fictional sanctions list and exercises with model answers. You can screen, decide alerts, change settings and issue reports without affecting real records.</p><p className="muted">While you practise, automatic list updates and scheduled screenings on this computer wait until you return to the live workspace.</p></>, confirm: 'Open training' }))) return;
    const r = await run(() => api('mode.switch', { to }));
    if (r) { go(to === 'training' ? 'training' : 'dashboard'); reload(); }
  };
  return (
    <div className="ws">
      {training
        ? <button className="ws-btn" disabled={busy} onClick={() => switchTo('live')}><LogOut size={14} /> {info.liveConfigured ? 'Back to the live workspace' : 'Leave training'}</button>
        : <button className="ws-btn" disabled={busy} onClick={() => switchTo('training')}><GraduationCap size={14} /> Training workspace</button>}
      {el}
    </div>
  );
}

function TopBar({ info, go, reloadInfo }) {
  const [q, setQ] = useState('');
  const theme = info.theme || 'system';
  const dark = document.documentElement.dataset.theme === 'dark';
  const toggle = async () => { const t = dark ? 'light' : 'dark'; await api('app.setTheme', { theme: t }); reloadInfo(); };
  return (
    <div className="topbar">
      {info.permissions.includes('screening.run') ? (
        <form className="quick" onSubmit={(e) => { e.preventDefault(); if (q.trim()) { go('check', { name: q.trim() }); setQ(''); } }}>
          <Search size={16} className="muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Check a name against your lists and records…" aria-label="Check a name" />
          <span className="muted small">Enter</span>
        </form>
      ) : <div className="grow" />}
      <div className="grow" />
      <button className="btn ghost icon" onClick={toggle} title={`Theme: ${theme}`} aria-label="Switch light or dark theme">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
      <div className="userchip" title={`${info.user.username}\nRoles: ${info.roles.join(', ')}`}>
        <span className="avatar">{(info.user.display_name || shortUser(info.user.username)).slice(0, 2).toUpperCase()}</span>
        <span>{info.user.display_name || shortUser(info.user.username)}</span>
      </div>
    </div>
  );
}

function Setup({ onDone, identity, trainingAvailable, openError }) {
  const [mode, setMode] = useState('create');
  const [folder, setFolder] = useState('');
  const [file, setFile] = useState('');
  const [org, setOrg] = useState('');
  const [run, busy] = useAction();
  return (
    <div className="setup">
      <div className="setup-side">
        <Wordmark size={36} sub="Screening and due diligence for civil society" />
        <div>
          <h1>Know who you pay, hire and fund.</h1>
          <p>Check suppliers, staff, consultants and partners against UN, EU, UK, US and development-bank lists – offline, in any alphabet, with a record your donors and auditors can follow.</p>
          <p className="small">Signed in to Windows as {identity.username}</p>
        </div>
        <FellScene />
      </div>
      <div className="setup-main">
        {openError?.newer && (
          <div className="callout warn" style={{ marginBottom: 18 }}>
            <b>Your team's database needs a newer version of Varde.</b> A colleague has opened <span className="mono small">{openError.path}</span> with a newer version, which upgraded it. Update this copy to carry on – your settings are kept.
            <div style={{ marginTop: 10 }}><UpdatePanel compact /></div>
          </div>
        )}
        <h1 style={{ marginBottom: 6 }}>Connect a database</h1>
        <p className="muted" style={{ marginBottom: 20 }}>The team works in one shared database. Put it in a network folder that only the screening team can open.</p>
        <div className="col">
          <button className={`choice ${mode === 'create' ? 'on' : ''}`} onClick={() => setMode('create')}>
            <FolderOpen size={22} /><div><b>Create a new shared database</b><span className="muted">You become its first administrator and can invite colleagues.</span></div>
          </button>
          <button className={`choice ${mode === 'open' ? 'on' : ''}`} onClick={() => setMode('open')}>
            <PlugZap size={22} /><div><b>Connect to an existing database</b><span className="muted">A colleague has already set it up – choose the database file (varde.db, or sanctions-screener.db from earlier versions).</span></div>
          </button>
          <button className={`choice ${mode === 'training' ? 'on' : ''}`} onClick={() => setMode('training')}>
            <GraduationCap size={22} /><div><b>Practise in the training workspace first</b><span className="muted">Fictional parties and lists on this computer, with exercises and model answers. Connect the real database whenever you are ready.</span></div>
          </button>
        </div>
        <div className="col mt">
          {mode === 'training' ? <>
            <p className="muted">{trainingAvailable ? 'Your training workspace from last time is kept – you continue where you left off.' : 'A training database is created on this computer with demo data.'}</p>
            <div><button className="btn primary" disabled={busy} onClick={() => run(() => api('mode.switch', { to: 'training' })).then((r) => { if (r) { window.location.hash = '/training'; onDone(); } })}>Open the training workspace</button></div>
          </> : mode === 'create' ? <>
            <div className="field"><label>Organisation name (shown on reports)</label><input className="input" value={org} onChange={(e) => setOrg(e.target.value)} placeholder="e.g. Umurage Women's Cooperative" /></div>
            <div className="field"><label>Folder</label>
              <div className="row"><input className="input" readOnly value={folder} placeholder={'\\\\server\\share\\Varde'} /><button className="btn" onClick={async () => setFolder((await api('setup.chooseFolder')) || folder)}>Choose…</button></div>
              <div className="hint">Use a network share for team use. Avoid OneDrive or SharePoint-synced folders – syncing can corrupt the database.</div></div>
            <div><button className="btn primary" disabled={!folder || busy} onClick={() => run(() => api('setup.create', { folder, orgName: org })).then((r) => r && onDone())}>Create database</button></div>
          </> : <>
            <div className="field"><label>Database file</label>
              <div className="row"><input className="input" readOnly value={file} /><button className="btn" onClick={async () => setFile((await api('setup.chooseDb')) || file)}>Choose…</button></div></div>
            <div><button className="btn primary" disabled={!file || busy} onClick={() => run(() => api('setup.open', { file })).then((r) => r && onDone())}>Connect</button></div>
          </>}
        </div>
      </div>
    </div>
  );
}

function AccessPending({ info, reload }) {
  const [name, setName] = useState(info.identity.display);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(!!info.user?.access_requested_at);
  const [run, busy] = useAction();
  return (
    <div className="setup">
      <div className="setup-side"><Wordmark size={36} sub="Screening and due diligence for civil society" />
        <div><h1>Ask for access</h1><p>An administrator grants roles: screener, reviewer, data protection officer or auditor.</p><p className="small">{info.dbPath}</p></div><FellScene /></div>
      <div className="setup-main">
        {sent ? <>
          <h1>Request sent</h1>
          <p className="muted">An administrator will see your request under Settings → Users. Open the app again once you have been given a role.</p>
          <div className="row mt"><button className="btn" onClick={reload}>Check again</button><button className="btn ghost" onClick={() => api('setup.disconnect').then(reload)}>Use a different database</button></div>
        </> : <>
          <h1>You don't have access to this database yet</h1>
          <p className="muted">Signed in as {info.identity.username}.</p>
          <div className="col mt">
            <div className="field"><label>Your name</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label>E-mail</label><input className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div><button className="btn primary" disabled={busy} onClick={() => run(() => api('setup.requestAccess', { displayName: name, email })).then(() => setSent(true))}>Request access</button></div>
          </div>
        </>}
      </div>
    </div>
  );
}
