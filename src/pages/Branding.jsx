import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, FileText } from 'lucide-react';
import { api, useAsync, useApp, useAction, Field, Seg } from '../ui.jsx';

const contrast = (hex) => {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return 0;
  const c = hex.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] + 0.05);
};

export default function Branding() {
  const { reloadInfo } = useApp();
  const { data, setData } = useAsync(() => api('branding.get'), []);
  const [b, setB] = useState(null);
  const [html, setHtml] = useState('');
  const [run, busy] = useAction();
  const timer = useRef(null);
  useEffect(() => { if (data && !b) setB(data); }, [data, b]);
  useEffect(() => {
    if (!b) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => api('branding.preview', { patch: b }).then(setHtml).catch(() => {}), 250);
    return () => clearTimeout(timer.current);
  }, [b]);
  if (!b) return null;
  const ro = !data.canEdit;
  const set = (k) => (e) => setB({ ...b, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
  const pick = (kind, key) => run(() => api('branding.pickImage', { kind })).then((url) => url && setB({ ...b, [key]: url, ...(kind === 'letterhead' ? { letterhead: 'image' } : {}) }));
  const custom = !b.accents[b.reportAccent];
  const changed = JSON.stringify({ ...b, accents: null, canEdit: null }) !== JSON.stringify({ ...data, accents: null, canEdit: null });
  const save = () => run(() => api('branding.save', { patch: b }), 'Branding saved').then((r) => { if (r) { setData(r); setB(r); reloadInfo(); } });

  return (
    <div className="brand-layout">
      <div className="col gap-lg">
        <section className="panel panel-body col">
          <h3>Organisation</h3>
          <Field label="Organisation name"><input className="input" value={b.orgName} onChange={set('orgName')} disabled={ro} placeholder="Umurage Women's Cooperative" /></Field>
          <Field label="Department or unit (optional)"><input className="input" value={b.unit} onChange={set('unit')} disabled={ro} placeholder="Finance and administration" /></Field>
          <div className="grid2">
            <Field label="Address"><textarea className="input" style={{ minHeight: 64 }} value={b.address} onChange={set('address')} disabled={ro} placeholder={'Street and number\nP.O. Box, City'} /></Field>
            <Field label="Contact"><textarea className="input" style={{ minHeight: 64 }} value={b.contact} onChange={set('contact')} disabled={ro} placeholder={'+250 …\ninfo@example.org'} /></Field>
          </div>
        </section>

        <section className="panel panel-body col">
          <h3>Logo and letterhead</h3>
          <Field label="Letterhead on the first page of every report">
            <Seg value={b.letterhead} onChange={(v) => !ro && setB({ ...b, letterhead: v })} options={[{ id: 'logo', label: 'Logo and text' }, { id: 'image', label: 'Letterhead image' }, { id: 'text', label: 'Text only' }]} />
          </Field>
          <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
            <div className="logo-tile">{b.logo ? <img src={b.logo} alt="Logo" /> : <span className="small muted">No logo</span>}</div>
            <div className="col" style={{ gap: 6 }}>
              <div className="row">
                <button className="btn" disabled={ro || busy} onClick={() => pick('logo', 'logo')}><ImagePlus size={15} /> {b.logo ? 'Replace logo…' : 'Upload logo…'}</button>
                {b.logo && <button className="btn ghost" disabled={ro} onClick={() => setB({ ...b, logo: null })}><Trash2 size={15} /> Remove</button>}
              </div>
              <span className="small muted">PNG, JPEG or SVG, under 800 kB. A transparent PNG about 600 pixels wide prints sharply.</span>
              <Field label="Logo position"><Seg value={b.logoPlacement} onChange={(v) => !ro && setB({ ...b, logoPlacement: v })} options={[{ id: 'left', label: 'Left of the text' }, { id: 'right', label: 'Right, opposite the text' }]} /></Field>
            </div>
          </div>
          {b.letterhead === 'image' && (
            <div className="col" style={{ gap: 6 }}>
              <div className="lh-tile">{b.letterheadImage ? <img src={b.letterheadImage} alt="Letterhead" /> : <span className="small muted">No letterhead image yet</span>}</div>
              <div className="row">
                <button className="btn" disabled={ro || busy} onClick={() => pick('letterhead', 'letterheadImage')}><ImagePlus size={15} /> {b.letterheadImage ? 'Replace letterhead image…' : 'Upload letterhead image…'}</button>
                {b.letterheadImage && <button className="btn ghost" disabled={ro} onClick={() => setB({ ...b, letterheadImage: null })}><Trash2 size={15} /> Remove</button>}
              </div>
              <span className="small muted">A full-width banner, for example the top of your official letter template saved as PNG (about 2 000 × 300 pixels, under 2 MB).</span>
            </div>
          )}
        </section>

        <section className="panel panel-body col">
          <h3>Reports</h3>
          <Field label="Colour of headings and rules">
            <div className="row wrap">
              {Object.entries(b.accents).map(([k, a]) => (
                <button key={k} className={`swatch ${b.reportAccent === k ? 'on' : ''}`} disabled={ro} onClick={() => setB({ ...b, reportAccent: k })} title={a.label}><i style={{ background: a.report }} />{a.label}</button>
              ))}
              <span className={`swatch ${custom ? 'on' : ''}`}><i style={{ background: custom ? b.reportAccent : '#fff' }} />
                <input className="input mono" style={{ width: 96, padding: '3px 6px' }} placeholder="#1f3b5c" disabled={ro} value={custom ? b.reportAccent : ''} onChange={(e) => setB({ ...b, reportAccent: e.target.value })} aria-label="Custom colour" /></span>
            </div>
            {custom && /^#[0-9a-f]{6}$/i.test(b.reportAccent) && contrast(b.reportAccent) < 4.5 && <div className="hint" style={{ color: 'var(--match)' }}>Too light to read on white paper (contrast {contrast(b.reportAccent).toFixed(1)}:1, at least 4.5:1 needed).</div>}
          </Field>
          <div className="grid2">
            <Field label="Footer text" hint="Printed at the bottom of every page, next to the report number."><input className="input" value={b.footerText} onChange={set('footerText')} disabled={ro} placeholder="Ministry for Foreign Affairs · Sweden" /></Field>
            <Field label="Classification label" hint="Shown on reports that contain personal data."><input className="input" value={b.classification} onChange={set('classification')} disabled={ro} /></Field>
          </div>
          <div className="row wrap">
            <Field label="Paper size"><Seg value={b.pageSize} onChange={(v) => !ro && setB({ ...b, pageSize: v })} options={[{ id: 'A4', label: 'A4' }, { id: 'Letter', label: 'US Letter' }]} /></Field>
            <label className="check" style={{ alignSelf: 'flex-end' }}><input type="checkbox" checked={!!b.signatureLines} onChange={set('signatureLines')} disabled={ro} /><span>Signature lines ("Prepared by", "Reviewed by") on certificates</span></label>
          </div>
        </section>

        <section className="panel panel-body col">
          <h3>Application</h3>
          <label className="check"><input type="checkbox" checked={!!b.appLogo} onChange={set('appLogo')} disabled={ro} /><span>Show the logo at the top of the side bar</span></label>
          <Field label="Accent colour for buttons, links and selections">
            <div className="row wrap">{Object.entries(b.accents).map(([k, a]) => <button key={k} className={`swatch ${b.appAccent === k ? 'on' : ''}`} disabled={ro} onClick={() => setB({ ...b, appAccent: k })}><i style={{ background: a.light }} />{a.label}</button>)}</div>
            <div className="hint">Red, amber and green stay reserved for matches, reviews and clear results.</div>
          </Field>
        </section>

        {!ro && <div className="row">
          <button className="btn primary" disabled={busy || !changed} onClick={save}>Save branding</button>
          <button className="btn" disabled={busy} onClick={() => run(() => api('branding.samplePdf', { patch: b }))}><FileText size={15} /> Open a sample PDF</button>
          {changed && <button className="btn ghost" onClick={() => setB(data)}>Discard changes</button>}
        </div>}
        {ro && <p className="small muted">Only an administrator can change the branding.</p>}
      </div>
      <div className="brand-preview">
        <div className="small muted" style={{ marginBottom: 6 }}>Preview – first page of a certificate</div>
        <div className="paper"><iframe title="Report preview" sandbox="" srcDoc={html} /></div>
      </div>
    </div>
  );
}
