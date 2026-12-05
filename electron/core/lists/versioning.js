// List versioning. Entries are stored temporally (valid_from / valid_to version ids)
// so every screening can be reproduced against the exact list content it used,
// and each update yields an exact diff (added / changed / removed).
import { sha256, stableStringify, nowIso, parseJson } from '../db.js';
import { normalizeText } from '../matching/normalize.js';
import { audit } from '../audit.js';

export class ListIntegrityError extends Error {}

export function insertEntry(store, sourceId, e, hash, vid) {
  const primary = (e.names.find((n) => n.kind === 'primary') || e.names[0]).full;
  const id = store.insert('list_entries', {
    source_id: sourceId,
    ext_id: e.extId,
    valid_from: vid,
    valid_to: null,
    content_hash: hash,
    entity_type: e.entityType,
    primary_name: primary,
    programs: (e.programs || []).join('; ').slice(0, 500),
    listed_on: e.listedOn || null,
    data: JSON.stringify(e),
  });
  for (const n of e.names) {
    store.run('INSERT INTO list_names (entry_id, name, name_norm, kind) VALUES (?,?,?,?)', id, n.full, normalizeText(n.full), n.kind);
  }
  return id;
}

export function applyListVersion(store, sourceId, parsed, meta = {}, onProgress = () => {}) {
  const { user = 'system', origin = 'download', fileName = null, sha = null, size = null, archivePath = null, force = false } = meta;
  const src = store.get('SELECT * FROM list_sources WHERE id = ?', sourceId);
  if (!src) throw new Error(`Unknown list source ${sourceId}`);
  const entries = parsed.entries || [];
  const currentCount = store.get('SELECT COUNT(*) c FROM list_entries WHERE source_id = ? AND valid_to IS NULL', sourceId).c;

  if (src.current_version_id && sha) {
    const cv = store.get('SELECT * FROM list_versions WHERE id = ?', src.current_version_id);
    if (cv?.file_sha256 === sha) {
      store.run('UPDATE list_sources SET last_checked_at = ?, last_success_at = ?, last_error = NULL WHERE id = ?', nowIso(), nowIso(), sourceId);
      return { unchanged: true, versionId: cv.id, added: 0, changed: 0, removed: 0, unchanged_count: currentCount };
    }
  }
  if (!force) {
    if (!entries.length) throw new ListIntegrityError('The file contained no list entries, so it was not applied. Check the source URL or format.');
    if (currentCount >= 50 && entries.length < currentCount * 0.5) {
      throw new ListIntegrityError(`The new file has ${entries.length} entries against ${currentCount} today (more than 50 % fewer). It was not applied in case the download is incomplete. Use "Import anyway" if the reduction is genuine.`);
    }
  }

  const result = store.tx(() => {
    const vid = store.insert('list_versions', {
      source_id: sourceId, fetched_at: nowIso(), published_at: parsed.publishedAt || null, origin, file_name: fileName,
      file_sha256: sha, file_size: size, archive_path: archivePath, status: 'staging', fetched_by: user,
      note: parsed.format || null,
    });
    const cur = new Map(store.all('SELECT id, ext_id, content_hash FROM list_entries WHERE source_id = ? AND valid_to IS NULL', sourceId).map((r) => [r.ext_id, r]));
    let added = 0, changed = 0, unchanged = 0, removed = 0, done = 0;
    onProgress({ phase: 'applying', done: 0, total: entries.length });
    for (const e of entries) {
      if (++done % 250 === 0) onProgress({ phase: 'applying', done, total: entries.length });
      const hash = sha256(stableStringify(e));
      const prev = cur.get(e.extId);
      if (prev) {
        cur.delete(e.extId);
        if (prev.content_hash === hash) { unchanged++; continue; }
        store.run('UPDATE list_entries SET valid_to = ? WHERE id = ?', vid, prev.id);
        changed++;
      } else added++;
      insertEntry(store, sourceId, e, hash, vid);
    }
    for (const prev of cur.values()) {
      store.run('UPDATE list_entries SET valid_to = ? WHERE id = ?', vid, prev.id);
      removed++;
    }
    store.run("UPDATE list_versions SET status = 'superseded' WHERE source_id = ? AND status = 'active'", sourceId);
    store.update('list_versions', vid, { status: 'active', entry_count: entries.length, added, changed, removed, unchanged });
    store.update('list_sources', sourceId, { current_version_id: vid, last_checked_at: nowIso(), last_success_at: nowIso(), last_error: null }, 'id');
    audit(store, user, 'list.version_applied', 'list_source', sourceId, { versionId: vid, origin, added, changed, removed, unchanged, entries: entries.length, sha256: sha });
    return { versionId: vid, added, changed, removed, unchanged_count: unchanged, entries: entries.length };
  });
  return result;
}

export function versionDiff(store, versionId, { limit = 2000 } = {}) {
  const v = store.get('SELECT * FROM list_versions WHERE id = ?', versionId);
  if (!v) throw new Error('Version not found');
  const fromRows = store.all(`SELECT e.id, e.ext_id, e.primary_name, e.entity_type, e.programs,
      (SELECT COUNT(*) FROM list_entries p WHERE p.source_id = e.source_id AND p.ext_id = e.ext_id AND p.valid_to = e.valid_from) AS was_changed
    FROM list_entries e WHERE e.source_id = ? AND e.valid_from = ? LIMIT ?`, v.source_id, versionId, limit);
  const removedRows = store.all(`SELECT e.id, e.ext_id, e.primary_name, e.entity_type, e.programs FROM list_entries e
    WHERE e.source_id = ? AND e.valid_to = ? AND NOT EXISTS (SELECT 1 FROM list_entries n WHERE n.source_id = e.source_id AND n.ext_id = e.ext_id AND n.valid_from = e.valid_to) LIMIT ?`,
  v.source_id, versionId, limit);
  return {
    version: v,
    added: fromRows.filter((r) => !r.was_changed),
    changed: fromRows.filter((r) => r.was_changed),
    removed: removedRows,
  };
}

// Entries valid at a given version of a source (null = current).
export function entriesAt(store, sourceId, versionId = null) {
  if (!versionId) return store.all('SELECT id, source_id, ext_id, content_hash, entity_type, primary_name, data FROM list_entries WHERE source_id = ? AND valid_to IS NULL', sourceId);
  return store.all(`SELECT id, source_id, ext_id, content_hash, entity_type, primary_name, data FROM list_entries
    WHERE source_id = ? AND valid_from <= ? AND (valid_to IS NULL OR valid_to > ?)`, sourceId, versionId, versionId);
}

export function getEntry(store, id) {
  const r = store.get('SELECT * FROM list_entries WHERE id = ?', id);
  if (!r) return null;
  return { ...r, data: parseJson(r.data, {}) };
}

export function searchEntries(store, { q = '', sourceId = null, type = null, limit = 100, offset = 0 } = {}) {
  const norm = normalizeText(q);
  const where = ['e.valid_to IS NULL'];
  const p = [];
  if (sourceId) { where.push('e.source_id = ?'); p.push(sourceId); }
  if (type) { where.push('e.entity_type = ?'); p.push(type); }
  if (norm) { where.push('e.id IN (SELECT entry_id FROM list_names WHERE name_norm LIKE ?)'); p.push(`%${norm}%`); }
  const w = 'WHERE ' + where.join(' AND ');
  const total = store.get(`SELECT COUNT(*) c FROM list_entries e ${w}`, ...p).c;
  const rows = store.all(`SELECT e.id, e.source_id, e.ext_id, e.entity_type, e.primary_name, e.programs, e.listed_on FROM list_entries e ${w}
    ORDER BY e.primary_name LIMIT ? OFFSET ?`, ...p, limit, offset);
  return { total, rows };
}

// Incremental change to a list (own lists): add or update some entries and remove others,
// as one new version. Unlisted entries stay as they are. Returns the diff counts.
export function applyListChanges(store, sourceId, { upserts = [], removals = [] }, meta = {}) {
  const { user = 'system', origin = 'manual', note = null, fileName = null, sha = null, size = null } = meta;
  const src = store.get('SELECT * FROM list_sources WHERE id = ?', sourceId);
  if (!src) throw new Error(`Unknown list source ${sourceId}`);
  return store.tx(() => {
    const cur = new Map(store.all('SELECT id, ext_id, content_hash FROM list_entries WHERE source_id = ? AND valid_to IS NULL', sourceId).map((r) => [r.ext_id, r]));
    const byId = new Map();
    for (const e of upserts) byId.set(e.extId, e); // last one wins
    const toAdd = [], toChange = [], toRemove = [];
    for (const e of byId.values()) {
      const hash = sha256(stableStringify(e));
      const prev = cur.get(e.extId);
      if (!prev) toAdd.push({ e, hash });
      else if (prev.content_hash !== hash) toChange.push({ e, hash, prev });
    }
    for (const extId of new Set(removals)) {
      const prev = cur.get(extId);
      if (prev && !byId.has(extId)) toRemove.push(prev);
    }
    if (!toAdd.length && !toChange.length && !toRemove.length) return { noChange: true, added: 0, changed: 0, removed: 0 };
    const vid = store.insert('list_versions', {
      source_id: sourceId, fetched_at: nowIso(), origin, file_name: fileName, file_sha256: sha, file_size: size,
      status: 'staging', fetched_by: user, note,
    });
    for (const { e, hash } of toAdd) insertEntry(store, sourceId, e, hash, vid);
    for (const { e, hash, prev } of toChange) {
      store.run('UPDATE list_entries SET valid_to = ? WHERE id = ?', vid, prev.id);
      insertEntry(store, sourceId, e, hash, vid);
    }
    for (const prev of toRemove) store.run('UPDATE list_entries SET valid_to = ? WHERE id = ?', vid, prev.id);
    const count = store.get('SELECT COUNT(*) c FROM list_entries WHERE source_id = ? AND valid_to IS NULL', sourceId).c;
    store.run("UPDATE list_versions SET status = 'superseded' WHERE source_id = ? AND status = 'active'", sourceId);
    const r = { added: toAdd.length, changed: toChange.length, removed: toRemove.length };
    store.update('list_versions', vid, { status: 'active', entry_count: count, ...r, unchanged: count - r.added - r.changed });
    store.update('list_sources', sourceId, { current_version_id: vid, last_checked_at: nowIso(), last_success_at: nowIso(), last_error: null }, 'id');
    audit(store, user, 'list.entries_changed', 'list_source', sourceId, { versionId: vid, origin, ...r });
    return { versionId: vid, ...r, entries: count };
  });
}
