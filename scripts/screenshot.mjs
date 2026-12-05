// Launch the real app with a prepared database and capture each page (used for QA).
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const out = process.env.SHOT_DIR;
const ud = process.env.SHOT_USERDATA;
app.setPath('userData', ud);
fs.mkdirSync(ud, { recursive: true });
fs.writeFileSync(path.join(ud, 'config.json'), JSON.stringify({ dbPath: process.env.SHOT_DB, theme: process.env.SHOT_THEME || 'light', closeToTray: false }));
await import('../electron/main.js');
// note: never top-level await app.whenReady() in an ESM entry – Electron defers 'ready' until the entry finishes
app.whenReady().then(shoot);
async function shoot() {
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let win;
for (let i = 0; i < 50 && !win; i++) { await wait(200); win = BrowserWindow.getAllWindows().find((w) => w.isVisible()); }
win.setSize(1440, 900);
await wait(1500);
const pages = (process.env.SHOT_PAGES || 'dashboard').split('~~');
for (const p of pages) {
  const [name, hash, js] = p.split('|');
  await win.webContents.executeJavaScript(`location.hash = ${JSON.stringify('#/' + (hash || name))}; true`);
  await wait(1400);
  if (js) { await win.webContents.executeJavaScript(js); await wait(1200); }
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(out, `${name}.png`), img.toPNG());
  console.log('shot', name);
}
app.exit(0);
}
