// Consistent online backups (VACUUM INTO), optionally encrypted with AES-256-GCM.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { audit } from './audit.js';

const MAGIC = Buffer.from('SSBK1');

export function backupDatabase(store, destDir, { passphrase = null, user = 'system' } = {}) {
  fs.mkdirSync(destDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const tmp = path.join(destDir, `varde-${stamp}.db`);
  store.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  let out = tmp;
  if (passphrase) {
    const plain = zlib.gzipSync(fs.readFileSync(tmp));
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([c.update(plain), c.final()]);
    out = tmp.replace(/\.db$/, '.ssbk');
    fs.writeFileSync(out, Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), enc]));
    fs.rmSync(tmp);
  }
  const size = fs.statSync(out).size;
  audit(store, user, 'backup.created', null, null, { encrypted: !!passphrase, size, file: path.basename(out) });
  return { file: out, size, encrypted: !!passphrase };
}

export function decryptBackup(file, passphrase, destFile) {
  const buf = fs.readFileSync(file);
  if (!buf.subarray(0, 5).equals(MAGIC)) throw new Error('Not an encrypted Varde (or Sanctions Screener) backup');
  const salt = buf.subarray(5, 21);
  const iv = buf.subarray(21, 33);
  const tag = buf.subarray(33, 49);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  let plain;
  try { plain = Buffer.concat([d.update(buf.subarray(49)), d.final()]); } catch { throw new Error('Wrong passphrase or damaged backup file'); }
  fs.writeFileSync(destFile, zlib.gunzipSync(plain));
  return destFile;
}
