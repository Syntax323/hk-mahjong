// 2- and 3-player multiplayer tables.
import WebSocket from 'ws';
import { startServer } from '../server/server.js';
import { decide } from '../shared/ai.js';

const srv = await startServer({ port: 0, log: () => {} });
const url = `ws://127.0.0.1:${srv.port}/ws`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await wait(10); } }
function client(name, token) {
  const ws = new WebSocket(url);
  const c = { ws, room: null, view: null, err: null };
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.t === 'room') c.room = m.room;
    if (m.t === 'error') c.err = m.msg;
    if (m.t === 'view') {
      c.view = m.view; const v = m.view;
      if (v.tablePhase === 'handOver' && !v.seats[v.you].ready) c.send('act', { action: { type: 'next' } });
      else if (v.tablePhase === 'playing' && v.options) setTimeout(() => c.send('act', { action: decide(v, v.you, 'normal') }), 1);
    }
  });
  c.send = (t, p = {}) => ws.send(JSON.stringify({ t, ...p }));
  c.ready = new Promise((r) => ws.on('open', () => { c.send('hello', { name, token }); r(); }));
  return c;
}

// --- 3 players: 2 humans + 1 AI, resized from 4
const a = client('Ann', 'tA'); const b = client('Ben', 'tB'); await a.ready; await b.ready;
a.send('createRoom', { settings: { players: 4, minFan: 1, rounds: 1, aiDelay: 0 }, aiFill: false });
await until(() => a.room?.seats.length === 4);
b.send('joinRoom', { code: a.room.code });
await until(() => a.room.seats.filter((s) => s.type === 'human').length === 2);
a.send('updateRoom', { settings: { players: 3 } });
await until(() => a.room.seats.length === 3);
a.send('updateRoom', { settings: { players: 2 } }); await until(() => a.room.settings.players === 2 || a.room.seats.length === 2);
console.log('2-player resize with 2 humans seated ->', a.room.seats.length, 'seats');
a.send('updateRoom', { settings: { players: 3 } }); await until(() => a.room.seats.length === 3);
a.send('setSeat', { seat: a.room.seats.findIndex((s) => s.type === 'empty'), type: 'ai' });
await until(() => a.room.seats.filter((s) => s.type === 'ai').length === 1);
a.send('start');
await until(() => a.view && a.view.tablePhase === 'gameOver', 120000);
const v3 = a.view;
if (v3.players.length !== 3 || v3.seats.length !== 3) throw new Error('3-player view wrong');
if (v3.history.some((x) => x.payments.length !== 3)) throw new Error('payments not 3-wide');
const sum3 = v3.seats.reduce((x, s) => x + s.score, 0);
console.log(`3-player game over: ${v3.history.length} hands, scores ${v3.seats.map((s) => s.score)}, sum ${sum3}`);
if (sum3 !== 0) throw new Error('scores do not sum to 0');

// --- 4 humans can't fit a 2-seat table
const c3 = client('Cat', 'tC'); const d4 = client('Dan', 'tD'); await c3.ready; await d4.ready;
c3.send('createRoom', { settings: { players: 4, rounds: 1, aiDelay: 0 }, aiFill: false });
await until(() => c3.room?.seats.length === 4);
d4.send('joinRoom', { code: c3.room.code });
const e5 = client('Eve', 'tE'); await e5.ready; e5.send('joinRoom', { code: c3.room.code });
await until(() => c3.room.seats.filter((s) => s.type === 'human').length === 3);
c3.err = null; c3.send('updateRoom', { settings: { players: 2 } });
await until(() => c3.err);
console.log('shrink refused:', c3.err);

// --- 2 players, both human, no AI at all
const f = client('Fay', 'tF'); const g = client('Gus', 'tG'); await f.ready; await g.ready;
f.send('createRoom', { settings: { players: 2, minFan: 1, rounds: 1, aiDelay: 0 }, aiFill: false });
await until(() => f.room?.seats.length === 2);
g.send('joinRoom', { code: f.room.code });
await until(() => f.room.seats.every((s) => s.type === 'human'));
f.send('start');
await until(() => f.view && f.view.tablePhase === 'gameOver', 120000);
const v2 = f.view;
if (v2.players.length !== 2 || v2.seats.some((s) => s.type === 'ai')) throw new Error('2-player view wrong');
console.log(`2-player game over (no AI): ${v2.history.length} hands, scores ${v2.seats.map((s) => s.score)}`);

await srv.close();
for (const x of [a, b, c3, d4, e5, f, g]) x.ws.close();
console.log('variant server test passed');
process.exit(0);
