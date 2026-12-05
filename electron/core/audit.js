// Tamper-evident audit trail. Each row's hash covers the previous row's hash,
// so any edit or deletion in the middle of the log breaks the chain.
// GDPR by design: details never contain names or other personal data – only
// object ids, field names and counts – so the log can be kept after erasure.
import os from 'node:os';
import { sha256, nowIso } from './db.js';

const MACHINE = os.hostname();

function rowPayload(r) {
  return JSON.stringify([r.ts, r.username, r.machine, r.action, r.object_type, r.object_id, r.details]);
}

export function audit(store, user, action, objectType = null, objectId = null, details = null) {
  return store.tx(() => {
    const prev = store.get('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1');
    const row = {
      ts: nowIso(),
      username: user || 'system',
      machine: MACHINE,
      action,
      object_type: objectType,
      object_id: objectId == null ? null : String(objectId),
      details: details == null ? null : JSON.stringify(details),
    };
    const prevHash = prev?.hash || 'GENESIS';
    row.prev_hash = prevHash;
    row.hash = sha256(prevHash + rowPayload(row));
    return store.insert('audit_log', row);
  });
}

export function verifyAudit(store) {
  let prevHash = 'GENESIS';
  let count = 0;
  let brokenAt = null;
  const it = store.db.prepare('SELECT * FROM audit_log ORDER BY id').iterate();
  for (const r of it) {
    count++;
    const expected = sha256(prevHash + rowPayload(r));
    if (r.prev_hash !== prevHash || r.hash !== expected) {
      brokenAt = r.id;
      break;
    }
    prevHash = r.hash;
  }
  return { ok: brokenAt === null, count, brokenAt, lastHash: prevHash };
}

export function queryAudit(store, { from, to, user, action, objectType, objectId, limit = 500, offset = 0 } = {}) {
  const where = [];
  const p = [];
  if (from) { where.push('ts >= ?'); p.push(from); }
  if (to) { where.push('ts <= ?'); p.push(to + 'T23:59:59.999Z'); }
  if (user) { where.push('username LIKE ?'); p.push(`%${user}%`); }
  if (action) { where.push('action LIKE ?'); p.push(`%${action}%`); }
  if (objectType) { where.push('object_type = ?'); p.push(objectType); }
  if (objectId) { where.push('object_id = ?'); p.push(String(objectId)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = store.get(`SELECT COUNT(*) c FROM audit_log ${w}`, ...p).c;
  const rows = store.all(`SELECT * FROM audit_log ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, ...p, limit, offset);
  return { total, rows };
}
