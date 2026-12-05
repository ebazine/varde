// Background worker: list parsing/versioning, screening runs, quick checks and
// relationship assessment run here so the window never freezes.
import { parentPort, workerData } from 'node:worker_threads';
import { openStore } from '../core/db.js';
import { parseList } from '../core/lists/parsers/index.js';
import { applyListVersion } from '../core/lists/versioning.js';
import { runScreening, quickCheck, invalidateIndex, compareProfiles } from '../core/screening.js';
import { assessRelations } from '../core/relations.js';
import { resolveProfile } from '../core/matching/profile.js';
import { runBenchmark } from '../core/matching/benchmark.js';
import { raiseNameCheckAlerts, getNameCheck } from '../core/review.js';

let store = null;
const ensure = () => { if (!store) store = openStore(workerData.dbPath); return store; };

parentPort.on('message', async (msg) => {
  const { id, type, payload } = msg;
  try {
    const st = ensure();
    let result;
    switch (type) {
      case 'screen':
        result = runScreening(st, payload, (p) => parentPort.postMessage({ type: 'progress', id, ...p }));
        break;
      case 'quick':
        result = quickCheck(st, payload);
        break;
      case 'applyList': {
        const progress = (p) => parentPort.postMessage({ type: 'progress', id, ...p });
        progress({ phase: 'reading', size: payload.data?.length || payload.data?.byteLength || 0 });
        const parsed = await parseList(payload.parser, Buffer.from(payload.data), { mapping: payload.mapping, fileName: payload.fileName, onProgress: progress });
        progress({ phase: 'parsed', entries: parsed.entries.length, format: parsed.format, publishedAt: parsed.publishedAt });
        result = applyListVersion(st, payload.sourceId, parsed, payload.meta, progress);
        result = { ...result, format: parsed.format, publishedAt: parsed.publishedAt };
        invalidateIndex();
        break;
      }
      case 'relations':
        result = assessRelations(st, payload);
        break;
      case 'compareProfiles':
        result = compareProfiles(st, resolveProfile(payload.overrides, payload.threshold), (p) => parentPort.postMessage({ type: 'progress', id, ...p }));
        break;
      case 'benchmark':
        result = { draft: runBenchmark(resolveProfile(payload.overrides, payload.threshold)), recommended: runBenchmark(resolveProfile({})) };
        break;
      case 'nameCheck': {
        // fresh comparison of a stored name check (scores with today's lists and settings)
        const rr = getNameCheck(st, payload.resultId);
        const res = quickCheck(st, { query: rr.query, user: payload.user, save: false });
        result = { check: rr, current: res };
        break;
      }
      case 'nameCheckAlerts': {
        const rr = getNameCheck(st, payload.resultId);
        const res = quickCheck(st, { query: rr.query, user: payload.user, save: false });
        result = raiseNameCheckAlerts(st, payload.user, payload.resultId, res.hits, res.threshold);
        break;
      }
      case 'invalidate':
        invalidateIndex();
        result = true;
        break;
      case 'close':
        st.close();
        store = null;
        result = true;
        break;
      default:
        throw new Error(`Unknown job ${type}`);
    }
    parentPort.postMessage({ id, ok: true, result });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e?.message || String(e), name: e?.constructor?.name });
  }
});
