// Fan scoring per "VMC HKMJ Cheat Sheet 1.3 Modern" (Victoria Mahjong Club).
// Indented features on the sheet replace their parent feature.
import {
  NUM_KINDS, countsOf, isHonor, isDragon, isWind, isTerminal, isTerminalOrHonor,
  suitOf, isFlower, isSeason, bonusNumber, windKind,
} from './tiles.js';
import { decompositions, isThirteenOrphans, isNineGates } from './hand.js';

export const LIMIT_FAN = 13;

// Payment Table (New Style)
export const PAYMENT_TABLE = [1, 2, 4, 8, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384];
export const basePoints = (fan) => PAYMENT_TABLE[Math.max(0, Math.min(LIMIT_FAN, fan))];

const item = (key, name, zh, fan, note) => ({ key, name, zh, fan, ...(note ? { note } : {}) });

function flowerItems(flowers, seatWind) {
  const items = [];
  const kinds = flowers;
  if (kinds.length === 0) {
    items.push(item('noFlowers', 'No Flowers or Seasons', '無花', 1));
    return items;
  }
  const seatNo = seatWind + 1;
  const seat = kinds.filter((k) => bonusNumber(k) === seatNo).length;
  if (seat) items.push(item('seatFlower', `Seat Flower/Season ×${seat}`, '正花', seat));
  const f = kinds.filter(isFlower).length;
  const s = kinds.filter(isSeason).length;
  if (f === 4) items.push(item('allFlowers', 'All Flowers', '一檯花', 2));
  if (s === 4) items.push(item('allSeasons', 'All Seasons', '一檯花', 2));
  return items;
}

/**
 * ctx = {
 *   concealed: kinds[] (concealed tiles INCLUDING the winning tile),
 *   melds: [{type:'chow'|'pung'|'kong', kind, concealed:boolean}],
 *   winTile: kind, selfDrawn: bool, flowers: kinds[],
 *   seatWind: 0..3, roundWind: 0..3,
 *   kongReplacement, doubleKongReplacement, robbingKong, lastTile,
 *   heaven, earth, man: bool
 * }
 * Returns null if the hand is not a valid winning hand, else
 *   { fan, items, special, decomposition }
 */
export function scoreHand(ctx) {
  const counts = countsOf(ctx.concealed);
  const melds = ctx.melds || [];
  const open = melds.some((m) => !m.concealed);
  const candidates = [];

  const winActions = () => {
    const it = [];
    if (ctx.selfDrawn) {
      if (ctx.doubleKongReplacement) it.push(item('doubleKong', 'Double Kong Replacement', '槓上槓', 9));
      else if (ctx.kongReplacement) it.push(item('kongReplacement', 'Win by Kong Replacement', '槓上開花', 2));
      else it.push(item('selfPick', 'Self-Pick', '自摸', 1));
    }
    if (!open) it.push(item('concealed', 'Concealed Hand', '門前清', 1));
    if (ctx.robbingKong) it.push(item('robKong', 'Robbing the Kong', '搶槓', 1));
    if (ctx.lastTile) it.push(item('lastTile', 'Last Tile', '海底', 1));
    return it;
  };
  const blessings = () => {
    const it = [];
    if (ctx.heaven) it.push(item('heaven', 'Blessing of Heaven', '天糊', 13));
    if (ctx.earth) it.push(item('earth', 'Blessing of Earth', '地糊', 13));
    if (ctx.man) it.push(item('man', 'Blessing of Man', '人糊', 13));
    return it;
  };

  // Thirteen Orphans
  if (melds.length === 0 && isThirteenOrphans(counts)) {
    candidates.push({
      special: 'thirteenOrphans',
      items: [item('thirteenOrphans', 'Thirteen Orphans', '十三么', 13), ...winActions(), ...blessings(), ...flowerItems(ctx.flowers, ctx.seatWind)],
    });
  }

  const decs = decompositions(counts, 4 - melds.length);
  for (const d of decs) {
    candidates.push(scoreDecomposition(ctx, d, melds, open, counts, winActions, blessings));
  }
  if (!candidates.length) return null;
  for (const c of candidates) c.fan = c.items.reduce((a, b) => a + b.fan, 0);
  candidates.sort((a, b) => b.fan - a.fan);
  return candidates[0];
}

function scoreDecomposition(ctx, d, melds, open, counts, winActions, blessings) {
  const items = [...winActions()];
  // Build full list of sets: melds + concealed sets
  const sets = [
    ...melds.map((m) => ({ type: m.type === 'chow' ? 'chow' : 'pung', kong: m.type === 'kong', kind: m.kind, concealed: !!m.concealed, melded: !m.concealed })),
    ...d.sets.map((s) => ({ type: s.type, kong: false, kind: s.kind, concealed: true, melded: false })),
  ];
  const pair = d.pair;
  const allKinds = [];
  for (const s of sets) {
    if (s.type === 'chow') allKinds.push(s.kind, s.kind + 1, s.kind + 2);
    else allKinds.push(s.kind, s.kind, s.kind);
  }
  allKinds.push(pair, pair);

  const pungs = sets.filter((s) => s.type === 'pung');
  const allChows = sets.every((s) => s.type === 'chow');
  const allPungs = pungs.length === 4;
  const kongs = sets.filter((s) => s.kong).length;

  // ---- Terminals / honours family (Mixed Terminals > All Terminals / All Honours)
  let terminalsItem = null;
  const honours = allKinds.filter(isHonor).length;
  if (allKinds.every(isTerminalOrHonor)) {
    if (honours === allKinds.length) terminalsItem = item('allHonours', 'All Honours', '字一色', 10, 'includes All Triplets');
    else if (honours === 0) terminalsItem = item('allTerminals', 'All Terminals', '清幺九', 13, 'includes All Triplets');
    else terminalsItem = item('mixedTerminals', 'Mixed Terminals', '混么九', 4, 'includes All Triplets');
  }

  // ---- Single set type hands
  if (allChows) items.push(item('allSequences', 'All Sequences', '平糊', 1));
  if (allPungs) {
    let t;
    if (kongs === 4) t = item('allKongs', 'All Quadruplets', '四槓子', 13);
    else {
      const noneMelded = sets.every((s) => !s.melded);
      // On a discard win the winning tile must complete the pair (otherwise that triplet was completed from a discard).
      const winOk = ctx.selfDrawn || ctx.winTile === pair;
      if (noneMelded && winOk) t = item('concealedPungs', 'All Concealed Triplets', '四暗刻', 8);
      else t = item('allPungs', 'All Triplets', '對對糊', 3);
    }
    if (terminalsItem) {
      // The terminals/honours hand already includes the 3 Fan for All Triplets.
      if (t.key !== 'allPungs') items.push({ ...t, fan: t.fan - 3, note: '3 Fan counted in ' + terminalsItem.name });
    } else items.push(t);
  }

  // ---- Dragons
  const dragonSets = pungs.filter((s) => isDragon(s.kind)).length;
  if (dragonSets === 3) items.push(item('bigDragons', 'Big Three Dragons', '大三元', 8));
  else if (dragonSets === 2 && isDragon(pair)) items.push(item('smallDragons', 'Small Three Dragons', '小三元', 5));
  else if (dragonSets > 0) items.push(item('dragon', `Dragon ×${dragonSets}`, '三元牌', dragonSets));

  // ---- Winds
  const windSets = pungs.filter((s) => isWind(s.kind));
  if (windSets.length === 4) items.push(item('bigWinds', 'Big Four Winds', '大四喜', 13));
  else if (windSets.length === 3 && isWind(pair)) items.push(item('smallWinds', 'Small Four Winds', '小四喜', 6));
  else {
    for (const s of windSets) {
      if (s.kind === windKind(ctx.roundWind)) items.push(item('roundWind', 'Round Wind', '圈風', 1));
      if (s.kind === windKind(ctx.seatWind)) items.push(item('seatWind', 'Seat Wind', '門風', 1));
    }
  }

  // ---- Flushes
  const suits = new Set(allKinds.filter((k) => k < 27).map(suitOf));
  if (honours !== allKinds.length && suits.size === 1) {
    if (honours === 0) items.push(item('fullFlush', 'Full Flush', '清一色', 7));
    else items.push(item('mixedFlush', 'Mixed Flush', '混一色', 3));
  }

  if (terminalsItem) items.push(terminalsItem);

  // ---- Nine Gates (concealed only)
  if (melds.length === 0 && isNineGates(counts)) items.push(item('nineGates', 'Nine Gates', '九蓮寶燈', 13));

  items.push(...blessings());
  items.push(...flowerItems(ctx.flowers, ctx.seatWind));
  return { special: null, items, decomposition: { pair, sets } };
}

// Seven / Eight Flowers instant win
export function scoreFlowerWin(flowers, seatWind) {
  const items = [];
  if (flowers.length >= 8) items.push(item('eightFlowers', 'Eight Flowers', '大花糊', 8));
  else items.push(item('sevenFlowers', 'Seven Flowers', '花糊', 3));
  items.push(...flowerItems(flowers, seatWind));
  return { fan: items.reduce((a, b) => a + b.fan, 0), items, special: 'flowers' };
}

/**
 * Payments. Returns array of deltas per seat.
 * selfDrawn: all pay; discard: discarder pays 2x ("discarder pays all").
 * East (dealer) pays 2x, receives 2x when winning.
 */
export function computePayments({ winner, fan, selfDrawn, discarder, dealer, numPlayers = 4 }) {
  const pts = basePoints(fan);
  const delta = new Array(numPlayers).fill(0);
  const mult = (payer) => (payer === dealer || winner === dealer ? 2 : 1);
  if (selfDrawn) {
    for (let s = 0; s < numPlayers; s++) if (s !== winner) {
      const p = pts * mult(s);
      delta[s] -= p; delta[winner] += p;
    }
  } else {
    const p = pts * 2 * mult(discarder);
    delta[discarder] -= p; delta[winner] += p;
  }
  return delta;
}

export { NUM_KINDS };
