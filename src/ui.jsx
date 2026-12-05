import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { X, CheckCircle2, AlertTriangle, Info } from 'lucide-react';

// ---------------------------------------------------------------- API
export const api = (method, args) => window.ss.call(method, args);
export const onEvent = (ch, cb) => window.ss.on(ch, cb);

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export function useAsync(fn, deps = [], { auto = true } = {}) {
  const [state, setState] = useState({ loading: auto, data: null, error: null });
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const run = useCallback(async (...a) => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await fn(...a);
      if (mounted.current) setState({ loading: false, data, error: null });
      return data;
    } catch (e) {
      if (mounted.current) setState((s) => ({ ...s, loading: false, error: e }));
      throw e;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { if (auto) run().catch(() => {}); }, [run, auto]);
  return { ...state, reload: run, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

// re-load when other parts of the app announce changes
export function useChanged(cb, what = null) {
  useEffect(() => onEvent('changed', (d) => { if (!what || d.what === 'all' || d.what === what) cb(); }), [cb, what]);
}

// ---------------------------------------------------------------- format
export const fmtDate = (s) => (s ? new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (s) => (s ? new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export function fmtAgo(s) {
  if (!s) return 'never';
  const m = (Date.now() - new Date(s).getTime()) / 60000;
  if (m < 1) return 'just now';
  if (m < 60) return `${Math.round(m)} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
export const plural = (n, one, many = one + 's') => `${n ?? 0} ${n === 1 ? one : many}`;
export const shortUser = (u) => (u ? String(u).split('\\').pop() : '—');

// ---------------------------------------------------------------- toasts
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((kind, text) => {
    const id = Math.random();
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'error' ? 9000 : 4500);
  }, []);
  useEffect(() => onEvent('toast', (t) => push(t.kind, t.text)), [push]);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'error' ? <AlertTriangle size={17} /> : t.kind === 'success' ? <CheckCircle2 size={17} /> : <Info size={17} />}
            <div>{t.text}</div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// Run an action with error toast handling.
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, success) => {
    setBusy(true);
    try {
      const r = await fn();
      if (success) toast('success', typeof success === 'function' ? success(r) : success);
      return r;
    } catch (e) {
      toast('error', e.message);
      return undefined;
    } finally { setBusy(false); }
  }, [toast]);
  return [run, busy];
}

// ---------------------------------------------------------------- bits
export function Status({ value, children }) {
  const map = {
    clear: ['s-clear', 'No match'], potential: ['s-review', 'Possible match'], match: ['s-match', 'Confirmed match'], never: ['s-neutral', 'Not screened'],
    open: ['s-review', 'Open'], in_review: ['s-blue', 'In review'], pending_approval: ['s-review', 'Awaiting approval'], pending_signoff: ['s-match', 'Awaiting sign-off'], closed: ['s-neutral', 'Closed'],
    escalated: ['s-match', 'Escalated'], overdue: ['s-match', 'Overdue'], delegated: ['s-blue', 'Delegated'],
    false_positive: ['s-clear', 'False positive'], true_match: ['s-match', 'True match'], fresh: ['s-clear', 'Up to date'], stale: ['s-review', 'Out of date'],
    error: ['s-match', 'Update failed'], completed: ['s-clear', 'Completed'], running: ['s-blue', 'Running'], failed: ['s-match', 'Failed'],
    active: ['s-clear', 'Active'], inactive: ['s-neutral', 'Inactive'], erased: ['s-neutral', 'Erased'], high: ['s-match', 'High'], medium: ['s-review', 'Medium'], info: ['s-neutral', 'Info'],
  };
  const [cls, label] = map[value] || ['s-neutral', value || '—'];
  return <span className={`status ${cls}`}>{children || label}</span>;
}

export function scoreColor(s, th = 82) {
  if (s >= 95) return 'var(--match)';
  if (s >= th) return 'var(--review)';
  return 'var(--ink-3)';
}
export function ScoreBar({ score, threshold = 82 }) {
  if (score == null) return <span className="muted">—</span>;
  return (
    <span className="scorebar" title={`Score ${score} of 100 (alert threshold ${threshold})`}>
      <span className="track"><span className="fill" style={{ width: `${score}%`, background: scoreColor(score, threshold), display: 'block' }} /></span>
      <b>{Math.round(score)}</b>
    </span>
  );
}

export function Empty({ title, children, action }) {
  return <div className="empty"><h3>{title}</h3><div>{children}</div>{action}</div>;
}

export function Modal({ title, onClose, children, footer, wide = false, xwide = false }) {
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal ${wide ? 'wide' : ''} ${xwide ? 'xwide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head"><h2 className="grow">{title}</h2><button className="btn ghost icon" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ title, sub, onClose, children, actions }) {
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="drawer-wrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'}>
        <div className="drawer-head">
          <div className="grow"><h2>{title}</h2>{sub && <div className="muted" style={{ marginTop: 3 }}>{sub}</div>}</div>
          <div className="row">{actions}<button className="btn ghost icon" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}

export function Field({ label, hint, children }) {
  return <div className="field"><label>{label}</label>{children}{hint && <div className="hint">{hint}</div>}</div>;
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => <button key={t.id} role="tab" aria-selected={value === t.id} className={value === t.id ? 'on' : ''} onClick={() => onChange(t.id)}>{t.label}</button>)}
    </div>
  );
}

export function Seg({ options, value, onChange }) {
  return <div className="seg">{options.map((o) => <button key={o.id} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>{o.label}</button>)}</div>;
}

export function useConfirm() {
  const [state, setState] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setState({ ...opts, resolve })), []);
  const el = state ? (
    <Modal title={state.title} onClose={() => { state.resolve(false); setState(null); }}
      footer={<>
        <button className="btn" onClick={() => { state.resolve(false); setState(null); }}>Cancel</button>
        <button className={`btn ${state.danger ? 'danger solid' : 'primary'}`} onClick={() => { state.resolve(true); setState(null); }}>{state.confirm || 'Confirm'}</button>
      </>}>
      <div>{state.body}</div>
    </Modal>
  ) : null;
  return [confirm, el];
}

export function Pager({ total, limit, offset, onChange }) {
  if (total <= limit) return null;
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.ceil(total / limit);
  return (
    <div className="row" style={{ justifyContent: 'flex-end', padding: '10px 12px' }}>
      <span className="muted">{offset + 1}–{Math.min(total, offset + limit)} of {total}</span>
      <button className="btn sm" disabled={page <= 1} onClick={() => onChange(offset - limit)}>Previous</button>
      <button className="btn sm" disabled={page >= pages} onClick={() => onChange(offset + limit)}>Next</button>
    </div>
  );
}

export function CountrySelect({ value, onChange, multiple = false, placeholder = 'Any country' }) {
  const { info } = useApp();
  const list = info?.countries || [];
  if (multiple) {
    const vals = (value || '').split(',').filter(Boolean);
    return (
      <div className="col" style={{ gap: 6 }}>
        <div className="row wrap">{vals.map((v) => <span key={v} className="tag">{list.find((c) => c.code === v)?.name || v} <button className="btn ghost sm" style={{ padding: 0 }} onClick={() => onChange(vals.filter((x) => x !== v).join(','))} aria-label={`Remove ${v}`}>×</button></span>)}</div>
        <select className="input" value="" onChange={(e) => e.target.value && onChange([...vals, e.target.value].join(','))}>
          <option value="">Add country…</option>
          {list.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </div>
    );
  }
  return (
    <select className="input" value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {list.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </select>
  );
}

export function useCan() {
  const { info } = useApp();
  return useMemo(() => (perm) => !!info?.permissions?.includes(perm), [info]);
}

export const ENTITY = { person: 'Individual', organisation: 'Organisation', vessel: 'Vessel', aircraft: 'Aircraft', unknown: 'Unknown' };
export const KIND = { batch: 'Manual batch', scheduled: 'Scheduled', delta: 'List change', single: 'Single party', adhoc: 'Quick check' };

let SOURCE_CACHE = null;
export function useSourceNames() {
  const [map, setMap] = useState(SOURCE_CACHE || {});
  useEffect(() => {
    if (SOURCE_CACHE) return;
    api('lists.sources').then((rows) => { SOURCE_CACHE = Object.fromEntries(rows.map((r) => [r.id, r.name])); setMap(SOURCE_CACHE); }).catch(() => {});
  }, []);
  return (id) => map[id] || id;
}
