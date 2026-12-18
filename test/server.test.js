import WebSocket from 'ws';
import { startServer } from '../server/server.js';
import { decide } from '../shared/ai.js';

const srv = await startServer({ port: 0, log: () => {} });
const url = `ws://127.0.0.1:${srv.port}/ws`;
function client(name, token) {
  const ws = new WebSocket(url);
  const c = { ws, name, msgs: [], view: null, room: null, seat: null, handlers: [] };
  ws.on('message', (d) => {
    const m = JSON.parse(d); c.msgs.push(m);
    if (m.t === 'room') { c.room = m.room; c.seat = m.seat; }
    if (m.t === 'view') c.view = m.view;
    if (m.t === 'error') c.lastError = m.msg;
    for (const h of c.handlers) h(m);
  });
  c.send = (t, p = {}) => ws.send(JSON.stringify({ t, ...p }));
  c.ready = new Promise((r) => ws.on('open', () => { c.send('hello', { name, token }); r(); }));
  return c;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await wait(10); } }

const a = client('Alice', 'tokA'); await a.ready;
const b = client('Bob', 'tokB'); await b.ready;
a.send('createRoom', { settings: { minFan: 1, rounds: 1, aiDelay: 0, autoNext: 0 }, aiFill: true, aiTakeover: true });
await until(() => a.room);
const code = a.room.code;
b.send('joinRoom', { code });
await until(() => b.room && a.room.seats[1].type === 'human');
a.send('setSeat', { seat: 2, type: 'ai', level: 'hard' });
await until(() => a.room.seats[2].type === 'ai');
b.send('start'); await until(() => b.lastError); console.log('non-host start rejected:', b.lastError);
a.send('start');
await until(() => a.view && b.view);
console.log('started; seats', a.view.seats.map((s) => s.name + ':' + s.type).join(', '));

// Bob plays automatically; Alice plays, then disconnects mid-game, then reconnects.
function autoplay(c) {
  c.handlers.push((m) => {
    if (m.t !== 'view') return;
    const v = m.view;
    if (v.tablePhase === 'handOver' && !v.seats[v.you].ready) return c.send('act', { action: { type: 'next' } });
    if (v.tablePhase !== 'playing' || !v.options) return;
    setTimeout(() => c.send('act', { action: decide(v, v.you, 'normal') }), 1);
  });
  if (c.view) { c.handlers[c.handlers.length - 1]({ t: 'view', view: c.view }); }
}
autoplay(a); autoplay(b);
await until(() => a.view.handNo >= 2 || a.view.tablePhase === 'gameOver', 20000);
console.log('hand 1 done, Alice disconnects');
a.ws.close();
await until(() => b.view.seats[0].away === true || b.view.seats[0].connected === false, 5000);
console.log('Alice seat away (AI takeover):', b.view.seats[0].away);
const handAtDisc = b.view.handNo;
await until(() => b.view.handNo > handAtDisc + 1 || b.view.tablePhase === 'gameOver', 30000);
const a2 = client('Alice', 'tokA'); await a2.ready;
await until(() => a2.view, 5000);
console.log('Alice reconnected at hand', a2.view.handNo, 'away now', a2.view.seats[0].away);
autoplay(a2);
await until(() => b.view.tablePhase === 'gameOver', 120000);
console.log('game over. scores', b.view.seats.map((s) => s.score), 'hands', b.view.history.length, 'sum', b.view.seats.reduce((x, s) => x + s.score, 0));
await srv.close(); a2.ws.close(); b.ws.close();
console.log('server test passed');
process.exit(0);
