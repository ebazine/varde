// Prints docs/manual.html to docs/Varde-manual-<version>.pdf with the site's print layout.
// Run with Electron after build-site.mjs:  npx electron scripts/build-manual-pdf.mjs
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: 1000, height: 1400 });
  await w.loadFile(path.join(ROOT, 'docs', 'manual.html'));
  // pictures load lazily on screen; load them all before printing
  await w.webContents.executeJavaScript(`Promise.all([...document.images].map((i) => { i.loading = 'eager'; return i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; }); })).then(() => document.fonts.ready).then(() => true)`);
  const pdf = await w.webContents.printToPDF({
    pageSize: 'A4', printBackground: false, displayHeaderFooter: true,
    margins: { top: 0.7, bottom: 0.8, left: 0.75, right: 0.75 },
    headerTemplate: '<div></div>',
    footerTemplate: `<div style="font-family: sans-serif; font-size: 8px; color: #566866; width: 100%; padding: 0 0.75in; display: flex;"><span>Varde ${version} manual</span><span style="margin-left: auto"><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  });
  const out = path.join(ROOT, 'docs', `Varde-manual-${version}.pdf`);
  fs.writeFileSync(out, pdf);
  console.log(`${path.relative(ROOT, out)}: ${pdf.length} bytes`);
  app.exit(0);
});
