# Varde

**Open screening and due diligence for civil society.**

Varde helps NGOs, community organisations and non-profits check the people and companies they pay,
hire and fund against sanctions and debarment lists, look at who owns and controls their partners,
and keep a record that donors and auditors can trust. It runs on an ordinary Windows laptop, works
offline from a shared folder, and is free and open source.

*varde* /ˈvɑːr.də/ – Norwegian and Danish for a cairn: stones stacked to mark a path across open
fells, each built within sight of the next. People who pass add a stone. The application's About
page tells the story of how Varde began.

Varde was called **Sanctions Screener** up to version 1.2.

Elies Bazine and contributors · Version 1.5.0 · Licence: [EUPL-1.2](LICENSE)

**Download, website and manual: <https://ebazine.github.io/varde/>** · [Installer (Windows)](https://drive.google.com/file/d/1cPW7x3rDihkU3W4uO6xaiUJ6Ll368iL2/view?usp=drive_link) · [All versions](https://github.com/ebazine/varde/releases)

## What it does

- Screens suppliers, staff, consultants, partners and their board members against the UN, EU, UK,
  US, Australian, Canadian and World Bank lists and lists you keep yourself, with name matching
  across alphabets and spelling traditions.
- Brings parties in from any Excel version, CSV, PDF and Word documents, e-mails or pasted text.
- Checks a single name against the lists, your own records, or both.
- Four-eyes review of every possible match, a review queue, and evidence on each decision; managers
  allocate work, delegate authority and sign off confirmed matches.
- Links people to companies – consultants to the firms they work through, staff to employers,
  vendors and partners to their owners and directors – and assesses ownership, control and work
  links, including the 50 % rule.
- Exports the network of parties, links and list matches to Maltego, GraphML, GEXF, the PG
  property-graph format, Neo4j Cypher, Excel and CSV for further investigation.
- Scheduled screening, screening after every list change, PDF certificates with your letterhead,
  Excel exports and a tamper-evident audit trail.
- GDPR routines: purpose and retention per population, erasure, access requests.
- A training workspace with fictional cases and model answers.

## Install

Run `Varde-Setup-1.5.0.exe`. It installs per user (no administrator rights) under
`%LOCALAPPDATA%\Programs\Varde` and shows the licence first. While the files are copied, the
installer shows a short series of screens about what Varde does (silent installs with `/S` skip them). The installer is not code-signed, so
Windows SmartScreen asks for confirmation the first time ("More info" → "Run anyway").

On first start, create a shared database in a network folder (or connect to an existing one).
Colleagues connect to the same database file (`varde.db`, or `sanctions-screener.db` from earlier
versions) and request access; an administrator or a manager grants roles under Team.

To learn the tool without touching real data, choose **Training workspace** at the bottom of the
side bar (or "Practise in the training workspace first" on the start screen).

**Upgrading from Sanctions Screener (1.0–1.2):** the Varde installer removes the old program, keeps
its database, settings and training workspace, and moves the daily Windows task to the new name (at
06:30 – change it under Screening runs). Reports issued from now on are numbered VRD-…; earlier SS-…
reports stay valid and verifiable.

**Database upgrades:** version 1.2 upgrades the shared database to schema 2, version 1.4 to
schema 3 (assignments, due dates, escalations, sign-off and delegations) and version 1.5 to schema 4
(role, period, source and direction on links between parties). Older versions refuse an upgraded
database, so install the same version on every computer in the team. The first user to open the
database with the new version runs the upgrade; existing data and roles are kept.

## Roles

| Role | Tier | Can |
|---|---|---|
| Administrator | Leadership | Everything, including advanced settings, matching settings, branding, list sources and appointing managers, administrators and the DPO |
| Manager | Leadership | Export networks; allocate cases and name checks with due dates, distribute unassigned work evenly, grant and delegate screener, reviewer, auditor and viewer roles (delegations up to 90 days, ending by themselves), answer escalations, sign off confirmed matches |
| Screener | Casework | Import parties, record links between parties, run screening, check names, propose decisions, escalate a case to management, export networks |
| Reviewer | Casework | Approve or reject decisions (four eyes – never their own), export networks |
| Data protection officer | Oversight | Retention, erasure and access requests |
| Auditor / Viewer | Oversight | Read the records and the audit trail |

When **Settings → General → "Confirmed matches need management sign-off"** is on, an approved true match
waits for sign-off by a manager who neither proposed nor approved it before the party is marked as
a match. The Team page shows each person's open, overdue and finished work, the work nobody owns,
and all roles and delegations; every change goes to the audit trail.

## Adding parties

Populations → **Import or paste…** offers three ways in:

- **Spreadsheet or CSV:** .xlsx, .xlsm, .xls (Excel 97–2003 and Excel 5/95), .xlsb, .ods, Excel 2003
  XML, HTML tables saved as .xls, CSV, TSV and text with any separator, in UTF-8, UTF-16 or
  Windows-1252. The file type is detected from the contents, not the extension.
- **PDF, Word or e-mail:** .pdf, .docx, .eml, .txt, .html, .md. A table in the document (a
  supplier register, a staff list) is read like a spreadsheet, including cells that wrap over
  several lines and tables that continue across pages. In running text – minutes, letters,
  e-mails – Varde finds organisations by their legal form and people by titles and roles, with
  dates of birth, countries and ID numbers written next to them. Scanned PDFs have no text layer and
  need OCR first; .doc and .msg files must be saved as .docx or .eml.
- **Paste text:** rows copied from Excel (tab separated), a list with one name per line, or a whole
  e-mail.

Names found in documents and pasted text open in a review table first: tick, correct the type,
country, date of birth and ID, see the sentence each name came from with a confidence mark, and add
missed rows. Only then does the normal column mapping and quality check run. From **Check a name**,
"Add to our records" adds the checked party to a population directly.

## Linking people and companies

A party's panel lists its **linked companies and people**, read from that party's side: "Consultant /
contractor through Imena Consulting Ltd · Lead consultant · since 2024-03". **Link company or person**
records a link to

- a party already in Varde,
- a new party, added under "Linked companies and people" (or any population) and screened straight
  away, or
- a name only, checked against the lists whenever relations are assessed.

Link types: employee of, consultant / contractor through, agent or representative of, subcontractor
of; owner or shareholder, beneficial owner, parent company, sole proprietor, partner; director or
board member, manager or controller, authorised signatory; family member, close associate, shared
address. Each link can carry an ownership share, a role or title, a period (from – until) and the
source of the information. When adding an individual, the party form asks for the company they work
for or through.

Imports link parties too. A "Company", "Employer", "Consulting firm", "Director" or "Owner" column is
matched as the linked company or person; the type of link is read from a "Relation" column, the
column name ("Director") or the person's role ("Associate consultant"), else a default chosen in the
wizard. Linked parties are matched to existing parties by registration number or name and created
once. In pasted text and documents, a person named next to a company ("consultant Samuel Mugisha of
Bright Path Builders Ltd", "Grace Mukamana (Imena Consulting Ltd)") is suggested as linked to it.

The relationship assessment now also flags **work links**: a consultant, employee, agent or
subcontractor working through a company that is listed, owned by listed parties or a possible match
(payments through that link could reach a listed party), and a company that engages a listed person.
Links whose end date has passed no longer count towards ownership and are reported one level lower.

## Network exports

Relations → **Export network** (screeners, reviewers, managers and administrators) writes a party's
network (1–4 steps), a population with its links, or everyone linked or matched, optionally with the
possible and confirmed list matches and the names linked on the list entries, as:

| Format | For |
|---|---|
| Maltego graph (.mtgx) | Maltego – people as maltego.Person, companies as maltego.Company, other names as maltego.Phrase, with Varde's details as properties and labelled links |
| GraphML | yEd, Gephi, Cytoscape, NetworkX, Neo4j (apoc.import.graphml) |
| GEXF | Gephi, coloured by screening status and shaped by type |
| PG (.pg) and PG-JSON | The Property Graph Exchange Format; convert to other formats and databases with `pgraphs` |
| Neo4j Cypher | One CREATE statement for Neo4j Browser or cypher-shell |
| Excel | Entities and Links sheets for i2 Analyst's Notebook, Linkurious or Maltego's table import |
| CSV (zip) | nodes.csv and edges.csv for Gephi, Neo4j LOAD CSV and other tools |

By default the export holds names, types, countries, roles, populations, screening status and
registration numbers of organisations; dates of birth, nationality, ID numbers, addresses and other
names are included only when chosen. Every export is recorded in the audit trail with its scope,
format, size and SHA-256 fingerprint.

## Check a name

Choose where to search: all sanctions lists, official lists only, your own lists only, or no lists –
and, separately, your own records (all populations or selected ones). Records are matched with the
same name engine. The scope is remembered on each computer and printed on the check's PDF.

## Brand

The visual identity – the cairn mark, the fell palette, Schibsted Grotesk, the voice – is described
in the Varde design system. In code: `src/brand.jsx` (mark, wordmark, illustration), the tokens at the
top of `src/styles.css`, and `build/icon.svg` for the program icon.

## Lists supported

UN Security Council (XML) · EU Financial Sanctions Files (XML 1.1) · UK Sanctions List (FCDO XML) ·
OFAC SDN and non-SDN (XML) · Australia DFAT (.xlsx, .xls or CSV, both layouts) · Canada SEMA (XML) · World Bank debarment
(JSON feed) · OpenSanctions consolidated and debarment CSV (off by default – licence) · your own
lists (see below). Every list can also be loaded from a downloaded file; importing shows each step
(reading, parsing, applying) with counts, and warns when the newest entry in the file is more than
120 days old. If a publisher moves its file, Varde looks for the new link on the publisher's page;
"Publisher's page" opens it so the file can be downloaded by hand.

## Own lists

Sanctions lists → Create own list makes a list the organisation maintains itself (exclusion,
debarment or internal sanctions list). On the list's Entries tab you can:

- Add, edit and remove entries in a form: names and aliases, type, dates of birth, nationalities,
  identifiers, addresses, reason, listed on, valid until, basis for listing and linked parties.
  Removal needs a reason. Each entry shows its change history.
- Import entries from any Excel version, ODS, CSV, TSV, JSON, JSON Lines or rows pasted from Excel. Columns
  are matched automatically and can be changed. A check step shows every row as New, Update,
  Unchanged or Rejected with its issues before anything is saved. "Add and update" keeps entries
  not in the file; "Replace the whole list" removes them. Re-imports match existing entries by
  reference or by name, type and date of birth, so they update rather than duplicate.
- Export the list to Excel, CSV or JSON, and download empty templates.

Every change creates a new list version with a diff and an audit entry, and all active parties
are screened against the new and changed entries straight away. Entries past their valid-until
date stay on the list for the record but are no longer screened.

## Review queue

Review queue lists every flagged hit that still needs a decision: possible matches not yet decided,
decisions waiting for the second officer (and which of them you may approve), alerts marked "need
more information", and manual name checks that found possible matches but whose outcome nobody has
recorded. A name check is either opened as alerts for the normal four-eyes decision or closed with a
reason. Items older than the review deadline (Settings → General, default 5 days) are marked overdue.
Move through the queue with J / K or the arrow keys; after a decision the next item opens.

## Matching settings (advanced)

Settings → Matching shows whether the recommended settings are in use. The advanced settings are
hidden by default and locked: an administrator unlocks them after a warning. 39 values can be
tuned – alert threshold, the name comparison methods (Jaro-Winkler, Damerau-Levenshtein, Double
Metaphone, trigram check, shared name-part guard, joined/split names, initials), the weight of
titles, particles, legal forms and common company words, the points for dates of birth, countries,
identifiers, type and gender, candidate search limits, and the relationship rules (ownership share,
"50 % or more" or "more than 50 %", aggregation, indirect ownership, control, associations).

Every change is marked with its risk – missed matches, more false alerts or slower screening – and
the recommended value. "Test changes" runs a built-in test bench of 22 fictional variants of listed
names and 14 look-alikes and shows which would be missed or wrongly flagged; "Compare on our own
parties" screens every active party with both settings and lists what would change, warning in red
if a confirmed match would no longer be found. Saving needs a reason, and an explicit acknowledgement
when a change can cause missed matches; the old and new values go to the audit trail. "Restore
recommended" undoes everything.

Every run records the engine version, the settings version and fingerprint, and every parameter
value it used. Each report that rests on name matching – name checks, certificates, run reports and
case reports – ends with a two-line note 1: the comparison methods used, then whether the settings
were recommended or customised (engine and settings version, fingerprint, alert threshold, and
any changed values next to the recommended ones). Case reports on ownership findings add the
ownership rule.

## Branding

Settings → Branding: organisation name, unit, address and contact, a logo (PNG, JPEG or SVG), or a
full-width letterhead image, the colour of report headings, footer text, the classification label,
paper size and signature lines, with a live preview and a sample PDF. The logo and an accent colour
can also be shown in the application.

## Training workspace

A separate database on the user's own computer with fictional parties, a fictional sanctions list
and an own list. Eight exercises cover screening, deciding matches, four-eyes approval (switch
"Acting as" to the second officer), the 50 % ownership rule, recording name checks, certificates,
own lists and testing matching settings. After each decision the app shows the model answer and why.
Training reports are numbered TR-… and carry a watermark; exports start with "TRAINING". Live
background jobs on that computer wait until the user returns to the live workspace. "Start again"
resets the training data.

## Updates

Each copy of Varde reads the update feed <https://ebazine.github.io/varde/latest.json> once a day
(and when someone chooses **Check for updates** under About Varde or Settings → General). The feed
names the newest version, its release notes, whether it upgrades the shared database, and the
installer's download address, size and SHA-256 fingerprint. Varde downloads the installer only over
HTTPS from GitHub (or from the feed's own server when an administrator has set another feed),
checks the fingerprint twice – after the download and just before running it – and starts it with
`/update`, which skips the welcome, licence and folder pages and offers to start Varde again.
Administrators can switch automatic checks off for the whole team; managers and auditors see which
version each person last opened the database with. When a colleague has already upgraded the
database, the start screen offers the update directly. IT can install updates silently with
`Varde-Setup-<version>.exe /S /update`.

## Develop

```
npm install
npm test            # 84 tests: parsers, matching, settings and test bench, versioning, own lists,
                    #   review queue, training, branding, rename, workflow, GDPR, audit chain, migration,
                    #   management tier, spreadsheet formats, documents and name extraction, matching
                    #   note, links between parties, network exports, updates
npm run dev         # build the interface and start the app
npm run prep:demo   # create ./demo-share/varde.db with demo data and screening
```

Build the installer:

- Releases: `npm run dist:win-crossbuild` (Linux/macOS, no Wine needed) – packages the app, sets
  the exe icon and version info with resedit, and compiles `build/installer.nsi` with makensis. The
  update mode (`/update`), the information screens and the legacy clean-up live in that script.
- `npm run dist:win` on Windows builds electron-builder's standard installer, for testing only.

## Publishing a release

1. Set the version in `package.json`, add it to `site/releases.json` (with a short `summary` for the
   update dialog and the database `schema`), run `npm test` and build the installer.
2. Commit and push the source, then create the GitHub release with the installer attached:
   `gh release create v<version> release/Varde-Setup-<version>.exe --title "Varde <version>" --notes-file <notes>`.
3. Build the website and the update feed – `node scripts/build-site.mjs` and
   `npx electron scripts/build-manual-pdf.mjs` – then commit and push `docs/`. GitHub Pages serves
   `docs/` on the main branch; copies of Varde see the new version once the feed is live.

Publish the installer before the feed, so the feed never points at a file that is not there yet.

## Layout

```
electron/main.js            main process: permission-checked API, downloads, reports, scheduler, tray
electron/preload.cjs        narrow bridge to the interface
electron/workers/           background worker: list parsing/versioning, screening, relations
electron/core/db.js         SQLite (built into Node) schema, migrations, transactions for a shared folder
electron/core/matching/     normalisation, transliteration, similarity, index and scoring; profile.js
                            (tunable settings and risk rules), benchmark.js (test bench)
electron/core/lists/        list sources, parsers per format, temporal versioning and diffs, own-list
                            entries (ownlist.js: forms, import check, export)
electron/core/population.js populations, parties, import and data quality control
electron/core/tables.js     spreadsheet and CSV reading: format sniffing, encodings, ExcelJS / SheetJS
electron/core/documents.js  PDF, Word and e-mail reading; tables from PDF text positions
electron/core/extract.js    finding parties in running text
electron/core/team.js       work allocation, roles and delegations
electron/core/links.js      linking parties: dialog, party form and imports
electron/core/graphexport.js network exports (Maltego, GraphML, GEXF, PG, Cypher, Excel, CSV)
electron/core/updates.js    update feed rules (versions, allowed download hosts, checks)
site/                       website and manual sources; scripts/build-site.mjs writes docs/
electron/workers/           also sheet-worker (SheetJS) and doc-worker (pdf.js), each sandboxed
electron/core/screening.js  runs, quick checks, suppression
electron/core/alerts.js     maker–checker alert workflow
electron/core/review.js     review queue and name-check processing
electron/core/branding.js   logo, letterhead and colours
electron/core/training.js   training workspace, model answers and exercises
electron/core/relations.js  ownership/control assessment and graph
electron/core/gdpr.js       retention, erasure, access requests, record of processing
electron/core/reports.js    PDF report templates
electron/core/audit.js      hash-chained audit trail
src/                        React interface; src/brand.jsx = the Varde mark and illustration
electron/assets/fonts/      Schibsted Grotesk for PDF reports (SIL Open Font Licence)
test/                       automated tests and fixtures in each list format (fictional data)
```

## Notes

- Keep the database in a normal SMB network share, not in a OneDrive/SharePoint-synced folder.
- Live list downloads could not be exercised in the build environment; parsers follow the
  publishers' current schemas and are tested on files in those formats. Watch the first real
  update of each list – failures are shown on the list with the error, and the file can be
  imported manually.
- Legacy Excel (.xls, .xlsb, .ods) is read with SheetJS 0.18.5 from npm, which has published
  advisories for crafted files. Varde parses those files in a separate worker with frozen object
  prototypes, a memory cap and a 90-second limit, and uses ExcelJS for .xlsx. PDFs are read with
  pdf.js in its own worker with scripting, eval, XFA and font loading turned off.
- The design specification (functions, matching method, GDPR points for the DPO, roadmap) is
  kept as a separate document.

## Licence

Varde is licensed under the European Union Public Licence, version 1.2 (EUPL-1.2) – see
[LICENSE](LICENSE). The typefaces are under the SIL Open Font Licence. Sanctions list data belongs to
its publishers; OpenSanctions data is licensed CC BY-NC 4.0.
