// Database layer: SQLite (built into Electron's Node runtime, no native modules).
// Designed to live on a shared network folder used by a small team:
//  - rollback journal (journal_mode=DELETE) because WAL does not work over SMB shares
//  - BEGIN IMMEDIATE write transactions + busy timeout so concurrent clients queue
//  - short transactions; long jobs commit in batches
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

export const SCHEMA_VERSION = 4;

const MIGRATIONS = [
  // v1
  `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT,
    email TEXT,
    roles TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 0,
    access_requested_at TEXT,
    created_at TEXT NOT NULL,
    last_login_at TEXT,
    last_machine TEXT
  );

  CREATE TABLE IF NOT EXISTS list_sources (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    issuer TEXT,
    kind TEXT NOT NULL DEFAULT 'sanctions',
    region TEXT,
    parser TEXT NOT NULL,
    url TEXT,
    headers TEXT,
    mapping TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    auto_update INTEGER NOT NULL DEFAULT 1,
    builtin INTEGER NOT NULL DEFAULT 0,
    license_note TEXT,
    description TEXT,
    last_checked_at TEXT,
    last_success_at TEXT,
    last_error TEXT,
    current_version_id INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS list_versions (
    id INTEGER PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES list_sources(id),
    fetched_at TEXT NOT NULL,
    published_at TEXT,
    origin TEXT,
    file_name TEXT,
    file_sha256 TEXT,
    file_size INTEGER,
    archive_path TEXT,
    entry_count INTEGER DEFAULT 0,
    added INTEGER DEFAULT 0,
    removed INTEGER DEFAULT 0,
    changed INTEGER DEFAULT 0,
    unchanged INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    fetched_by TEXT,
    note TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_versions_source ON list_versions(source_id, id);

  -- Temporal storage: an entry row is valid from version valid_from until (excluding) valid_to.
  CREATE TABLE IF NOT EXISTS list_entries (
    id INTEGER PRIMARY KEY,
    source_id TEXT NOT NULL,
    ext_id TEXT NOT NULL,
    valid_from INTEGER NOT NULL,
    valid_to INTEGER,
    content_hash TEXT NOT NULL,
    entity_type TEXT NOT NULL DEFAULT 'unknown',
    primary_name TEXT NOT NULL,
    programs TEXT,
    listed_on TEXT,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_entries_current ON list_entries(source_id, valid_to, ext_id);
  CREATE INDEX IF NOT EXISTS ix_entries_from ON list_entries(source_id, valid_from);

  CREATE TABLE IF NOT EXISTS list_names (
    entry_id INTEGER NOT NULL REFERENCES list_entries(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_norm TEXT NOT NULL,
    kind TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_names_entry ON list_names(entry_id);
  CREATE INDEX IF NOT EXISTS ix_names_norm ON list_names(name_norm);

  CREATE TABLE IF NOT EXISTS groups (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL DEFAULT 'other',
    description TEXT,
    purpose TEXT,
    lawful_basis TEXT,
    data_categories TEXT,
    retention_months INTEGER DEFAULT 24,
    lists TEXT,
    threshold INTEGER,
    owner TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    import_mapping TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT
  );

  CREATE TABLE IF NOT EXISTS subjects (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES groups(id),
    ext_ref TEXT,
    entity_type TEXT NOT NULL DEFAULT 'person',
    full_name TEXT NOT NULL,
    first_name TEXT,
    middle_name TEXT,
    last_name TEXT,
    aliases TEXT,
    dob TEXT,
    gender TEXT,
    nationality TEXT,
    country TEXT,
    id_numbers TEXT,
    registration_no TEXT,
    address TEXT,
    city TEXT,
    email TEXT,
    phone TEXT,
    role TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    inactive_since TEXT,
    retention_until TEXT,
    import_id INTEGER,
    data_hash TEXT,
    last_screened_at TEXT,
    last_result TEXT,
    last_best_score REAL,
    created_at TEXT NOT NULL,
    created_by TEXT,
    updated_at TEXT,
    updated_by TEXT,
    erased_at TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_subjects_group ON subjects(group_id, status);
  CREATE INDEX IF NOT EXISTS ix_subjects_ref ON subjects(group_id, ext_ref);

  CREATE TABLE IF NOT EXISTS imports (
    id INTEGER PRIMARY KEY,
    group_id INTEGER,
    kind TEXT NOT NULL DEFAULT 'subjects',
    file_name TEXT,
    file_sha256 TEXT,
    imported_at TEXT NOT NULL,
    imported_by TEXT,
    rows_total INTEGER, rows_imported INTEGER, rows_updated INTEGER, rows_rejected INTEGER,
    mapping TEXT,
    qc_summary TEXT
  );

  CREATE TABLE IF NOT EXISTS relations (
    id INTEGER PRIMARY KEY,
    from_subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    to_subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
    to_name TEXT,
    rel_type TEXT NOT NULL,
    ownership_pct REAL,
    notes TEXT,
    origin TEXT DEFAULT 'manual',
    created_at TEXT NOT NULL,
    created_by TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_rel_from ON relations(from_subject_id);
  CREATE INDEX IF NOT EXISTS ix_rel_to ON relations(to_subject_id);

  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    label TEXT,
    group_ids TEXT,
    schedule_id INTEGER,
    status TEXT NOT NULL DEFAULT 'running',
    started_at TEXT NOT NULL,
    finished_at TEXT,
    started_by TEXT,
    params TEXT,
    list_versions TEXT,
    subjects_screened INTEGER DEFAULT 0,
    potential_matches INTEGER DEFAULT 0,
    alerts_created INTEGER DEFAULT 0,
    suppressed INTEGER DEFAULT 0,
    error TEXT
  );

  CREATE TABLE IF NOT EXISTS run_results (
    id INTEGER PRIMARY KEY,
    run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    subject_id INTEGER,
    query TEXT,
    result TEXT NOT NULL,
    best_score REAL,
    hit_count INTEGER DEFAULT 0,
    hits TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_results_run ON run_results(run_id);
  CREATE INDEX IF NOT EXISTS ix_results_subject ON run_results(subject_id);

  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'name',
    run_id INTEGER,
    subject_id INTEGER,
    source_id TEXT,
    entry_id INTEGER,
    entry_ext_id TEXT,
    entry_hash TEXT,
    subject_hash TEXT,
    score REAL,
    matched_name TEXT,
    subject_name TEXT,
    explanation TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    priority TEXT DEFAULT 'normal',
    assigned_to TEXT,
    proposed_decision TEXT,
    proposed_reason TEXT,
    proposed_by TEXT,
    proposed_at TEXT,
    decision TEXT,
    decision_reason TEXT,
    decided_by TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_alerts_status ON alerts(status);
  CREATE INDEX IF NOT EXISTS ix_alerts_subject ON alerts(subject_id);

  CREATE TABLE IF NOT EXISTS alert_events (
    id INTEGER PRIMARY KEY,
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    ts TEXT NOT NULL,
    username TEXT,
    event TEXT NOT NULL,
    text TEXT
  );

  CREATE TABLE IF NOT EXISTS attachments (
    id INTEGER PRIMARY KEY,
    alert_id INTEGER REFERENCES alerts(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    mime TEXT,
    size INTEGER,
    sha256 TEXT,
    data BLOB,
    added_by TEXT,
    added_at TEXT NOT NULL
  );

  -- "Good guy" list: a reviewed false positive is not re-alerted while neither
  -- the subject data nor the list entry content changes.
  CREATE TABLE IF NOT EXISTS suppressions (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL,
    source_id TEXT NOT NULL,
    entry_ext_id TEXT NOT NULL,
    entry_hash TEXT NOT NULL,
    subject_hash TEXT NOT NULL,
    alert_id INTEGER,
    created_by TEXT,
    approved_by TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS ix_supp ON suppressions(subject_id, source_id, entry_ext_id, active);

  CREATE TABLE IF NOT EXISTS schedules (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    group_ids TEXT,
    frequency TEXT NOT NULL DEFAULT 'monthly',
    day_of_month INTEGER DEFAULT 1,
    weekday INTEGER DEFAULT 1,
    hour INTEGER DEFAULT 7,
    lists TEXT,
    threshold INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    last_run_id INTEGER,
    next_run_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS job_locks (
    name TEXT PRIMARY KEY,
    holder TEXT,
    acquired_at TEXT,
    expires_at TEXT
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY,
    ts TEXT NOT NULL,
    username TEXT,
    machine TEXT,
    action TEXT NOT NULL,
    object_type TEXT,
    object_id TEXT,
    details TEXT,
    prev_hash TEXT,
    hash TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_audit_ts ON audit_log(ts);

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY,
    ref TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    object_id TEXT,
    title TEXT,
    generated_by TEXT,
    generated_at TEXT NOT NULL,
    sha256 TEXT,
    file_name TEXT
  );

  CREATE TABLE IF NOT EXISTS gdpr_requests (
    id INTEGER PRIMARY KEY,
    type TEXT NOT NULL,
    subject_ref TEXT,
    subject_ids TEXT,
    requester TEXT,
    received_at TEXT NOT NULL,
    due_at TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    handled_by TEXT,
    closed_at TEXT,
    notes TEXT
  );
  `,
  // v2 (1.2.0): ad-hoc name checks with possible matches must be processed in the review queue
  `
  ALTER TABLE run_results ADD COLUMN handled_at TEXT;
  ALTER TABLE run_results ADD COLUMN handled_by TEXT;
  ALTER TABLE run_results ADD COLUMN handled_action TEXT;
  ALTER TABLE run_results ADD COLUMN handled_note TEXT;
  CREATE INDEX IF NOT EXISTS ix_results_pending ON run_results(result, handled_at);
  `,
  // v3 (1.4.0): management tier – work allocation with due dates, escalation to management,
  // management sign-off of confirmed matches and time-limited delegations of authority.
  (store) => {
    const addCols = (table, cols) => {
      const have = new Set(store.all(`PRAGMA table_info(${table})`).map((c) => c.name));
      for (const [name, type] of cols) if (!have.has(name)) store.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    };
    addCols('alerts', [['due_at', 'TEXT'], ['assigned_by', 'TEXT'], ['assigned_at', 'TEXT'], ['escalated_at', 'TEXT'], ['escalated_by', 'TEXT'],
      ['escalation_note', 'TEXT'], ['reviewed_by', 'TEXT'], ['reviewed_at', 'TEXT'], ['review_note', 'TEXT']]);
    addCols('run_results', [['assigned_to', 'TEXT'], ['assigned_by', 'TEXT'], ['assigned_at', 'TEXT'], ['due_at', 'TEXT']]);
    store.exec(`
      CREATE TABLE IF NOT EXISTS delegations (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE,
        role TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        reason TEXT,
        granted_by TEXT NOT NULL,
        granted_at TEXT NOT NULL,
        revoked_at TEXT,
        revoked_by TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_delegations_user ON delegations(username, ends_at);
      CREATE INDEX IF NOT EXISTS ix_alerts_assigned ON alerts(assigned_to, status);
    `);
  },
  // v4 (1.5.0): richer relations for consultants, staff and vendors – the role or title held,
  // the period (since / until), where the information comes from, and for a related party
  // that is not in a population its type, country and the direction of the link
  // (ext_dir 'in': the named party is <type> of our party; 'out': our party is <type> of it).
  (store) => {
    const have = new Set(store.all('PRAGMA table_info(relations)').map((c) => c.name));
    for (const [name, type] of [['role', 'TEXT'], ['since', 'TEXT'], ['until', 'TEXT'], ['source', 'TEXT'],
      ['ext_type', 'TEXT'], ['ext_country', 'TEXT'], ['ext_dir', "TEXT DEFAULT 'in'"]]) {
      if (!have.has(name)) store.exec(`ALTER TABLE relations ADD COLUMN ${name} ${type}`);
    }
  },
];

// node:sqlite cannot bind undefined/boolean/objects – coerce safely.
function bindable(v) {
  if (v === undefined) return null;
  if (v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'bigint' || typeof v === 'string') return v;
  if (v instanceof Uint8Array) return v;
  if (v instanceof Date) return v.toISOString();
  return JSON.stringify(v);
}

export class Store {
  constructor(file, { readOnly = false } = {}) {
    this.file = file;
    this.db = new DatabaseSync(file, { readOnly });
    this.cache = new Map();
    this.depth = 0;
    this.db.exec('PRAGMA busy_timeout = 20000');
    if (!readOnly) {
      this.db.exec('PRAGMA journal_mode = DELETE');
      this.db.exec('PRAGMA synchronous = FULL');
    }
    this.db.exec('PRAGMA foreign_keys = ON');
  }

  stmt(sql) {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }
  run(sql, ...params) { return this.stmt(sql).run(...params.map(bindable)); }
  get(sql, ...params) { return this.stmt(sql).get(...params.map(bindable)); }
  all(sql, ...params) { return this.stmt(sql).all(...params.map(bindable)); }
  exec(sql) { this.db.exec(sql); }
  insert(table, obj) {
    const keys = Object.keys(obj);
    const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
    return Number(this.run(sql, ...keys.map((k) => obj[k])).lastInsertRowid);
  }
  update(table, id, obj, idCol = 'id') {
    const keys = Object.keys(obj);
    if (!keys.length) return;
    const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE ${idCol} = ?`;
    return this.run(sql, ...keys.map((k) => obj[k]), id);
  }

  // Nested-safe write transaction. Outermost level takes the write lock immediately.
  tx(fn) {
    if (this.depth > 0) {
      const sp = `sp${this.depth}`;
      this.db.exec(`SAVEPOINT ${sp}`);
      this.depth++;
      try {
        const r = fn();
        this.db.exec(`RELEASE ${sp}`);
        return r;
      } catch (e) {
        this.db.exec(`ROLLBACK TO ${sp}`);
        this.db.exec(`RELEASE ${sp}`);
        throw e;
      } finally {
        this.depth--;
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    } finally {
      this.depth = 0;
    }
  }

  getMeta(key) { return this.get('SELECT value FROM meta WHERE key = ?', key)?.value ?? null; }
  setMeta(key, value) { this.run('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value); }

  getSetting(key, fallback = null) {
    const r = this.get('SELECT value FROM settings WHERE key = ?', key);
    if (!r) return fallback;
    try { return JSON.parse(r.value); } catch { return r.value; }
  }
  setSetting(key, value) {
    this.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value));
  }

  close() {
    try { this.db.close(); } catch { /* ignore */ }
  }
}

export function migrate(store) {
  store.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
  const current = Number(store.getMeta('schema_version') || 0);
  if (current > SCHEMA_VERSION) {
    throw new Error(`This database was created by a newer version of Varde (schema ${current}). Please update the application.`);
  }
  for (let v = current; v < SCHEMA_VERSION; v++) {
    store.tx(() => {
      const m = MIGRATIONS[v];
      if (typeof m === 'function') m(store); else store.exec(m);
      store.setMeta('schema_version', String(v + 1));
      if (v === 0) {
        store.setMeta('db_id', crypto.randomUUID());
        store.setMeta('created_at', new Date().toISOString());
      }
    });
  }
}

export function openStore(file, opts = {}) {
  const store = new Store(file, opts);
  if (!opts.readOnly) migrate(store);
  return store;
}

export const nowIso = () => new Date().toISOString();
export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

// Deterministic JSON for hashing (sorted keys).
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

export function parseJson(s, fallback = null) {
  if (s == null || s === '') return fallback;
  try { return JSON.parse(s); } catch { return fallback; }
}
