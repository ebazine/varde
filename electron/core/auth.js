// Identity, roles and permissions.
// Identity comes from the Windows session (DOMAIN\user). The first person to open a
// new database becomes administrator; everyone else requests access and an
// administrator grants roles.
import os from 'node:os';
import { nowIso } from './db.js';
import { audit } from './audit.js';

// Three tiers: leadership (administrator, manager), casework (screener, reviewer) and
// oversight (data protection officer, auditor, viewer).
export const ROLES = {
  admin: { label: 'Administrator', tier: 'leadership', desc: 'Full control: every role and user, matching and list settings, branding, automation and backups' },
  manager: { label: 'Manager', tier: 'leadership', desc: 'Allocates casework and due dates, grants and delegates casework roles, handles escalations and signs off confirmed matches' },
  screener: { label: 'Screener', tier: 'casework', desc: 'Manage populations, import data, run screenings, propose alert decisions' },
  reviewer: { label: 'Reviewer (second line)', tier: 'casework', desc: 'Approve or reject proposed alert decisions (four-eyes)' },
  dpo: { label: 'Data protection officer', tier: 'oversight', desc: 'Retention, erasure, data subject requests, records of processing' },
  auditor: { label: 'Auditor', tier: 'oversight', desc: 'Read-only access to everything including the audit trail and team workload' },
  viewer: { label: 'Viewer', tier: 'oversight', desc: 'Dashboard and list status only – no personal data' },
};
export const TIERS = {
  leadership: 'Leadership',
  casework: 'Casework',
  oversight: 'Oversight',
};

// Roles a manager may grant, remove or delegate. Administrator, manager and data protection
// officer are appointments made by an administrator.
export const MANAGER_GRANTABLE = ['screener', 'reviewer', 'auditor', 'viewer'];
export const MAX_DELEGATION_DAYS = 90;

// An administrator holds every permission; the lists below name the other roles.
const P = {
  'dashboard.view': ['manager', 'screener', 'reviewer', 'dpo', 'auditor', 'viewer'],
  'lists.view': ['manager', 'screener', 'reviewer', 'dpo', 'auditor', 'viewer'],
  'lists.update': ['screener'],
  'lists.manage': [],
  'population.view': ['manager', 'screener', 'reviewer', 'dpo', 'auditor'],
  'population.edit': ['screener'],
  'relations.edit': ['screener'],
  'screening.run': ['screener', 'reviewer'],
  'screening.view': ['manager', 'screener', 'reviewer', 'dpo', 'auditor'],
  'schedules.manage': ['screener'],
  'alerts.view': ['manager', 'screener', 'reviewer', 'dpo', 'auditor'],
  'alerts.propose': ['screener', 'reviewer'],
  'alerts.approve': ['reviewer'],
  'alerts.escalate': ['screener', 'reviewer'],
  'alerts.signoff': ['manager'],
  'work.allocate': ['manager'],
  'team.view': ['manager', 'auditor'],
  'authority.grant': ['manager'],
  'reports.generate': ['manager', 'screener', 'reviewer', 'dpo', 'auditor'],
  // network exports carry personal data out of Varde for investigation in other tools
  'graph.export': ['manager', 'screener', 'reviewer'],
  'gdpr.view': ['dpo', 'auditor'],
  'gdpr.manage': ['dpo'],
  'audit.view': ['manager', 'dpo', 'auditor'],
  'users.manage': [],
  'settings.manage': [],
  'backup.run': ['dpo'],
};
export const PERMISSIONS = P;

export function currentIdentity() {
  const user = os.userInfo().username;
  const domain = process.env.USERDOMAIN || os.hostname();
  return { username: `${domain}\\${user}`.toLowerCase(), display: user, machine: os.hostname() };
}

// Roles a person holds permanently (as stored on the user record).
export function baseRolesOf(user) {
  return String(user?.base_roles ?? user?.roles ?? '').split(',').map((r) => r.trim()).filter(Boolean);
}

// Effective roles: permanent roles plus any delegation in force (see loadUser).
export function rolesOf(user) {
  return String(user?.roles || '').split(',').map((r) => r.trim()).filter(Boolean);
}

export function can(user, perm) {
  if (!user || !user.active) return false;
  const allowed = P[perm];
  if (!allowed) return false;
  const roles = rolesOf(user);
  return roles.includes('admin') || roles.some((r) => allowed.includes(r));
}

// Delegations in force at `at` for one person (or everyone when username is null).
export function activeDelegations(store, username = null, at = nowIso()) {
  const hasTable = store.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'delegations'");
  if (!hasTable) return [];
  return username
    ? store.all('SELECT * FROM delegations WHERE lower(username) = lower(?) AND revoked_at IS NULL AND starts_at <= ? AND ends_at > ? ORDER BY ends_at', username, at, at)
    : store.all('SELECT * FROM delegations WHERE revoked_at IS NULL AND starts_at <= ? AND ends_at > ? ORDER BY ends_at', at, at);
}

// Load a user with effective roles: `roles` includes delegated roles, `base_roles` keeps the
// permanent ones and `delegations` lists what is delegated and until when.
export function loadUser(store, username) {
  const row = store.get('SELECT * FROM users WHERE username = ?', username);
  if (!row) return null;
  const base = baseRolesOf(row);
  const dels = row.active ? activeDelegations(store, row.username) : [];
  const eff = [...new Set([...base, ...dels.map((d) => d.role)])];
  return { ...row, base_roles: base.join(','), roles: eff.join(','), delegations: dels };
}

// What one person may grant to another. Administrators may grant any role; managers may
// grant casework and oversight roles, but not to themselves and not to other managers or
// administrators. Returns null when allowed, otherwise the reason.
export function grantRefusal(actor, target, roles, { delegation = false } = {}) {
  const mine = rolesOf(actor);
  if (mine.includes('admin')) {
    if (delegation && roles.includes('admin')) return 'Administrator rights cannot be delegated for a period – make the person an administrator instead.';
    return null;
  }
  if (!mine.includes('manager')) return 'Only a manager or an administrator can change who may do what.';
  if (target && String(target.username).toLowerCase() === String(actor.username).toLowerCase()) return 'You cannot change your own roles – ask another manager or an administrator.';
  const theirs = baseRolesOf(target);
  if (theirs.some((r) => r === 'admin' || r === 'manager' || r === 'dpo') && !delegation) return 'Only an administrator can change the roles of an administrator, manager or data protection officer.';
  const bad = roles.filter((r) => !MANAGER_GRANTABLE.includes(r));
  if (bad.length) return `Only an administrator can grant ${bad.map((r) => ROLES[r]?.label || r).join(', ')}.`;
  return null;
}

export function permissionsOf(user) {
  return Object.keys(P).filter((perm) => can(user, perm));
}

export class PermissionError extends Error {
  constructor(perm) {
    super(P[perm] && !P[perm].length
      ? `Only an administrator can do this (${perm}).`
      : `You do not have permission to do this (${perm}). Ask a manager or an administrator for the right role.`);
    this.code = 'EPERM';
  }
}

export function require_(user, perm) {
  if (!can(user, perm)) throw new PermissionError(perm);
}

// Called at startup. Returns the user row (possibly inactive = pending access).
export function signIn(store, identity) {
  return store.tx(() => {
    let user = store.get('SELECT * FROM users WHERE username = ?', identity.username);
    const count = store.get('SELECT COUNT(*) c FROM users WHERE active = 1').c;
    if (!user && count === 0) {
      const id = store.insert('users', {
        username: identity.username,
        display_name: identity.display,
        roles: 'admin',
        active: 1,
        created_at: nowIso(),
      });
      audit(store, identity.username, 'user.bootstrap_admin', 'user', id);
      user = store.get('SELECT * FROM users WHERE id = ?', id);
    }
    if (user && user.active) {
      store.run('UPDATE users SET last_login_at = ?, last_machine = ? WHERE id = ?', nowIso(), identity.machine, user.id);
      audit(store, user.username, 'session.start', 'user', user.id, { machine: identity.machine, ...(identity.version ? { version: identity.version } : {}) });
    }
    return user || null;
  });
}

export function requestAccess(store, identity, { displayName, email, note } = {}) {
  return store.tx(() => {
    const existing = store.get('SELECT * FROM users WHERE username = ?', identity.username);
    if (existing) {
      store.run('UPDATE users SET access_requested_at = ?, display_name = COALESCE(?, display_name), email = COALESCE(?, email) WHERE id = ?',
        nowIso(), displayName || null, email || null, existing.id);
      return existing.id;
    }
    const id = store.insert('users', {
      username: identity.username,
      display_name: displayName || identity.display,
      email: email || null,
      roles: '',
      active: 0,
      access_requested_at: nowIso(),
      created_at: nowIso(),
    });
    audit(store, identity.username, 'user.access_requested', 'user', id, note ? { note: 'provided' } : null);
    return id;
  });
}
