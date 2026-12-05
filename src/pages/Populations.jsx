import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Upload, Play, Download, Pencil, Printer, UserX, UserCheck, Network, Trash2 } from 'lucide-react';
import { api, useAsync, useApp, useChanged, Status, ScoreBar, fmtDate, fmtDateTime, useAction, useCan, Empty, Modal, Drawer, Field, Seg, CountrySelect, Pager, ENTITY, KIND } from '../ui.jsx';
import { LinkModal, RelLine, CompanyLinkFields, useRelTypes } from '../components/Links.jsx';
import ImportWizard from './ImportWizard.jsx';

export default function Populations({ params }) {
  const can = useCan();
  const { data: groups, reload: reloadGroups } = useAsync(() => api('groups.list'), []);
  const [gid, setGid] = useState(params.group ? Number(params.group) : null);
  const [filter, setFilter] = useState({ q: '', result: params.result || '', status: 'active', offset: 0 });
  const [editGroup, setEditGroup] = useState(null);
  const [editSubject, setEditSubject] = useState(null);
  const [importing, setImporting] = useState(false);
  const [open, setOpen] = useState(params.subject ? Number(params.subject) : null);
  useEffect(() => { if (params.subject) setOpen(Number(params.subject)); }, [params.subject]);
  const [run] = useAction();
  const { data: subjects, reload } = useAsync(() => api('subjects.list', { groupId: gid, q: filter.q, result: filter.result || null, status: filter.status, limit: 100, offset: filter.offset }), [gid, filter]);
  useChanged(useCallback(() => { reload().catch(() => {}); reloadGroups().catch(() => {}); }, [reload, reloadGroups]));
  const group = groups?.find((g) => g.id === gid);
  const refresh = () => { reload(); reloadGroups(); };

  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Screened parties</h1><div className="sub">Vendors, staff, consultants, partners and their key persons, grouped by population. Each population records why the data is processed and how long it is kept.</div></div>
        {can('population.edit') && <button className="btn" onClick={() => setEditGroup({})}><Plus size={15} /> New population</button>}
        {can('population.edit') && groups?.length > 0 && <button className="btn" onClick={() => setImporting(true)}><Upload size={15} /> Import or paste…</button>}
        {can('population.edit') && groups?.length > 0 && <button className="btn primary" onClick={() => setEditSubject({ group_id: gid || groups[0].id, entity_type: 'organisation' })}><Plus size={15} /> Add party</button>}
      </div>
      {groups && !groups.length ? (
        <div className="panel"><Empty title="Create your first population" action={can('population.edit') && <button className="btn primary" onClick={() => setEditGroup({ category: 'vendor', name: 'Vendors & suppliers', lawful_basis: 'legal_obligation' })}>Create a population</button>}>
          A population is a group screened the same way – for example "Vendors & suppliers" or "Consultants".</Empty></div>
      ) : (
        <div className="split">
          <div className="panel" style={{ alignSelf: 'start', overflow: 'hidden' }}>
            <button className={`list-btn ${!gid ? 'on' : ''}`} onClick={() => { setGid(null); setFilter((f) => ({ ...f, offset: 0 })); }}><b>All populations</b><span className="muted">{groups?.reduce((s, g) => s + g.active_count, 0)}</span></button>
            {groups?.map((g) => (
              <button key={g.id} className={`list-btn ${gid === g.id ? 'on' : ''}`} onClick={() => { setGid(g.id); setFilter((f) => ({ ...f, offset: 0 })); }}>
                <span><b style={{ fontWeight: 600 }}>{g.name}</b><br /><span className="small muted">{g.never_screened ? `${g.never_screened} not screened yet` : g.last_screened_at ? `screened ${fmtDate(g.last_screened_at)}` : 'empty'}</span></span>
                <span className="right"><span className="muted">{g.active_count}</span>{g.flagged_count > 0 && <><br /><span className="small" style={{ color: 'var(--review)', fontWeight: 650 }}>{g.flagged_count} flagged</span></>}</span>
              </button>
            ))}
          </div>
          <div className="col">
            {group && (
              <div className="panel panel-body row" style={{ alignItems: 'flex-start' }}>
                <div className="grow">
                  <h3>{group.name}</h3>
                  <div className="small muted" style={{ marginTop: 3 }}>{group.purpose || 'No purpose recorded.'}</div>
                  <div className="small" style={{ marginTop: 6 }}>
                    <span className="tag">Lawful basis: {group.lawful_basis ? group.lawful_basis.replace(/_/g, ' ') : 'not set'}</span>
                    <span className="tag">Kept {group.retention_months} months after the relationship ends</span>
                    <span className="tag">{group.lists?.length ? `${group.lists.length} selected lists` : 'All enabled lists'}</span>
                    {group.threshold && <span className="tag">Threshold {group.threshold}</span>}
                  </div>
                </div>
                {can('population.edit') && <button className="btn sm" onClick={() => setEditGroup(group)}><Pencil size={13} /> Edit</button>}
                {can('screening.run') && <button className="btn sm primary" onClick={() => run(() => api('screening.start', { groupIds: [group.id], label: group.name }), 'Screening started – progress is shown at the top')}><Play size={13} /> Screen now</button>}
              </div>
            )}
            <div className="row">
              <input className="input" style={{ maxWidth: 280 }} placeholder="Search name or reference" value={filter.q} onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value, offset: 0 }))} />
              <select className="input" style={{ maxWidth: 190 }} value={filter.result} onChange={(e) => setFilter((f) => ({ ...f, result: e.target.value, offset: 0 }))}>
                <option value="">Any result</option><option value="potential">Possible match</option><option value="match">Confirmed match</option><option value="clear">No match</option><option value="never">Not screened</option>
              </select>
              <Seg value={filter.status} onChange={(v) => setFilter((f) => ({ ...f, status: v, offset: 0 }))} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }, { id: 'all', label: 'All' }]} />
              <span className="grow" />
              <button className="btn sm" onClick={() => run(() => api('subjects.export', { groupId: gid }), (f) => f && `Exported to ${f}`)}><Download size={13} /> Export</button>
            </div>
            <div className="panel flush">
              {subjects?.rows.length ? (
                <>
                  <div className="table-wrap">
                    <table className="t">
                      <thead><tr><th>Name</th><th>Ref.</th><th>Type</th>{!gid && <th>Population</th>}<th>Country</th><th>Last screened</th><th>Result</th><th>Best score</th></tr></thead>
                      <tbody>{subjects.rows.map((s) => (
                        <tr key={s.id} className="click" onClick={() => setOpen(s.id)}>
                          <td><b style={{ fontWeight: 600 }}>{s.full_name}</b>{s.open_alerts > 0 && <span className="small" style={{ color: 'var(--review)', marginLeft: 8 }}>{s.open_alerts} open</span>}</td>
                          <td className="muted">{s.ext_ref}</td><td>{ENTITY[s.entity_type]}</td>{!gid && <td className="muted">{s.group_name}</td>}
                          <td>{s.country || s.nationality || '—'}</td><td className="nowrap">{s.last_screened_at ? fmtDate(s.last_screened_at) : <span className="muted">never</span>}</td>
                          <td>{s.status !== 'active' ? <Status value={s.status} /> : <Status value={s.last_result || 'never'} />}</td>
                          <td>{s.last_best_score != null ? <ScoreBar score={s.last_best_score} /> : ''}</td>
                        </tr>))}</tbody>
                    </table>
                  </div>
                  <Pager total={subjects.total} limit={100} offset={filter.offset} onChange={(o) => setFilter((f) => ({ ...f, offset: o }))} />
                </>
              ) : subjects && <Empty title="No parties match">Import a file or add parties one by one.</Empty>}
            </div>
          </div>
        </div>
      )}
      {editGroup && <GroupModal group={editGroup} onClose={() => setEditGroup(null)} onSaved={(id) => { setEditGroup(null); reloadGroups(); setGid(id); }} />}
      {editSubject && <SubjectModal subject={editSubject} groups={groups} onClose={() => setEditSubject(null)} onSaved={() => { setEditSubject(null); refresh(); }} />}
      {importing && <ImportWizard groups={groups} groupId={gid} onClose={() => { setImporting(false); refresh(); }} />}
      {open && <SubjectDrawer key={open} id={open} onClose={() => setOpen(null)} onEdit={(s) => setEditSubject(s)} onChanged={refresh} onOpen={setOpen} />}
    </>
  );
}

function GroupModal({ group, onClose, onSaved }) {
  const [g, setG] = useState({ category: 'other', retention_months: 24, lawful_basis: '', ...group });
  const { info } = useApp();
  const { data: meta } = useAsync(() => api('subjects.fields'), []);
  const { data: sources } = useAsync(() => api('lists.sources'), []);
  const [run, busy] = useAction();
  const set = (k) => (e) => setG((x) => ({ ...x, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }));
  const lists = g.lists || [];
  return (
    <Modal wide title={g.id ? `Edit ${group.name}` : 'New population'} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !g.name} onClick={() => run(() => api('groups.save', g), 'Population saved').then((id) => id && onSaved(id))}>Save</button>
    </>}>
      <div className="grid2">
        <Field label="Name"><input className="input" value={g.name || ''} onChange={set('name')} /></Field>
        <Field label="Category"><select className="input" value={g.category} onChange={set('category')}>{meta && Object.entries(meta.categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Purpose of processing" hint="Shown in the record of processing and in access reports."><textarea className="input" value={g.purpose || ''} onChange={set('purpose')} /></Field>
        <Field label="Lawful basis (GDPR Art. 6)" hint="Confirm with your data protection officer.">
          <select className="input" value={g.lawful_basis || ''} onChange={set('lawful_basis')}><option value="">Not recorded</option>{meta && Object.entries(meta.lawfulBases).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        <Field label="Retention after the relationship ends (months)"><input className="input" type="number" min="0" value={g.retention_months} onChange={set('retention_months')} /></Field>
        <Field label="Alert threshold (leave empty to use the matching settings)" hint={g.threshold && Number(g.threshold) > info.threshold ? `Higher than the threshold in force (${info.threshold}): spelling and transliteration variants of listed names can be missed for this population.` : g.threshold && Number(g.threshold) < info.threshold ? `Lower than the threshold in force (${info.threshold}): more false alerts for this population.` : `Empty uses the threshold in force (${info.threshold}). Override only for a clear reason – for example a very high-risk population.`}><input className="input" type="number" min="60" max="99" value={g.threshold || ''} onChange={set('threshold')} /></Field>
        <Field label="Data categories collected"><input className="input" value={g.data_categories || ''} onChange={set('data_categories')} placeholder="Name, date of birth, nationality, passport number…" /></Field>
        <Field label="Responsible officer"><input className="input" value={g.owner || ''} onChange={set('owner')} /></Field>
      </div>
      <div className="field mt"><label>Lists to screen against</label>
        <div className="hint">Leave all unticked to use every enabled list.</div>
        <div className="grid3" style={{ marginTop: 6 }}>
          {sources?.filter((s) => s.enabled).map((s) => (
            <label key={s.id} className="check"><input type="checkbox" checked={lists.includes(s.id)} onChange={(e) => setG((x) => ({ ...x, lists: e.target.checked ? [...lists, s.id] : lists.filter((l) => l !== s.id) }))} /><span>{s.name}</span></label>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function SubjectModal({ subject, groups, onClose, onSaved }) {
  const [s, setS] = useState({ entity_type: 'organisation', aliases: [], id_numbers: [], ...subject });
  const [run, busy] = useAction();
  const set = (k) => (e) => setS((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const person = s.entity_type === 'person';
  const can = useCan();
  const [link, setLink] = useState(null);
  return (
    <Modal wide title={s.id ? `Edit ${subject.full_name}` : 'Add a party'} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !s.full_name} onClick={() => run(() => api('subjects.save', { ...s, aliases: typeof s.aliases === 'string' ? s.aliases.split(';') : s.aliases, link: !s.id && person && link?.other ? { ...link, dir: 'out' } : undefined }), link?.other && !s.id && person ? `Saved and linked to ${link.other.name || link.other.party?.full_name}` : 'Saved').then((id) => id && onSaved(id))}>Save</button>
    </>}>
      <div className="grid2">
        <Field label="Population"><select className="input" value={s.group_id} onChange={(e) => setS((x) => ({ ...x, group_id: Number(e.target.value) }))}>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
        <Field label="Type"><Seg value={s.entity_type} onChange={set('entity_type')} options={[{ id: 'organisation', label: 'Organisation' }, { id: 'person', label: 'Individual' }]} /></Field>
        <Field label={person ? 'Full name' : 'Registered name'}><input className="input" value={s.full_name || ''} onChange={set('full_name')} /></Field>
        <Field label="Your reference (vendor no., staff id…)"><input className="input" value={s.ext_ref || ''} onChange={set('ext_ref')} /></Field>
        <Field label={person ? 'Other names and spellings' : 'Trading and former names'} hint="Separate with semicolons."><input className="input" value={Array.isArray(s.aliases) ? s.aliases.join('; ') : s.aliases} onChange={set('aliases')} /></Field>
        {person ? <Field label="Date of birth" hint="Full date or year. The strongest way to tell namesakes apart."><input className="input" value={s.dob || ''} onChange={set('dob')} placeholder="1984-07-21" /></Field>
          : <Field label="Registration / tax number"><input className="input" value={s.registration_no || ''} onChange={set('registration_no')} /></Field>}
        {person && <Field label="Nationality"><CountrySelect multiple value={s.nationality} onChange={set('nationality')} /></Field>}
        <Field label={person ? 'Country of residence' : 'Country of registration'}><CountrySelect multiple value={s.country} onChange={set('country')} /></Field>
        {person && <Field label="Passport / national ID"><input className="input" value={(s.id_numbers || []).map((x) => x.number).join('; ')} onChange={(e) => setS((x) => ({ ...x, id_numbers: e.target.value.split(';').map((n) => n.trim()).filter(Boolean).map((n) => ({ type: 'ID', number: n })) }))} /></Field>}
        {person && <Field label="Gender"><select className="input" value={s.gender || ''} onChange={set('gender')}><option value="">Not recorded</option><option value="F">Female</option><option value="M">Male</option></select></Field>}
        <Field label="Address"><input className="input" value={s.address || ''} onChange={set('address')} /></Field>
        <Field label="City"><input className="input" value={s.city || ''} onChange={set('city')} /></Field>
        <Field label="Role / relationship"><input className="input" value={s.role || ''} onChange={set('role')} /></Field>
        <Field label="Notes"><input className="input" value={s.notes || ''} onChange={set('notes')} /></Field>
        {!s.id && person && can('relations.edit') && <CompanyLinkFields value={link} onChange={setLink} />}
      </div>
    </Modal>
  );
}

function SubjectDrawer({ id, onClose, onEdit, onChanged, onOpen }) {
  const { go } = useApp();
  const can = useCan();
  const { data: s, reload } = useAsync(() => api('subjects.get', { id }), [id]);
  const [run, busy] = useAction();
  const [rel, setRel] = useState(false);
  const [editRel, setEditRel] = useState(null);
  const t = useRelTypes();
  if (!s) return null;
  const relGroups = t ? Object.entries(t.groups).map(([g, label]) => [label, s.relations.filter((r) => t.types[r.rel_type]?.group === g)]).filter(([, rs]) => rs.length) : [];
  const refresh = () => { reload(); onChanged(); };
  return (
    <Drawer title={s.full_name} sub={`${ENTITY[s.entity_type]} in ${s.group_name}${s.ext_ref ? ` – ref. ${s.ext_ref}` : ''}`} onClose={onClose} actions={<>
      {can('screening.run') && s.status === 'active' && <button className="btn sm primary" disabled={busy} onClick={() => run(() => api('screening.start', { subjectIds: [id] }), (r) => (r.alertsCreated ? `${r.alertsCreated} new possible match(es)` : 'Screened – no new alerts')).then(refresh)}><Play size={13} /> Screen now</button>}
      {can('reports.generate') && s.last_screened_at && <button className="btn sm" onClick={() => run(() => api('reports.certificate', { subjectId: id }), (r) => `Certificate ${r.ref} saved`)}><Printer size={13} /> Certificate</button>}
    </>}>
      <div className="row mb">
        {s.status !== 'active' ? <Status value={s.status} /> : <Status value={s.last_result || 'never'} />}
        <span className="muted">{s.last_screened_at ? `Last screened ${fmtDateTime(s.last_screened_at)}` : 'Not screened yet'}</span>
        <span className="grow" />
        {can('population.edit') && s.status !== 'erased' && <button className="btn sm" onClick={() => onEdit(s)}><Pencil size={13} /> Edit</button>}
        {can('population.edit') && s.status === 'active' && <button className="btn sm" onClick={() => run(() => api('subjects.setStatus', { ids: [id], status: 'inactive' }), 'Marked inactive – the retention period starts now').then(refresh)}><UserX size={13} /> Relationship ended</button>}
        {can('population.edit') && s.status === 'inactive' && <button className="btn sm" onClick={() => run(() => api('subjects.setStatus', { ids: [id], status: 'active' }), 'Reactivated').then(refresh)}><UserCheck size={13} /> Reactivate</button>}
      </div>
      {s.status === 'inactive' && <div className="callout mb">Inactive since {fmtDate(s.inactive_since)}. Data will be due for erasure on {fmtDate(s.retention_until)}.</div>}
      <section className="panel panel-body mb">
        <dl className="kv">
          {s.aliases?.length > 0 && <><dt>Other names</dt><dd>{s.aliases.map((a) => <span key={a} className="tag">{a}</span>)}</dd></>}
          {s.entity_type === 'person' && <><dt>Date of birth</dt><dd>{s.dob || <span className="muted">not recorded</span>}</dd><dt>Nationality</dt><dd>{s.nationality || '—'}</dd><dt>Gender</dt><dd>{s.gender || '—'}</dd></>}
          <dt>Country</dt><dd>{s.country || '—'}</dd>
          {s.registration_no && <><dt>Registration no.</dt><dd className="mono">{s.registration_no}</dd></>}
          {s.id_numbers?.length > 0 && <><dt>ID numbers</dt><dd className="mono">{s.id_numbers.map((x) => x.number).join('; ')}</dd></>}
          {(s.address || s.city) && <><dt>Address</dt><dd>{[s.address, s.city].filter(Boolean).join(', ')}</dd></>}
          {s.role && <><dt>Role</dt><dd>{s.role}</dd></>}
          {s.email && <><dt>E-mail</dt><dd>{s.email}</dd></>}
          {s.notes && <><dt>Notes</dt><dd>{s.notes}</dd></>}
          <dt>Added</dt><dd>{fmtDateTime(s.created_at)} by {s.created_by}</dd>
        </dl>
      </section>

      <section className="panel mb">
        <div className="panel-head"><h3 className="grow">Linked companies and people</h3>
          <button className="btn sm ghost" onClick={() => { onClose(); go('relations', { subject: id }); }}><Network size={13} /> Graph</button>
          {can('relations.edit') && <button className="btn sm" onClick={() => setRel(true)}><Plus size={13} /> Link company or person</button>}
        </div>
        <div className="panel-body">
          {s.relations.length ? relGroups.map(([label, rs]) => (
            <div key={label} className="rel-group">
              <div className="small muted">{label}</div>
              {rs.map((r) => (
                <div key={r.id} className="rel-row">
                  <span className="grow"><RelLine r={r} viewId={id} onOpen={onOpen} /></span>
                  {can('relations.edit') && <button className="btn ghost sm icon" aria-label="Change link" onClick={() => setEditRel(r)}><Pencil size={13} /></button>}
                  {can('relations.edit') && <button className="btn ghost sm icon" aria-label="Remove link" onClick={() => run(() => api('relations.remove', { id: r.id }), 'Link removed').then(refresh)}><Trash2 size={13} /></button>}
                </div>
              ))}
            </div>
          )) : <p className="muted">{s.entity_type === 'person'
            ? 'No company or person linked. Link the company this person works for or through – the link is checked whenever relations are assessed.'
            : 'No owners, directors, staff or consultants linked. Recording them lets Varde apply the 50 % ownership rule and flag listed people behind the organisation.'}</p>}
        </div>
      </section>

      <section className="panel mb flush">
        <div className="panel-head"><h3>Alerts</h3></div>
        <div className="panel-body">{s.alerts.length ? (
          <table className="t"><tbody>{s.alerts.map((a) => (
            <tr key={a.id} className="click" onClick={() => { onClose(); go('alerts', { id: a.id, status: 'all' }); }}>
              <td>#{a.id}</td><td>{a.kind === 'relation' ? 'Relationship finding' : a.matched_name}</td><td>{a.source_id}</td><td>{a.score != null && <ScoreBar score={a.score} />}</td><td>{a.status === 'closed' ? <Status value={a.decision} /> : <Status value={a.status} />}</td>
            </tr>))}</tbody></table>) : <p className="muted" style={{ padding: '10px 14px' }}>No alerts.</p>}</div>
      </section>

      <section className="panel flush">
        <div className="panel-head"><h3>Screening history</h3></div>
        <div className="panel-body">{s.history.length ? (
          <table className="t"><thead><tr><th>When</th><th>Run</th><th>By</th><th>Result</th><th className="num">Best score</th></tr></thead>
            <tbody>{s.history.map((h, i) => (
              <tr key={i} className="click" onClick={() => { onClose(); go('screening', { run: h.run_id }); }}><td className="nowrap">{fmtDateTime(h.started_at)}</td><td>#{h.run_id} {KIND[h.kind]}</td><td>{h.started_by}</td><td><Status value={h.result} /></td><td className="num">{h.best_score ?? '—'}</td></tr>
            ))}</tbody></table>) : <p className="muted" style={{ padding: '10px 14px' }}>Never screened.</p>}</div>
      </section>
      {rel && <LinkModal subject={s} onClose={() => setRel(false)} onSaved={() => { setRel(false); refresh(); }} />}
      {editRel && <LinkModal subject={s} relation={editRel} onClose={() => setEditRel(null)} onSaved={() => { setEditRel(null); refresh(); }} />}
    </Drawer>
  );
}
