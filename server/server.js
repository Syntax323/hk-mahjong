// Multiplayer server: serves the web build over HTTP and runs game rooms over WebSocket (/ws).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocketServer } from 'ws';
import { Table, normalizeSettings } from '../shared/table.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

function lanAddresses(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family === 'IPv4' && !a.internal) out.push(`ws://${a.address}:${port}`);
  }
  return out;
}

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const cleanName = (n) => String(n || '').replace(/[<>]/g, '').trim().slice(0, 20) || 'Player';

export function startServer({ port = 8787, host = '0.0.0.0', staticDir = null, log = console.log } = {}) {
  const rooms = new Map(); // code -> room
  const clients = new Map(); // ws -> { token, name, room }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, rooms: rooms.size })); return; }
    if (!staticDir) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('HK Mahjong server is running. Connect a client to ws://<host>:' + port + '/ws'); return; }
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    const file = path.normalize(path.join(staticDir, p));
    if (!file.startsWith(path.normalize(staticDir))) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(data);
    });
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

  const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  const socketsFor = (token) => [...clients.entries()].filter(([, c]) => c.token === token).map(([ws]) => ws);

  function newCode() {
    let c;
    do { c = Array.from({ length: 4 }, () => ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)]).join(''); } while (rooms.has(c));
    return c;
  }

  function roomInfo(room) {
    return {
      code: room.code, name: room.name, host: room.hostToken === null ? null : room.seats.findIndex((s) => s.token === room.hostToken),
      started: !!room.table, isPublic: room.isPublic, aiFill: room.aiFill, aiTakeover: room.aiTakeover,
      settings: room.settings,
      seats: room.seats.map((s) => ({ type: s.type, name: s.name, level: s.level, connected: s.type === 'human' ? socketsFor(s.token).length > 0 : true })),
      gameOver: room.table?.phase === 'gameOver',
    };
  }

  function publicRooms() {
    return [...rooms.values()].filter((r) => r.isPublic).map((r) => ({
      code: r.code, name: r.name, started: !!r.table,
      humans: r.seats.filter((s) => s.type === 'human').length,
      open: r.seats.filter((s) => s.type === 'empty').length,
      minFan: r.settings.minFan, rounds: r.settings.rounds, players: r.seats.length,
    }));
  }

  function broadcastRoom(room) {
    const info = roomInfo(room);
    room.seats.forEach((s, i) => { if (s.type === 'human') for (const ws of socketsFor(s.token)) send(ws, { t: 'room', room: info, seat: i, isHost: s.token === room.hostToken }); });
  }

  function broadcastViews(room) {
    if (!room.table) return;
    room.seats.forEach((s, i) => {
      if (s.type !== 'human') return;
      const socks = socketsFor(s.token);
      if (!socks.length) return;
      const view = room.table.viewFor(i);
      view.seats.forEach((vs, j) => { vs.connected = room.seats[j].type !== 'human' || socketsFor(room.seats[j].token).length > 0; });
      for (const ws of socks) send(ws, { t: 'view', view });
    });
  }

  function seatOf(room, token) { return room.seats.findIndex((s) => s.type === 'human' && s.token === token); }

  function leaveRoom(ws, c) {
    const room = c.room && rooms.get(c.room);
    c.room = null;
    if (!room) return;
    const s = seatOf(room, c.token);
    if (s >= 0 && socketsFor(c.token).filter((w) => clients.get(w)?.room === room.code).length === 0) {
      if (!room.table) room.seats[s] = { type: 'empty', name: '', token: null };
      else if (room.aiTakeover) room.table.setAway(s, true);
    }
    if (room.hostToken === c.token && !room.table) {
      const nextHost = room.seats.find((x) => x.type === 'human');
      room.hostToken = nextHost ? nextHost.token : null;
    }
    if (!room.seats.some((x) => x.type === 'human')) { room.table?.destroy(); rooms.delete(room.code); return; }
    broadcastRoom(room);
  }

  function disconnected(ws) {
    const c = clients.get(ws);
    clients.delete(ws);
    if (!c?.room) return;
    const room = rooms.get(c.room);
    if (!room) return;
    const s = seatOf(room, c.token);
    if (s < 0 || socketsFor(c.token).length) return;
    if (!room.table) { leaveRoom(ws, c); return; }
    if (room.aiTakeover) room.table.setAway(s, true);
    broadcastRoom(room);
    broadcastViews(room);
    // Clean up abandoned rooms
    setTimeout(() => {
      if (!rooms.has(room.code)) return;
      const anyone = room.seats.some((x) => x.type === 'human' && socketsFor(x.token).length);
      if (!anyone) { room.table?.destroy(); rooms.delete(room.code); log(`room ${room.code} closed (abandoned)`); }
    }, 15 * 60 * 1000);
  }

  // Change the number of seats (2-4). Seated players are kept (moved up if needed); AI seats go first.
  function resizeSeats(room, n) {
    if (room.seats.length === n) return;
    const humans = room.seats.filter((x) => x.type === 'human');
    if (humans.length > n) throw new Error(`${humans.length} players are seated: too many for a ${n}-player table`);
    if (n > room.seats.length) {
      while (room.seats.length < n) room.seats.push({ type: 'empty' });
      return;
    }
    let seats = room.seats.slice();
    // drop empties first, then AI seats, from the end
    for (const kind of ['empty', 'ai']) {
      for (let i = seats.length - 1; i >= 0 && seats.length > n; i--) if (seats[i].type === kind) seats.splice(i, 1);
    }
    room.seats = seats;
  }

  function startTable(room) {
    room.table?.destroy();
    for (let i = 0; i < room.seats.length; i++) if (room.seats[i].type === 'empty') {
      if (!room.aiFill) throw new Error('Need 4 players (or enable "Fill empty seats with AI")');
      room.seats[i] = { type: 'ai', name: `Bot ${i + 1}`, level: room.settings.aiLevel, token: null };
    }
    room.table = new Table({
      settings: room.settings,
      seats: room.seats.map((s) => ({ name: s.name, type: s.type, level: s.level })),
      onUpdate: () => broadcastViews(room),
    });
    room.seats.forEach((s, i) => { if (s.type === 'human' && !socketsFor(s.token).length && room.aiTakeover) room.table.seats[i].away = true; });
    room.table.start();
    broadcastRoom(room);
  }

  const handlers = {
    hello(ws, c, m) {
      c.token = String(m.token || '').slice(0, 64) || Math.random().toString(36).slice(2) + Date.now().toString(36);
      c.name = cleanName(m.name);
      send(ws, { t: 'welcome', token: c.token, rooms: publicRooms() });
      // Auto-rejoin a room this token is seated in
      for (const room of rooms.values()) {
        const s = seatOf(room, c.token);
        if (s >= 0) {
          c.room = room.code;
          room.seats[s].name = c.name;
          if (room.table) { room.table.seats[s].name = c.name; room.table.setAway(s, false); }
          broadcastRoom(room);
          broadcastViews(room);
          break;
        }
      }
    },
    listRooms(ws) { send(ws, { t: 'rooms', rooms: publicRooms() }); },
    createRoom(ws, c, m) {
      if (c.room) leaveRoom(ws, c);
      const code = newCode();
      const room = {
        code, name: cleanName(m.name || `${c.name}'s table`).slice(0, 30), hostToken: c.token,
        isPublic: m.isPublic !== false, aiFill: m.aiFill !== false, aiTakeover: m.aiTakeover !== false,
        settings: normalizeSettings({ aiDelay: 900, ...m.settings }),
        seats: [{ type: 'human', name: c.name, token: c.token }],
        table: null,
      };
      resizeSeats(room, room.settings.players);
      rooms.set(code, room);
      c.room = code;
      log(`room ${code} created by ${c.name}`);
      broadcastRoom(room);
    },
    joinRoom(ws, c, m) {
      const room = rooms.get(String(m.code || '').toUpperCase().trim());
      if (!room) throw new Error('Room not found');
      if (c.room && c.room !== room.code) leaveRoom(ws, c);
      let s = seatOf(room, c.token);
      if (s < 0) {
        if (room.table) {
          // Allow taking over a disconnected human seat? Only the same token can return. Otherwise full.
          throw new Error('That game has already started');
        }
        s = room.seats.findIndex((x) => x.type === 'empty');
        if (s < 0) throw new Error('Room is full');
        room.seats[s] = { type: 'human', name: c.name, token: c.token };
      } else if (room.table) { room.table.setAway(s, false); }
      c.room = room.code;
      broadcastRoom(room);
      broadcastViews(room);
    },
    leaveRoom(ws, c) { leaveRoom(ws, c); send(ws, { t: 'left' }); },
    sit(ws, c, m) {
      const room = rooms.get(c.room); if (!room || room.table) throw new Error('Cannot change seats now');
      const to = Number(m.seat), from = seatOf(room, c.token);
      if (!(to >= 0 && to < room.seats.length) || room.seats[to].type !== 'empty') throw new Error('Seat taken');
      room.seats[to] = room.seats[from]; room.seats[from] = { type: 'empty' };
      broadcastRoom(room);
    },
    setSeat(ws, c, m) { // host: {seat, type:'ai'|'empty', level}
      const room = rooms.get(c.room); if (!room) throw new Error('No room');
      if (room.hostToken !== c.token) throw new Error('Only the host can do that');
      if (room.table && room.table.phase !== 'gameOver') throw new Error('Game in progress');
      const s = Number(m.seat);
      if (!(s >= 0 && s < room.seats.length) || room.seats[s].token === c.token) throw new Error('Bad seat');
      if (m.type === 'ai') room.seats[s] = { type: 'ai', name: `Bot ${s + 1}`, level: ['easy', 'normal', 'hard'].includes(m.level) ? m.level : room.settings.aiLevel, token: null };
      else {
        const kicked = room.seats[s];
        room.seats[s] = { type: 'empty' };
        if (kicked.token) for (const w of socketsFor(kicked.token)) { const kc = clients.get(w); if (kc) kc.room = null; send(w, { t: 'left', reason: 'Removed by host' }); }
      }
      broadcastRoom(room);
    },
    updateRoom(ws, c, m) {
      const room = rooms.get(c.room); if (!room) throw new Error('No room');
      if (room.hostToken !== c.token) throw new Error('Only the host can change settings');
      if (room.table && room.table.phase !== 'gameOver') throw new Error('Game in progress');
      if (m.settings) {
        const next = normalizeSettings({ ...room.settings, ...m.settings });
        resizeSeats(room, next.players);
        room.settings = next;
      }
      for (const k of ['aiFill', 'aiTakeover', 'isPublic']) if (k in m) room[k] = !!m[k];
      if (m.name) room.name = cleanName(m.name).slice(0, 30);
      broadcastRoom(room);
    },
    start(ws, c) {
      const room = rooms.get(c.room); if (!room) throw new Error('No room');
      if (room.hostToken !== c.token) throw new Error('Only the host can start');
      if (room.table && room.table.phase !== 'gameOver') throw new Error('Already started');
      startTable(room);
    },
    act(ws, c, m) {
      const room = rooms.get(c.room); if (!room?.table) throw new Error('No game');
      const s = seatOf(room, c.token); if (s < 0) throw new Error('Not seated');
      room.table.act(s, m.action || {});
    },
    chat(ws, c, m) {
      const room = rooms.get(c.room); if (!room) return;
      const text = String(m.text || '').slice(0, 200);
      if (!text.trim()) return;
      room.seats.forEach((s) => { if (s.type === 'human') for (const w of socketsFor(s.token)) send(w, { t: 'chat', from: c.name, text }); });
    },
  };

  wss.on('connection', (ws) => {
    clients.set(ws, { token: null, name: 'Player', room: null });
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data) => {
      let m;
      try { m = JSON.parse(data); } catch { return; }
      const c = clients.get(ws);
      if (!c) return;
      if (m.t !== 'hello' && !c.token) { send(ws, { t: 'error', msg: 'Say hello first' }); return; }
      const h = handlers[m.t];
      if (!h) return;
      try { h(ws, c, m); } catch (e) { send(ws, { t: 'error', msg: e.message }); }
    });
    ws.on('close', () => disconnected(ws));
  });

  const ping = setInterval(() => {
    for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; try { ws.ping(); } catch {} }
  }, 25000);

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const actual = server.address().port;
      log(`HK Mahjong server listening on port ${actual}`);
      resolve({
        port: actual,
        addresses: lanAddresses(actual),
        close: () => new Promise((r) => { clearInterval(ping); for (const room of rooms.values()) room.table?.destroy(); for (const ws of wss.clients) ws.terminate(); wss.close(); server.close(() => r()); server.closeAllConnections?.(); }),
      });
    });
  });
}
