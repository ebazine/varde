import React, { useEffect, useState } from 'react';
import { Printer, ChevronDown, ChevronRight, ExternalLink, UserPlus } from 'lucide-react';
import { api, useApp, useAction, useAsync, useCan, Seg, CountrySelect, ScoreBar, Field, Empty, ENTITY, Status, useSourceNames, fmtDate, Modal } from '../ui.jsx';
import { Alignment, Factors } from '../components/Explain.jsx';

const SCOPE_KEY = 'varde.check.scope';
const loadScope = () => { try { return { lists: 'all', records: true, groupId: '', ...JSON.parse(localStorage.getItem(SCOPE_KEY) || '{}') }; } catch { return { lists: 'all', records: true, groupId: '' }; } };
const saveScope = (s) => { try { localStorage.setItem(SCOPE_KEY, JSON.stringify(s)); } catch { /* storage not available */ } };

export default function QuickCheck({ params }) {
  const { info, go } = useApp();
  const can = useCan();
  const canRecords = can('population.view');
  const [q, setQ] = useState({ name: params.name || '', entity_type: 'unknown', dob: '', country: '', id_number: '' });
  const [scope, setScopeState] = useState(() => { const s = loadScope(); return { ...s, records: s.records && canRecords }; });
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const [run, busy] = useAction();
  const srcName = useSourceNames();
  const { data: sources } = useAsync(() => api('lists.sources'), []);
  const { data: groups } = useAsync(() => (canRecords ? api('groups.list') : Promise.resolve([])), []);
  const loaded = (sources || []).filter((x) => x.enabled && x.current_version_id);
  const ownCount = loaded.filter((x) => x.parser === 'custom').length;
  const officialCount = loaded.length - ownCount;
  const set = (k) => (v) => setQ((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const setScope = (patch) => setScopeState((s) => { const n = { ...s, ...patch }; saveScope(n); return n; });
  const listsOn = scope.lists !== 'none';

  const check = async (query = q, sc = scope) => {
    if (!query.name.trim()) return;
    const r = await run(() => api('screening.quick', { query: { ...query, name: query.name.trim() }, scope: { lists: sc.lists, records: !!sc.records, groupIds: sc.groupId ? [Number(sc.groupId)] : null } }));
    if (r) { setRes({ ...r, query }); setOpen(r.hits[0] ? `l${r.hits[0].entryId}` : r.records?.hits[0] ? `r${r.records.hits[0].id}` : null); }
  };
  useEffect(() => { if (params.name) check({ ...q, name: params.name }); /* eslint-disable-next-line */ }, [params.name]);

  const above = res ? res.hits.filter((h) => h.score >= res.threshold) : [];
  const recAbove = res?.records ? res.records.hits.filter((h) => h.score >= res.threshold) : [];
  const nothingChosen = !listsOn && !scope.records;
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Check a name</h1><div className="sub">Search a name across your sanctions and exclusion lists, your own records of vendors, staff, consultants and partners, or both. Every check is logged and kept for {info.adhocDays || 365} days.</div></div></div>
      <form className="panel panel-body col" onSubmit={(e) => { e.preventDefault(); check(); }}>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr auto 1fr 1fr 1fr auto', gap: 12, alignItems: 'end' }}>
          <Field label="Name"><input className="input" autoFocus value={q.name} onChange={set('name')} placeholder="Person or organisation" /></Field>
          <Field label="Type"><Seg value={q.entity_type} onChange={set('entity_type')} options={[{ id: 'unknown', label: 'Any' }, { id: 'person', label: 'Person' }, { id: 'organisation', label: 'Organisation' }]} /></Field>
          <Field label="Date or year of birth"><input className="input" value={q.dob} onChange={set('dob')} placeholder="1975 or 1975-06-02" disabled={q.entity_type === 'organisation'} /></Field>
          <Field label="Country / nationality"><CountrySelect value={q.country} onChange={set('country')} /></Field>
          <Field label="ID / registration no."><input className="input" value={q.id_number} onChange={set('id_number')} /></Field>
          <button className="btn primary" disabled={busy || !q.name.trim() || nothingChosen}>{busy ? 'Checking…' : 'Check'}</button>
        </div>
        <div className="scope">
          <span className="scope-label">Search in</span>
          <label className="check"><input type="checkbox" checked={listsOn} onChange={(e) => setScope({ lists: e.target.checked ? (scope.lastLists || 'all') : 'none', lastLists: listsOn ? scope.lists : scope.lastLists })} /><span>Sanctions and exclusion lists</span></label>
          {listsOn && <Seg value={scope.lists} onChange={(v) => setScope({ lists: v })} options={[
            { id: 'all', label: `All lists (${loaded.length})` },
            { id: 'official', label: `Official (${officialCount})` },
            { id: 'own', label: `Own lists (${ownCount})` },
          ]} />}
          <span className="scope-sep" />
          <label className="check" title={canRecords ? '' : 'Your role does not include the screened parties'}><input type="checkbox" checked={!!scope.records} disabled={!canRecords} onChange={(e) => setScope({ records: e.target.checked })} /><span>Our records</span></label>
          {scope.records && (
            <select className="input sm" style={{ width: 220 }} value={scope.groupId} onChange={(e) => setScope({ groupId: e.target.value })} aria-label="Population">
              <option value="">All populations</option>
              {(groups || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          )}
        </div>
        {nothingChosen && <div className="small" style={{ color: 'var(--match)' }}>Choose the lists, your records, or both.</div>}
      </form>

      {res && (
        <div className="mt col gap-lg">
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <div className="grow col" style={{ gap: 8 }}>
              {res.scope.lists !== 'none' && (above.length
                ? <div className="callout warn"><b>{above.length} possible {above.length === 1 ? 'match' : 'matches'} on the lists</b> at or above the alert threshold of {res.threshold}. Compare the details below; do not proceed with the party until resolved. The check now waits in the <a href="#/review?stage=namecheck">review queue</a> until its outcome is recorded.</div>
                : <div className="callout good"><b>No list match at or above {res.threshold}</b> across {Object.keys(res.versions).length} {res.scope.lists === 'own' ? 'own ' : res.scope.lists === 'official' ? 'official ' : ''}list{Object.keys(res.versions).length === 1 ? '' : 's'}. {res.hits.length ? 'The closest lower-scoring entries are shown for transparency.' : ''}</div>)}
              {res.records && (recAbove.length
                ? <div className="callout"><b>Already in your records:</b> {recAbove.slice(0, 3).map((r) => `${r.full_name} (${r.group_name}${r.ext_ref ? `, ${r.ext_ref}` : ''})`).join('; ')}{recAbove.length > 3 ? ` and ${recAbove.length - 3} more` : ''}. Check whether this is the same party – for example a supplier who is also a staff member or a board member.</div>
                : <div className="callout good"><b>Not in your records</b> – no similar name among {res.records.searched.toLocaleString()} {scope.groupId && groups ? `parties in ${groups.find((g) => String(g.id) === String(res.scope.groupIds?.[0]))?.name || 'the population'}` : 'parties in all populations'}.</div>)}
            </div>
            <div className="col" style={{ gap: 6 }}>
              <button className="btn" onClick={() => run(() => api('reports.quick', { runId: res.runId, query: res.query, result: { threshold: res.threshold, hits: res.hits, records: res.records, scope: res.scope } }), (r) => `Report ${r.ref} saved and opened`)}><Printer size={15} /> Save as PDF record</button>
              {can('population.edit') && !recAbove.some((r) => r.score >= 99) && <button className="btn" onClick={() => setAdding(true)} title="Add the party you checked to one of your populations, so it is screened at every run"><UserPlus size={15} /> Add to our records…</button>}
            </div>
          </div>
          {adding && <AddRecord query={res.query} groups={groups || []} onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); go('populations', { subject: id }); }} />}

          {res.scope.lists !== 'none' && (
            <section>
              <h3 className="section-title">Sanctions and exclusion lists</h3>
              {res.hits.length ? (
                <div className="panel flush">
                  <table className="t">
                    <thead><tr><th style={{ width: 28 }} /><th>Listed name</th><th>Matched on</th><th>List</th><th>Type</th><th>Score</th><th /></tr></thead>
                    <tbody>
                      {res.hits.map((h) => {
                        const k = `l${h.entryId}`;
                        return (
                          <React.Fragment key={k}>
                            <tr className="click" onClick={() => setOpen(open === k ? null : k)}>
                              <td>{open === k ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</td>
                              <td><b>{h.primaryName}</b></td>
                              <td className="mono">{h.matchedName}</td>
                              <td>{srcName(h.sourceId)}</td>
                              <td>{ENTITY[h.entityType] || ''}</td>
                              <td><ScoreBar score={h.score} threshold={res.threshold} /></td>
                              <td>{h.score >= res.threshold ? <Status value="potential">Above threshold</Status> : <span className="muted small">below threshold</span>}</td>
                            </tr>
                            {open === k && (
                              <tr><td /><td colSpan={6} style={{ background: 'var(--paper)' }}>
                                <div className="why" style={{ padding: '8px 0' }}><Alignment ex={h.explanation} /><div className="factors"><Factors ex={h.explanation} /></div></div>
                                <EntryFacts entryId={h.entryId} />
                              </td></tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : <div className="panel"><Empty title="Nothing similar on the lists">No listed name came close to "{res.query.name}".</Empty></div>}
            </section>
          )}

          {res.records && (
            <section>
              <h3 className="section-title">Our records</h3>
              {res.records.hits.length ? (
                <div className="panel flush">
                  <table className="t">
                    <thead><tr><th style={{ width: 28 }} /><th>Name</th><th>Population</th><th>Reference</th><th>Type</th><th>Last screening</th><th>Score</th><th /></tr></thead>
                    <tbody>
                      {res.records.hits.map((r) => {
                        const k = `r${r.id}`;
                        return (
                          <React.Fragment key={k}>
                            <tr className="click" onClick={() => setOpen(open === k ? null : k)}>
                              <td>{open === k ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</td>
                              <td><b>{r.full_name}</b>{r.status !== 'active' && <span className="small muted"> · {r.status}</span>}</td>
                              <td>{r.group_name}</td>
                              <td className="mono small">{r.ext_ref || '—'}</td>
                              <td>{ENTITY[r.entity_type] || ''}</td>
                              <td>{r.last_result ? <Status value={r.last_result} /> : <Status value="never" />}</td>
                              <td><ScoreBar score={r.score} threshold={res.threshold} /></td>
                              <td className="right"><button className="btn sm ghost" onClick={(e) => { e.stopPropagation(); go('populations', { subject: r.id }); }}><ExternalLink size={13} /> Open</button></td>
                            </tr>
                            {open === k && (
                              <tr><td /><td colSpan={7} style={{ background: 'var(--paper)' }}>
                                <div className="why" style={{ padding: '8px 0' }}><Alignment ex={r.explanation} topLabel="Searched" bottomLabel="Our record" /><div className="factors"><Factors ex={r.explanation} /></div></div>
                                <dl className="kv small" style={{ marginTop: 8 }}>
                                  {r.role && <><dt>Role</dt><dd>{r.role}</dd></>}
                                  {r.dob && <><dt>Date of birth</dt><dd>{r.dob}</dd></>}
                                  {(r.nationality || r.country) && <><dt>Country</dt><dd>{[r.nationality, r.country].filter(Boolean).join(' / ')}</dd></>}
                                  <dt>Last screened</dt><dd>{r.last_screened_at ? fmtDate(r.last_screened_at) : 'Never'}</dd>
                                </dl>
                              </td></tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : <div className="panel"><Empty title="Nothing similar in your records">No vendor, staff member, consultant or partner has a name close to "{res.query.name}".</Empty></div>}
            </section>
          )}
        </div>
      )}
    </>
  );
}

function AddRecord({ query, groups, onClose, onDone }) {
  const [gid, setGid] = useState(groups[0]?.id || '');
  const [f, setF] = useState({ full_name: query.name, entity_type: query.entity_type === 'unknown' ? 'person' : query.entity_type, dob: query.dob || '', nationality: query.entity_type === 'organisation' ? '' : query.country || '', country: query.country || '', ref: '', id: query.id_number || '', role: '' });
  const [run, busy] = useAction();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const org = f.entity_type === 'organisation';
  const save = () => run(() => api('subjects.save', {
    group_id: Number(gid), full_name: f.full_name, entity_type: f.entity_type, dob: org ? null : f.dob || null, nationality: org ? null : f.nationality || null, country: f.country || null,
    ext_ref: f.ref || null, role: f.role || null, registration_no: org ? f.id || null : null, id_numbers: !org && f.id ? [{ number: f.id }] : [], notes: 'Added from a name check',
  }), 'Added to your records – it is screened at every run').then((id) => id && onDone(id));
  return (
    <Modal title="Add to our records" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !gid || f.full_name.trim().length < 2} onClick={save}>Add</button></>}>
      <p className="muted">Adds the party you checked to a population, for example when you are about to contract a supplier or hire a consultant. From then on it is screened at every run and whenever a list changes.</p>
      <div className="grid2">
        <Field label="Population"><select className="input" value={gid} onChange={(e) => setGid(e.target.value)}>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
        <Field label="Type"><Seg value={f.entity_type} onChange={set('entity_type')} options={[{ id: 'person', label: 'Person' }, { id: 'organisation', label: 'Organisation' }]} /></Field>
        <Field label="Name"><input className="input" value={f.full_name} onChange={set('full_name')} /></Field>
        <Field label="Your reference (optional)"><input className="input" value={f.ref} onChange={set('ref')} placeholder="e.g. vendor number" /></Field>
        {!org && <Field label="Date of birth"><input className="input" value={f.dob} onChange={set('dob')} placeholder="1975 or 1975-06-02" /></Field>}
        {!org && <Field label="Nationality"><CountrySelect value={f.nationality} onChange={set('nationality')} placeholder="—" /></Field>}
        <Field label={org ? 'Country of registration' : 'Country of residence'}><CountrySelect value={f.country} onChange={set('country')} placeholder="—" /></Field>
        <Field label={org ? 'Registration / tax no.' : 'Passport / national ID'}><input className="input" value={f.id} onChange={set('id')} /></Field>
        <Field label="Role (optional)"><input className="input" value={f.role} onChange={set('role')} placeholder={org ? 'e.g. catering supplier' : 'e.g. evaluation consultant'} /></Field>
      </div>
    </Modal>
  );
}

export function EntryFacts({ entryId }) {
  const [e, setE] = useState(null);
  useEffect(() => { api('lists.entry', { id: entryId }).then(setE).catch(() => {}); }, [entryId]);
  if (!e) return null;
  const d = e.data;
  return (
    <dl className="kv small" style={{ marginTop: 8 }}>
      <dt>List reference</dt><dd className="mono">{e.source_id} {e.ext_id}</dd>
      <dt>All names</dt><dd>{d.names.map((n, i) => <span key={i} className="tag">{n.full}{n.kind !== 'primary' ? ` (${n.kind})` : ''}</span>)}</dd>
      {d.dobs?.length > 0 && <><dt>Dates of birth</dt><dd>{d.dobs.join(', ')}</dd></>}
      {d.nationalities?.length > 0 && <><dt>Nationality</dt><dd>{d.nationalities.join(', ')}</dd></>}
      {d.ids?.length > 0 && <><dt>Identifiers</dt><dd className="mono">{d.ids.map((i) => `${i.type || ''} ${i.number}`).join('; ')}</dd></>}
      {d.addresses?.length > 0 && <><dt>Addresses</dt><dd>{d.addresses.slice(0, 4).join(' | ')}</dd></>}
      {d.programs?.length > 0 && <><dt>Programmes</dt><dd>{d.programs.join('; ')}</dd></>}
      {d.listedOn && <><dt>Listed on</dt><dd>{d.listedOn}</dd></>}
      {d.links?.length > 0 && <><dt>Linked parties</dt><dd>{d.links.map((l) => `${l.name} (${l.relation})`).join('; ')}</dd></>}
      {d.remarks && <><dt>Remarks</dt><dd>{d.remarks}</dd></>}
    </dl>
  );
}
