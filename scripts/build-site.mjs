// Builds the website in docs/ (served by GitHub Pages) from site/, for the version in package.json:
// fills in the download link, size and SHA-256 of release/Varde-Setup-<version>.exe, writes the
// release notes page and the update feed (latest.json) that Varde reads to find new versions.
//   node scripts/build-site.mjs            – after building the installer
//   node scripts/build-site.mjs --no-exe   – site text only, keeping the download facts in docs/latest.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SITE = path.join(ROOT, 'site');
const OUT = path.join(ROOT, 'docs');
const OWNER_REPO = 'ebazine/varde';
const REPO_URL = `https://github.com/${OWNER_REPO}`;
const SITE_URL = `https://ebazine.github.io/varde/`;

const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const releases = JSON.parse(fs.readFileSync(path.join(SITE, 'releases.json'), 'utf8'));
const current = releases.find((r) => r.version === version);
if (!current) throw new Error(`site/releases.json has no entry for ${version}`);

let size;
let sha256;
const exe = path.join(ROOT, 'release', `Varde-Setup-${version}.exe`);
if (process.argv.includes('--no-exe')) {
  const prev = JSON.parse(fs.readFileSync(path.join(OUT, 'latest.json'), 'utf8'));
  if (prev.version !== version) throw new Error('--no-exe needs docs/latest.json for the same version');
  ({ size, sha256 } = prev.windows);
} else {
  if (!fs.existsSync(exe)) throw new Error(`Build the installer first: ${exe} is missing`);
  const buf = fs.readFileSync(exe);
  size = buf.length;
  sha256 = crypto.createHash('sha256').update(buf).digest('hex');
}
// Where people download the installer from (website buttons, manual, release notes): the shared Drive file.
const downloadUrl = 'https://drive.google.com/file/d/1cPW7x3rDihkU3W4uO6xaiUJ6Ll368iL2/view?usp=drive_link';
// What the in-app updater downloads: it needs the raw .exe on GitHub (a Drive link is a web page, and Drive is not an allowed host).
const feedInstallerUrl = `${REPO_URL}/releases/download/v${version}/Varde-Setup-${version}.exe`;
const human = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

// brand artwork, shared with the app
const SLABS = ['11,58 12.5,50 30,47.5 52,49.5 53.5,58', '16.5,44.5 18.5,38 36,35.5 48,37.5 47.5,44.5', '19.5,32.5 21.5,26.5 38,24.5 44.5,27 43.5,32.5', '25,21.5 27.5,15 36,13 40.5,16 39.5,21.5'];
const slabs = (slab, cap) => SLABS.map((p, i) => { const c = i === 3 ? cap : slab; return `<polygon points="${p}" fill="${c}" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/>`; }).join('');
const cairn = (cls = '', slab = 'var(--slab)', cap = 'var(--lichen)') => `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(0,-3.5)">${slabs(slab, cap)}</g></svg>`;
const small = (x, y, s, fill, cap) => `<g transform="translate(${x - 32 * s},${y - 58 * s}) scale(${s})">${slabs(fill, cap)}</g>`;
const fell = `<svg class="fell" viewBox="0 0 1200 340" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<path d="M0 214 C130 188 238 176 352 190 C470 205 548 166 676 160 C812 154 918 190 1032 184 C1104 180 1160 170 1200 166 L1200 340 L0 340 Z" fill="var(--far)"/>
<path d="M0 262 C120 246 246 236 380 246 C520 257 610 226 742 222 C880 218 980 246 1200 236 L1200 340 L0 340 Z" fill="var(--mid)"/>
<path d="M0 306 C160 296 330 300 520 298 C700 296 800 282 900 280 C1010 278 1110 292 1200 290 L1200 340 L0 340 Z" fill="var(--near)"/>
<path d="M884 282 C820 270 760 244 700 226 C640 210 560 206 470 196 C410 190 380 184 352 182" fill="none" stroke="var(--trail)" stroke-width="2" stroke-dasharray="1 8" stroke-linecap="round"/>
${small(350, 186, 0.38, 'var(--cairn-far)', 'var(--cairn-far)')}${small(690, 226, 0.72, 'var(--cairn-mid)', 'var(--cairn-mid)')}${small(900, 286, 2.35, 'var(--slab)', 'var(--lichen)')}
</svg>`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const vars = {
  VERSION: version, SIZE_MB: String(Math.round(size / 1048576)), SHA256: sha256, SHA256_UPPER: sha256.toUpperCase(),
  DOWNLOAD_URL: downloadUrl, RELEASED: human(current.released), REPO_URL, MANUAL_PDF: `Varde-manual-${version}.pdf`,
  CAIRN: cairn(), SMALLCAIRN: cairn('cairn', 'var(--cairn-mid)', 'var(--cairn-mid)'), BIGCAIRN: cairn('cairn'), FELL: fell,
};
const fill = (html) => html.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, k) => { if (!(k in vars)) throw new Error(`Unknown placeholder ${m}`); return vars[k]; });

// release notes page
const releaseHtml = releases.map((r) => `
  <article class="release" id="v${esc(r.version.split(' ')[0])}">
    <h2>Varde ${esc(r.version)}</h2>
    ${r.released ? `<p class="date">Released ${human(r.released)}${r.version === version ? ` – <a href="${downloadUrl}">download</a>` : ` – <a href="${REPO_URL}/releases/tag/v${esc(r.version)}">on GitHub</a>`}</p>` : '<p class="date">&nbsp;</p>'}
    ${r.sections.map((s) => `<h3>${esc(s.title)}</h3><ul>${s.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`).join('\n    ')}
  </article>`).join('\n');
const releasesPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Varde release notes</title>
<link rel="icon" href="assets/cairn.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/varde.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="wrap">
  <header class="site-head">
    <a class="mark" href="./" aria-label="Varde, home">{{CAIRN}}Varde</a>
    <nav aria-label="Main"><a href="manual.html">Manual</a><a href="releases.html" aria-current="page">Release notes</a><a href="{{REPO_URL}}">Source code</a><a href="{{DOWNLOAD_URL}}">Download</a></nav>
  </header>
  <main id="main" style="padding: 24px 0 80px">
    <h1 style="font-size: clamp(36px, 5vw, 54px); letter-spacing: -0.025em; margin-bottom: 12px">Release notes</h1>
    <p class="muted" style="max-width: 60ch; font-size: 19px">What changed in each version of Varde. Varde tells you itself when a new version is available.</p>
    ${releaseHtml}
  </main>
</div>
<footer class="site-foot"><div class="wrap"><p>Made in Kigali by Elies Bazine and contributors. EUPL-1.2.</p></div></footer>
</body>
</html>
`;

// the update feed read by every copy of Varde
const feed = {
  app: 'Varde', version, released: current.released, schema: current.schema, notes: current.summary || [],
  notesUrl: `${SITE_URL}releases.html#v${version}`,
  windows: { url: feedInstallerUrl, size, sha256 },
};

fs.mkdirSync(OUT, { recursive: true });
fs.cpSync(path.join(SITE, 'assets'), path.join(OUT, 'assets'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'assets', 'cairn.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g transform="translate(0,-3.5)">${slabs('#1b2a2c', '#a9ae33')}</g></svg>\n`);
fs.writeFileSync(path.join(OUT, 'index.html'), fill(fs.readFileSync(path.join(SITE, 'index.html'), 'utf8')));
fs.writeFileSync(path.join(OUT, 'manual.html'), fill(fs.readFileSync(path.join(SITE, 'manual.html'), 'utf8')));
fs.writeFileSync(path.join(OUT, 'releases.html'), fill(releasesPage));
fs.writeFileSync(path.join(OUT, 'latest.json'), `${JSON.stringify(feed, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
console.log(`docs/ built for Varde ${version}: ${size} bytes, sha256 ${sha256}`);
