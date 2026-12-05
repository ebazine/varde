import React from 'react';

// Token alignment: each aligned pair shares a column, so the eye reads straight down
// from the screened name to the listed name; the connector carries the similarity.
export function Alignment({ ex, topLabel = 'Screened', bottomLabel = 'Listed' }) {
  if (!ex) return null;
  if (ex.relation) return <p>{ex.relation.text}</p>;
  const pairs = ex.pairs || [];
  const unA = ex.unmatchedQuery || [];
  const unB = ex.unmatchedList || [];
  const lineColor = (s) => (s >= 0.97 ? 'var(--ink-2)' : s >= 0.85 ? 'var(--review)' : 'var(--ink-3)');
  return (
    <div className="alignment" role="table" aria-label="Name token alignment">
      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '0 14px', alignItems: 'stretch' }}>
        <div className="col" style={{ justifyContent: 'space-between', paddingTop: 6, paddingBottom: 6 }}>
          <span className="small muted">{topLabel}</span>
          <span className="small muted">{bottomLabel}</span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 10px' }}>
          {pairs.map((p, i) => (
            <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <span className={`tok ${p.s >= 0.97 ? 'm-hi' : 'm-mid'}`}>{p.a}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30 }}>
                <span style={{ width: 2, height: '100%', background: lineColor(p.s), borderRadius: 1 }} />
                <span className="small" style={{ color: lineColor(p.s), fontWeight: 650 }}>{Math.round(p.s * 100)}%</span>
              </span>
              <span className={`tok ${p.s >= 0.97 ? 'm-hi' : 'm-mid'}`}>{p.b}</span>
            </div>
          ))}
          {(unA.length > 0 || unB.length > 0) && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <span className="row" style={{ gap: 6 }}>{unA.map((t, i) => <span key={i} className="tok un" title="No counterpart in the listed name">{t}</span>)}{!unA.length && <span className="tok un" style={{ visibility: 'hidden' }}>·</span>}</span>
              <span className="small muted" style={{ height: 30, display: 'flex', alignItems: 'center' }}>not matched</span>
              <span className="row" style={{ gap: 6 }}>{unB.map((t, i) => <span key={i} className="tok un" title="No counterpart in the screened name">{t}</span>)}{!unB.length && <span className="tok un" style={{ visibility: 'hidden' }}>·</span>}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function Factors({ ex }) {
  if (!ex || ex.relation) return null;
  const rows = [{ label: `Name similarity${ex.matchedKind && ex.matchedKind !== 'primary' ? ` (matched a ${ex.matchedKind === 'weak' ? 'low-quality alias' : ex.matchedKind === 'script' ? 'non-Latin script name' : 'alias'})` : ''}`, value: ex.nameScore, base: true }, ...(ex.factors || [])];
  return (
    <div>
      {rows.map((f, i) => (
        <div className="factor" key={i}>
          <span>{f.label}</span>
          {f.base ? (
            <span className="fbar" style={{ background: 'var(--surface-2)' }}><span style={{ left: 0, width: `${f.value}%`, background: 'var(--blue)' }} /></span>
          ) : (
            <span className="fbar delta" title={`${f.delta > 0 ? '+' : ''}${Math.round(f.delta)} points`}>
              <span style={f.delta >= 0
                ? { left: '50%', width: `${Math.min(50, (Math.abs(f.delta) / 35) * 50)}%`, background: 'var(--clear)' }
                : { right: '50%', width: `${Math.min(50, (Math.abs(f.delta) / 35) * 50)}%`, background: 'var(--match)' }} />
            </span>
          )}
          <b className="right">{f.base ? Math.round(f.value) : `${f.delta > 0 ? '+' : ''}${Math.round(f.delta)}`}</b>
        </div>
      ))}
      <div className="factor" style={{ borderTop: '2px solid var(--rule-strong)' }}><b>Overall score</b><span /><b className="right">{Math.round(ex.final)}</b></div>
    </div>
  );
}
