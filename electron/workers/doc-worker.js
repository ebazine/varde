// Reads the text of one PDF in a separate, short-lived thread and returns the positioned text
// runs of each page. PDFs from outside are untrusted: the newest pdf.js release is used with
// script evaluation, XFA forms and font loading switched off, nothing is rendered, only plain
// text and numbers leave the thread, and the caller stops it after a time limit.
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const pdfjsDir = path.dirname(require.resolve('pdfjs-dist/package.json'));
const pdfjs = await import(pathToFileURL(path.join(pdfjsDir, 'legacy', 'build', 'pdf.mjs')).href);
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(pdfjsDir, 'legacy', 'build', 'pdf.worker.mjs')).href;

const MAX_PAGES = 300;

try {
  const { data } = workerData;
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(data), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false,
    cMapUrl: pathToFileURL(path.join(pdfjsDir, 'cmaps') + path.sep).href, cMapPacked: true,
    standardFontDataUrl: pathToFileURL(path.join(pdfjsDir, 'standard_fonts') + path.sep).href, verbosity: 0,
  }).promise;
  const pages = [];
  const n = Math.min(doc.numPages, MAX_PAGES);
  for (let p = 1; p <= n; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const [a, b, , d, x, y] = it.transform;
      items.push({ s: it.str, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, w: Math.round((it.width || 0) * 10) / 10, h: Math.round(Math.max(Math.abs(d), Math.hypot(a, b), it.height || 0) * 10) / 10 });
    }
    pages.push({ n: p, items });
    page.cleanup();
  }
  parentPort.postMessage({ ok: true, pages, numPages: doc.numPages, truncated: doc.numPages > MAX_PAGES });
  await doc.destroy();
} catch (e) {
  const msg = String(e?.message || e);
  parentPort.postMessage({ ok: false, error: /password/i.test(msg) ? 'The PDF is password-protected. Open it, remove the password (or print it to a new PDF) and try again.' : msg });
}
