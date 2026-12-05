import React, { useEffect, useMemo, useState } from 'react';
import { Building2, User, Search } from 'lucide-react';
import { api, useAsync, useAction, useCan, Modal, Field, Seg, CountrySelect } from '../ui.jsx';

// Link types and their groups, fetched once.
let TYPES_CACHE = null;
export function useRelTypes() {
  const [t, setT] = useState(TYPES_CACHE);
  useEffect(() => {
    if (TYPES_CACHE) return;
    Promise.all([api('relations.types'), api('relations.groups')]).then(([types, groups]) => { TYPES_CACHE = { types, groups }; setT(TYPES_CACHE); });
  }, []);
  return t;
}

const short = (s) => s.replace(/ (of|in|through|with)$/, '');
export function period(r) {
  if (r.until) return `${r.since ? `${r.since} – ` : 'until '}${r.until}`;
  return r.since ? `since ${r.since}` : '';
}
const ended = (r) => !!r.until && r.until < new Date().toISOString().slice(0, r.until.length);

// One link, read from the side of the party being viewed:
// "Consultant / contractor through Imena Consulting Ltd · Lead consultant · since 2024-03".
export function RelLine({ r, viewId, onOpen }) {
  const t = useRelTypes();
  const def = t?.types[r.rel_type];
  if (!def) return null;
  const mine = r.to_subject_id ? r.from_subject_id === viewId : r.ext_dir === 'out';
  const verb = def.symmetric ? def.label : mine ? def.label : def.inverse;
  const otherId = r.to_subject_id ? (r.from_subject_id === viewId ? r.to_subject_id : r.from_subject_id) : null;
  const otherName = r.to_subject_id ? (r.from_subject_id === viewId ? r.to_subject_name : r.from_name) : r.to_name;
  const otherType = r.to_subject_id ? (r.from_subject_id === viewId ? r.to_type : r.from_type) : r.ext_type;
  const details = [r.ownership_pct != null && `${r.ownership_pct} %`, r.role, period(r)].filter(Boolean);
  return (
    <span className={`relline ${ended(r) ? 'ended' : ''}`}>
      <span className="muted">{verb}</span>{' '}
      {otherType === 'person' ? <User size={13} className="muted" aria-hidden /> : otherType === 'organisation' ? <Building2 size={13} className="muted" aria-hidden /> : null}{' '}
      {otherId && onOpen ? <button className="link-btn" onClick={() => onOpen(otherId)}>{otherName}</button> : <b>{otherName}</b>}
      {!otherId && <span className="tag" title="Not a party in Varde – screened by name when relations are assessed">name only</span>}
      {details.length > 0 && <span className="muted"> · {details.join(' · ')}</span>}
      {ended(r) && <span className="tag">ended</span>}
      {r.source && <div className="small muted">Source: {r.source}</div>}
    </span>
  );
}

// The phrases offered in "How are they linked?", from this party's side, people's phrases first
// for a person and the organisation's for an organisation.
function phraseOptions(types, groups, entityType) {
  const order = ['work', 'ownership', 'control', 'personal', 'other'];
  return order.map((g) => {
    const out = [];
    const inn = [];
    for (const [k, d] of Object.entries(types)) {
      if (d.group !== g) continue;
      if (d.symmetric) { out.push({ value: `${k}:out`, label: d.label }); continue; }
      if (!(d.fromOrg && entityType === 'person')) out.push({ value: `${k}:out`, label: d.label });
      if (!(d.fromPerson && entityType === 'organisation')) inn.push({ value: `${k}:in`, label: d.inverse });
    }
    return { group: groups[g], options: entityType === 'organisation' ? [...inn, ...out] : [...out, ...inn] };
  });
}

function defaultPhrase(subject) {
  if (subject.entity_type === 'person') return subject.group_category === 'staff' ? 'employee:out' : 'contractor:out';
  return 'owner:in';
}

// Add a link (or change the details of one): to an existing party, a new party or a name only.
export function LinkModal({ subject, relation = null, onClose, onSaved }) {
  const t = useRelTypes();
  const can = useCan();
  const { data: groups } = useAsync(() => api('groups.list'), []);
  const [run, busy] = useAction();
  const editing = !!relation;
  const [phrase, setPhrase] = useState(() => (relation ? `${relation.rel_type}:${relation.to_subject_id ? (relation.from_subject_id === subject.id ? 'out' : 'in') : relation.ext_dir || 'in'}` : defaultPhrase(subject)));
  const [type, dir] = phrase.split(':');
  const def = t?.types[type];
  const [mode, setMode] = useState('existing');
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [pick, setPick] = useState(null);
  const otherDefault = subject.entity_type === 'person' && def?.group !== 'personal' ? 'organisation' : 'person';
  const [party, setParty] = useState({ entity_type: otherDefault, full_name: '', country: '', registration_no: '', dob: '', group_id: 'linked' });
  const [screenNow, setScreenNow] = useState(true);
  const [d, setD] = useState({
    ownership_pct: relation?.ownership_pct ?? '', role: relation?.role || '', since: relation?.since || '', until: relation?.until || '', source: relation?.source || '', notes: relation?.notes || '',
  });
  useEffect(() => { if (!editing) setParty((p) => ({ ...p, entity_type: otherDefault })); }, [otherDefault, editing]);
  useEffect(() => {
    if (mode !== 'existing' || q.trim().length < 2) { setFound([]); return; }
    api('relations.searchSubjects', { q: q.trim() }).then((x) => setFound(x.filter((y) => y.id !== subject.id)));
  }, [q, mode, subject.id]);
  const options = useMemo(() => (t ? phraseOptions(t.types, t.groups, subject.entity_type) : []), [t, subject.entity_type]);
  if (!t) return null;

  const otherName = editing ? (relation.to_subject_id ? (relation.from_subject_id === subject.id ? relation.to_subject_name : relation.from_name) : relation.to_name)
    : mode === 'existing' ? pick?.full_name : party.full_name;
  const verb = def ? (def.symmetric || dir === 'out' ? def.label : def.inverse) : '';
  const ready = editing || (mode === 'existing' ? !!pick : party.full_name.trim().length > 1);
  const setDet = (k) => (e) => setD((x) => ({ ...x, [k]: e.target.value }));
  const setP = (k) => (v) => setParty((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));

  const save = async () => {
    if (editing) {
      return run(() => api('relations.update', { id: relation.id, rel_type: type, ...d }), 'Link updated').then((r) => r && onSaved());
    }
    const other = mode === 'existing' ? { mode: 'existing', id: pick.id }
      : mode === 'new' ? { mode: 'new', party: { ...party, full_name: party.full_name.trim(), dob: party.entity_type === 'person' ? party.dob : null, registration_no: party.entity_type === 'organisation' ? party.registration_no : null } }
        : { mode: 'name', name: party.full_name.trim(), ext_type: party.entity_type, ext_country: party.country };
    const r = await run(() => api('relations.link', { subjectId: subject.id, rel_type: type, dir, other, ...d }), mode === 'new' ? `${party.full_name.trim()} added and linked` : 'Link added');
    if (!r) return;
    if (r.createdSubjectId && screenNow && can('screening.run')) await run(() => api('screening.start', { subjectIds: [r.createdSubjectId] }), (x) => (x.alertsCreated ? `${party.full_name.trim()}: ${x.alertsCreated} possible match(es)` : `${party.full_name.trim()} screened – no matches`));
    onSaved();
  };

  return (
    <Modal wide title={editing ? `Change the link between ${subject.full_name} and ${otherName}` : `Link ${subject.full_name} to a company or person`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !ready} onClick={save}>{editing ? 'Save changes' : mode === 'new' ? 'Add party and link' : 'Add link'}</button>
    </>}>
      <div className="col">
        <Field label="How are they linked?">
          <select className="input" value={phrase} onChange={(e) => setPhrase(e.target.value)}>
            {options.map((g) => g.options.length > 0 && (
              <optgroup key={g.group} label={g.group}>{g.options.filter((o) => !editing || o.value.endsWith(`:${dir}`) || t.types[o.value.split(':')[0]].symmetric).map((o) => <option key={o.value} value={o.value}>{subject.full_name} – {o.label.toLowerCase()} …</option>)}</optgroup>
            ))}
          </select>
        </Field>

        {!editing && <>
          <Seg value={mode} onChange={setMode} options={[{ id: 'existing', label: 'A party in Varde' }, { id: 'new', label: 'Add a new party' }, { id: 'name', label: 'Name only' }]} />
          {mode === 'existing' && (
            <div className="col" style={{ gap: 6 }}>
              <div className="quick" style={{ maxWidth: 'none' }}><Search size={15} className="muted" /><input autoFocus placeholder="Type part of a name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a party" /></div>
              <div className="pick-list">{found.map((f) => (
                <button key={f.id} className={`list-btn ${pick?.id === f.id ? 'on' : ''}`} onClick={() => setPick(f)}>
                  {f.entity_type === 'person' ? <User size={14} className="muted" aria-hidden /> : <Building2 size={14} className="muted" aria-hidden />}<span className="grow">{f.full_name}</span><span className="muted small">{f.group_name}</span>
                </button>))}
                {q.trim().length > 1 && !found.length && <p className="small muted" style={{ padding: '4px 2px' }}>No party with that name. Add it as a new party instead.</p>}
              </div>
            </div>
          )}
          {mode !== 'existing' && (
            <div className="grid2">
              <Field label="Type"><Seg value={party.entity_type} onChange={setP('entity_type')} options={[{ id: 'organisation', label: 'Organisation' }, { id: 'person', label: 'Individual' }]} /></Field>
              <Field label={party.entity_type === 'person' ? 'Full name' : 'Registered name'}><input className="input" autoFocus value={party.full_name} onChange={setP('full_name')} /></Field>
              <Field label={party.entity_type === 'person' ? 'Country of residence' : 'Country of registration'}><CountrySelect value={party.country} onChange={setP('country')} placeholder="Not known" /></Field>
              {mode === 'new' && (party.entity_type === 'person'
                ? <Field label="Date of birth" hint="Full date or year"><input className="input" value={party.dob} onChange={setP('dob')} /></Field>
                : <Field label="Registration / tax number"><input className="input" value={party.registration_no} onChange={setP('registration_no')} /></Field>)}
              {mode === 'new' && (
                <Field label="Population" hint="New parties are screened with the rest of their population.">
                  <select className="input" value={party.group_id} onChange={(e) => setParty((x) => ({ ...x, group_id: e.target.value === 'linked' ? 'linked' : Number(e.target.value) }))}>
                    <option value="linked">Linked companies and people{groups?.some((g) => g.name === 'Linked companies and people') ? '' : ' (new)'}</option>
                    {(groups || []).filter((g) => g.name !== 'Linked companies and people').map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                </Field>
              )}
              {mode === 'new' && can('screening.run') && <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={screenNow} onChange={(e) => setScreenNow(e.target.checked)} /> Screen it now</label>}
              {mode === 'name' && <p className="small muted" style={{ gridColumn: '1 / -1', margin: 0 }}>A name only is checked against the lists whenever relations are assessed, but has no details of its own. Add it as a party to keep a registration number or date of birth and screen it with everyone else.</p>}
            </div>
          )}
        </>}

        <div className="grid3">
          {def?.ownership && <Field label="Ownership %"><input className="input" type="number" min="0" max="100" value={d.ownership_pct} onChange={setDet('ownership_pct')} placeholder={def.defaultPct ? String(def.defaultPct) : ''} /></Field>}
          <Field label="Role or title" hint="e.g. Lead consultant, Managing director"><input className="input" value={d.role} onChange={setDet('role')} /></Field>
          <Field label="From" hint="Year, YYYY-MM or a date"><input className="input" value={d.since} onChange={setDet('since')} placeholder="2024" /></Field>
          <Field label="Until" hint="Leave empty while it lasts"><input className="input" value={d.until} onChange={setDet('until')} /></Field>
          <Field label="Source of the information" hint="Contract, CV, company register…"><input className="input" value={d.source} onChange={setDet('source')} /></Field>
          <Field label="Notes"><input className="input" value={d.notes} onChange={setDet('notes')} /></Field>
        </div>
        {otherName && <div className="callout small"><b>{subject.full_name}</b> – {verb.toLowerCase()} – <b>{otherName}</b>{d.role ? ` (${d.role})` : ''}</div>}
      </div>
    </Modal>
  );
}

// Optional company for a new individual in the party form.
export function CompanyLinkFields({ value, onChange }) {
  const t = useRelTypes();
  const [q, setQ] = useState(value?.other?.mode === 'existing' ? value.other.name : value?.other?.party?.full_name || '');
  const [found, setFound] = useState([]);
  useEffect(() => {
    if (q.trim().length < 2 || value?.other?.mode === 'existing') { setFound([]); return; }
    api('relations.searchSubjects', { q: q.trim() }).then((x) => setFound(x.filter((y) => y.entity_type === 'organisation').slice(0, 6)));
  }, [q, value?.other?.mode]);
  if (!t) return null;
  const v = value || { rel_type: 'contractor', role: '', other: null };
  const setName = (name) => { setQ(name); onChange(name.trim() ? { ...v, other: { mode: 'new', party: { full_name: name, entity_type: 'organisation', group_id: 'linked', country: v.other?.party?.country || '' } } } : null); };
  const choices = ['contractor', 'employee', 'director', 'owner', 'proprietor', 'partner', 'controller', 'agent'];
  return (
    <div className="grid2" style={{ gridColumn: '1 / -1' }}>
      <Field label="Company they work for or through (optional)" hint={v.other?.mode === 'existing' ? 'Linked to an existing party.' : 'Pick an existing company, or type a new one – it is added under "Linked companies and people" and screened too.'}>
        <input className="input" value={q} onChange={(e) => setName(e.target.value)} placeholder="e.g. Imena Consulting Ltd" />
        {found.length > 0 && <div className="pick-list">{found.map((f) => <button key={f.id} type="button" className="list-btn" onClick={() => { setQ(f.full_name); setFound([]); onChange({ ...v, other: { mode: 'existing', id: f.id, name: f.full_name } }); }}><Building2 size={14} className="muted" aria-hidden /><span className="grow">{f.full_name}</span><span className="muted small">{f.group_name}</span></button>)}</div>}
      </Field>
      {v.other && <>
        <Field label="How"><select className="input" value={v.rel_type} onChange={(e) => onChange({ ...v, rel_type: e.target.value })}>{choices.map((k) => <option key={k} value={k}>{t.types[k].label}</option>)}</select></Field>
        <Field label="Role or title"><input className="input" value={v.role || ''} onChange={(e) => onChange({ ...v, role: e.target.value })} placeholder="e.g. Lead consultant" /></Field>
        {v.other.mode === 'new' && <Field label="Company country"><CountrySelect value={v.other.party.country} onChange={(c) => onChange({ ...v, other: { ...v.other, party: { ...v.other.party, country: c } } })} placeholder="Not known" /></Field>}
      </>}
    </div>
  );
}
