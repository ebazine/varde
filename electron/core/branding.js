// Organisation branding for the application and the PDF reports.
// Stored in the shared database (setting "branding"), so the whole team sees the same logo
// and letterhead. Images are kept as data URLs; only PNG, JPEG and SVG are accepted.

export const ACCENTS = {
  tjarn: { label: 'Varde teal (standard)', light: '#1f5a63', hover: '#17474f', soft: '#dceaea', dark: '#74b3b7', darkHover: '#8fc5c8', darkSoft: '#1a3436', report: '#1f5a63' },
  navy: { label: 'Navy', light: '#1e4f7a', hover: '#173f62', soft: '#e5eef7', dark: '#5c9bd6', darkHover: '#79b0e2', darkSoft: '#1b3550', report: '#1f3b5c' },
  sweden: { label: 'Swedish blue', light: '#005293', hover: '#00427a', soft: '#e2eef8', dark: '#4fa3e0', darkHover: '#73b6e8', darkSoft: '#14334f', report: '#005293' },
  teal: { label: 'Teal', light: '#0d6668', hover: '#0a5253', soft: '#e0f0ef', dark: '#4fb8b5', darkHover: '#6fcac7', darkSoft: '#123534', report: '#0d5c5e' },
  plum: { label: 'Plum', light: '#5b3b82', hover: '#4a2f6b', soft: '#eee8f6', dark: '#a98bd6', darkHover: '#bba2e0', darkSoft: '#2c2140', report: '#4f3473' },
  graphite: { label: 'Graphite', light: '#3a4654', hover: '#2d3743', soft: '#e9edf1', dark: '#a3b3c4', darkHover: '#bac7d4', darkSoft: '#25303b', report: '#2f3a46' },
};

export const BRANDING_DEFAULTS = {
  unit: '',              // department or unit under the organisation name
  address: '',           // postal address, one or more lines
  contact: '',           // phone, e-mail, web
  letterhead: 'logo',    // 'logo' = logo + text block; 'image' = full-width letterhead image; 'text' = text only
  logo: null,            // data URL
  letterheadImage: null, // data URL (full-width banner)
  logoPlacement: 'left', // 'left' | 'right'
  reportAccent: 'tjarn', // ACCENTS key or a #rrggbb colour
  footerText: '',        // e.g. registered address or "Ministry for Foreign Affairs · Sweden"
  classification: 'CONFIDENTIAL – contains personal data',
  signatureLines: true,
  pageSize: 'A4',        // 'A4' | 'Letter'
  appLogo: true,         // show the logo in the application's side bar
  appAccent: 'tjarn',    // ACCENTS key
  brandVersion: 2,       // 2 = saved by Varde 1.3 or later
};

const MAX_LOGO = 800 * 1024;
const MAX_LETTERHEAD = 2 * 1024 * 1024;

export function getBranding(store) {
  const saved = store.getSetting('branding', {}) || {};
  const b = { ...BRANDING_DEFAULTS, ...saved };
  // Before 1.3 "navy" was the standard colour, so a saved "navy" usually means "the standard".
  if (!saved.brandVersion) {
    if (b.appAccent === 'navy') b.appAccent = 'tjarn';
    if (b.reportAccent === 'navy') b.reportAccent = 'tjarn';
  }
  b.orgName = store.getSetting('org.name', '');
  return b;
}

// Hex colour or preset key -> hex colour
export function accentHex(v, fallback = ACCENTS.tjarn.report) {
  if (ACCENTS[v]) return ACCENTS[v].report;
  return /^#[0-9a-f]{6}$/i.test(String(v || '')) ? v : fallback;
}

// WCAG contrast of a colour against white.
export function contrastOnWhite(hex) {
  const c = hex.replace('#', '').match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return 1.05 / (L + 0.05);
}

export function sniffImage(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  const head = buf.subarray(0, 600).toString('utf8').toLowerCase();
  if (head.includes('<svg') || (head.startsWith('<?xml') && buf.toString('utf8').toLowerCase().includes('<svg'))) return 'image/svg+xml';
  return null;
}

export function imageToDataUrl(buf, kind = 'logo') {
  const max = kind === 'logo' ? MAX_LOGO : MAX_LETTERHEAD;
  if (buf.length > max) throw new Error(`The image is too large (${Math.round(buf.length / 1024)} kB). Use a file under ${Math.round(max / 1024)} kB – a PNG of about 600 pixels wide is plenty for a logo.`);
  const mime = sniffImage(buf);
  if (!mime) throw new Error('Use a PNG, JPEG or SVG image.');
  if (mime === 'image/svg+xml') {
    const t = buf.toString('utf8');
    if (/<script|\son[a-z]+\s*=|javascript:|<foreignObject/i.test(t)) throw new Error('This SVG contains scripts or embedded content. Export the logo as a plain SVG or PNG.');
  }
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export function saveBranding(store, patch) {
  const cur = getBranding(store);
  delete cur.orgName;
  const next = { ...cur, brandVersion: 2 };
  for (const k of Object.keys(BRANDING_DEFAULTS)) if (k in patch) next[k] = patch[k];
  if (!['logo', 'image', 'text'].includes(next.letterhead)) next.letterhead = 'logo';
  if (!['left', 'right'].includes(next.logoPlacement)) next.logoPlacement = 'left';
  if (!['A4', 'Letter'].includes(next.pageSize)) next.pageSize = 'A4';
  if (!ACCENTS[next.appAccent]) next.appAccent = 'tjarn';
  if (!ACCENTS[next.reportAccent]) {
    if (!/^#[0-9a-f]{6}$/i.test(String(next.reportAccent))) throw new Error('Report colour must be a preset or a #rrggbb colour');
    if (contrastOnWhite(next.reportAccent) < 4.5) throw new Error('That colour is too light for text on white paper (contrast below 4.5:1). Choose a darker shade.');
  }
  for (const k of ['unit', 'address', 'contact', 'footerText', 'classification']) next[k] = String(next[k] ?? '').slice(0, 400);
  for (const k of ['logo', 'letterheadImage']) if (next[k] && !/^data:image\/(png|jpeg|svg\+xml);base64,/.test(next[k])) throw new Error('Invalid image');
  store.setSetting('branding', next);
  if ('orgName' in patch) store.setSetting('org.name', String(patch.orgName || '').slice(0, 200));
  return { ...next, orgName: store.getSetting('org.name', '') };
}

// What the app shell needs (small: the logo is sent once with app.info).
export function appBranding(b) {
  return { orgName: b.orgName, unit: b.unit, logo: b.appLogo ? b.logo : null, accent: b.appAccent, accents: ACCENTS };
}
