// Version 1.5: updates – reading the feed, which downloads are accepted, what the user is told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, hostAllowed, parseFeed, assess, validFeedUrl, DEFAULT_FEED } from '../electron/core/updates.js';

const good = {
  app: 'Varde', version: '1.6.0', released: '2027-01-20', schema: 5,
  notes: ['Faster screening', 'New list: Swiss SECO'], notesUrl: 'https://ebazine.github.io/varde/releases.html#v1.6.0',
  windows: { url: 'https://github.com/ebazine/varde/releases/download/v1.6.0/Varde-Setup-1.6.0.exe', size: 123456789, sha256: 'A'.repeat(64) },
};

test('version numbers compare numerically, pre-releases first', () => {
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.5.0', '1.5.0'), 0);
  assert.equal(compareVersions('1.5.0', '1.5.1'), -1);
  assert.equal(compareVersions('2.0.0-beta.2', '2.0.0'), -1);
  assert.equal(compareVersions('2.0.0-beta.2', '2.0.0-beta.1'), 1);
  assert.throws(() => compareVersions('1.5', '1.5.0'), /Not a version/);
});

test('installers are only taken over https from GitHub or from the feed\'s own server', () => {
  assert.ok(hostAllowed(good.windows.url));
  assert.ok(hostAllowed('https://objects.githubusercontent.com/x/y.exe'));
  assert.ok(hostAllowed('https://release-assets.githubusercontent.com/x/y.exe'));
  assert.ok(!hostAllowed('http://github.com/x.exe'), 'plain http');
  assert.ok(!hostAllowed('https://github.com.evil.example/x.exe'));
  assert.ok(!hostAllowed('https://user:pw@github.com/x.exe'));
  assert.ok(!hostAllowed('https://intranet.example.org/varde/Varde-Setup.exe'));
  assert.ok(hostAllowed('https://intranet.example.org/varde/Varde-Setup.exe', 'https://intranet.example.org/varde/latest.json'));
  assert.ok(validFeedUrl(DEFAULT_FEED));
  assert.ok(!validFeedUrl('http://ebazine.github.io/varde/latest.json'));
});

test('a feed is read strictly', () => {
  const f = parseFeed(JSON.stringify(good));
  assert.equal(f.version, '1.6.0');
  assert.equal(f.sha256, 'a'.repeat(64), 'fingerprint is lower-cased');
  assert.equal(f.fileName, 'Varde-Setup-1.6.0.exe');
  assert.equal(f.schema, 5);
  assert.throws(() => parseFeed('<html>'), /could not be read/);
  assert.throws(() => parseFeed({ ...good, app: 'Other' }), /not a Varde update feed/);
  assert.throws(() => parseFeed({ ...good, version: 'latest' }), /valid version/);
  assert.throws(() => parseFeed({ ...good, windows: { ...good.windows, url: 'https://evil.example/Varde-Setup.exe' } }), /not on GitHub/);
  assert.throws(() => parseFeed({ ...good, windows: { ...good.windows, sha256: 'abc' } }), /SHA-256/);
  assert.throws(() => parseFeed({ ...good, windows: { ...good.windows, size: 12 } }), /unlikely installer size/);
  assert.equal(parseFeed({ ...good, notes: ['x'.repeat(900), 7] }).notes[0].length, 400, 'notes are trimmed, non-text dropped');
});

test('what the user is told: newer, skipped, database upgrade', () => {
  const f = parseFeed(good);
  assert.deepEqual(assess(f, { current: '1.5.0', schema: 4 }), { newer: true, notify: true, upgradesDatabase: true });
  assert.deepEqual(assess(f, { current: '1.5.0', schema: 5 }), { newer: true, notify: true, upgradesDatabase: false });
  assert.equal(assess(f, { current: '1.5.0', schema: 4, skipped: '1.6.0' }).notify, false, 'a skipped version stays quiet');
  assert.equal(assess(f, { current: '1.5.0', schema: 4, skipped: '1.6.0', manual: true }).notify, true, 'but a manual check shows it');
  assert.equal(assess(f, { current: '1.6.0', schema: 5 }).newer, false);
  assert.equal(assess(f, { current: '1.5.0', schema: null }).upgradesDatabase, false, 'no database open: nothing to warn about');
});
