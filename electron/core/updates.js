// Updates. Each copy of Varde reads a small update feed (latest.json) published with the website.
// It names the newest version, its release notes, whether it upgrades the shared database, and
// where the Windows installer is, with its size and SHA-256 fingerprint. The installer is only
// downloaded over HTTPS from GitHub (or from the feed's own host when an administrator has set
// another feed), and it is only run when its fingerprint matches the feed.

export const DEFAULT_FEED = 'https://ebazine.github.io/varde/latest.json';
export const WEBSITE = 'https://ebazine.github.io/varde/';
export const RELEASES_PAGE = 'https://github.com/ebazine/varde/releases';
// GitHub release downloads are served from these hosts (github.com redirects to the others)
export const GITHUB_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];
export const CHECK_EVERY_HOURS = 24;

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

// -1, 0 or 1. A pre-release (1.6.0-beta.1) comes before its release (1.6.0).
export function compareVersions(a, b) {
  const pa = SEMVER.exec(String(a).trim());
  const pb = SEMVER.exec(String(b).trim());
  if (!pa || !pb) throw new Error(`Not a version number: ${!pa ? a : b}`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d) return Math.sign(d);
  }
  if (pa[4] && !pb[4]) return -1;
  if (!pa[4] && pb[4]) return 1;
  if (pa[4] && pb[4]) return pa[4] < pb[4] ? -1 : pa[4] > pb[4] ? 1 : 0;
  return 0;
}

export function hostAllowed(url, feedUrl = DEFAULT_FEED) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const feedHost = (() => { try { return new URL(feedUrl).hostname; } catch { return null; } })();
  return GITHUB_HOSTS.includes(u.hostname) || (!!feedHost && u.hostname === feedHost);
}

export function validFeedUrl(url) {
  try {
    const u = new URL(String(url).trim());
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}

// Read and check a feed. Anything unexpected is refused rather than guessed.
export function parseFeed(text, feedUrl = DEFAULT_FEED) {
  let j;
  try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error('The update feed could not be read'); }
  if (!j || typeof j !== 'object' || j.app !== 'Varde') throw new Error('This is not a Varde update feed');
  if (!SEMVER.test(String(j.version || ''))) throw new Error('The update feed has no valid version number');
  const w = j.windows || {};
  if (!hostAllowed(w.url, feedUrl)) throw new Error('The installer in the update feed is not on GitHub or on the feed\'s own server – it was not used');
  if (!/^[0-9a-f]{64}$/i.test(String(w.sha256 || ''))) throw new Error('The update feed has no SHA-256 fingerprint for the installer');
  const size = Number(w.size);
  if (!Number.isInteger(size) || size < 1_000_000 || size > 1_500_000_000) throw new Error('The update feed gives an unlikely installer size');
  const notes = (Array.isArray(j.notes) ? j.notes : []).filter((n) => typeof n === 'string').slice(0, 30).map((n) => n.slice(0, 400));
  return {
    version: j.version,
    released: /^\d{4}-\d{2}-\d{2}$/.test(j.released || '') ? j.released : null,
    schema: Number.isInteger(j.schema) ? j.schema : null,
    notes,
    notesUrl: validFeedUrl(j.notesUrl) ? j.notesUrl : null,
    url: w.url, size, sha256: w.sha256.toLowerCase(),
    fileName: decodeURIComponent(new URL(w.url).pathname.split('/').pop() || `Varde-Setup-${j.version}.exe`).replace(/[^\w.\- ]+/g, '_'),
  };
}

// What to tell the user about a feed, given this copy's version and the database's schema.
export function assess(feed, { current, schema = null, skipped = null, manual = false }) {
  const newer = compareVersions(feed.version, current) > 0;
  return {
    newer,
    // an automatic check stays quiet about a version the user chose to skip
    notify: newer && (manual || skipped !== feed.version),
    upgradesDatabase: newer && schema != null && feed.schema != null && feed.schema > schema,
  };
}
