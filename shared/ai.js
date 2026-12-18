// AI player. Decides using only the information in its own seat view (no peeking).
import { kindOf, NUM_KINDS, isHonor, isDragon, suitOf, isSuit, bonusNumber, isFlower, isSeason, windKind } from './tiles.js';
import { shanten } from './hand.js';

export const AI_LEVELS = ['easy', 'normal', 'hard'];

function countsFromIds(ids) {
  const c = new Array(NUM_KINDS).fill(0);
  for (const t of ids) { const k = kindOf(t); if (k < NUM_KINDS) c[k]++; }
  return c;
}

function visibleCounts(view, seat) {
  const c = new Array(NUM_KINDS).fill(0);
  for (const k of view.removedKinds || []) c[k] = 4; // not in this variant's wall
  const add = (t) => { const k = kindOf(t); if (k < NUM_KINDS) c[k]++; };
  view.players.forEach((p, s) => {
    p.discards.forEach((d) => { if (!d.claimed) add(d.tile); });
    p.melds.forEach((m) => m.tiles.forEach(add));
    if (s === seat && p.hand) p.hand.forEach(add);
  });
  return c;
}

function flowerFan(flowers, seatWind) {
  if (!flowers.length) return 1;
  const ks = flowers.map(kindOf);
  let f = ks.filter((k) => bonusNumber(k) === seatWind + 1).length;
  if (ks.filter(isFlower).length === 4) f += 2;
  if (ks.filter(isSeason).length === 4) f += 2;
  return f;
}

// Rough estimate of the fan this hand is likely to reach. Also returns flush target info.
function estimateFan(counts, melds, ctx) {
  const { seatWind, roundWind, flowers } = ctx;
  let fan = flowerFan(flowers, seatWind);
  const open = melds.some((m) => !m.concealed);
  const valuedness = (k) => (isDragon(k) ? 1 : 0) + (k === windKind(seatWind) ? 1 : 0) + (k === windKind(roundWind) ? 1 : 0);
  for (const m of melds) if (m.type !== 'chow') fan += valuedness(m.kind);
  for (let k = 27; k < 34; k++) {
    const v = valuedness(k);
    if (!v) continue;
    if (counts[k] >= 3) fan += v;
    else if (counts[k] === 2) fan += v * 0.6;
  }
  if (!open) fan += 1.3; // concealed + chance of self-pick
  else fan += 0.3;
  // suit distribution
  const suitCount = [0, 0, 0];
  let honours = 0;
  for (let k = 0; k < 34; k++) { if (k < 27) suitCount[suitOf(k)] += counts[k]; else honours += counts[k]; }
  for (const m of melds) { if (m.kind < 27) suitCount[suitOf(m.kind)] += 3; else honours += 3; }
  const total = suitCount[0] + suitCount[1] + suitCount[2] + honours;
  let best = 0;
  for (let s = 1; s < 3; s++) if (suitCount[s] > suitCount[best]) best = s;
  const off = total - suitCount[best] - honours;
  const meldOff = melds.some((m) => m.kind < 27 && suitOf(m.kind) !== best);
  let flush = 0;
  if (!meldOff) {
    if (off === 0) flush = honours === 0 ? 7 : 3;
    else if (off <= 2) flush = 3 * 0.55;
    else if (off <= 4) flush = 3 * 0.25;
  }
  fan += flush;
  // triplet tendency
  const chowMelds = melds.filter((m) => m.type === 'chow').length;
  if (!chowMelds) {
    let pairs = melds.length;
    for (let k = 0; k < 34; k++) if (counts[k] >= 2) pairs++;
    if (pairs >= 5) fan += 3 * 0.6;
    else if (pairs >= 4) fan += 3 * 0.25;
  }
  return { fan, flushSuit: best, off: meldOff ? 99 : off };
}

function ukeire(counts, meldCount, base, visible) {
  let n = 0;
  for (let k = 0; k < NUM_KINDS; k++) {
    const left = 4 - visible[k];
    if (left <= 0) continue;
    counts[k]++;
    if (shanten(counts, meldCount) < base) n += left;
    counts[k]--;
  }
  return n;
}

// Evaluate a 13-tile-equivalent hand (after discarding). Higher is better.
function evaluate(counts, melds, ctx, level, visible) {
  const mc = melds.length;
  const sh = shanten(counts, mc);
  let score = -sh * 1000;
  if (level === 'easy') return score;
  const uk = sh <= 4 ? ukeire(counts, mc, sh, visible) : 0;
  score += uk * 12;
  const est = estimateFan(counts, melds, ctx);
  const deficit = ctx.minFan - est.fan;
  if (deficit > 0) {
    // Push toward value: flush tiles and valued honours.
    score -= deficit * (sh <= 1 ? 700 : 260);
  }
  // Slight preference for value beyond the minimum (bigger wins)
  score += Math.min(est.fan, 10) * (level === 'hard' ? 25 : 15);
  return score;
}

function dangerOf(kind, view, seat) {
  // Who is threatening? Opponents with 2+ melds, or late in the hand.
  let danger = 0;
  view.players.forEach((p, s) => {
    if (s === seat) return;
    const threat = p.melds.length >= 3 ? 1 : p.melds.length === 2 ? 0.6 : view.wallCount < 30 ? 0.4 : 0.15;
    if (p.discards.some((d) => kindOf(d.tile) === kind)) return; // they let it go before
    let d = 1;
    if (kind >= 27) d = 0.6;
    else { const r = kind % 9; d = r === 0 || r === 8 ? 0.6 : r === 1 || r === 7 ? 0.85 : 1; }
    // Flush hunters: if opponent's melds are all one suit, that suit is dangerous
    const ms = p.melds.filter((m) => m.kind < 27).map((m) => suitOf(m.kind));
    if (ms.length >= 2 && ms.every((x) => x === ms[0]) && isSuit(kind) && suitOf(kind) === ms[0]) d *= 1.8;
    danger += threat * d;
  });
  return danger;
}

function ctxFor(view, seat) {
  const me = view.players[seat];
  return { seatWind: me.seatWind, roundWind: view.roundWind, flowers: me.flowers, minFan: view.minFan };
}

export function decide(view, seat, level = 'normal', rng = Math.random) {
  const o = view.options;
  if (!o) return null;
  const me = view.players[seat];
  const ctx = ctxFor(view, seat);
  const visible = visibleCounts(view, seat);
  const counts = countsFromIds(me.hand);

  if (o.kind === 'rob') return { type: o.win ? 'win' : 'pass' };

  if (o.kind === 'turn') {
    if (o.tsumo && o.tsumo.allowed) return { type: 'tsumo' };
    if (o.flowerWin) return { type: 'flowerWin' };
    const cur = shanten(counts, me.melds.length) ;
    for (const kg of o.kongs || []) {
      if (level === 'easy' && rng() < 0.5) continue;
      if (kg.type === 'promoted') return { type: 'kong', kind: kg.kind };
      const c2 = counts.slice(); c2[kg.kind] -= 4;
      // compare shanten of 14-tile hands: after kong we draw again, so compare as 13-equivalent minus best discard
      const after = shanten(c2, me.melds.length + 1);
      if (after <= cur) return { type: 'kong', kind: kg.kind };
    }
    return { type: 'discard', tile: chooseDiscard(view, seat, level, rng, counts, me.melds, ctx, visible) };
  }

  if (o.kind === 'claim') {
    if (o.win) return { type: 'win' };
    const k = kindOf(o.tile);
    const base = evaluate(counts, me.melds, ctx, level, visible);
    let best = { score: base + (level === 'easy' ? 0 : 150), action: { type: 'pass' } };
    const tryMeld = (meld, remove, action, bonus = 0) => {
      const c2 = counts.slice();
      for (const r of remove) c2[r]--;
      const melds2 = [...me.melds, meld];
      // after calling we must discard: take best discard
      let bestAfter = -Infinity;
      for (let d = 0; d < NUM_KINDS; d++) if (c2[d] > 0) {
        c2[d]--;
        const v = evaluate(c2, melds2, ctx, level, visible);
        if (v > bestAfter) bestAfter = v;
        c2[d]++;
      }
      if (bestAfter + bonus > best.score) best = { score: bestAfter + bonus, action };
    };
    if (o.kong) tryMeld({ type: 'kong', kind: k, concealed: false }, [k, k, k], { type: 'kong' }, 80);
    if (o.pong) tryMeld({ type: 'pung', kind: k, concealed: false }, [k, k], { type: 'pong' }, isHonor(k) ? 60 : 0);
    for (const st of o.chows || []) {
      const rem = [st, st + 1, st + 2].filter((x) => x !== k);
      tryMeld({ type: 'chow', kind: st, concealed: false }, rem, { type: 'chow', start: st }, -120);
    }
    return best.action;
  }
  return null;
}

function chooseDiscard(view, seat, level, rng, counts, melds, ctx, visible) {
  const me = view.players[seat];
  const scored = [];
  const myShanten = shanten(counts, melds.length);
  for (let k = 0; k < NUM_KINDS; k++) if (counts[k] > 0) {
    counts[k]--;
    let v = evaluate(counts, melds, ctx, level, visible);
    counts[k]++;
    if (level === 'hard' && myShanten >= 1) {
      const dg = dangerOf(k, view, seat);
      v -= dg * (myShanten >= 2 ? 420 : 150) * (view.wallCount < 40 ? 1.4 : 1);
    }
    if (level === 'easy') v += rng() * 600;
    else v += rng() * 4; // tie-break
    scored.push({ k, v });
  }
  scored.sort((a, b) => b.v - a.v);
  const k = scored[0].k;
  // pick a tile id of that kind (prefer not the just-drawn one? irrelevant)
  return me.hand.find((t) => kindOf(t) === k);
}
