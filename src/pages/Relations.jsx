import React, { useEffect, useRef, useState } from 'react';
import cytoscape from 'cytoscape';
import { Search, Play, Printer, Upload, Plus, Share2 } from 'lucide-react';
import { api, useAsync, useApp, useAction, useCan, Status, Empty, Modal, Field, Seg, plural } from '../ui.jsx';
import { LinkModal } from '../components/Links.jsx';

const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export default function Relations({ params }) {
  const can = useCan();
  const { go } = useApp();
  const [subjectId, setSubjectId] = useState(params.subject ? Number(params.subject) : null);
  useEffect(() => { if (params.subject) setSubjectId(Number(params.subject)); }, [params.subject]);
  const [q, setQ] = useState('');
  const { data: rels, reload: reloadRels } = useAsync(() => api('relations.list'), []);
  const { data: found } = useAsync(() => (q.length > 1 ? api('relations.searchSubjects', { q }) : Promise.resolve([])), [q]);
  const [assess, setAssess] = useState(null);
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(null);
  const [run, busy] = useAction();
  const [graphKey, setGraphKey] = useState(0);
  const [exporting, setExporting] = useState(false);

  const withRelations = rels ? [...new Map(rels.flatMap((r) => [[r.from_subject_id, r.from_name], ...(r.to_subject_id ? [[r.to_subject_id, r.to_subject_name]] : [])])).entries()] : [];
  useEffect(() => { if (!subjectId && withRelations.length) setSubjectId(withRelations[0][0]); }, [rels]); // eslint-disable-line

  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Relations</h1><div className="sub">The companies your consultants and staff work for or through, and the owners, directors and associates behind your vendors and partners. The assessment applies the EU, UK and US ownership-and-control rules, and flags anyone working through a listed company.</div></div>
        {can('relations.edit') && <button className="btn" onClick={() => setImporting(true)}><Upload size={15} /> Import relations</button>}
        {can('graph.export') && <button className="btn" onClick={() => setExporting(true)}><Share2 size={15} /> Export network</button>}
        {can('reports.generate') && <button className="btn" onClick={() => run(() => api('reports.relations'), (r) => `Report ${r.ref} saved`)}><Printer size={15} /> Report</button>}
        {can('screening.run') && <button className="btn primary" disabled={busy} onClick={() => run(() => api('relations.assess', { createAlerts: false })).then(setAssess)}><Play size={15} /> Assess relations</button>}
      </div>
      {assess && (
        <section className="panel mb">
          <div className="panel-head"><h3 className="grow">Assessment – {assess.findings.length} finding{assess.findings.length === 1 ? '' : 's'} across {assess.relations} relations</h3>
            {can('screening.run') && assess.findings.some((f) => f.level !== 'info') && <button className="btn sm primary" onClick={() => run(() => api('relations.assess', { createAlerts: true }), (r) => `${r.alertsCreated} relationship alert(s) created for review`).then(setAssess)}>Create alerts for high and medium findings</button>}
          </div>
          <div className="panel-body">
            {assess.findings.length ? assess.findings.map((f, i) => (
              <div key={i} className="row" style={{ padding: '6px 0', alignItems: 'flex-start', borderBottom: '1px solid var(--rule)' }}>
                <Status value={f.level} />
                <button className="btn ghost sm" style={{ fontWeight: 650 }} onClick={() => setSubjectId(f.subjectId)}>{f.subjectName}</button>
                <span className="grow">{f.text}</span>
              </div>
            )) : <p className="muted">No ownership, control or association risks found based on current alert decisions.</p>}
          </div>
        </section>
      )}
      <div className="split">
        <div className="panel" style={{ alignSelf: 'start', overflow: 'hidden' }}>
          <div className="panel-body" style={{ paddingBottom: 8 }}><div className="quick" style={{ maxWidth: 'none' }}><Search size={15} className="muted" /><input placeholder="Find any party" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
          {(q.length > 1 ? (found || []).map((f) => [f.id, f.full_name]) : withRelations).map(([id, name]) => (
            <button key={id} className={`list-btn ${subjectId === id ? 'on' : ''}`} onClick={() => setSubjectId(id)}>{name}</button>
          ))}
          {!q && !withRelations.length && <p className="muted small" style={{ padding: 12 }}>No relations recorded yet. Open a party and add its owners and directors, or import a relations file.</p>}
        </div>
        <div className="col">
          {subjectId ? <>
            <div className="row">
              <div className="legend grow">
                <span><i style={{ background: 'var(--surface)', border: '2px solid var(--ink-3)' }} />Your party</span>
                <span><i style={{ background: 'var(--surface-2)', border: '2px dashed var(--ink-3)' }} />Not in the system</span>
                <span><i style={{ background: 'var(--review)' }} />Possible match</span>
                <span><i style={{ background: 'var(--match)' }} />Confirmed / listed</span>
                <span><i className="sq" style={{ background: 'var(--match-soft)', border: '2px solid var(--match)' }} />List entry</span>
                <span><i className="ln" style={{ borderTop: '2px solid var(--blue)' }} />Work link</span>
                <span><i className="ln" style={{ borderTop: '2px dotted var(--ink-3)' }} />Ended</span>
              </div>
              <button className="btn sm" onClick={() => go('populations', { subject: subjectId })}>Open party</button>
              {can('graph.export') && <button className="btn sm" onClick={() => setExporting(true)}><Share2 size={13} /> Export</button>}
              {can('relations.edit') && <button className="btn sm" onClick={async () => setAdding(await api('subjects.get', { id: subjectId }))}><Plus size={13} /> Link company or person</button>}
            </div>
            <Graph key={`${subjectId}-${graphKey}`} subjectId={subjectId} onPick={setSubjectId} />
          </> : <div className="panel"><Empty title="Choose a party">Pick a party on the left to see its network.</Empty></div>}
        </div>
      </div>
      {importing && <ImportRelations onClose={() => { setImporting(false); reloadRels(); setGraphKey((k) => k + 1); }} />}
      {adding && <LinkModal subject={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); reloadRels(); setGraphKey((k) => k + 1); }} />}
      {exporting && <ExportNetwork subjectId={subjectId} onClose={() => setExporting(false)} />}
    </>
  );
}

function Graph({ subjectId, onPick }) {
  const ref = useRef(null);
  const { data } = useAsync(() => api('relations.graph', { subjectId }), [subjectId]);
  useEffect(() => {
    if (!data || !ref.current) return undefined;
    const c = { ink: cssVar('--ink'), ink3: cssVar('--ink-3'), surface: cssVar('--surface'), surface2: cssVar('--surface-2'), review: cssVar('--review'), match: cssVar('--match'), matchSoft: cssVar('--match-soft'), clear: cssVar('--clear'), blue: cssVar('--blue') };
    const cy = cytoscape({
      container: ref.current,
      elements: [
        ...data.nodes.map((n) => ({ data: { ...n, label: n.label, root: n.subjectId === subjectId ? 1 : 0 } })),
        ...data.edges.map((e) => ({ data: e })),
      ],
      style: [
        { selector: 'node', style: { label: 'data(label)', 'font-family': 'Atkinson Hyperlegible Next Variable, Segoe UI', 'font-size': 11, color: c.ink, 'text-valign': 'bottom', 'text-margin-y': 6, 'text-wrap': 'wrap', 'text-max-width': 140, width: 34, height: 34, 'background-color': c.surface, 'border-width': 2, 'border-color': c.ink3 } },
        { selector: 'node[type = "organisation"]', style: { shape: 'round-rectangle', width: 40, height: 30 } },
        { selector: 'node[kind = "external"]', style: { 'background-color': c.surface2, 'border-style': 'dashed' } },
        { selector: 'node[status = "potential"]', style: { 'background-color': c.review, 'border-color': c.review } },
        { selector: 'node[status = "listed"]', style: { 'background-color': c.match, 'border-color': c.match } },
        { selector: 'node[kind = "listed"], node[kind = "list_link"]', style: { shape: 'tag', 'background-color': c.matchSoft, 'border-color': c.match, width: 30, height: 30 } },
        { selector: 'node[root = 1]', style: { 'border-width': 4, 'border-color': c.blue, width: 46, height: 46, 'font-weight': 700 } },
        { selector: 'edge', style: { width: 1.6, 'line-color': c.ink3, 'target-arrow-color': c.ink3, 'target-arrow-shape': 'triangle', 'curve-style': 'bezier', label: 'data(label)', 'font-size': 9.5, color: c.ink3, 'text-background-color': c.surface, 'text-background-opacity': 1, 'text-background-padding': 2, 'text-wrap': 'wrap', 'text-max-width': 170 } },
        { selector: 'edge[rel = "match"]', style: { 'line-style': 'dashed', 'line-color': c.review, 'target-arrow-color': c.review, color: c.review } },
        { selector: 'edge[rel = "list_link"]', style: { 'line-style': 'dotted', 'line-color': c.match, 'target-arrow-color': c.match } },
        { selector: 'edge[group = "work"]', style: { 'line-color': c.blue, 'target-arrow-color': c.blue, color: c.blue } },
        { selector: 'edge[ended = 1]', style: { 'line-style': 'dotted', opacity: 0.6 } },
      ],
      layout: { name: 'breadthfirst', directed: false, roots: `[id = "s${subjectId}"]`, spacingFactor: 1.15, padding: 40, animate: false, avoidOverlap: true, nodeDimensionsIncludeLabels: true },
      wheelSensitivity: 0.25,
      maxZoom: 1.15,
      minZoom: 0.25,
    });
    cy.on('tap', 'node', (e) => { const id = e.target.data('subjectId'); if (id && id !== subjectId) onPick(id); });
    return () => cy.destroy();
  }, [data, subjectId, onPick]);
  return <div className="graph" ref={ref} role="img" aria-label="Relationship graph" />;
}

function ImportRelations({ onClose }) {
  const [file, setFile] = useState(null);
  const [m, setM] = useState({});
  const [res, setRes] = useState(null);
  const [run, busy] = useAction();
  const pick = async () => {
    const filePath = await api('import.pickFile');
    if (!filePath) return;
    const p = await run(() => api('import.preview', { filePath }));
    if (p) setFile({ ...p, filePath });
  };
  const F = { from_ref: 'Party (reference or exact name) *', rel_type: 'Relation type *', to_ref: 'Related party in the system (reference or name)', to_name: 'Related person/company not in the system', ownership_pct: 'Ownership %',
    role: 'Role or title', since: 'From (date or year)', until: 'Until (date or year)', source: 'Source of the information' };
  return (
    <Modal title="Import relations" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Close</button>
      {!res && <button className="btn primary" disabled={busy || !file || !m.from_ref || !m.rel_type} onClick={() => run(() => api('relations.import', { filePath: file.filePath, mapping: m })).then(setRes)}>Import</button>}
    </>}>
      <p className="muted">One row per relation: "<i>party</i> is <i>type</i> of <i>related party</i>". The type can be written in plain words – shareholder, beneficial owner, director, managing director, signatory, employee, consultant, agent, subcontractor, sole proprietor, partner, spouse, business partner. Example: a company register extract listing shareholders and percentages, or a list of consultants and the firms they work through.</p>
      <button className="btn" onClick={pick}><Upload size={14} /> Choose file…</button>
      {file && !res && <div className="col mt">{Object.entries(F).map(([k, label]) => (
        <Field key={k} label={label}><select className="input" value={m[k] || ''} onChange={(e) => setM({ ...m, [k]: e.target.value || undefined })}><option value="">— not in file —</option>{file.headers.map((h) => <option key={h}>{h}</option>)}</select></Field>
      ))}</div>}
      {res && <div className="mt"><div className="callout good"><b>{res.added} relations imported.</b></div>{res.errors.length > 0 && <div className="mt">{res.errors.slice(0, 30).map((e) => <div key={e.row} className="issue small"><span className="sevdot sev-error" />Row {e.row}: {e.error}</div>)}</div>}</div>}
    </Modal>
  );
}

function ExportNetwork({ subjectId, onClose }) {
  const { data: formats } = useAsync(() => api('graph.formats'), []);
  const { data: groups } = useAsync(() => api('groups.list'), []);
  const { data: party } = useAsync(() => (subjectId ? api('subjects.get', { id: subjectId }) : Promise.resolve(null)), [subjectId]);
  const [o, setO] = useState({ scope: subjectId ? 'party' : 'all', subjectId, depth: 2, groupId: null, matches: true, external: true, details: 'basic', format: 'mtgx' });
  const [counts, setCounts] = useState(null);
  const [run, busy] = useAction();
  const set = (k) => (v) => setO((x) => ({ ...x, [k]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v }));
  useEffect(() => { if (!o.groupId && groups?.length) setO((x) => ({ ...x, groupId: groups[0].id })); }, [groups]); // eslint-disable-line
  useEffect(() => {
    let live = true;
    if (o.scope === 'group' && !o.groupId) return undefined;
    api('graph.preview', o).then((c) => live && setCounts(c)).catch(() => live && setCounts(null));
    return () => { live = false; };
  }, [o.scope, o.subjectId, o.depth, o.groupId, o.matches, o.external]); // eslint-disable-line
  if (!formats) return null;
  return (
    <Modal wide title="Export the network for investigation" onClose={onClose} footer={<>
      <span className="grow small muted">{counts ? `${plural(counts.parties, 'party', 'parties')}, ${plural(counts.listEntries, 'list entry', 'list entries')} – ${plural(counts.nodes, 'node')} and ${plural(counts.edges, 'link')} in all` : ''}</span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !counts?.nodes} onClick={() => run(() => api('graph.export', o), (r) => r && `Saved ${r.file} – ${r.nodes} nodes, ${r.edges} links`).then((r) => r && onClose())}>Export…</button>
    </>}>
      <div className="col">
        <div className="export-scope">
          <span className="small muted">What</span>
          <Seg value={o.scope} onChange={set('scope')} options={[...(subjectId ? [{ id: 'party', label: party ? `${party.full_name}'s network` : 'This party' }] : []), { id: 'group', label: 'A population' }, { id: 'all', label: 'Everyone linked or matched' }]} />
          {o.scope === 'party' && <><span className="small muted">Steps out</span><Seg value={String(o.depth)} onChange={(v) => set('depth')(Number(v))} options={[1, 2, 3, 4].map((n) => ({ id: String(n), label: n === 1 ? 'Direct links' : `${n} steps` }))} /></>}
          {o.scope === 'group' && <><span className="small muted">Population</span><select className="input" value={o.groupId || ''} onChange={(e) => set('groupId')(Number(e.target.value))}>{(groups || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></>}
          <span className="small muted">Include</span>
          <div className="row wrap">
            <label className="check"><input type="checkbox" checked={o.matches} onChange={set('matches')} /> Possible and confirmed list matches</label>
            <label className="check"><input type="checkbox" checked={o.external} onChange={set('external')} /> Names linked but not in Varde</label>
          </div>
          <span className="small muted">Details</span>
          <Seg value={o.details} onChange={set('details')} options={[{ id: 'basic', label: 'Names, types, countries, roles' }, { id: 'full', label: 'Also dates of birth, ID numbers, addresses' }]} />
        </div>
        <div className="fmt-list" role="radiogroup" aria-label="Format">
          {Object.entries(formats).map(([k, f]) => (
            <button key={k} role="radio" aria-checked={o.format === k} className={`fmt ${o.format === k ? 'on' : ''}`} onClick={() => set('format')(k)}>
              <b>{f.label} <span>.{f.ext}</span></b><span>{f.hint}</span>
            </button>
          ))}
        </div>
        <div className="callout small">The file contains personal data and leaves Varde's access control and audit trail. The export itself is recorded in the audit trail (who, when, what and the file's fingerprint). Store the file securely and delete it when the assessment is finished.</div>
      </div>
    </Modal>
  );
}
