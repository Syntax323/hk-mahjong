import assert from 'node:assert/strict';
import { scoreHand, computePayments, scoreFlowerWin } from '../shared/scoring.js';
import { shanten, waits } from '../shared/hand.js';
import { countsOf } from '../shared/tiles.js';

// helpers: notation like "m123 p456 s789 E E E Rd Rd" -> kinds
const H = { E: 27, S: 28, W: 29, N: 30, R: 31, G: 32, Wh: 33 };
function K(str) {
  const out = [];
  for (const tok of str.trim().split(/\s+/)) {
    if (/^[mps]\d+$/.test(tok)) { const s = 'mps'.indexOf(tok[0]); for (const d of tok.slice(1)) out.push(s * 9 + (+d - 1)); }
    else out.push(H[tok]);
  }
  return out;
}
const base = { flowers: [], seatWind: 1, roundWind: 0, melds: [] };
const names = (r) => r.items.map((i) => `${i.key}:${i.fan}`).join(' ');
function sc(concealed, extra = {}) { return scoreHand({ ...base, concealed: K(concealed), ...extra }); }

// Chicken-ish: concealed all sequences, discard win, no flowers -> concealed 1 + allSeq 1 + noFlowers 1 = 3
let r = sc('m123 m456 p234 p678 s99', { winTile: 26, selfDrawn: false });
assert.equal(r.fan, 3, names(r));
// Self pick adds 1
r = sc('m123 m456 p234 p678 s99', { winTile: 26, selfDrawn: true });
assert.equal(r.fan, 4, names(r));
// Kong replacement replaces self pick (2), double replaces (9)
r = sc('m123 m456 p234 p678 s99', { winTile: 26, selfDrawn: true, kongReplacement: true });
assert.equal(r.fan, 5, names(r));
// Full flush
r = sc('m111 m234 m567 m888 m99', { winTile: 8, selfDrawn: false });
assert.ok(r.items.some((i) => i.key === 'fullFlush'), names(r));
assert.ok(!r.items.some((i) => i.key === 'mixedFlush'));
// Mixed flush + dragon
r = sc('p123 p456 p789 R R R E E', { winTile: 27, selfDrawn: false });
assert.deepEqual(r.items.map((i) => i.key).sort(), ['concealed', 'dragon', 'mixedFlush', 'noFlowers'].sort(), names(r));
// Small three dragons replaces dragon fan: 5 + mixed? (has m tiles + s tiles -> no flush)
r = sc('R R R G G G Wh Wh m123 s456', { winTile: 0, selfDrawn: false });
assert.ok(r.items.some((i) => i.key === 'smallDragons' && i.fan === 5) && !r.items.some((i) => i.key === 'dragon'), names(r));
// Big three dragons
r = sc('R R R G G G Wh Wh Wh m123 s55', { winTile: 0, selfDrawn: false });
assert.ok(r.items.some((i) => i.key === 'bigDragons'), names(r));
// Seat + round wind: seat South(1), round East(0)
r = sc('E E E S S S m123 p456 s99', { winTile: 0, selfDrawn: false });
assert.equal(r.items.filter((i) => i.key === 'roundWind' || i.key === 'seatWind').length, 2, names(r));
// All triplets (open) 3; all concealed triplets on discard only if win completes pair
r = sc('m111 p222 s333 m777 p99', { winTile: 17, selfDrawn: false });
assert.ok(r.items.some((i) => i.key === 'concealedPungs' && i.fan === 8), names(r));
r = sc('m111 p222 s333 m777 p99', { winTile: 0, selfDrawn: false });
assert.ok(r.items.some((i) => i.key === 'allPungs' && i.fan === 3), names(r));
// Mixed terminals includes all-triplets
r = sc('m111 m999 p111 E E E N N', { winTile: 30, selfDrawn: false, melds: [] });
assert.ok(r.items.some((i) => i.key === 'mixedTerminals') && !r.items.some((i) => i.key === 'allPungs'), names(r));
// Thirteen orphans
r = sc('m1 m9 p1 p9 s1 s9 E S W N R G Wh Wh', { winTile: 33, selfDrawn: true });
assert.ok(r.fan >= 13 && r.special === 'thirteenOrphans', names(r));
// Nine gates
r = sc('m111 m2345678 m999 m5', { winTile: 4, selfDrawn: true });
assert.ok(r.items.some((i) => i.key === 'nineGates'), names(r));
// Melded: open hand loses concealed; pung meld of dragon
r = scoreHand({ ...base, concealed: K('m123 m456 p234 s99'), melds: [{ type: 'pung', kind: 31, concealed: false }], winTile: 26, selfDrawn: false });
assert.ok(!r.items.some((i) => i.key === 'concealed') && r.items.some((i) => i.key === 'dragon'), names(r));
// Flowers: seat flower for South (2): flower 2 = kind 35, season 2 = kind 39
r = sc('m123 m456 p234 p678 s99', { winTile: 26, selfDrawn: false, flowers: [35, 39, 34] });
assert.ok(r.items.some((i) => i.key === 'seatFlower' && i.fan === 2) && !r.items.some((i) => i.key === 'noFlowers'), names(r));
// Not complete
assert.equal(sc('m123 m456 p234 p678 s19', { winTile: 26 }), null);
// Flower win
assert.equal(scoreFlowerWin([34, 35, 36, 37, 38, 39, 40], 0).items[0].key, 'sevenFlowers');
// Payments: fan 3 -> 8 pts. Self pick by non-dealer (1), dealer 0 pays 16, others 8.
assert.deepEqual(computePayments({ winner: 1, fan: 3, selfDrawn: true, dealer: 0 }), [-16, 32, -8, -8]);
// Discard by 2 to winner 1, dealer 0: 2x = 16
assert.deepEqual(computePayments({ winner: 1, fan: 3, selfDrawn: false, discarder: 2, dealer: 0 }), [0, 16, -16, 0]);
// Dealer wins on discard: 8*2*2 = 32
assert.deepEqual(computePayments({ winner: 0, fan: 3, selfDrawn: false, discarder: 2, dealer: 0 }), [32, 0, -32, 0]);
// 13+ cap
assert.deepEqual(computePayments({ winner: 1, fan: 20, selfDrawn: false, discarder: 2, dealer: 0 }), [0, 768, -768, 0]);
// shanten
assert.equal(shanten(countsOf(K('m123 m456 p234 p678 s9')), 0), 0);
assert.equal(shanten(countsOf(K('m123 m456 p234 p678 s99')), 0), -1);
assert.deepEqual(waits(countsOf(K('m123 m456 p234 p678 s9')), 0), [26]);
assert.equal(shanten(countsOf(K('m1 m9 p1 p9 s1 s9 E S W N R G Wh')), 0), 0);
console.log('scoring tests passed');
