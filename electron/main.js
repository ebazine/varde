// Varde – Electron main process. (Called Sanctions Screener up to version 1.2.)
import { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage, Notification, net } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import zlib from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';

import { openStore, sha256, nowIso, parseJson, SCHEMA_VERSION } from './core/db.js';
import { audit, verifyAudit, queryAudit } from './core/audit.js';
import { currentIdentity, signIn, requestAccess, require_, can, permissionsOf, rolesOf, ROLES, TIERS, MANAGER_GRANTABLE, MAX_DELEGATION_DAYS, loadUser, grantRefusal } from './core/auth.js';
import * as team from './core/team.js';
import { seedSources, builtinSource } from './core/lists/registry.js';
import { TABLE_EXTENSIONS, parseDelimited } from './core/tables.js';
import { readDocument, DOCUMENT_EXTENSIONS } from './core/documents.js';
import { extractParties, candidatesToTable, looksTabular } from './core/extract.js';
import { versionDiff, searchEntries, getEntry } from './core/lists/versioning.js';
import * as pop from './core/population.js';
import * as rel from './core/relations.js';
import * as links from './core/links.js';
import * as graphx from './core/graphexport.js';
import * as updates from './core/updates.js';
import * as alerts from './core/alerts.js';
import * as gdpr from './core/gdpr.js';
import * as sched from './core/scheduler.js';
import * as reports from './core/reports.js';
import { listRuns, getRun, DEFAULT_THRESHOLD } from './core/screening.js';
import { backupDatabase, decryptBackup } from './core/backup.js';
import { loadDemo } from './core/demo.js';
import { explainPair } from './core/matching/engine.js';
import { allCountries, countryName } from './core/util.js';
import { readTabularFile } from './core/population.js';
import * as own from './core/lists/ownlist.js';
import { getProfile, resolveProfile, assessRisk, overridesOf, changedKeys, profileMeta, profileSummary, PARAM_BY_KEY, describeValue } from './core/matching/profile.js';
import * as review from './core/review.js';
import * as brand from './core/branding.js';
import { seedTraining, trainingProgress, alertFeedback, SECOND_OFFICER } from './core/training.js';

const ROOT = path.join(import.meta.dirname, '..');
const HEADLESS = process.argv.includes('--run-jobs');
const TASK_NAME = 'Varde daily jobs';
const LEGACY_TASK_NAME = 'Sanctions Screener daily jobs';
app.setAppUserModelId('org.varde.desktop');

// Up to 1.2 the app was called "Sanctions Screener" and kept its settings in that folder.
// Carry the settings (which database to open) and the training workspace over once.
function migrateLegacyUserData() {
  try {
    const cur = app.getPath('userData');
    const legacy = path.join(app.getPath('appData'), 'Sanctions Screener');
    if (path.resolve(legacy) === path.resolve(cur) || fs.existsSync(path.join(cur, 'config.json')) || !fs.existsSync(path.join(legacy, 'config.json'))) return;
    fs.mkdirSync(cur, { recursive: true });
    fs.copyFileSync(path.join(legacy, 'config.json'), path.join(cur, 'config.json'));
    const lt = path.join(legacy, 'training');
    if (fs.existsSync(lt) && !fs.existsSync(path.join(cur, 'training'))) fs.cpSync(lt, path.join(cur, 'training'), { recursive: true });
  } catch (e) { console.error('Could not carry over settings from Sanctions Screener:', e); }
}

// ---------------------------------------------------------------- config
const CONFIG_FILE = () => path.join(app.getPath('userData'), 'config.json');
let config = {};
function loadConfig() { try { config = JSON.parse(fs.readFileSync(CONFIG_FILE(), 'utf8')); } catch { config = {}; } }
function saveConfig() { fs.mkdirSync(path.dirname(CONFIG_FILE()), { recursive: true }); fs.writeFileSync(CONFIG_FILE(), JSON.stringify(config, null, 2)); }

let store = null;
let user = null;
const identity = currentIdentity();
let win = null;
let tray = null;
let worker = null;
const pending = new Map();
let seq = 0;
let quitting = false;
const imports = new Map(); // token -> parsed file

// Workspaces: the live (shared) database, or a local training database with fictional data.
let mode = 'live';
let activePath = null;
let actingAs = null; // training only: 'second' = act as the second officer (four-eyes practice)
let liveJobsWaiting = false;
const trainingFile = () => {
  const dir = path.join(app.getPath('userData'), 'training');
  const legacy = path.join(dir, 'sanctions-screener-training.db');
  return fs.existsSync(legacy) ? legacy : path.join(dir, 'varde-training.db');
};
const isTraining = () => mode === 'training';
const effIdentity = () => (isTraining() && actingAs === 'second' ? SECOND_OFFICER : identity);

// Reports, evidence and list archives live next to the database. Databases created before
// the rename keep their "SanctionsScreener-files" folder.
const filesDir = () => {
  const base = path.dirname(activePath || config.dbPath);
  if (isTraining()) return path.join(base, 'training-files');
  const legacy = path.join(base, 'SanctionsScreener-files');
  return fs.existsSync(legacy) ? legacy : path.join(base, 'Varde-files');
};
const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
const toast = (kind, text) => send('toast', { kind, text });

// ---------------------------------------------------------------- worker
function startWorker() {
  worker = new Worker(path.join(import.meta.dirname, 'workers', 'engine-worker.js'), { workerData: { dbPath: activePath } });
  worker.on('message', (m) => {
    const p = pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') { p.onProgress?.(m); return; }
    pending.delete(m.id);
    if (m.ok) p.resolve(m.result); else { const e = new Error(m.error); e.name = m.name || 'Error'; p.reject(e); }
  });
  worker.on('error', (e) => { for (const p of pending.values()) p.reject(e); pending.clear(); });
  worker.on('exit', () => { worker = null; for (const p of pending.values()) p.reject(new Error('Background worker stopped')); pending.clear(); });
}
function job(type, payload, onProgress) {
  if (!worker) startWorker();
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, type, payload });
  });
}

// ---------------------------------------------------------------- database
async function closeDatabase() {
  if (worker) { try { await worker.terminate(); } catch { /* ignore */ } worker = null; }
  store?.close();
  store = null; user = null; activePath = null;
}
async function openDatabase(file, { training = false } = {}) {
  await closeDatabase();
  if (training) fs.mkdirSync(path.dirname(file), { recursive: true });
  store = openStore(file);
  activePath = file;
  mode = training ? 'training' : 'live';
  actingAs = null;
  if (training) {
    if (!store.getMeta('training')) seedTraining(store, identity);
  } else {
    seedSources(store);
    config.dbPath = file;
    saveConfig();
  }
  identity.version = APP_VERSION;
  const row = signIn(store, identity);
  user = row ? loadUser(store, row.username) : null;
  if (!training) {
    if (config.lastVersion && config.lastVersion !== APP_VERSION) {
      try { audit(store, uname(), 'app.updated', null, null, { from: config.lastVersion, to: APP_VERSION, machine: identity.machine }); } catch { /* ignore */ }
    }
    if (config.lastVersion !== APP_VERSION) { config.lastVersion = APP_VERSION; saveConfig(); }
    // the team's update settings, kept on this computer too for when no database can be opened
    config.updateFeed = store.getSetting('updates.feed', updates.DEFAULT_FEED);
    config.updatesAuto = store.getSetting('updates.auto', true);
    saveConfig();
  }
  startWorker();
}
// The signed-in person with effective roles (permanent roles plus delegations in force).
function refreshUser() {
  if (!store) return null;
  user = loadUser(store, effIdentity().username);
  return user;
}
const uname = () => user?.username || identity.username;

// ---------------------------------------------------------------- updates
// One update at a time per computer. State is kept in memory and sent to the window as it changes.
const UPDATE_FILE = () => path.join(app.getPath('userData'), 'update.json');
const updState = { status: 'idle', feed: null, error: null, done: 0, total: 0, file: null, checkedAt: null, upgradesDatabase: false };
let updMeta = {};
try { updMeta = JSON.parse(fs.readFileSync(UPDATE_FILE(), 'utf8')); } catch { updMeta = {}; }
const saveUpdMeta = () => { try { fs.writeFileSync(UPDATE_FILE(), JSON.stringify(updMeta, null, 2)); } catch { /* ignore */ } };
const feedUrl = () => (store ? store.getSetting('updates.feed', updates.DEFAULT_FEED) : config.updateFeed) || updates.DEFAULT_FEED;
const autoUpdates = () => (store ? store.getSetting('updates.auto', true) : config.updatesAuto !== false);
const dbSchema = () => (store ? SCHEMA_VERSION : null);
function updPublic() {
  return {
    ...updState, file: updState.file ? path.basename(updState.file) : null, current: APP_VERSION, platform: process.platform,
    auto: autoUpdates(), feedUrl: feedUrl(), defaultFeed: updates.DEFAULT_FEED, website: updates.WEBSITE, releasesPage: updates.RELEASES_PAGE,
    lastCheck: updMeta.lastCheck || null, skipped: updMeta.skipped || null,
  };
}
const updSend = () => send('update', updPublic());
const updSet = (patch) => { Object.assign(updState, patch); updSend(); };

async function checkForUpdates({ manual = false } = {}) {
  if (['checking', 'downloading'].includes(updState.status)) return updPublic();
  updSet({ status: 'checking', error: null });
  try {
    const url = feedUrl();
    if (!updates.validFeedUrl(url)) throw new Error('The update feed address must start with https://');
    let res;
    try {
      res = await net.fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { headers: { 'User-Agent': `Varde/${APP_VERSION}`, 'Cache-Control': 'no-cache' }, redirect: 'follow' });
    } catch (e) { throw new Error(`Could not reach the update feed (${String(e.message || e).replace(/^net::/, '')}). Check the internet connection or proxy.`); }
    if (!res.ok) throw new Error(`The update feed answered ${res.status} – try again later`);
    const feed = updates.parseFeed(await res.text(), url);
    const a = updates.assess(feed, { current: APP_VERSION, schema: dbSchema(), skipped: updMeta.skipped, manual });
    updMeta.lastCheck = nowIso();
    saveUpdMeta();
    // a file already downloaded and verified for this version can be installed straight away
    const ready = updState.file && updState.feed?.version === feed.version && fs.existsSync(updState.file);
    updSet({ status: a.newer ? (ready ? 'ready' : 'available') : 'current', feed: a.newer ? feed : null, checkedAt: updMeta.lastCheck, upgradesDatabase: a.upgradesDatabase, notify: a.notify });
  } catch (e) {
    updSet({ status: 'error', error: e.message });
    if (manual) throw e;
  }
  return updPublic();
}

const sha256File = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

async function downloadUpdate() {
  const feed = updState.feed;
  if (!feed) throw new Error('Check for updates first');
  if (updState.status === 'downloading') return updPublic();
  const dir = path.join(app.getPath('temp'), 'varde-update');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f !== feed.fileName) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* in use */ } }
  const file = path.join(dir, feed.fileName);
  const part = `${file}.part`;
  updSet({ status: 'downloading', done: 0, total: feed.size, error: null, file: null });
  try {
    let res;
    try { res = await net.fetch(feed.url, { headers: { 'User-Agent': `Varde/${APP_VERSION}` }, redirect: 'follow' }); } catch (e) { throw new Error(`The download failed (${String(e.message || e).replace(/^net::/, '')})`); }
    if (!res.ok) throw new Error(`The download failed – the server answered ${res.status}`);
    if (res.url && !updates.hostAllowed(res.url, feedUrl())) throw new Error('The download was redirected to an unexpected server – it was stopped');
    const out = fs.createWriteStream(part);
    const hash = crypto.createHash('sha256');
    const reader = res.body.getReader();
    let done = 0;
    let last = 0;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      done += value.length;
      if (done > feed.size) throw new Error('The download is larger than the update feed says – it was stopped');
      hash.update(value);
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      if (Date.now() - last > 250) { last = Date.now(); updSet({ done }); }
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    const digest = hash.digest('hex');
    if (done !== feed.size || digest !== feed.sha256) {
      try { fs.unlinkSync(part); } catch { /* ignore */ }
      throw new Error('The downloaded installer does not match the fingerprint published for this version. It was deleted and not installed.');
    }
    fs.renameSync(part, file);
    updSet({ status: 'ready', done, file });
  } catch (e) {
    try { fs.unlinkSync(part); } catch { /* ignore */ }
    updSet({ status: 'error', error: e.message });
    throw e;
  }
  return updPublic();
}

async function installUpdate() {
  const feed = updState.feed;
  if (updState.status !== 'ready' || !updState.file || !feed) throw new Error('Download the update first');
  if (process.platform !== 'win32') throw new Error('Updates install on Windows. On this computer, download the installer from the website.');
  // check the file again just before it runs
  if ((await sha256File(updState.file)) !== feed.sha256) { updSet({ status: 'error', error: 'The installer changed after it was downloaded – it was not run.' }); throw new Error(updState.error); }
  if (store) { try { audit(store, uname(), 'app.update_installing', null, null, { from: APP_VERSION, to: feed.version, sha256: feed.sha256, machine: identity.machine }); } catch { /* ignore */ } }
  // the installer closes Varde, installs over it and offers to start the new version
  const child = spawn(updState.file, ['/update'], { detached: true, stdio: 'ignore' });
  try {
    await new Promise((resolve, reject) => { child.once('error', reject); child.once('spawn', resolve); });
  } catch (e) {
    // e.g. blocked by antivirus or by a policy: stay open and say so
    updSet({ status: 'error', error: `The installer could not be started (${e.code || e.message}). Run it yourself from ${updState.file}, or download it from the website.` });
    throw new Error(updState.error);
  }
  child.unref();
  setTimeout(() => { quitting = true; app.quit(); }, 400);
  return true;
}

function startUpdateChecks() {
  const due = () => !updMeta.lastCheck || Date.now() - Date.parse(updMeta.lastCheck) > updates.CHECK_EVERY_HOURS * 3600e3;
  const tick = () => { if (autoUpdates() && due()) checkForUpdates().catch(() => {}); };
  setTimeout(tick, 20000);
  setInterval(tick, 3 * 3600e3);
}


// ---------------------------------------------------------------- lists
let openError = null;
const APP_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || app.getVersion(); }
  catch { return app.getVersion(); }
})();
const UA = () => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome || '130.0.0.0'} Safari/537.36 Varde/${APP_VERSION}`;

// Download a list. When the file has moved (404/410) or the server sends a web page instead of
// the file, look for the current link on the publisher's page and follow it.
async function downloadSource(src) {
  if (!src.url) throw new Error('No download URL configured for this list');
  const headers = { 'User-Agent': UA(), Accept: '*/*', 'Accept-Language': 'en', ...parseJson(src.headers, {}) };
  const meta = builtinSource(src.id);
  const get = async (url) => {
    let res;
    try { res = await net.fetch(url, { headers, redirect: 'follow' }); } catch (e) {
      const host = (() => { try { return new URL(url).host; } catch { return url; } })();
      const code = String(e?.message || e).match(/net::[A-Z_]+/)?.[0] || String(e?.message || e);
      const hint = /NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE/.test(code) ? 'The computer seems to be offline.'
        : /PROXY|TUNNEL/.test(code) ? 'A proxy or firewall on this network blocked the connection.'
          : /TIMED_OUT|CONNECTION_(RESET|CLOSED|REFUSED)/.test(code) ? 'The connection was interrupted.' : 'The website could not be reached.';
      const page = builtinSource(src.id)?.page;
      throw new Error(`Could not reach ${host}. ${hint} (${code}) ${page ? `Download the file in your browser from ${page} and use Import file.` : 'Download the file in your browser and use Import file.'}`);
    }
    const type = String(res.headers.get('content-type') || '');
    return { res, html: /text\/html/i.test(type) };
  };
  let { res, html } = await get(src.url);
  if ((!res.ok && [403, 404, 410].includes(res.status)) || (res.ok && html && meta?.linkPattern)) {
    if (meta?.page && meta?.linkPattern) {
      try {
        const page = await net.fetch(meta.page, { headers: { ...headers, Accept: 'text/html' }, redirect: 'follow' });
        if (page.ok) {
          const body = await page.text();
          const links = [...body.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]).filter((h) => meta.linkPattern.test(h.split('#')[0]));
          const found = links.length ? new URL(links[0], meta.page).toString() : null;
          if (found && found !== src.url) {
            const r2 = await get(found);
            if (r2.res.ok && !r2.html) {
              store.update('list_sources', src.id, { url: found }, 'id');
              audit(store, 'system', 'list.url_updated', 'list_source', src.id, { from: src.url, to: found, reason: 'Link found on the publisher page' });
              src.url = found;
              ({ res, html } = r2);
            }
          }
        }
      } catch { /* fall through to the error below */ }
    }
  }
  const host = new URL(src.url).host;
  const where = meta?.page ? ` Download the file in your browser from ${meta.page} and use Import file.` : ' Download the file in your browser and use Import file.';
  if (!res.ok) {
    if (res.status === 403 || res.status === 429) throw new Error(`The ${host} website refused the automatic download (HTTP ${res.status}).${where}`);
    if (res.status === 404 || res.status === 410) throw new Error(`The file is no longer at its address on ${host} (HTTP ${res.status}).${where} An administrator can set the new address under the list's Settings.`);
    throw new Error(`Download failed: HTTP ${res.status} ${res.statusText || ''} from ${host}.${where}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (html && /^\s*<(!doctype html|html)/i.test(buf.subarray(0, 300).toString('utf8'))) {
    throw new Error(`${host} sent a web page instead of the list file (perhaps a cookie or security check).${where}`);
  }
  return buf;
}

async function applyBuffer(src, buf, { origin, fileName, force = false, by, mapping = null }) {
  const sha = sha256(buf);
  const cv = src.current_version_id ? store.get('SELECT file_sha256 FROM list_versions WHERE id = ?', src.current_version_id) : null;
  if (cv?.file_sha256 === sha && !force) {
    store.update('list_sources', src.id, { last_checked_at: nowIso(), last_success_at: nowIso(), last_error: null }, 'id');
    return { unchanged: true };
  }
  const ext = path.extname(fileName || '') || ({ un: '.xml', eu: '.xml', uk: '.xml', ofac: '.xml', canada: '.xml', dfat: '.xlsx', worldbank: '.json', opensanctions: '.csv' }[src.parser] || '.dat');
  const dir = path.join(filesDir(), 'lists', src.id);
  fs.mkdirSync(dir, { recursive: true });
  const archive = path.join(dir, `${nowIso().slice(0, 10)}_${sha.slice(0, 12)}${ext}.gz`);
  if (!fs.existsSync(archive)) fs.writeFileSync(archive, zlib.gzipSync(buf));
  const archiveRel = path.relative(path.dirname(activePath), archive);
  send('progress', { kind: 'list', sourceId: src.id, phase: 'reading', size: buf.length, fileName });
  let result;
  try {
    result = await job('applyList', {
      sourceId: src.id, parser: src.parser, data: buf, mapping: mapping || parseJson(src.mapping, null), fileName,
      meta: { user: by, origin, fileName, sha, size: buf.length, archivePath: archiveRel, force },
    }, (p) => send('progress', { kind: 'list', sourceId: src.id, ...p }));
  } catch (e) {
    send('progress', { kind: 'list', sourceId: src.id, phase: 'error', error: e.message });
    throw e;
  }
  // a file whose newest entry is old may be an outdated copy
  const ageDays = result.publishedAt ? Math.floor((Date.now() - new Date(result.publishedAt).getTime()) / 86400000) : null;
  if (ageDays != null && ageDays > 120) result.staleWarning = `The newest entry in this file is dated ${result.publishedAt} (${Math.round(ageDays / 30)} months ago). Check that it is the current version of the list.`;
  result.screening = deltaScreenAfter(src, result);
  send('progress', { kind: 'list', sourceId: src.id, phase: 'done', result });
  return result;
}

// Screen every active party against the entries a list version added or changed.
function deltaScreenAfter(src, result) {
  if (!result || result.unchanged || result.noChange || !((result.added || 0) + (result.changed || 0))) return false;
  if (!store.getSetting('lists.deltaScreen', true)) return false;
  const hasSubjects = store.get("SELECT COUNT(*) c FROM subjects WHERE status = 'active'").c;
  if (!hasSubjects) return false;
  job('screen', { kind: 'delta', delta: true, sources: [src.id], user: 'system', label: `List change: ${src.name}` },
    (p) => send('progress', { kind: 'run', ...p }))
    .then((r) => { if (r.alertsCreated) notify('New possible matches', `${r.alertsCreated} new alert(s) after the ${src.name} change.`); send('changed', { what: 'alerts' }); })
    .catch(() => { /* recorded on the run */ });
  return true;
}

async function updateList(sourceId, { force = false, by = uname() } = {}) {
  const src = store.get('SELECT * FROM list_sources WHERE id = ?', sourceId);
  if (!src) throw new Error('Unknown list');
  send('progress', { kind: 'list', sourceId, phase: 'downloading' });
  let buf;
  try { buf = await downloadSource(src); } catch (e) {
    store.update('list_sources', sourceId, { last_checked_at: nowIso(), last_error: e.message }, 'id');
    audit(store, by, 'list.update_failed', 'list_source', sourceId, { error: e.message.slice(0, 200) });
    send('progress', { kind: 'list', sourceId, phase: 'error', error: e.message });
    throw e;
  }
  try {
    const fileName = decodeURIComponent(new URL(src.url).pathname.split('/').pop() || `${sourceId}`);
    return await applyBuffer(src, buf, { origin: 'download', fileName, force, by });
  } catch (e) {
    store.update('list_sources', sourceId, { last_checked_at: nowIso(), last_error: e.message }, 'id');
    send('progress', { kind: 'list', sourceId, phase: 'error', error: e.message });
    throw e;
  }
}

// ---------------------------------------------------------------- scheduler
let jobsBusy = false;
async function runDueJobs() {
  if (isTraining()) { liveJobsWaiting = true; return { skipped: 'training' }; }
  if (!store || jobsBusy || !store.getSetting('scheduler.enabled', true)) return { skipped: true };
  jobsBusy = true;
  const out = { lists: [], runs: [] };
  try {
    if (store.getSetting('lists.autoUpdate', true)) {
      for (const s of sched.listsDueForUpdate(store, store.getSetting('lists.updateIntervalHours', 24))) {
        if (!sched.acquireLock(store, `list:${s.id}`, 30)) continue;
        try { out.lists.push({ id: s.id, ...(await updateList(s.id, { by: 'scheduler' })) }); } catch (e) { out.lists.push({ id: s.id, error: e.message }); } finally { sched.releaseLock(store, `list:${s.id}`); }
      }
    }
    for (const s of sched.dueSchedules(store)) {
      if (!sched.acquireLock(store, `schedule:${s.id}`, 240)) continue;
      try {
        const r = await job('screen', { kind: 'scheduled', scheduleId: s.id, groupIds: s.group_ids, sources: s.lists, threshold: s.threshold, user: 'scheduler', label: s.name },
          (p) => send('progress', { kind: 'run', ...p }));
        sched.markScheduleRun(store, s.id, r.runId);
        out.runs.push(r);
        if (r.alertsCreated) notify('Scheduled screening', `${s.name}: ${r.alertsCreated} new possible match(es) to review.`);
      } catch (e) {
        store.update('schedules', s.id, { next_run_at: new Date(Date.now() + 3600000).toISOString() });
        audit(store, 'scheduler', 'schedule.failed', 'schedule', s.id, { error: e.message.slice(0, 200) });
      } finally { sched.releaseLock(store, `schedule:${s.id}`); }
    }
  } finally { jobsBusy = false; }
  send('changed', { what: 'all' });
  return out;
}

function schtasks(args) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') { reject(new Error('Windows Task Scheduler is only available on Windows')); return; }
    execFile('schtasks', args, { windowsHide: true }, (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout)));
  });
}

function notify(title, body) {
  try { if (Notification.isSupported()) new Notification({ title, body }).show(); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- reports
// Reserve the next reference inside a write transaction so two workstations never get the same number.
function reserveReport(type, objectId, title) {
  return store.tx(() => {
    const y = new Date().getFullYear();
    const pre = isTraining() ? 'TR' : 'VRD';
    const last = store.get("SELECT ref FROM reports WHERE ref LIKE ? ORDER BY ref DESC LIMIT 1", `${pre}-${y}-%`);
    const n = last ? Number(last.ref.split('-')[2]) + 1 : 1;
    const ref = `${pre}-${y}-${String(n).padStart(5, '0')}`;
    const id = store.insert('reports', { ref, type, object_id: objectId == null ? null : String(objectId), title, generated_by: uname(), generated_at: nowIso() });
    return { id, ref };
  });
}

function reportCtx(ref, draftBranding = null) {
  const b = { ...brand.getBranding(store), ...(draftBranding || {}) };
  b.accentHex = brand.accentHex(b.reportAccent);
  return { ref, org: b.orgName, user: user?.display_name || uname(), branding: b, training: isTraining() };
}

async function htmlToPdf(html, { ref, title, branding }) {
  const tmp = path.join(os.tmpdir(), `ss-report-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html);
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
  try {
    await w.loadFile(tmp);
    return await w.webContents.printToPDF({
      printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<div></div>',
      footerTemplate: reports.pdfFooterTemplate({ ref, title, branding, training: isTraining() }),
    });
  } finally {
    w.destroy();
    fs.rm(tmp, () => {});
  }
}

async function renderPdf(builder, args, { type, objectId, title }) {
  const { id: reportId, ref } = reserveReport(type, objectId, title);
  const ctx = reportCtx(ref);
  const html = builder({ ...args, ctx });
  try {
    const pdf = await htmlToPdf(html, { ref, title, branding: ctx.branding });
    const dir = path.join(filesDir(), 'reports', String(new Date().getFullYear()));
    fs.mkdirSync(dir, { recursive: true });
    const safe = title.replace(/[^\p{L}\p{N} ._-]+/gu, '').slice(0, 60).trim();
    const file = path.join(dir, `${ref} ${safe}.pdf`);
    fs.writeFileSync(file, pdf);
    const hash = sha256(pdf);
    store.tx(() => {
      store.update('reports', reportId, { sha256: hash, file_name: path.relative(filesDir(), file) });
      audit(store, uname(), 'report.generated', 'report', ref, { type, objectId, sha256: hash });
    });
    shell.openPath(file);
    return { ref, file, sha256: hash };
  } catch (e) {
    store.run('DELETE FROM reports WHERE id = ? AND sha256 IS NULL', reportId);
    throw e;
  }
}

async function saveExcel(defaultName, sheets) {
  if (isTraining()) defaultName = `TRAINING ${defaultName}`;
  const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }] });
  if (r.canceled || !r.filePath) return null;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Varde';
  for (const { name, columns, rows } of sheets) {
    const ws = wb.addWorksheet(name.slice(0, 31));
    ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 18 }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF5' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
    for (const row of rows) ws.addRow(row);
  }
  await wb.xlsx.writeFile(r.filePath);
  audit(store, uname(), 'export.excel', null, null, { file: path.basename(r.filePath), sheets: sheets.map((s) => s.name) });
  return r.filePath;
}

// ---------------------------------------------------------------- API
const api = {};
const guard = (perm, fn) => async (args) => { refreshUser(); require_(user, perm); return fn(args || {}); };
// Unguarded: they act on this computer's copy of Varde, also when no database can be opened.
api['updates.state'] = () => updPublic();
api['updates.check'] = () => checkForUpdates({ manual: true });
api['updates.download'] = () => downloadUpdate();
api['updates.install'] = () => installUpdate();
api['updates.skip'] = ({ version }) => { updMeta.skipped = version || null; saveUpdMeta(); updSet({ notify: false }); return updPublic(); };
api['updates.openPage'] = ({ which = 'website' } = {}) => { shell.openExternal(which === 'releases' ? updates.RELEASES_PAGE : updates.WEBSITE); return true; };
// Team-wide update settings (in the shared database) and the versions colleagues run.
api['updates.settings'] = guard('settings.manage', ({ auto, feed }) => {
  if (feed != null && feed !== '' && !updates.validFeedUrl(feed)) throw new Error('The update feed address must start with https://');
  if (auto != null) store.setSetting('updates.auto', !!auto);
  if (feed != null) store.setSetting('updates.feed', feed || updates.DEFAULT_FEED);
  config.updateFeed = store.getSetting('updates.feed', updates.DEFAULT_FEED);
  config.updatesAuto = store.getSetting('updates.auto', true);
  saveConfig();
  audit(store, uname(), 'settings.updated', null, null, { updates: { auto: config.updatesAuto, feed: config.updateFeed } });
  return updPublic();
});
api['updates.versions'] = guard('team.view', () => store.all(`
  SELECT username, json_extract(details, '$.machine') AS machine, json_extract(details, '$.version') AS version, MAX(ts) AS last_seen
  FROM audit_log WHERE action = 'session.start' AND ts >= ? GROUP BY username, machine ORDER BY last_seen DESC`, new Date(Date.now() - 90 * 864e5).toISOString()));
const needDb = () => { if (!store) throw new Error('No database is open'); };

api['app.licence'] = () => fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
api['app.openUrl'] = ({ url }) => { if (/^https:\/\//.test(String(url))) shell.openExternal(String(url)); return true; };

api['app.info'] = () => {
  if (!store) return { setupNeeded: true, identity, version: APP_VERSION, platform: process.platform, trainingAvailable: fs.existsSync(trainingFile()), openError };
  refreshUser();
  const prof = getProfile(store);
  return {
    setupNeeded: false, version: APP_VERSION, platform: process.platform, identity: effIdentity(), dbPath: activePath, filesDir: filesDir(),
    shared: !isTraining() && (/^\\\\/.test(activePath) || !activePath.toLowerCase().startsWith(os.homedir().toLowerCase())),
    schema: SCHEMA_VERSION, dbId: store.getMeta('db_id'), user, roles: rolesOf(user), permissions: permissionsOf(user), allRoles: ROLES, tiers: TIERS,
    managerGrantable: MANAGER_GRANTABLE, maxDelegationDays: MAX_DELEGATION_DAYS, signoffRequired: alerts.signoffRequired(store),
    orgName: store.getSetting('org.name', ''), threshold: prof.threshold, matchingCustom: prof.custom, matchingChanged: changedKeys(prof).length,
    fourEyes: store.getSetting('alerts.fourEyes', true), theme: config.theme || 'system', countries: allCountries(),
    mode, liveConfigured: !!(config.dbPath && fs.existsSync(config.dbPath)), liveJobsWaiting,
    training: isTraining() ? { actingAs: actingAs || 'me', second: SECOND_OFFICER, me: identity } : null,
    branding: brand.appBranding(brand.getBranding(store)),
  };
};
api['app.setTheme'] = ({ theme }) => { config.theme = theme; saveConfig(); return true; };
api['setup.chooseFolder'] = async () => (await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: 'Choose a shared folder for the database' })).filePaths[0] || null;
api['setup.chooseDb'] = async () => (await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Varde database', extensions: ['db', 'sqlite'] }] })).filePaths[0] || null;
api['setup.create'] = async ({ folder, orgName }) => {
  if (!folder) throw new Error('Choose a folder');
  const file = path.join(folder, 'varde.db');
  if (fs.existsSync(file)) throw new Error('A database already exists in that folder – use "Connect to existing" instead.');
  fs.accessSync(folder, fs.constants.W_OK);
  await openDatabase(file);
  if (orgName) store.setSetting('org.name', orgName);
  audit(store, uname(), 'database.created', null, null, { location: /^\\\\/.test(file) ? 'network share' : 'local/drive' });
  return api['app.info']();
};
api['setup.open'] = async ({ file }) => {
  if (!file || !fs.existsSync(file)) throw new Error('Database file not found');
  await openDatabase(file);
  return api['app.info']();
};
api['setup.requestAccess'] = ({ displayName, email }) => { needDb(); requestAccess(store, identity, { displayName, email }); return true; };
api['setup.disconnect'] = async () => {
  await closeDatabase(); mode = 'live'; delete config.dbPath; saveConfig(); return true;
};

// Workspaces
api['mode.switch'] = async ({ to }) => {
  if (to === 'training') {
    await openDatabase(trainingFile(), { training: true });
    config.trainingStarted = true; saveConfig();
  } else {
    if (config.dbPath && fs.existsSync(config.dbPath)) {
      await openDatabase(config.dbPath);
      if (liveJobsWaiting) { liveJobsWaiting = false; setTimeout(() => runDueJobs().catch(() => {}), 3000); }
    } else { await closeDatabase(); mode = 'live'; }
  }
  return api['app.info']();
};
api['training.reset'] = async () => {
  if (!isTraining()) throw new Error('Reset is only available in the training workspace');
  const file = trainingFile();
  const files = filesDir();
  await closeDatabase();
  for (const f of [file, `${file}-journal`]) fs.rmSync(f, { force: true });
  fs.rmSync(files, { recursive: true, force: true });
  await openDatabase(file, { training: true });
  return api['app.info']();
};
api['training.actAs'] = ({ who }) => {
  if (!isTraining()) throw new Error('Only available in the training workspace');
  actingAs = who === 'second' ? 'second' : null;
  const u = refreshUser();
  if (u) audit(store, u.username, 'training.acting_as', null, null, { who: actingAs || 'me' });
  return api['app.info']();
};
api['training.progress'] = guard('dashboard.view', () => {
  if (!isTraining()) throw new Error('Only available in the training workspace');
  return trainingProgress(store, uname());
});

// Dashboard
api['dashboard.get'] = guard('dashboard.view', () => {
  const staleDays = store.getSetting('lists.staleDays', 7);
  const sources = store.all(`SELECT s.id, s.name, s.issuer, s.kind, s.parser, s.enabled, s.last_success_at, s.last_checked_at, s.last_error, v.entry_count, v.fetched_at, v.added, v.changed, v.removed
    FROM list_sources s LEFT JOIN list_versions v ON v.id = s.current_version_id WHERE s.enabled = 1 ORDER BY s.name`).map((s) => ({
    ...s, state: s.parser === 'custom' ? (s.fetched_at ? 'fresh' : 'never') : s.last_error && (!s.last_success_at || s.last_checked_at > s.last_success_at) ? 'error' : !s.fetched_at ? 'never' : (Date.now() - new Date(s.last_success_at || s.fetched_at)) / 86400000 > staleDays ? 'stale' : 'fresh',
  }));
  const months = store.all(`SELECT substr(started_at, 1, 7) m, COUNT(*) runs, SUM(subjects_screened) screened, SUM(alerts_created) alerts FROM runs
    WHERE started_at >= date('now', '-6 months') GROUP BY m ORDER BY m`);
  const me = uname();
  return {
    totals: store.get(`SELECT COUNT(*) subjects, SUM(CASE WHEN last_result IN ('potential','match') THEN 1 ELSE 0 END) flagged,
      SUM(CASE WHEN last_result = 'match' THEN 1 ELSE 0 END) confirmed, SUM(CASE WHEN last_screened_at IS NULL THEN 1 ELSE 0 END) never
      FROM subjects WHERE status = 'active'`),
    alerts: alerts.alertStats(store),
    myQueue: {
      assigned: store.get("SELECT COUNT(*) c FROM alerts WHERE lower(assigned_to) = lower(?) AND status != 'closed'", me).c,
      toApprove: can(user, 'alerts.approve') ? store.get("SELECT COUNT(*) c FROM alerts WHERE status = 'pending_approval' AND (proposed_by IS NULL OR proposed_by != ?)", me).c : 0,
      toSignoff: can(user, 'alerts.signoff') ? store.get("SELECT COUNT(*) c FROM alerts WHERE status = 'pending_signoff' AND lower(COALESCE(proposed_by,'')) != lower(?) AND lower(COALESCE(reviewed_by,'')) != lower(?)", me, me).c : 0,
      overdue: store.get("SELECT COUNT(*) c FROM alerts WHERE lower(assigned_to) = lower(?) AND status != 'closed' AND due_at IS NOT NULL AND due_at < ?", me, nowIso()).c,
    },
    team: can(user, 'work.allocate') ? {
      unassigned: store.get("SELECT COUNT(*) c FROM alerts WHERE status NOT IN ('closed','pending_signoff') AND assigned_to IS NULL").c,
      escalated: store.get("SELECT COUNT(*) c FROM alerts WHERE status != 'closed' AND escalated_at IS NOT NULL").c,
      overdue: store.get("SELECT COUNT(*) c FROM alerts WHERE status != 'closed' AND assigned_to IS NOT NULL AND due_at IS NOT NULL AND due_at < ?", nowIso()).c,
    } : null,
    highPriority: store.get("SELECT COUNT(*) c FROM alerts WHERE status != 'closed' AND priority = 'high'").c,
    sources,
    groups: can(user, 'population.view') ? pop.listGroups(store) : [],
    runs: listRuns(store, { limit: 6 }).rows,
    schedules: sched.listSchedules(store).filter((s) => s.active).slice(0, 5),
    listChanges: store.all('SELECT v.*, s.name FROM list_versions v JOIN list_sources s ON s.id = v.source_id ORDER BY v.id DESC LIMIT 6'),
    months,
    retentionDue: can(user, 'gdpr.view') ? gdpr.retentionOverview(store).due.length : null,
    matching: profileSummary(getProfile(store)),
    review: can(user, 'alerts.view') ? review.reviewCounts(store) : null,
    quality: can(user, 'population.view') ? pop.dataQualityOverview(store) : [],
  };
});

// Lists
api['lists.sources'] = guard('lists.view', () => store.all(`SELECT s.*, v.entry_count, v.fetched_at, v.published_at, v.added, v.changed, v.removed, v.file_sha256,
    (SELECT COUNT(*) FROM list_versions x WHERE x.source_id = s.id) AS version_count FROM list_sources s LEFT JOIN list_versions v ON v.id = s.current_version_id
    ORDER BY s.enabled DESC, s.builtin DESC, s.name`).map((s) => ({ ...s, headers: parseJson(s.headers, null), mapping: parseJson(s.mapping, null), page: builtinSource(s.id)?.page || null })));
api['lists.saveSource'] = guard('lists.manage', (s) => {
  const row = { name: s.name, url: s.url || null, enabled: s.enabled ? 1 : 0, auto_update: s.auto_update ? 1 : 0, headers: s.headers ? JSON.stringify(s.headers) : null, description: s.description || null, mapping: s.mapping ? JSON.stringify(s.mapping) : null };
  if (s.isNew) {
    const id = 'custom_' + String(s.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30) + '_' + Date.now().toString(36).slice(-4);
    store.insert('list_sources', { id, ...row, issuer: s.issuer || 'Internal', kind: s.kind || 'sanctions', region: s.region || 'Custom', parser: s.parser || 'custom', builtin: 0, created_at: nowIso() });
    audit(store, uname(), 'list.source_created', 'list_source', id, { parser: s.parser || 'custom' });
    return id;
  }
  store.update('list_sources', s.id, row, 'id');
  audit(store, uname(), 'list.source_updated', 'list_source', s.id, { enabled: row.enabled, url: !!row.url });
  job('invalidate').catch(() => {});
  return s.id;
});
api['lists.update'] = guard('lists.update', async ({ sourceId, force }) => {
  const ids = sourceId ? [sourceId] : store.all("SELECT id FROM list_sources WHERE enabled = 1 AND url IS NOT NULL AND parser != 'custom'").map((r) => r.id);
  const results = [];
  for (const id of ids) {
    try { results.push({ id, ...(await updateList(id, { force })) }); } catch (e) { results.push({ id, error: e.message }); }
  }
  return results;
});
api['lists.chooseFile'] = guard('lists.update', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'List files (Excel, CSV, XML, JSON)', extensions: [...new Set([...TABLE_EXTENSIONS, 'xml', 'json'])] }, { name: 'All files', extensions: ['*'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const st = fs.statSync(r.filePaths[0]);
  return { filePath: r.filePaths[0], fileName: path.basename(r.filePaths[0]), size: st.size };
});
api['lists.importFile'] = guard('lists.update', async ({ sourceId, filePath, force, mapping }) => {
  const src = store.get('SELECT * FROM list_sources WHERE id = ?', sourceId);
  if (!filePath) {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'List files (Excel, CSV, XML, JSON)', extensions: [...new Set([...TABLE_EXTENSIONS, 'xml', 'json'])] }, { name: 'All files', extensions: ['*'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    filePath = r.filePaths[0];
  }
  if (mapping) store.update('list_sources', sourceId, { mapping: JSON.stringify(mapping) }, 'id');
  return applyBuffer(src, fs.readFileSync(filePath), { origin: 'file', fileName: path.basename(filePath), force, by: uname(), mapping });
});
api['lists.previewCustom'] = guard('lists.update', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Excel or CSV', extensions: TABLE_EXTENSIONS }, { name: 'All files', extensions: ['*'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const t = await readTabularFile(fs.readFileSync(r.filePaths[0]), r.filePaths[0]);
  return { filePath: r.filePaths[0], headers: t.headers, sample: t.rows.slice(0, 5), rows: t.rows.length };
});
api['lists.versions'] = guard('lists.view', ({ sourceId }) => store.all('SELECT * FROM list_versions WHERE source_id = ? ORDER BY id DESC LIMIT 100', sourceId));
api['lists.diff'] = guard('lists.view', ({ versionId }) => versionDiff(store, versionId, { limit: 3000 }));
api['lists.search'] = guard('lists.view', (a) => searchEntries(store, a));
api['lists.entry'] = guard('lists.view', ({ id }) => getEntry(store, id));
// Own lists: entries maintained by the organisation
api['lists.ownCreate'] = guard('lists.manage', ({ name, issuer, kind, description }) => {
  if (!String(name || '').trim()) throw new Error('Give the list a name');
  const id = 'own_' + String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) + '_' + Date.now().toString(36).slice(-4);
  store.tx(() => {
    store.insert('list_sources', { id, name: String(name).trim(), issuer: issuer || 'Own list', kind: kind || 'internal', region: 'Own', parser: 'custom', url: null, enabled: 1, auto_update: 0, builtin: 0, description: description || null, created_at: nowIso() });
    audit(store, uname(), 'list.source_created', 'list_source', id, { parser: 'custom', kind: kind || 'internal' });
  });
  return id;
});
api['lists.ownEntries'] = guard('lists.view', ({ sourceId, q, status, limit = 100, offset = 0 }) => own.listOwnEntries(store, sourceId, { q, status, limit, offset }));
api['lists.ownEntry'] = guard('lists.view', ({ sourceId, extId }) => ({ form: own.getOwnEntry(store, sourceId, extId), history: own.entryHistory(store, sourceId, extId) }));
api['lists.ownSave'] = guard('lists.update', ({ sourceId, form, isNew }) => {
  const r = own.saveOwnEntry(store, uname(), sourceId, form, { isNew: !!isNew, dayFirst: store.getSetting('import.dayFirst', true) });
  const screened = deltaScreenAfter(store.get('SELECT * FROM list_sources WHERE id = ?', sourceId), r);
  send('changed', { what: 'lists' });
  return { ...r, screened };
});
api['lists.ownRemove'] = guard('lists.update', ({ sourceId, extIds, reason }) => {
  const r = own.removeOwnEntries(store, uname(), sourceId, extIds, reason);
  send('changed', { what: 'lists' });
  return r;
});
api['lists.ownPickFile'] = guard('lists.update', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Lists (Excel, CSV, JSON)', extensions: [...TABLE_EXTENSIONS, 'json', 'jsonl', 'ndjson'] }, { name: 'All files', extensions: ['*'] }] });
  return r.canceled ? null : r.filePaths[0];
});
api['lists.ownRead'] = guard('lists.update', async ({ filePath, text, sheet }) => {
  const buf = filePath ? fs.readFileSync(filePath) : null;
  const fileName = filePath ? path.basename(filePath) : 'pasted rows';
  const input = await own.readListInput({ buf, fileName: filePath || '', text: filePath ? null : text, sheet });
  const token = sha256(fileName + Date.now() + Math.random()).slice(0, 16);
  imports.set(token, { input, fileName, sha: buf ? sha256(buf) : sha256(String(text || '')), size: buf ? buf.length : String(text || '').length, filePath });
  return {
    token, fileName, kind: input.kind, headers: input.headers, sample: input.rows.slice(0, 6).map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : c))),
    rowCount: input.kind === 'canonical' ? input.entries.length : input.rows.length, sheetNames: input.sheetNames || null, sheet: input.sheet || null, format: input.format || null,
    suggested: own.suggestListMapping(input.headers), listMeta: input.list || null,
  };
});
api['lists.ownFields'] = guard('lists.view', () => own.LIST_FIELDS);
api['lists.ownCheck'] = guard('lists.update', ({ token, sourceId, mapping, mode = 'merge', dayFirst = true }) => {
  const t = imports.get(token);
  if (!t || t.pending) throw new Error('The file preview expired – choose the file again');
  own.requireOwnList(store, sourceId);
  t.checked = own.checkListImport(store, sourceId, t.input, { mapping, mode, dayFirst });
  t.mode = mode;
  return { summary: t.checked.summary, rows: t.checked.rows.slice(0, 1000).map((r) => ({ row: r.row, status: r.status, issues: r.issues, effect: r.effect, extId: r.extId, name: r.form.name, type: r.form.entityType, dob: r.form.dobs?.[0], countries: [...(r.form.nationalities || []), ...(r.form.countries || [])] })), removed: t.checked.removed.slice(0, 500) };
});
api['lists.ownCommit'] = guard('lists.update', ({ token, sourceId }) => {
  const t = imports.get(token);
  if (!t?.checked) throw new Error('Check the file first');
  const r = own.commitListImport(store, uname(), sourceId, t.checked, { mode: t.mode, fileName: t.fileName, sha: t.sha, size: t.size });
  imports.delete(token);
  const screened = deltaScreenAfter(store.get('SELECT * FROM list_sources WHERE id = ?', sourceId), r);
  send('changed', { what: 'lists' });
  return { ...r, screened };
});
api['lists.ownIssues'] = guard('lists.update', async ({ token }) => {
  const t = imports.get(token);
  if (!t?.checked) throw new Error('Check the file first');
  return saveExcel('list-import-check.xlsx', [{ name: 'Check', columns: [{ header: 'Row', key: 'row', width: 6 }, { header: 'Status', key: 'status', width: 10 }, { header: 'Name', key: 'name', width: 34 }, { header: 'Issues', key: 'issues', width: 90 }],
    rows: t.checked.rows.filter((r) => r.issues.length).map((r) => ({ row: r.row, status: r.status, name: r.form.name, issues: r.issues.map((i) => `[${i.severity}] ${i.message}`).join('\n') })) }]);
});
api['lists.ownExport'] = guard('lists.view', async ({ sourceId, format = 'xlsx' }) => {
  const ex = own.exportOwnList(store, sourceId);
  const base = ex.src.name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'own-list';
  const r = await dialog.showSaveDialog(win, { defaultPath: `${base}.${format}`, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
  if (r.canceled || !r.filePath) return null;
  if (format === 'json') fs.writeFileSync(r.filePath, JSON.stringify(ex.json, null, 2));
  else if (format === 'csv') fs.writeFileSync(r.filePath, '\uFEFF' + toCsv(own.TABLE_COLUMNS, ex.rows));
  else await writeListWorkbook(r.filePath, ex.rows, false);
  own.auditExport(store, uname(), sourceId, format, ex.rows.length);
  return r.filePath;
});
api['lists.ownTemplate'] = guard('lists.view', async ({ format = 'xlsx' }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: `own-list-template.${format}`, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
  if (r.canceled || !r.filePath) return null;
  if (format === 'json') {
    fs.writeFileSync(r.filePath, JSON.stringify(own.TEMPLATE_EXAMPLES.map((x) => Object.fromEntries(own.TABLE_COLUMNS.map(([k, h]) => [h, x[k] || '']))), null, 2));
  } else if (format === 'csv') fs.writeFileSync(r.filePath, '\uFEFF' + toCsv(own.TABLE_COLUMNS, own.TEMPLATE_EXAMPLES));
  else await writeListWorkbook(r.filePath, own.TEMPLATE_EXAMPLES, true);
  return r.filePath;
});

function toCsv(columns, rows) {
  const q = (v) => { const t = String(v ?? ''); return /[",;\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return [columns.map(([, h]) => q(h)).join(','), ...rows.map((r) => columns.map(([k]) => q(r[k])).join(','))].join('\r\n') + '\r\n';
}

async function writeListWorkbook(file, rows, template) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Varde';
  const ws = wb.addWorksheet('Entries');
  ws.columns = own.TABLE_COLUMNS.map(([k, h]) => ({ header: h, key: k, width: ['name', 'aliases', 'address', 'basis', 'remarks', 'program'].includes(k) ? 32 : 16 }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF5' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const r of rows) ws.addRow(r);
  const typeCol = own.TABLE_COLUMNS.findIndex(([k]) => k === 'entity_type') + 1;
  for (let i = 2; i <= Math.max(rows.length + 1, 500); i++) {
    ws.getCell(i, typeCol).dataValidation = { type: 'list', allowBlank: true, formulae: ['"person,organisation,vessel,aircraft"'] };
  }
  if (template) {
    const help = wb.addWorksheet('How to fill in');
    help.columns = [{ header: 'Column', key: 'c', width: 22 }, { header: 'What to enter', key: 'd', width: 90 }];
    help.getRow(1).font = { bold: true };
    for (const [k, h] of own.TABLE_COLUMNS) {
      const f = own.LIST_FIELDS[k];
      help.addRow({ c: h, d: `${f.required ? 'Required. ' : ''}${f.hint || f.label}` });
    }
    help.addRow({});
    help.addRow({ c: 'Several values', d: 'Separate with a semicolon, e.g. "Example Construction; EBL".' });
    help.addRow({ c: 'Dates', d: 'YYYY-MM-DD is safest. DD/MM/YYYY and a year on its own also work.' });
    help.addRow({ c: 'Countries', d: 'Country names in English, French or Swedish, or ISO codes (RW, CD, UG).' });
    help.addRow({ c: 'Example rows', d: 'The two rows on the Entries sheet are examples – delete them before importing.' });
  }
  await wb.xlsx.writeFile(file);
}

api['lists.deleteSource'] = guard('lists.manage', ({ id }) => {
  const s = store.get('SELECT * FROM list_sources WHERE id = ?', id);
  if (s.builtin) throw new Error('Built-in lists can be disabled but not deleted');
  if (store.get('SELECT COUNT(*) c FROM alerts WHERE source_id = ?', id).c) throw new Error('Alerts refer to this list. Disable it instead of deleting.');
  store.tx(() => {
    store.run('DELETE FROM list_names WHERE entry_id IN (SELECT id FROM list_entries WHERE source_id = ?)', id);
    store.run('DELETE FROM list_entries WHERE source_id = ?', id);
    store.run('DELETE FROM list_versions WHERE source_id = ?', id);
    store.run('DELETE FROM list_sources WHERE id = ?', id);
    audit(store, uname(), 'list.source_deleted', 'list_source', id);
  });
  job('invalidate').catch(() => {});
  return true;
});

// Populations
api['groups.list'] = guard('population.view', () => pop.listGroups(store));
api['groups.save'] = guard('population.edit', (g) => pop.saveGroup(store, uname(), g));
api['subjects.list'] = guard('population.view', (a) => pop.listSubjects(store, a));
api['subjects.get'] = guard('population.view', ({ id }) => {
  const s = pop.getSubject(store, id);
  if (s && store.getSetting('gdpr.accessLogging', true)) audit(store, uname(), 'subject.viewed', 'subject', id);
  return s;
});
api['subjects.save'] = guard('population.edit', ({ link, ...s }) => {
  // a new person can be linked straight away to the company they work for or through
  if (!link) return pop.saveSubject(store, uname(), s);
  if (!can(user, 'relations.edit')) throw new Error('Your role cannot record links between parties');
  return store.tx(() => {
    const id = pop.saveSubject(store, uname(), s);
    links.linkParty(store, uname(), { ...link, subjectId: id });
    return id;
  });
});
api['subjects.setStatus'] = guard('population.edit', ({ ids, status }) => pop.setSubjectStatus(store, uname(), ids, status));
api['subjects.fields'] = guard('population.view', () => ({ fields: pop.SUBJECT_FIELDS, categories: pop.GROUP_CATEGORIES, lawfulBases: gdpr.LAWFUL_BASES }));
api['subjects.export'] = guard('population.view', async ({ groupId }) => {
  const { rows } = pop.listSubjects(store, { groupId, status: 'all', limit: 100000 });
  audit(store, uname(), 'subjects.exported', 'group', groupId, { rows: rows.length });
  return saveExcel('subjects.xlsx', [{ name: 'Subjects', columns: [
    { header: 'Ref', key: 'ext_ref' }, { header: 'Name', key: 'full_name', width: 34 }, { header: 'Type', key: 'entity_type' }, { header: 'Group', key: 'group_name', width: 24 },
    { header: 'DOB', key: 'dob' }, { header: 'Nationality', key: 'nationality' }, { header: 'Country', key: 'country' }, { header: 'Status', key: 'status' },
    { header: 'Last screened', key: 'last_screened_at', width: 22 }, { header: 'Result', key: 'last_result' }, { header: 'Best score', key: 'last_best_score' }],
  rows }]);
});

// Import
api['import.pickFile'] = guard('population.edit', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Excel or CSV', extensions: TABLE_EXTENSIONS }, { name: 'All files', extensions: ['*'] }] });
  return r.canceled ? null : r.filePaths[0];
});
api['import.preview'] = guard('population.edit', async ({ filePath, sheet }) => {
  const buf = fs.readFileSync(filePath);
  const t = await readTabularFile(buf, filePath, sheet);
  const token = sha256(filePath + Date.now()).slice(0, 16);
  imports.set(token, { ...t, filePath, sha: sha256(buf) });
  return { token, headers: t.headers, sample: t.rows.slice(0, 8), rowCount: t.rows.length, sheetNames: t.sheetNames, sheet: t.sheet, format: t.format, suggested: pop.suggestMapping(t.headers), fileName: path.basename(filePath) };
});
// Smarter ways in: documents (PDF, Word, e-mail, text) and pasted text. A table goes to the
// normal column matching; running text gives candidate names that the user reviews first.
const importTable = (headers, rows, { label, fileName, sha }) => {
  const token = sha256(String(fileName) + Date.now() + Math.random()).slice(0, 16);
  const clean = rows.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  imports.set(token, { headers, rows: clean, sheetNames: [], filePath: null, fileName, sha, format: label });
  return { kind: 'table', token, headers, sample: clean.slice(0, 8), rowCount: clean.length, sheetNames: [], format: label, suggested: pop.suggestMapping(headers), fileName };
};
const textToImport = (text, { label, fileName, sha, note }) => {
  const tab = looksTabular(text);
  if (tab) {
    const rows = parseDelimited(String(text).replace(/\r/g, ''), tab.delimiter);
    const headerish = Object.keys(pop.suggestMapping(rows[0].map((h) => String(h)))).length >= 1;
    const headers = headerish ? rows[0].map((h, i) => String(h || '').trim() || `Column ${i + 1}`) : rows[0].map((_, i) => `Column ${i + 1}`);
    return { ...importTable(headers, headerish ? rows.slice(1) : rows, { label: `${label} (table)`, fileName, sha }), note: 'The text is a table – match its columns below.' };
  }
  const candidates = extractParties(text);
  const token = sha256(String(fileName) + Date.now() + Math.random()).slice(0, 16);
  imports.set(token, { pending: true, fileName, sha, format: label });
  return { kind: 'candidates', token, candidates, label, note, fileName, chars: String(text).length };
};
api['import.pickDocument'] = guard('population.edit', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Documents (PDF, Word, e-mail, text)', extensions: DOCUMENT_EXTENSIONS }, { name: 'All files', extensions: ['*'] }] });
  return r.canceled ? null : r.filePaths[0];
});
api['import.readDocument'] = guard('population.edit', async ({ filePath }) => {
  const buf = fs.readFileSync(filePath);
  if (buf.length > 60 * 1024 * 1024) throw new Error('The document is larger than 60 MB. Split it or export the relevant pages.');
  const d = await readDocument(buf, filePath);
  const meta = { label: d.label, fileName: path.basename(filePath), sha: sha256(buf), note: d.note };
  if (d.kind === 'table') return { ...importTable(d.headers, d.rows, meta), note: d.note };
  return textToImport(d.text, meta);
});
api['import.readText'] = guard('population.edit', ({ text }) => {
  const t = String(text || '');
  if (!t.trim()) throw new Error('Paste some text first');
  if (t.length > 2_000_000) throw new Error('The pasted text is very long. Import it as a file instead.');
  return textToImport(t, { label: 'Pasted text', fileName: 'pasted text', sha: sha256(t), note: 'Names were looked for in the pasted text.' });
});
api['import.fromCandidates'] = guard('population.edit', ({ token, candidates }) => {
  const src = imports.get(token) || { fileName: 'pasted text', sha: sha256(JSON.stringify(candidates)), format: 'Reviewed names' };
  const picked = (candidates || []).filter((c) => c.include !== false && String(c.name || '').trim());
  if (!picked.length) throw new Error('Tick at least one name to import');
  const t = candidatesToTable(picked, { sourceLabel: src.fileName });
  imports.delete(token);
  return importTable(t.headers, t.rows, { label: `${src.format} – reviewed names`, fileName: src.fileName, sha: src.sha });
});
api['import.qc'] = guard('population.edit', ({ token, groupId, mapping, dayFirst = true, updateExisting = true, linkType = 'contractor' }) => {
  const t = imports.get(token);
  if (!t || t.pending) throw new Error('The file preview expired – choose the file again');
  const qc = pop.qualityCheck(store, t, { mapping, groupId, dayFirst, updateExisting });
  if (mapping.link_name) links.previewLinks(store, qc, { mapping, defaultType: linkType });
  t.qc = qc;
  t.mapping = mapping;
  t.linkType = linkType;
  return { summary: qc.summary, rows: qc.rows.slice(0, 1000) };
});
api['import.commit'] = guard('population.edit', ({ token, groupId, includeWarnings = true, updateExisting = true, linkGroupId = 'linked' }) => {
  const t = imports.get(token);
  if (!t?.qc) throw new Error('Run the quality check first');
  const fileName = t.filePath ? path.basename(t.filePath) : t.fileName || 'pasted text';
  const withLinks = !!t.mapping?.link_name && can(user, 'relations.edit');
  const r = store.tx(() => {
    const res = pop.commitImport(store, uname(), t.qc, { groupId, fileName, fileSha: t.sha, mapping: t.mapping, includeWarnings, updateExisting });
    if (withLinks) Object.assign(res, links.commitLinks(store, uname(), t.qc, { importGroupId: groupId, linkGroupId, mapping: t.mapping, defaultType: t.linkType, fileName }));
    return res;
  });
  imports.delete(token);
  return r;
});
api['import.exportQc'] = guard('population.edit', async ({ token }) => {
  const t = imports.get(token);
  if (!t?.qc) throw new Error('Run the quality check first');
  return saveExcel('quality-check.xlsx', [{ name: 'Quality check', columns: [
    { header: 'Row', key: 'row', width: 6 }, { header: 'Status', key: 'status', width: 10 }, { header: 'Name', key: 'name', width: 32 }, { header: 'Issues', key: 'issues', width: 90 }],
  rows: t.qc.rows.filter((r) => r.issues.length).map((r) => ({ row: r.row, status: r.status, name: r.record.full_name, issues: r.issues.map((i) => `[${i.severity}] ${i.message}`).join('\n') })) }]);
});

// Relations
api['relations.add'] = guard('relations.edit', (r) => rel.addRelation(store, uname(), r));
api['relations.remove'] = guard('relations.edit', ({ id }) => rel.removeRelation(store, uname(), id));
api['relations.graph'] = guard('population.view', ({ subjectId }) => rel.relationGraph(store, subjectId, 3));
api['relations.list'] = guard('population.view', () => rel.listRelations(store));
api['relations.types'] = guard('population.view', () => rel.REL_TYPES);
api['relations.groups'] = guard('population.view', () => rel.REL_GROUPS);
api['relations.update'] = guard('relations.edit', ({ id, ...patch }) => rel.updateRelation(store, uname(), id, patch));
// link a party to an existing party, a new party (created and screened like any other) or a name
api['relations.link'] = guard('relations.edit', (req) => {
  if (req.other?.mode === 'new') require_(user, 'population.edit');
  return links.linkParty(store, uname(), req);
});
// Network exports for Maltego, Gephi, yEd, Neo4j, PG tools, i2 and spreadsheets
api['graph.formats'] = guard('population.view', () => graphx.FORMATS);
api['graph.preview'] = guard('graph.export', (opts) => {
  const net = graphx.buildNetwork(store, opts);
  return { nodes: net.nodes.length, edges: net.edges.length, parties: net.nodes.filter((n) => n.kind === 'party').length, listEntries: net.nodes.filter((n) => n.kind === 'list_entry').length };
});
api['graph.export'] = guard('graph.export', async (opts) => {
  const fmt = graphx.FORMATS[opts.format];
  if (!fmt) throw new Error('Choose a format');
  const net = graphx.buildNetwork(store, opts);
  if (!net.nodes.length) throw new Error('Nothing to export – there are no parties in this selection');
  const scopeName = opts.scope === 'party' ? store.get('SELECT full_name FROM subjects WHERE id = ?', opts.subjectId)?.full_name
    : opts.scope === 'group' ? store.get('SELECT name FROM groups WHERE id = ?', opts.groupId)?.name : 'all linked parties';
  const safe = String(scopeName || 'network').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  let name = `Varde network - ${safe} - ${nowIso().slice(0, 10)}.${fmt.ext}`;
  if (isTraining()) name = `TRAINING ${name}`;
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: fmt.label, extensions: [fmt.ext] }] });
  if (r.canceled || !r.filePath) return null;
  const buf = await graphx.serialize(net, opts.format, { title: scopeName || 'network', at: nowIso(), user: uname(), version: app.getVersion(), training: isTraining() });
  fs.writeFileSync(r.filePath, buf);
  audit(store, uname(), 'graph.exported', opts.scope === 'party' ? 'subject' : opts.scope === 'group' ? 'group' : null, opts.scope === 'party' ? opts.subjectId : opts.scope === 'group' ? opts.groupId : null,
    { format: opts.format, scope: opts.scope, depth: opts.scope === 'party' ? opts.depth : undefined, details: opts.details, matches: !!opts.matches, nodes: net.nodes.length, edges: net.edges.length, file: path.basename(r.filePath), sha256: sha256(buf) });
  return { file: path.basename(r.filePath), nodes: net.nodes.length, edges: net.edges.length };
});
api['relations.assess'] = guard('screening.run', ({ createAlerts = false }) => job('relations', { user: uname(), createAlerts }));
api['relations.import'] = guard('relations.edit', async ({ filePath, mapping }) => {
  const t = await readTabularFile(fs.readFileSync(filePath), filePath);
  const idx = (k) => t.headers.indexOf(mapping[k]);
  const col = (r, k) => (idx(k) >= 0 ? r[idx(k)] : null);
  const rows = t.rows.map((r) => ({ from_ref: col(r, 'from_ref'), to_ref: col(r, 'to_ref'), to_name: col(r, 'to_name'), rel_type: col(r, 'rel_type'), ownership_pct: col(r, 'ownership_pct'),
    role: col(r, 'role'), since: col(r, 'since') instanceof Date ? col(r, 'since').toISOString().slice(0, 10) : col(r, 'since'), until: col(r, 'until') instanceof Date ? col(r, 'until').toISOString().slice(0, 10) : col(r, 'until'), source: col(r, 'source') }));
  return rel.importRelations(store, uname(), rows);
});
api['relations.searchSubjects'] = guard('population.view', ({ q }) => store.all("SELECT s.id, s.full_name, s.entity_type, g.name AS group_name FROM subjects s JOIN groups g ON g.id = s.group_id WHERE s.status != 'erased' AND s.full_name LIKE ? ORDER BY s.full_name LIMIT 20", `%${q}%`));

// Screening
api['screening.start'] = guard('screening.run', ({ groupIds, subjectIds, sources, threshold, label }) => {
  const kind = subjectIds?.length ? 'single' : 'batch';
  const p = job('screen', { kind, groupIds, subjectIds, sources, threshold, user: uname(), label }, (pr) => send('progress', { kind: 'run', ...pr }));
  p.then((r) => { send('changed', { what: 'alerts' }); if (kind === 'batch') toast('success', `Screening finished: ${r.subjects} screened, ${r.alertsCreated} new alert(s).`); })
    .catch((e) => toast('error', `Screening failed: ${e.message}`));
  return kind === 'single' ? p : { started: true };
});
api['screening.quick'] = guard('screening.run', async (a) => {
  if (a.scope?.records && !can(user, 'population.view')) throw new Error('Your role does not include viewing the screened parties, so you cannot search your own records.');
  const r = await job('quick', { ...a, user: uname(), save: true });
  if (r.hits.some((h) => h.score >= r.threshold)) send('changed', { what: 'alerts' });
  return r;
});
api['screening.runs'] = guard('screening.view', (a) => listRuns(store, a));
api['screening.run'] = guard('screening.view', ({ id, result }) => getRun(store, id, { resultFilter: result || null }));
api['screening.exportRun'] = guard('screening.view', async ({ id }) => {
  const run = getRun(store, id);
  return saveExcel(`screening-run-${id}.xlsx`, [
    { name: 'Results', columns: [{ header: 'Party', key: 'name', width: 34 }, { header: 'Ref', key: 'ext_ref' }, { header: 'Group', key: 'group_name', width: 22 }, { header: 'Result', key: 'result' }, { header: 'Best score', key: 'best_score' }, { header: 'Hits', key: 'hits', width: 60 }],
      rows: run.results.map((r) => ({ ...r, name: r.full_name || r.query?.name, hits: r.hits.map((h) => `${h.s}:${h.n} (${h.sc})`).join('; ') })) },
    { name: 'Alerts', columns: [{ header: 'Alert', key: 'id' }, { header: 'Party', key: 'subject_name', width: 30 }, { header: 'Listed name', key: 'matched_name', width: 30 }, { header: 'List', key: 'source_id' }, { header: 'Score', key: 'score' }, { header: 'Status', key: 'status' }, { header: 'Decision', key: 'decision' }], rows: run.alerts },
    { name: 'Lists', columns: [{ header: 'List', key: 'name', width: 40 }, { header: 'Version', key: 'versionId' }, { header: 'Downloaded', key: 'fetched_at', width: 24 }, { header: 'Entries', key: 'entry_count' }, { header: 'SHA-256', key: 'file_sha256', width: 66 }], rows: run.versions },
  ]);
});
api['schedules.list'] = guard('screening.view', () => sched.listSchedules(store));
api['schedules.save'] = guard('schedules.manage', (s) => sched.saveSchedule(store, uname(), s));
api['schedules.delete'] = guard('schedules.manage', ({ id }) => sched.deleteSchedule(store, uname(), id));
api['scheduler.runNow'] = guard('screening.run', () => runDueJobs());
api['scheduler.taskStatus'] = guard('screening.view', async () => {
  if (process.platform !== 'win32') return { supported: false };
  try {
    const out = await schtasks(['/Query', '/TN', TASK_NAME, '/FO', 'LIST']);
    const get = (k) => (out.match(new RegExp(`${k}:\\s*(.+)`)) || [])[1]?.trim();
    return { supported: true, registered: true, nextRun: get('Next Run Time'), status: get('Status') };
  } catch { return { supported: true, registered: false }; }
});
api['scheduler.registerTask'] = guard('settings.manage', async ({ time = '06:30' }) => {
  await schtasks(['/Delete', '/F', '/TN', LEGACY_TASK_NAME]).catch(() => {});
  await schtasks(['/Create', '/F', '/SC', 'DAILY', '/ST', time, '/TN', TASK_NAME, '/TR', `"${process.execPath}" --run-jobs`]);
  audit(store, uname(), 'scheduler.task_registered', null, null, { time });
  return api['scheduler.taskStatus']();
});
api['scheduler.unregisterTask'] = guard('settings.manage', async () => {
  await schtasks(['/Delete', '/F', '/TN', TASK_NAME]);
  audit(store, uname(), 'scheduler.task_removed');
  return { supported: true, registered: false };
});

// Alerts
api['alerts.list'] = guard('alerts.view', (a) => alerts.listAlerts(store, a));
api['alerts.get'] = guard('alerts.view', ({ id }) => {
  const a = alerts.getAlert(store, id);
  if (a && !a.subject && a.explanation?.query) a.query = a.explanation.query;
  if (a && isTraining()) a.training = alertFeedback(store, a);
  return a;
});
api['alerts.assign'] = guard('alerts.view', ({ id, assignee, due }) => team.assignWork(store, user, { keys: [`a${id}`], assignee: assignee === 'me' ? uname() : assignee || null, due: due || null }));
api['alerts.escalate'] = guard('alerts.escalate', ({ id, note }) => alerts.escalateAlert(store, uname(), id, note));
api['alerts.answerEscalation'] = guard('work.allocate', ({ id, note, assignee, due }) => alerts.resolveEscalation(store, uname(), id, note, assignee === undefined ? {} : { assignee: assignee || null, due: due ? new Date(`${String(due).slice(0, 10)}T17:00:00`).toISOString() : null }));
api['alerts.signoff'] = guard('alerts.signoff', ({ id, note }) => alerts.signoffDecision(store, uname(), user, id, note));
api['alerts.refuseSignoff'] = guard('alerts.signoff', ({ id, note }) => alerts.refuseSignoff(store, uname(), user, id, note));
// Work allocation
api['work.people'] = guard('alerts.view', () => team.caseworkers(store).map((u) => ({ username: u.username, display_name: u.display_name, roles: u.roles.split(',').filter(Boolean) })));
api['work.assign'] = guard('alerts.view', ({ keys, assignee, due }) => team.assignWork(store, user, { keys, assignee: assignee === 'me' ? uname() : assignee || null, due: due || null }));
api['work.distribute'] = guard('work.allocate', ({ keys, assignees, due }) => team.distributeWork(store, user, { keys, assignees, due: due || null }));
// Team, authority and delegations
api['team.overview'] = guard('team.view', () => team.teamOverview(store, { me: uname(), slaDays: store.getSetting('review.slaDays', 5), canSignoff: can(user, 'alerts.signoff') }));
api['team.setRoles'] = guard('authority.grant', ({ id, roles, active }) => team.setRoles(store, user, { id, roles, active }));
api['team.delegate'] = guard('authority.grant', (a) => team.delegate(store, user, a));
api['team.revokeDelegation'] = guard('authority.grant', ({ id }) => team.revokeDelegation(store, user, id));
api['alerts.comment'] = guard('alerts.propose', ({ id, text }) => alerts.commentAlert(store, uname(), id, text));
api['alerts.attach'] = guard('alerts.propose', async ({ id }) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  if (r.canceled) return 0;
  for (const f of r.filePaths) alerts.attachToAlert(store, uname(), id, { fileName: path.basename(f), data: fs.readFileSync(f) });
  return r.filePaths.length;
});
api['alerts.openAttachment'] = guard('alerts.view', async ({ id }) => {
  const a = alerts.getAttachment(store, id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-att-'));
  const f = path.join(dir, a.file_name.replace(/[\\/:*?"<>|]/g, '_'));
  fs.writeFileSync(f, Buffer.from(a.data));
  audit(store, uname(), 'alert.attachment_opened', 'attachment', id);
  return shell.openPath(f);
});
api['alerts.propose'] = guard('alerts.propose', ({ id, decision, reason }) => alerts.proposeDecision(store, uname(), user, id, decision, reason));
api['alerts.bulkPropose'] = guard('alerts.propose', ({ ids, decision, reason }) => alerts.bulkPropose(store, uname(), user, ids, decision, reason));
api['alerts.approve'] = guard('alerts.approve', ({ id, note }) => alerts.approveDecision(store, uname(), user, id, note));
api['alerts.reject'] = guard('alerts.approve', ({ id, note }) => alerts.rejectDecision(store, uname(), user, id, note));
api['alerts.reopen'] = guard('alerts.approve', ({ id, reason }) => alerts.reopenAlert(store, uname(), id, reason));
api['alerts.users'] = guard('alerts.view', () => store.all("SELECT username, display_name, roles FROM users WHERE active = 1 ORDER BY display_name"));
api['alerts.export'] = guard('alerts.view', async (a) => {
  const { rows } = alerts.listAlerts(store, { ...a, limit: 100000 });
  return saveExcel('alerts.xlsx', [{ name: 'Alerts', columns: [{ header: 'Alert', key: 'id', width: 8 }, { header: 'Created', key: 'created_at', width: 22 }, { header: 'Party', key: 'subject_name', width: 30 }, { header: 'Group', key: 'group_name', width: 20 },
    { header: 'Listed name', key: 'matched_name', width: 30 }, { header: 'List', key: 'source_id' }, { header: 'Score', key: 'score' }, { header: 'Priority', key: 'priority' }, { header: 'Status', key: 'status' },
    { header: 'Decision', key: 'decision' }, { header: 'Proposed by', key: 'proposed_by' }, { header: 'Decided by', key: 'decided_by' }, { header: 'Decided', key: 'decided_at', width: 22 }], rows }]);
});

// Reports
api['reports.certificate'] = guard('reports.generate', ({ subjectId }) => {
  const s = pop.getSubject(store, subjectId);
  const last = s.history[0];
  const run = last ? getRun(store, last.run_id, { limit: 1 }) : null;
  const as = store.all('SELECT * FROM alerts WHERE subject_id = ? ORDER BY id', subjectId);
  return renderPdf(reports.certificateReport, { subject: s, run, alerts: as }, { type: 'certificate', objectId: subjectId, title: `Certificate ${s.full_name}` });
});
api['reports.quick'] = guard('reports.generate', ({ runId, query, result }) => {
  const run = getRun(store, runId);
  return renderPdf(reports.quickCheckReport, { query, result: { ...result, scope: run.params?.scope || result.scope }, versions: run.versions, params: run.params }, { type: 'adhoc', objectId: runId, title: `Ad-hoc check ${query.name}` });
});
api['reports.run'] = guard('reports.generate', ({ runId }) => renderPdf(reports.runReport, { run: getRun(store, runId) }, { type: 'run', objectId: runId, title: `Screening run ${runId}` }));
api['reports.alert'] = guard('reports.generate', ({ alertId }) => {
  const alert = alerts.getAlert(store, alertId);
  // the settings of the run that raised the alert, for the matching-method note
  alert.runParams = alert.run_id ? parseJson(store.get('SELECT params FROM runs WHERE id = ?', alert.run_id)?.params) : null;
  return renderPdf(reports.alertReport, { alert }, { type: 'alert', objectId: alertId, title: `Alert ${alertId}` });
});
api['reports.listChange'] = guard('reports.generate', ({ versionId }) => {
  const diff = versionDiff(store, versionId, { limit: 5000 });
  const source = store.get('SELECT * FROM list_sources WHERE id = ?', diff.version.source_id);
  return renderPdf(reports.listChangeReport, { source, diff }, { type: 'list_change', objectId: versionId, title: `List change ${source.name}` });
});
api['reports.alertRegister'] = guard('reports.generate', ({ from, to }) => {
  const rows = store.all("SELECT * FROM alerts WHERE created_at >= ? AND created_at <= ? ORDER BY id", from || '0000', (to || '9999') + 'T23:59:59Z');
  return renderPdf(reports.alertRegisterReport, { rows, from, to }, { type: 'alert_register', title: 'Alert register' });
});
api['reports.audit'] = guard('audit.view', ({ from, to }) => {
  const { rows } = queryAudit(store, { from, to, limit: 20000 });
  return renderPdf(reports.auditReport, { rows: rows.reverse(), verify: verifyAudit(store), from, to }, { type: 'audit', title: 'Audit extract' });
});
api['reports.ropa'] = guard('gdpr.view', () => renderPdf(reports.ropaReport, { ropa: gdpr.recordsOfProcessing(store) }, { type: 'ropa', title: 'Record of processing' }));
api['reports.relations'] = guard('reports.generate', async () => {
  const r = await job('relations', { user: uname(), createAlerts: false });
  return renderPdf(reports.relationsReport, { findings: r.findings }, { type: 'relations', title: 'Relationship assessment' });
});
api['reports.list'] = guard('reports.generate', () => store.all('SELECT * FROM reports WHERE sha256 IS NOT NULL ORDER BY id DESC LIMIT 300'));
api['reports.open'] = guard('reports.generate', ({ id }) => {
  const r = store.get('SELECT * FROM reports WHERE id = ?', id);
  const f = path.join(filesDir(), r.file_name);
  if (!fs.existsSync(f)) throw new Error('The report file is no longer in the reports folder');
  audit(store, uname(), 'report.opened', 'report', r.ref);
  return shell.openPath(f);
});
api['reports.showFolder'] = guard('reports.generate', () => shell.openPath(path.join(filesDir(), 'reports')));
api['reports.verify'] = guard('reports.generate', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled) return null;
  const hash = sha256(fs.readFileSync(r.filePaths[0]));
  const rec = store.get('SELECT * FROM reports WHERE sha256 = ?', hash);
  audit(store, uname(), 'report.verified', 'report', rec?.ref || null, { found: !!rec });
  return { file: path.basename(r.filePaths[0]), sha256: hash, record: rec || null };
});

// GDPR
api['gdpr.overview'] = guard('gdpr.view', () => ({ ...gdpr.retentionOverview(store), requests: gdpr.listRequests(store), lawfulBases: gdpr.LAWFUL_BASES,
  settings: { controller: store.getSetting('gdpr.controller', ''), dpoContact: store.getSetting('gdpr.dpoContact', ''), adhocRetentionDays: store.getSetting('gdpr.adhocRetentionDays', 365),
    resultRetentionYears: store.getSetting('gdpr.resultRetentionYears', 10), accessLogging: store.getSetting('gdpr.accessLogging', true) } }));
api['gdpr.erase'] = guard('gdpr.manage', ({ ids, reason }) => {
  const r = gdpr.eraseSubjects(store, uname(), ids, reason);
  for (const rep of store.all(`SELECT * FROM reports WHERE type = 'certificate' AND object_id IN (${ids.map(() => '?').join(',')})`, ...ids.map(String))) {
    try { fs.rmSync(path.join(filesDir(), rep.file_name)); } catch { /* already gone */ }
  }
  return r;
});
api['gdpr.purgeAdhoc'] = guard('gdpr.manage', () => gdpr.purgeAdhoc(store, uname()));
api['gdpr.purgeResults'] = guard('gdpr.manage', () => gdpr.purgeOldResults(store, uname()));
api['gdpr.find'] = guard('gdpr.manage', (q) => gdpr.findDataSubject(store, q));
api['gdpr.accessReport'] = guard('gdpr.manage', async ({ ids }) => {
  const pkg = gdpr.dataSubjectPackage(store, uname(), ids);
  const r = await renderPdf(reports.accessPackageReport, { pkg }, { type: 'dsar', objectId: ids.join(','), title: 'Data subject access report' });
  fs.writeFileSync(r.file.replace(/\.pdf$/, '.json'), JSON.stringify(pkg, null, 2));
  return r;
});
api['gdpr.saveRequest'] = guard('gdpr.manage', (r) => gdpr.saveRequest(store, uname(), r));
api['gdpr.saveSettings'] = guard('gdpr.manage', (s) => {
  for (const [k, v] of Object.entries(s)) store.setSetting(`gdpr.${k}`, v);
  audit(store, uname(), 'settings.gdpr_updated', null, null, { keys: Object.keys(s) });
  return true;
});

// Audit
api['audit.query'] = guard('audit.view', (a) => queryAudit(store, a));
api['audit.verify'] = guard('audit.view', () => { const v = verifyAudit(store); audit(store, uname(), 'audit.verified', null, null, { ok: v.ok, count: v.count }); return v; });
api['audit.export'] = guard('audit.view', async (a) => {
  const { rows } = queryAudit(store, { ...a, limit: 200000 });
  return saveExcel('audit-trail.xlsx', [{ name: 'Audit trail', columns: [{ header: 'Id', key: 'id', width: 8 }, { header: 'Time (UTC)', key: 'ts', width: 26 }, { header: 'User', key: 'username', width: 22 },
    { header: 'Machine', key: 'machine' }, { header: 'Action', key: 'action', width: 28 }, { header: 'Object', key: 'object_type' }, { header: 'Object id', key: 'object_id' }, { header: 'Details', key: 'details', width: 60 }, { header: 'Hash', key: 'hash', width: 66 }], rows }]);
});

// Users & settings
api['users.list'] = guard('users.manage', () => store.all('SELECT * FROM users ORDER BY active DESC, access_requested_at DESC, display_name')
  .map((u) => ({ ...u, delegations: loadUser(store, u.username).delegations })));
api['users.save'] = guard('authority.grant', ({ id, roles, active, display_name, email }) => {
  team.setRoles(store, user, { id, roles, active });
  if (can(user, 'users.manage') && (display_name !== undefined || email !== undefined)) store.update('users', id, { display_name, email });
  return true;
});
api['users.add'] = guard('authority.grant', ({ username, display_name, roles }) => {
  const name = String(username || '').toLowerCase().trim();
  if (!/^[^\\\s]+\\[^\\\s]+$/.test(name)) throw new Error('Enter the Windows account as DOMAIN\\username.');
  if (store.get('SELECT id FROM users WHERE username = ?', name)) throw new Error('This account is already in the list of users.');
  const refusal = grantRefusal(user, null, roles || []);
  if (refusal) throw new Error(refusal);
  const id = store.insert('users', { username: name, display_name, roles: (roles || []).join(','), active: 1, created_at: nowIso() });
  audit(store, uname(), 'user.added', 'user', id, { roles });
  return id;
});
api['settings.get'] = guard('dashboard.view', () => ({
  orgName: store.getSetting('org.name', ''), threshold: store.getSetting('matching.threshold', DEFAULT_THRESHOLD), dayFirst: store.getSetting('import.dayFirst', true),
  fourEyes: store.getSetting('alerts.fourEyes', true), suppressionMonths: store.getSetting('alerts.suppressionMonths', 0), autoUpdate: store.getSetting('lists.autoUpdate', true),
  updateIntervalHours: store.getSetting('lists.updateIntervalHours', 24), deltaScreen: store.getSetting('lists.deltaScreen', true), staleDays: store.getSetting('lists.staleDays', 7),
  schedulerEnabled: store.getSetting('scheduler.enabled', true), backupFolder: store.getSetting('backup.folder', ''), closeToTray: config.closeToTray ?? true,
  reviewSlaDays: store.getSetting('review.slaDays', 5), signoffTrueMatch: alerts.signoffRequired(store),
  dbPath: config.dbPath, filesDir: filesDir(),
}));
api['settings.save'] = guard('settings.manage', (s) => {
  const map = { orgName: 'org.name', threshold: 'matching.threshold', dayFirst: 'import.dayFirst', fourEyes: 'alerts.fourEyes', suppressionMonths: 'alerts.suppressionMonths', autoUpdate: 'lists.autoUpdate',
    updateIntervalHours: 'lists.updateIntervalHours', deltaScreen: 'lists.deltaScreen', staleDays: 'lists.staleDays', schedulerEnabled: 'scheduler.enabled', backupFolder: 'backup.folder',
    reviewSlaDays: 'review.slaDays', signoffTrueMatch: 'alerts.signoffTrueMatch' };
  delete s.threshold; // changed only under Settings → Matching, with its risk checks
  const changed = [];
  for (const [k, v] of Object.entries(s)) {
    if (k === 'closeToTray') { config.closeToTray = !!v; saveConfig(); continue; }
    if (map[k]) { store.setSetting(map[k], v); changed.push(k); }
  }
  audit(store, uname(), 'settings.updated', null, null, { keys: changed, fourEyes: s.fourEyes, signoffTrueMatch: s.signoffTrueMatch });
  return true;
});
api['backup.run'] = guard('backup.run', async ({ passphrase }) => {
  let folder = store.getSetting('backup.folder', '');
  if (!folder) {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: 'Backup folder' });
    if (r.canceled) return null;
    folder = r.filePaths[0];
    store.setSetting('backup.folder', folder);
  }
  return backupDatabase(store, folder, { passphrase: passphrase || null, user: uname() });
});
api['backup.decrypt'] = guard('backup.run', async ({ passphrase }) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Encrypted backup', extensions: ['ssbk'] }] });
  if (r.canceled) return null;
  const dest = r.filePaths[0].replace(/\.ssbk$/, '.restored.db');
  decryptBackup(r.filePaths[0], passphrase, dest);
  audit(store, uname(), 'backup.decrypted', null, null, { file: path.basename(dest) });
  shell.showItemInFolder(dest);
  return dest;
});
api['demo.load'] = guard('settings.manage', async () => { const r = loadDemo(store, uname()); await job('invalidate'); return r; });
api['tools.compare'] = guard('screening.run', ({ a, typeA, b, typeB, overrides = null, threshold = null }) => {
  const cur = getProfile(store);
  const cfg = overrides ? resolveProfile(overrides, threshold ?? cur.threshold) : cur;
  const r = explainPair(a, typeA || 'unknown', b, typeB || 'unknown', cfg);
  const rec = explainPair(a, typeA || 'unknown', b, typeB || 'unknown', resolveProfile({}));
  return { ...r, recommendedScore: rec.score, threshold: cfg.threshold };
});
api['shell.openFolder'] = guard('dashboard.view', ({ which }) => shell.openPath(which === 'db' ? path.dirname(activePath) : filesDir()));
api['util.countryName'] = ({ code }) => countryName(code);

// Matching settings (advanced) – recommended profile by default, every change checked and audited
const matchingState = () => {
  const cur = getProfile(store);
  return {
    meta: profileMeta(), values: Object.fromEntries(Object.keys(PARAM_BY_KEY).map((k) => [k, cur[k]])), custom: cur.custom, hash: cur.hash,
    risks: assessRisk(cur), changed: store.getSetting('matching.changedInfo', null), canEdit: can(user, 'settings.manage'),
  };
};
api['matching.get'] = guard('screening.view', () => matchingState());
api['matching.test'] = guard('screening.run', async ({ values }) => {
  const draft = resolveProfile(values, values?.threshold);
  const bench = await job('benchmark', { overrides: overridesOf(draft), threshold: draft.threshold });
  audit(store, uname(), 'matching.tested', null, null, { changed: changedKeys(draft) });
  return { risks: assessRisk(draft), bench, hash: draft.hash, custom: draft.custom };
});
api['matching.preview'] = guard('settings.manage', async ({ values }) => {
  const draft = resolveProfile(values, values?.threshold);
  return job('compareProfiles', { overrides: overridesOf(draft), threshold: draft.threshold }, (p) => send('progress', { kind: 'compare', ...p }));
});
api['matching.save'] = guard('settings.manage', ({ values, reason, acknowledged }) => {
  const prev = getProfile(store);
  const draft = resolveProfile(values, values?.threshold);
  const restoring = !draft.custom;
  const diff = Object.keys(PARAM_BY_KEY).filter((k) => prev[k] !== draft[k]);
  if (!diff.length) return matchingState();
  if (!restoring && String(reason || '').trim().length < 10) throw new Error('Explain in a sentence why the settings are changed – the reason is kept in the audit trail.');
  const risks = assessRisk(draft);
  if (!restoring && risks.some((r) => r.risk === 'miss') && !acknowledged) throw new Error('Confirm that you understand the risk of missed matches before saving.');
  store.tx(() => {
    store.setSetting('matching.profile', overridesOf(draft));
    store.setSetting('matching.threshold', draft.threshold);
    store.setSetting('matching.changedInfo', { by: uname(), at: nowIso(), reason: restoring ? 'Recommended settings restored' : String(reason).trim(), custom: draft.custom });
    audit(store, uname(), restoring ? 'settings.matching_restored' : 'settings.matching_changed', null, null, {
      reason: restoring ? null : String(reason).trim(), profile: draft.hash,
      changes: diff.map((k) => ({ key: k, from: describeValue(PARAM_BY_KEY[k], prev[k]), to: describeValue(PARAM_BY_KEY[k], draft[k]) })),
      missRisks: risks.filter((r) => r.risk === 'miss').map((r) => r.key),
    });
  });
  job('invalidate').catch(() => {});
  send('changed', { what: 'all' });
  return matchingState();
});

// Branding
api['branding.get'] = guard('dashboard.view', () => ({ ...brand.getBranding(store), accents: brand.ACCENTS, canEdit: can(user, 'settings.manage') }));
api['branding.pickImage'] = guard('settings.manage', async ({ kind = 'logo' }) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], title: kind === 'logo' ? 'Choose a logo' : 'Choose a letterhead image', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return brand.imageToDataUrl(fs.readFileSync(r.filePaths[0]), kind);
});
api['branding.save'] = guard('settings.manage', ({ patch }) => {
  const prev = brand.getBranding(store);
  const next = brand.saveBranding(store, patch);
  const changed = Object.keys(patch).filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]));
  audit(store, uname(), 'settings.branding_updated', null, null, { changed, logo: next.logo ? brand.sniffImage(Buffer.from(next.logo.split(',')[1], 'base64')) : null });
  return { ...next, accents: brand.ACCENTS, canEdit: true };
});
api['branding.preview'] = guard('dashboard.view', ({ patch }) => reports.sampleReport({ ctx: reportCtx(isTraining() ? 'TR-SAMPLE' : 'VRD-SAMPLE', patch) }));
api['branding.samplePdf'] = guard('dashboard.view', async ({ patch }) => {
  const ctx = reportCtx('SAMPLE', patch);
  const pdf = await htmlToPdf(reports.sampleReport({ ctx }), { ref: 'SAMPLE', title: 'Sample report', branding: ctx.branding });
  const f = path.join(os.tmpdir(), `Varde sample report ${Date.now()}.pdf`);
  fs.writeFileSync(f, pdf);
  return shell.openPath(f);
});

// Review queue
api['review.queue'] = guard('alerts.view', (a) => review.reviewQueue(store, { ...a, me: uname(), canApprove: can(user, 'alerts.approve'), canSignoff: can(user, 'alerts.signoff'), slaDays: store.getSetting('review.slaDays', 5) }));
api['review.counts'] = guard('alerts.view', () => review.reviewCounts(store));
api['review.nameCheck'] = guard('alerts.view', ({ resultId }) => job('nameCheck', { resultId, user: uname() }));
api['review.nameCheckAlerts'] = guard('alerts.propose', async ({ resultId }) => {
  const r = await job('nameCheckAlerts', { resultId, user: uname() });
  send('changed', { what: 'alerts' });
  return r;
});
api['review.closeNameCheck'] = guard('alerts.propose', ({ resultId, note }) => {
  const r = review.closeNameCheck(store, uname(), resultId, note);
  send('changed', { what: 'alerts' });
  return r;
});

ipcMain.handle('api', async (_e, method, args) => {
  const fn = api[method];
  if (!fn) return { ok: false, error: `Unknown API method ${method}` };
  try {
    if (!method.startsWith('app.') && !method.startsWith('setup.') && method !== 'mode.switch' && !store) throw new Error('No database is open');
    return { ok: true, data: await fn(args ?? {}) };
  } catch (err) {
    return { ok: false, error: err?.message || String(err), code: err?.code };
  }
});

// ---------------------------------------------------------------- windows
function iconPath() {
  const p = path.join(ROOT, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return fs.existsSync(p) ? p : undefined;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700, show: false, backgroundColor: '#edf1ee', title: 'Varde', icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.loadFile(path.join(ROOT, 'dist', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('close', (e) => {
    if (!quitting && (config.closeToTray ?? true) && tray) { e.preventDefault(); win.hide(); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function createTray() {
  const p = path.join(ROOT, 'build', 'tray.png');
  const img = fs.existsSync(p) ? nativeImage.createFromPath(p) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip('Varde');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Varde', click: () => { win.show(); win.focus(); } },
    { label: 'Run due jobs now', click: () => runDueJobs() },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => { win.show(); win.focus(); });
}

// ---------------------------------------------------------------- lifecycle
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--run-jobs')) { runDueJobs(); return; }
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  });
  app.whenReady().then(async () => {
    migrateLegacyUserData();
    loadConfig();
    if (config.dbPath && fs.existsSync(config.dbPath)) {
      try { await openDatabase(config.dbPath); } catch (e) {
        console.error(e);
        openError = { path: config.dbPath, message: e.message, newer: /newer version of Varde/.test(e.message) };
        if (!HEADLESS && !openError.newer) dialog.showErrorBox('Could not open the database', `${config.dbPath}\n\n${e.message}`);
        store = null;
      }
    } else if (!HEADLESS && config.trainingStarted && fs.existsSync(trainingFile())) {
      try { await openDatabase(trainingFile(), { training: true }); } catch (e) { console.error(e); store = null; }
    }
    if (HEADLESS) {
      try { if (store) await runDueJobs(); } finally { quitting = true; app.quit(); }
      return;
    }
    Menu.setApplicationMenu(null);
    createWindow();
    startUpdateChecks();
    try { createTray(); } catch { tray = null; }
    setTimeout(() => runDueJobs().catch(() => {}), 30000);
    setInterval(() => runDueJobs().catch(() => {}), 5 * 60000);
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', () => { try { if (store) audit(store, uname(), 'session.end'); } catch { /* ignore */ } store?.close(); worker?.terminate(); });
}
