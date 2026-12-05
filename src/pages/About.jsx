import React, { useState } from 'react';
import { BookOpen, ExternalLink } from 'lucide-react';
import { api, useApp, Modal } from '../ui.jsx';
import { Cairn, FellScene } from '../brand.jsx';
import { UpdatePanel } from '../components/Update.jsx';

const BUILT_WITH = [
  ['Electron and Node.js', 'MIT'],
  ['React', 'MIT'],
  ['SQLite (built into Node.js)', 'Public domain'],
  ['any-ascii – transliteration', 'ISC'],
  ['double-metaphone – sound-alike matching', 'MIT'],
  ['ExcelJS', 'MIT'],
  ['Cytoscape.js – relationship graphs', 'MIT'],
  ['fast-xml-parser', 'MIT'],
  ['i18n-iso-countries', 'MIT'],
  ['Lucide icons', 'ISC'],
  ['Schibsted Grotesk typeface by Schibsted and Bakken & Bæck', 'SIL Open Font Licence'],
  ['Atkinson Hyperlegible Mono by the Braille Institute', 'SIL Open Font Licence'],
];

export default function About() {
  const { info } = useApp();
  const [licence, setLicence] = useState(null);
  const openLicence = () => api('app.licence').then(setLicence);
  return (
    <div className="about">
      <section className="about-hero">
        <div className="about-hero-text">
          <div className="about-mark"><Cairn size={64} /><h1>Varde</h1></div>
          <p className="about-tagline">Open screening and due diligence for civil society.</p>
          <p className="about-def"><b>varde</b> <span className="muted">/ˈvɑːr.də/ · Norwegian and Danish; Swedish <i>röse</i></span><br />A cairn of stacked stones that marks the way across open fells.</p>
        </div>
        <FellScene />
      </section>

      <div className="about-grid">
        <article className="about-story">
          <h2>Every cairn is built in sight of the next</h2>
          <p>On the open fells of Norway and Sweden there are long stretches without roads, trees or signposts. Where a path crosses bare rock, walkers follow <i>vardar</i> – cairns of stacked stone. Each one is built within sight of the next, so that even in fog you are never more than one cairn from the way. Nobody owns them. People who pass add a stone, and the path stays marked for whoever comes after.</p>

          <h2>How Varde began</h2>
          <p>Varde started in Kigali, on a desk covered in partner reports. Its author worked with civil society organisations on behalf of a donor, and kept seeing the same gap. Donors rightly ask their partners to make sure that no money reaches sanctioned people or debarred companies. But the tools that do this were built for banks: priced per search, hosted far away, designed for compliance departments of fifty people.</p>
          <p>A women's cooperative or a youth network with one finance officer and a shared laptop had none of that. The checks were done by hand – a name typed into five different websites, a screenshot pasted into a Word file, no record of who decided what, or why. When an auditor asked how they knew a supplier was not listed, the honest answer was: we looked.</p>
          <p>So Varde was written in the evenings, to be the tool those organisations should have had. It runs on an ordinary Windows laptop and keeps working when the connection drops. It reads names written in Arabic, Cyrillic or Chinese script and the many ways they are spelled in Latin letters. And it keeps the kind of record a donor or an auditor can trust: who was screened, against which version of which list, and why a possible match was cleared.</p>

          <h2>Open, like a cairn</h2>
          <p>Varde is free and open source. It belongs to no donor, government or company, and it sends your data nowhere: the lists are downloaded from the bodies that publish them, and everything else stays in your own database. Every organisation that uses Varde, translates it, adds a list or improves a matching rule adds a stone – and the way gets clearer for the next small organisation that has to show its money is clean.</p>

          <h2>What it is for</h2>
          <ul className="about-list">
            <li>Screening staff, suppliers, consultants, partners and their board members against UN, EU, UK, US and development-bank lists – and lists you keep yourself.</li>
            <li>Looking past the name to ownership and control, including the 50 % rule.</li>
            <li>Showing donors and auditors what was checked, when and by whom, in reports they can verify.</li>
            <li>Learning the work safely, in a training workspace with fictional cases and model answers.</li>
          </ul>

          <h2>What it stands on</h2>
          <dl className="about-principles">
            <dt>Free to use, share and change</dt><dd>Under the European Union Public Licence 1.2. No fees, no accounts, no lock-in.</dd>
            <dt>Works where you work</dt><dd>Offline, on modest hardware, from a shared folder. No server to run.</dd>
            <dt>Every score can be explained</dt><dd>You can see which parts of two names agreed and what raised or lowered the score.</dd>
            <dt>Personal data stays with you</dt><dd>Collected for a stated purpose and deleted when the retention period ends.</dd>
            <dt>Two people decide every match</dt><dd>One officer proposes, a second approves, and the trail cannot be quietly edited.</dd>
          </dl>
        </article>

        <aside className="about-side">
          <section className="panel panel-body">
            <h3>This copy</h3>
            <dl className="kv small" style={{ marginTop: 8, gridTemplateColumns: '110px 1fr' }}>
              <dt>Version</dt><dd>{info.version}</dd>
              <dt>Database</dt><dd>Schema {info.schema}</dd>
              <dt>Workspace</dt><dd>{info.mode === 'training' ? 'Training' : 'Live'}</dd>
              <dt>Licence</dt><dd>EUPL-1.2</dd>
            </dl>
            <button className="btn sm" style={{ marginTop: 12 }} onClick={openLicence}><BookOpen size={14} /> Read the licence</button>
          </section>
          <section className="panel panel-body">
            <h3 style={{ marginBottom: 8 }}>Updates</h3>
            <UpdatePanel compact />
          </section>
          <section className="panel panel-body">
            <h3>Made by</h3>
            <p className="small" style={{ marginTop: 6 }}>Elies Bazine and contributors. Contributions are welcome – code, translations, list parsers, test cases and reports of names Varde should have matched.</p>
          </section>
          <section className="panel panel-body">
            <h3>List data</h3>
            <p className="small" style={{ marginTop: 6 }}>Sanctions and debarment lists are published by the United Nations Security Council, the European Union, the UK government, the US Treasury, the Australian and Canadian governments, the World Bank and others, and are used as published. OpenSanctions data is licensed CC BY-NC 4.0.</p>
          </section>
          <section className="panel panel-body">
            <h3>Built with</h3>
            <ul className="credits">{BUILT_WITH.map(([n, l]) => <li key={n}><span>{n}</span><span className="muted">{l}</span></li>)}</ul>
          </section>
          <p className="small muted about-note">Varde helps you screen. It does not give legal advice, and decisions about a possible match stay with your organisation. It is provided as is, without warranty, as set out in the licence.</p>
        </aside>
      </div>

      {licence && (
        <Modal wide title="European Union Public Licence 1.2" onClose={() => setLicence(null)} footer={<>
          <a className="btn ghost" href="https://joinup.ec.europa.eu/collection/eupl/eupl-text-eupl-12" target="_blank" rel="noreferrer"><ExternalLink size={14} /> The licence in other EU languages</a>
          <span className="grow" />
          <button className="btn primary" onClick={() => setLicence(null)}>Close</button>
        </>}>
          <pre className="licence-text">{licence}</pre>
        </Modal>
      )}
    </div>
  );
}
