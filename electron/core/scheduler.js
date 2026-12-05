// Scheduling: recurring screenings and list updates.
// Several workstations share one database, so due jobs are claimed through a
// lease in job_locks – only one client runs a given job.
import os from 'node:os';
import { nowIso, parseJson } from './db.js';
import { audit } from './audit.js';

const HOLDER = `${os.hostname()}:${process.pid}`;

export function computeNextRun(s, from = new Date()) {
  const hour = Number(s.hour ?? 7);
  const base = new Date(from.getTime());
  const mk = (y, m, d) => {
    const last = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(d, last), hour, 0, 0, 0);
  };
  if (s.frequency === 'daily') {
    let t = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, 0, 0, 0);
    if (t <= base) t.setDate(t.getDate() + 1);
    return t;
  }
  if (s.frequency === 'weekly') {
    const wd = Number(s.weekday ?? 1);
    let t = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, 0, 0, 0);
    let add = (wd - t.getDay() + 7) % 7;
    t.setDate(t.getDate() + add);
    if (t <= base) t.setDate(t.getDate() + 7);
    return t;
  }
  const dom = Number(s.day_of_month ?? 1);
  const step = s.frequency === 'quarterly' ? 3 : 1;
  let y = base.getFullYear(), m = base.getMonth();
  if (s.frequency === 'quarterly') m = m - (m % 3);
  let t = mk(y, m, dom);
  while (t <= base) { m += step; if (m > 11) { m -= 12; y++; } t = mk(y, m, dom); }
  return t;
}

export function listSchedules(store) {
  return store.all('SELECT * FROM schedules ORDER BY active DESC, next_run_at').map((s) => ({ ...s, group_ids: parseJson(s.group_ids, []), lists: parseJson(s.lists, []) }));
}

export function saveSchedule(store, user, s) {
  const row = {
    name: String(s.name || '').trim() || 'Screening schedule',
    group_ids: JSON.stringify(s.group_ids || []),
    frequency: s.frequency || 'monthly',
    day_of_month: Number(s.day_of_month || 1),
    weekday: Number(s.weekday ?? 1),
    hour: Number(s.hour ?? 7),
    lists: s.lists?.length ? JSON.stringify(s.lists) : null,
    threshold: s.threshold ? Number(s.threshold) : null,
    active: s.active === false || s.active === 0 ? 0 : 1,
  };
  row.next_run_at = computeNextRun(row).toISOString();
  return store.tx(() => {
    if (s.id) {
      store.update('schedules', s.id, row);
      audit(store, user, 'schedule.updated', 'schedule', s.id, { frequency: row.frequency });
      return s.id;
    }
    const id = store.insert('schedules', { ...row, created_by: user, created_at: nowIso() });
    audit(store, user, 'schedule.created', 'schedule', id, { frequency: row.frequency });
    return id;
  });
}

export function deleteSchedule(store, user, id) {
  store.tx(() => { store.run('DELETE FROM schedules WHERE id = ?', id); audit(store, user, 'schedule.deleted', 'schedule', id); });
}

export function dueSchedules(store, now = new Date()) {
  return store.all('SELECT * FROM schedules WHERE active = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?', now.toISOString())
    .map((s) => ({ ...s, group_ids: parseJson(s.group_ids, []), lists: parseJson(s.lists, []) }));
}

export function markScheduleRun(store, id, runId) {
  const s = store.get('SELECT * FROM schedules WHERE id = ?', id);
  if (!s) return;
  store.update('schedules', id, { last_run_at: nowIso(), last_run_id: runId, next_run_at: computeNextRun(s, new Date()).toISOString() });
}

export function acquireLock(store, name, ttlMinutes = 120) {
  return store.tx(() => {
    const now = new Date();
    const cur = store.get('SELECT * FROM job_locks WHERE name = ?', name);
    if (cur && cur.expires_at > now.toISOString() && cur.holder !== HOLDER) return false;
    const exp = new Date(now.getTime() + ttlMinutes * 60000).toISOString();
    store.run('INSERT INTO job_locks(name, holder, acquired_at, expires_at) VALUES (?,?,?,?) ON CONFLICT(name) DO UPDATE SET holder = excluded.holder, acquired_at = excluded.acquired_at, expires_at = excluded.expires_at',
      name, HOLDER, now.toISOString(), exp);
    return true;
  });
}

export function releaseLock(store, name) {
  store.run('DELETE FROM job_locks WHERE name = ? AND holder = ?', name, HOLDER);
}

export function listsDueForUpdate(store, hours = 24) {
  const cutoff = new Date(Date.now() - hours * 3600000).toISOString();
  return store.all("SELECT * FROM list_sources WHERE enabled = 1 AND auto_update = 1 AND parser != 'custom' AND url IS NOT NULL AND (last_checked_at IS NULL OR last_checked_at < ?)", cutoff);
}

export function auditScheduler(store, msg, details) {
  audit(store, 'system', msg, 'scheduler', null, details);
}
