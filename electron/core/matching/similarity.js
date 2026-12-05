// String similarity primitives used by the matching engine.

// Optimal string alignment distance (Levenshtein + adjacent transpositions).
export function levenshtein(a, b) {
  if (a === b) return 0;
  const la = a.length, lb = b.length;
  if (!la) return lb;
  if (!lb) return la;
  let pp = new Array(lb + 1).fill(0); // row i-2
  let prev = new Array(lb + 1);       // row i-1
  let cur = new Array(lb + 1);        // row i
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let v = prev[j - 1] + cost;
      if (prev[j] + 1 < v) v = prev[j] + 1;
      if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb && pp[j - 2] + 1 < v) {
        v = pp[j - 2] + 1;
      }
      cur[j] = v;
    }
    const t = pp; pp = prev; prev = cur; cur = t;
  }
  return prev[lb];
}

export function levRatio(a, b) {
  const m = Math.max(a.length, b.length);
  if (!m) return 1;
  return 1 - levenshtein(a, b) / m;
}

export function jaro(a, b) {
  if (a === b) return 1;
  const la = a.length, lb = b.length;
  if (!la || !lb) return 0;
  const range = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
  const ma = new Uint8Array(la);
  const mb = new Uint8Array(lb);
  let matches = 0;
  for (let i = 0; i < la; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(lb - 1, i + range);
    for (let j = lo; j <= hi; j++) {
      if (!mb[j] && a.charCodeAt(i) === b.charCodeAt(j)) {
        ma[i] = 1; mb[j] = 1; matches++;
        break;
      }
    }
  }
  if (!matches) return 0;
  let k = 0, trans = 0;
  for (let i = 0; i < la; i++) {
    if (!ma[i]) continue;
    while (!mb[k]) k++;
    if (a.charCodeAt(i) !== b.charCodeAt(k)) trans++;
    k++;
  }
  trans /= 2;
  return (matches / la + matches / lb + (matches - trans) / matches) / 3;
}

export function jaroWinkler(a, b, p = 0.1) {
  const j = jaro(a, b);
  let l = 0;
  const max = Math.min(4, a.length, b.length);
  while (l < max && a[l] === b[l]) l++;
  return j + l * p * (1 - j);
}

// Character trigram Dice coefficient – robust for long tokens and compounds.
export function trigramDice(a, b) {
  if (a === b) return 1;
  const grams = (s) => {
    const p = `  ${s} `;
    const m = new Map();
    for (let i = 0; i < p.length - 2; i++) {
      const g = p.slice(i, i + 3);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const ga = grams(a), gb = grams(b);
  let inter = 0, na = 0, nb = 0;
  for (const v of ga.values()) na += v;
  for (const v of gb.values()) nb += v;
  for (const [g, v] of ga) if (gb.has(g)) inter += Math.min(v, gb.get(g));
  return (2 * inter) / (na + nb);
}
