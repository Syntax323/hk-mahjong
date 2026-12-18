import { Hand } from '../shared/game.js';
import { decide } from '../shared/ai.js';
import { kindOf } from '../shared/tiles.js';
import { removedKindsFor } from '../shared/game.js';

function playHand(seed, minFan, levels, n) {
  const h = new Hand({ dealer: seed % n, roundWind: 0, minFan, seed, numPlayers: n });
  const total = 144 - 4 * h.removedKinds.length;
  let steps = 0;
  while (h.phase !== 'ended') {
    if (++steps > 2000) throw new Error('stuck ' + seed);
    let acted = false;
    for (let s = 0; s < n; s++) {
      const v = h.viewFor(s);
      if (!v.options) continue;
      const a = decide(v, s, levels[s]);
      h.act(s, a); acted = true; break;
    }
    if (!acted) throw new Error('no one can act, phase ' + h.phase);
    // invariant: tile conservation
    let cnt = h.wall.length;
    for (const p of h.players) cnt += p.hand.length + p.flowers.length + p.melds.reduce((a, m) => a + m.tiles.length, 0) + p.discards.filter((d) => !d.claimed).length;
    if (h.phase === 'rob') cnt += 1;
    // removed kinds must never appear, and no chows in short-handed games
    for (const p of h.players) for (const m of p.melds) if (n < 4 && m.type === 'chow') throw new Error('chow in short-handed game');
    if (cnt !== total) throw new Error(`tile count ${cnt} != ${total} at seed ${seed} phase ${h.phase}`);
  }
  return h.result;
}
const minFan = +(process.argv[2] ?? 3);
const N = +(process.argv[3] ?? 200);
const levels = (process.argv[4] ?? 'hard,normal,easy,normal').split(',');
const players = +(process.argv[5] ?? 4);
const t0 = Date.now();
const stats = { draw: 0, wins: new Array(players).fill(0), fan: {}, items: {}, self: 0 };
for (let i = 1; i <= N; i++) {
  const r = playHand(i * 101, minFan, levels, players);
  if (r.type === 'win') for (const t of r.hand) if (new Set(removedKindsFor(players)).has(kindOf(t))) throw new Error('removed tile in hand');
  if (r.type === 'draw') stats.draw++;
  else {
    stats.wins[r.winner]++; stats.fan[r.fan] = (stats.fan[r.fan] || 0) + 1; if (r.selfDrawn) stats.self++;
    if (r.fan < minFan) throw new Error('win below min fan');
    for (const it of r.items) stats.items[it.key] = (stats.items[it.key] || 0) + 1;
  }
}
console.log(`players=${players} minFan=${minFan} hands=${N} levels=${levels} time=${Date.now() - t0}ms (${((Date.now() - t0) / N).toFixed(0)}ms/hand)`);
console.log(JSON.stringify(stats));
