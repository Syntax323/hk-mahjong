// Hand analysis: decomposition into sets + pair, special hands, shanten and waits.
import { NUM_KINDS, ORPHANS, suitOf, countsOf } from './tiles.js';

// Enumerate every way to split `counts` (concealed tiles) into `needSets` sets and one pair.
// Returns [{ pair: kind, sets: [{type:'chow'|'pung', kind}] }]
export function decompositions(counts, needSets) {
  const results = [];
  const c = counts.slice();
  const sets = [];
  function rec(start) {
    let i = start;
    while (i < NUM_KINDS && c[i] === 0) i++;
    if (i >= NUM_KINDS) {
      if (sets.length === needSets) results.push(sets.slice());
      return;
    }
    if (sets.length >= needSets) return;
    if (c[i] >= 3) {
      c[i] -= 3; sets.push({ type: 'pung', kind: i });
      rec(i);
      sets.pop(); c[i] += 3;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--; c[i + 1]--; c[i + 2]--; sets.push({ type: 'chow', kind: i });
      rec(i);
      sets.pop(); c[i]++; c[i + 1]++; c[i + 2]++;
    }
  }
  const total = counts.reduce((a, b) => a + b, 0);
  if (total !== needSets * 3 + 2) return results;
  const out = [];
  for (let p = 0; p < NUM_KINDS; p++) {
    if (c[p] < 2) continue;
    c[p] -= 2;
    const before = results.length;
    rec(0);
    for (let r = before; r < results.length; r++) out.push({ pair: p, sets: results[r] });
    c[p] += 2;
  }
  // de-duplicate
  const seen = new Set();
  return out.filter((d) => {
    const key = d.pair + '|' + d.sets.map((s) => s.type[0] + s.kind).sort().join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function isThirteenOrphans(counts) {
  let pair = false;
  for (let k = 0; k < NUM_KINDS; k++) {
    const isO = ORPHANS.includes(k);
    if (!isO && counts[k] > 0) return false;
    if (isO && counts[k] === 0) return false;
    if (isO && counts[k] === 2) pair = true;
    if (counts[k] > 2) return false;
  }
  return pair;
}

// Nine Gates: 1112345678999 of one suit + any 14th tile of that suit, fully concealed.
export function isNineGates(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total !== 14) return false;
  let suit = -1;
  for (let k = 0; k < NUM_KINDS; k++) if (counts[k]) {
    if (k >= 27) return false;
    if (suit === -1) suit = suitOf(k);
    else if (suitOf(k) !== suit) return false;
  }
  const base = [3, 1, 1, 1, 1, 1, 1, 1, 3];
  for (let r = 0; r < 9; r++) if (counts[suit * 9 + r] < base[r]) return false;
  return true;
}

export function isCompleteStandard(counts, meldCount) {
  return decompositions(counts, 4 - meldCount).length > 0;
}

export function isComplete(counts, meldCount) {
  if (meldCount === 0 && isThirteenOrphans(counts)) return true;
  return isCompleteStandard(counts, meldCount);
}

// ---------- Shanten ----------
// Standard-form shanten: number of tiles away from tenpai (−1 = complete).
export function shantenStandard(counts, meldCount) {
  const c = counts.slice();
  const need = 4 - meldCount;
  let best = 8;
  function scan(i, sets, partial, pair) {
    while (i < NUM_KINDS && c[i] === 0) i++;
    if (i >= NUM_KINDS) {
      let s = sets, p = partial;
      if (s + p > need) p = need - s;
      const val = 2 * (need - s) - p - (pair ? 1 : 0);
      if (val < best) best = val;
      return;
    }
    // sets
    if (c[i] >= 3) { c[i] -= 3; scan(i, sets + 1, partial, pair); c[i] += 3; }
    if (i < 27 && i % 9 <= 6 && c[i + 1] && c[i + 2]) {
      c[i]--; c[i + 1]--; c[i + 2]--; scan(i, sets + 1, partial, pair); c[i]++; c[i + 1]++; c[i + 2]++;
    }
    // pair (as eyes)
    if (!pair && c[i] >= 2) { c[i] -= 2; scan(i, sets, partial, true); c[i] += 2; }
    // partials
    if (sets + partial < need) {
      if (c[i] >= 2) { c[i] -= 2; scan(i, sets, partial + 1, pair); c[i] += 2; }
      if (i < 27 && i % 9 <= 7 && c[i + 1]) { c[i]--; c[i + 1]--; scan(i, sets, partial + 1, pair); c[i]++; c[i + 1]++; }
      if (i < 27 && i % 9 <= 6 && c[i + 2]) { c[i]--; c[i + 2]--; scan(i, sets, partial + 1, pair); c[i]++; c[i + 2]++; }
    }
    // skip one tile as isolated
    c[i]--; scan(i, sets, partial, pair); c[i]++;
  }
  scan(0, 0, 0, false);
  return best; // -1 complete, 0 ready
}

export function shantenOrphans(counts) {
  let kinds = 0, pair = false;
  for (const k of ORPHANS) { if (counts[k]) kinds++; if (counts[k] >= 2) pair = true; }
  return 13 - kinds - (pair ? 1 : 0); // -1 complete, 0 ready
}

export function shanten(counts, meldCount) {
  let s = shantenStandard(counts, meldCount);
  if (meldCount === 0) s = Math.min(s, shantenOrphans(counts));
  return s;
}

// Kinds that would complete a 13-tile (equivalent) hand.
export function waits(counts, meldCount) {
  const out = [];
  for (let k = 0; k < NUM_KINDS; k++) {
    if (counts[k] >= 4) continue;
    counts[k]++;
    if (isComplete(counts, meldCount)) out.push(k);
    counts[k]--;
  }
  return out;
}

export { countsOf };
