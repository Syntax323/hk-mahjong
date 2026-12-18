import { Hand } from '../shared/game.js';
import { decide } from '../shared/ai.js';
import { kindOf } from '../shared/tiles.js';

function playHand(seed, minFan, levels) {
  const h = new Hand({ dealer: seed % 4, roundWind: 0, minFan, seed });
  let steps = 0;
  while (h.phase !== 'ended') {
    if (++steps > 2000) throw new Error('stuck ' + seed);
    let acted = false;
    for (let s = 0; s < 4; s++) {
      const v = h.viewFor(s);
      if (!v.options) continue;
      const a = decide(v, s, levels[s]);
      h.act(s, a); acted = true; break;
    }
    if (!acted) throw new Error('no one can act, phase ' + h.phase);
    // invariant: tile conservation
    let n = h.wall.length;
    for (const p of h.players) n += p.hand.length + p.flowers.length + p.melds.reduce((a, m) => a + m.tiles.length, 0) + p.discards.filter((d) => !d.claimed).length;
    if (h.phase === 'rob') n += 1;
    if (n !== 144) throw new Error(`tile count ${n} at seed ${seed} phase ${h.phase}`);
  }
  return h.result;
}
const minFan = +(process.argv[2] ?? 3);
const N = +(process.argv[3] ?? 200);
const levels = (process.argv[4] ?? 'hard,normal,easy,normal').split(',');
const t0 = Date.now();
const stats = { draw: 0, wins: [0, 0, 0, 0], fan: {}, items: {}, self: 0 };
for (let i = 1; i <= N; i++) {
  const r = playHand(i * 101, minFan, levels);
  if (r.type === 'draw') stats.draw++;
  else {
    stats.wins[r.winner]++; stats.fan[r.fan] = (stats.fan[r.fan] || 0) + 1; if (r.selfDrawn) stats.self++;
    if (r.fan < minFan) throw new Error('win below min fan');
    for (const it of r.items) stats.items[it.key] = (stats.items[it.key] || 0) + 1;
  }
}
console.log(`minFan=${minFan} hands=${N} levels=${levels} time=${Date.now() - t0}ms (${((Date.now() - t0) / N).toFixed(0)}ms/hand)`);
console.log(JSON.stringify(stats));
