import { kindOf, tileName, WIND_NAMES, WIND_ZH, countsOf, sortTiles } from '../../shared/tiles.js';
import { waits } from '../../shared/hand.js';
import { scoreHand, PAYMENT_TABLE } from '../../shared/scoring.js';
import { Table, DEFAULT_SETTINGS } from '../../shared/table.js';
import { tileEl } from './tiles.js';
import { play, configureSounds, preloadSounds } from './sounds.js';
import { NetClient, normalizeServerUrl } from './net.js';
import { RULE_SECTIONS, RULE_NOTES } from './rules-data.js';

// ---------------- preferences ----------------
const PREF_KEY = 'hkmj.prefs.v2';
const THEME_DEFAULTS = { felt: '#1f5a45', back: '#2f8a3c', face: '#f3efe4' };
const prefs = Object.assign({
  name: 'Player', server: '', corner: true, hints: true, sound: true, voice: true, volume: 70, discardMode: 'click', wall: false,
  theme: { ...THEME_DEFAULTS },
  auto: { arrange: true, win: false, discard: false, skipCalls: false },
  sortOrder: ['m', 'p', 's', 'w', 'd'],
  local: { ...DEFAULT_SETTINGS, aiDelay: 700 },
  room: { minFan: 3, rounds: 4, aiLevel: 'normal', turnTimeout: 30, autoNext: 15, aiFill: true, aiTakeover: true, isPublic: true },
  token: '',
}, safeLoad());
prefs.theme = { ...THEME_DEFAULTS, ...prefs.theme };
prefs.auto = { arrange: true, win: false, discard: false, skipCalls: false, ...prefs.auto };
if (!prefs.labelsDefaultV2) { prefs.corner = true; prefs.labelsDefaultV2 = true; }
if (!['click', 'drag'].includes(prefs.discardMode)) prefs.discardMode = 'click';
if (!Array.isArray(prefs.sortOrder) || prefs.sortOrder.length !== 5) prefs.sortOrder = ['m', 'p', 's', 'w', 'd'];

// Your own hand is drawn this much larger than everyone else's tiles.
const MY_SCALE = 1.2;

// Hand sorting by the suit order chosen in Settings (Characters m, Dots p, Bamboo s, Winds w, Dragons d).
const GROUP_OF = (k) => (k < 9 ? 'm' : k < 18 ? 'p' : k < 27 ? 's' : k < 31 ? 'w' : k < 34 ? 'd' : 'f');
const GROUP_NAMES = { m: 'Characters', p: 'Dots', s: 'Bamboo', w: 'Winds', d: 'Dragons' };
function sortHand(ids) {
  const rank = (k) => { const i = prefs.sortOrder.indexOf(GROUP_OF(k)); return i < 0 ? 9 : i; };
  return ids.slice().sort((a, b) => { const ka = kindOf(a), kb = kindOf(b); return rank(ka) - rank(kb) || ka - kb || a - b; });
}
function safeLoad() { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || JSON.parse(localStorage.getItem('hkmj.prefs.v1')) || {}; } catch { return {}; } }
function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {} }
if (!prefs.server) prefs.server = location.protocol.startsWith('http') ? location.host : 'localhost:8787';

function applyTheme() {
  const r = document.documentElement.style;
  r.setProperty('--felt', prefs.theme.felt);
  r.setProperty('--back', prefs.theme.back);
  r.setProperty('--face', prefs.theme.face);
}
applyTheme();

// ---------------- state ----------------
const app = document.getElementById('app');
const S = {
  screen: 'menu', mode: null, view: null, selected: null,
  table: null, net: null, netStatus: 'idle', rooms: [], room: null, seat: null, isHost: false,
  overlay: null, toast: [], lastLogN: -1, hostedServer: null,
  log: [], order: [], autoKey: null, dragId: null,
  callouts: {}, revealFor: null, revealStage: 0, hoverKind: null, lastDragEnd: 0,
};

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
};
const T = (id, variant = 'flat', extra = {}) => tileEl(id, { variant, corner: prefs.corner, ...extra });
const KT = (kind, variant = 'flat', extra = {}) => tileEl(kind * 4, { variant, kind, corner: prefs.corner, ...extra });

function toast(msg, ms = 2800) {
  const t = { msg };
  S.toast.push(t);
  renderToasts();
  setTimeout(() => { S.toast = S.toast.filter((x) => x !== t); renderToasts(); }, ms);
}
function renderToasts() {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts' }); document.body.append(box); }
  box.replaceChildren(...S.toast.map((t) => h('div', { class: 'toast' }, t.msg)));
}

// ---------------- sound ----------------
function applySound() { configureSounds({ effects: !!prefs.sound, voice: !!prefs.voice, volume: (prefs.volume ?? 70) / 100 }); }
applySound();
preloadSounds();

// ---------------- transports ----------------
function startLocal() {
  stopGame();
  const st = { ...prefs.local };
  S.mode = 'local';
  const names = ['Mei', 'Kwan', 'Lok'].slice(0, (st.players || 4) - 1);
  S.table = new Table({
    settings: st,
    seats: [{ name: prefs.name, type: 'human' }, ...names.map((n) => ({ name: n, type: 'ai', level: st.aiLevel }))],
    onUpdate: () => { try { onView(S.table.viewFor(0)); } catch (e) { console.error('UI update failed', e); } },
  });
  S.screen = 'game';
  S.table.start();
}

const QUIET = /No claim|Not your turn|Already responded|Bad phase/;
function act(action) {
  if (S.mode === 'local') {
    try { S.table.act(0, action); } catch (e) { if (!QUIET.test(e.message)) toast(e.message); }
  } else if (S.mode === 'net') S.net?.send('act', { action });
}

function stopGame() {
  if (S.table) { S.table.destroy(); S.table = null; }
  S.view = null; S.selected = null; S.overlay = null; S.lastLogN = -1; S.log = []; S.order = []; S.autoKey = null;
}

function connect() {
  S.net?.close();
  prefs.server = document.getElementById('srv')?.value || prefs.server;
  prefs.name = document.getElementById('pname')?.value || prefs.name;
  savePrefs();
  let url;
  try { url = normalizeServerUrl(prefs.server); } catch { toast('That server address doesn’t look right'); return; }
  S.mode = 'net';
  S.net = new NetClient(url, {
    name: prefs.name, token: prefs.token,
    onStatus: (st) => { S.netStatus = st; if (S.screen === 'lobby' || S.screen === 'room') render(); },
    onMessage: onNetMessage,
  });
  S.screen = 'lobby';
  render();
}

function onNetMessage(m) {
  switch (m.t) {
    case 'welcome': prefs.token = m.token; savePrefs(); S.rooms = m.rooms; if (S.screen === 'lobby') render(); break;
    case 'rooms': S.rooms = m.rooms; if (S.screen === 'lobby') render(); break;
    case 'room':
      S.room = m.room; S.seat = m.seat; S.isHost = m.isHost;
      if (!m.room.started && S.screen !== 'room') { S.screen = 'room'; S.view = null; }
      if (S.screen === 'room' || S.screen === 'lobby') { if (!m.room.started) S.screen = 'room'; render(); }
      break;
    case 'view': if (S.screen !== 'game') { S.screen = 'game'; S.lastLogN = -1; S.log = []; } onView(m.view); break;
    case 'left': S.room = null; stopGame(); S.screen = 'lobby'; if (m.reason) toast(m.reason); S.net.send('listRooms'); render(); break;
    case 'error': if (!QUIET.test(m.msg)) toast(m.msg); break;
    case 'chat': addLog(`${m.from}: ${m.text}`, 'chat'); if (S.screen === 'game') renderLogBox(); break;
  }
}

// ---------------- view updates ----------------
function onView(v) {
  const prev = S.view;
  S.view = v;
  if (prev && prev.handNo !== v.handNo) { S.lastLogN = -1; S.order = []; }
  if (!prev || prev.handNo !== v.handNo) { play('shuffle', { gain: .8 }); play('dice', { delay: 1700, gain: .8 }); }
  if (!prev || prev.handNo !== v.handNo) addLog(`— Hand ${v.handNo} · ${WIND_NAMES[v.roundWind]} round · ${seatName(v, v.dealer)} deal${v.dealer === v.you ? '' : 's'} —`, 'sys');
  for (const e of v.log.filter((e) => e.n > S.lastLogN)) narrate(e, v);
  S.lastLogN = v.log.length ? v.log[v.log.length - 1].n : -1;
  syncOrder(v);
  if (S.selected != null && !(v.players?.[v.you]?.hand || []).includes(S.selected)) S.selected = null;
  const over = (v.tablePhase === 'handOver' || v.tablePhase === 'gameOver') && v.result;
  if (over && S.revealFor !== v.handNo) startReveal(v);
  if (v.tablePhase === 'playing') { S.revealStage = 0; if (S.overlay === 'result') S.overlay = null; }
  if (S.screen === 'game') render();
  runAutoActions(v);
}

// When a hand ends: show the winner's hand, then everyone's, then the result dialog.
const REVEAL_ALL_MS = 2600, RESULT_MS = 5200;
function startReveal(v) {
  const hand = v.handNo;
  S.revealFor = hand;
  const isWin = v.result.type === 'win';
  S.revealStage = isWin ? 1 : 2;
  if (isWin) setTimeout(() => { if (S.revealFor === hand && S.view?.tablePhase !== 'playing') { S.revealStage = 2; if (S.screen === 'game') render(); } }, REVEAL_ALL_MS);
  setTimeout(() => {
    if (S.revealFor !== hand || !S.view || S.view.tablePhase === 'playing') return;
    S.revealStage = 3;
    if (S.overlay == null || S.overlay === 'scores' || S.overlay === 'rules') S.overlay = 'result';
    if (isWin) {
      play('payout');
      const keys = new Set((S.view.result.items || []).map((i) => i.key));
      let d = 900;
      if (keys.has('allSequences')) { play('yakuAllSequences', { delay: d }); d += 1500; }
      if (['dragon', 'roundWind', 'seatWind', 'smallDragons', 'bigDragons'].some((k) => keys.has(k))) play('yakuValueTiles', { delay: d });
    }
    if (S.screen === 'game') render();
  }, isWin ? RESULT_MS : REVEAL_ALL_MS);
}

function seatName(v, s) { return s === v.you ? 'You' : v.seats[s]?.name ?? ''; }

function addLog(text, cls = '') {
  S.log.push({ text, cls });
  if (S.log.length > 200) S.log.splice(0, S.log.length - 200);
}

function narrate(e, v) {
  const who = e.seat != null ? seatName(v, e.seat) : '';
  switch (e.type) {
    case 'discard': play('discard'); addLog(`${who} discard${e.seat === v.you ? '' : 's'} ${tileName(kindOf(e.tile))}`); break;
    case 'pong': play('pong'); play('meld', { delay: 450, gain: .8 }); callout(e.seat, 'Pong'); addLog(`${who} Pong ${tileName(e.kind)}`, 'call'); break;
    case 'chow': play('chow'); play('meld', { delay: 450, gain: .8 }); callout(e.seat, 'Seung'); addLog(`${who} Seung ${tileName(e.kind)}–${tileName(e.kind + 2).replace(/^\d /, '')}`, 'call'); break;
    case 'kong': play('kong'); play('meld', { delay: 450, gain: .8 }); callout(e.seat, e.concealed ? 'Concealed Kong' : 'Kong'); addLog(`${who} ${e.concealed ? 'Concealed Kong' : 'Kong'}${e.concealed && e.seat !== v.you ? '' : ' ' + tileName(e.kind)}`, 'call'); break;
    case 'promoteAttempt': callout(e.seat, 'Kong'); addLog(`${who} adds to Kong ${tileName(e.kind)}`, 'call'); break;
    case 'flower': if (S.lastLogN >= 0) { play('flower', { gain: .7 }); } if (S.lastLogN >= 0) addLog(`${who} reveal${e.seat === v.you ? '' : 's'} ${tileName(kindOf(e.tile))}`); break;
    case 'win': if (!e.selfDrawn) play('win'); play('reveal', { delay: e.selfDrawn ? 0 : 350 }); callout(e.seat, e.selfDrawn ? `Self-pick! ${v.result?.fan ?? ''} fan` : `Win! ${v.result?.fan ?? ''} fan`, 'win', RESULT_MS); addLog(`${who} win${e.seat === v.you ? '' : 's'}${e.selfDrawn ? ' by self-pick' : ''}!`, 'win'); break;
    case 'exhausted': play('drawGame'); addLog('Wall exhausted — draw', 'sys'); break;
  }
}

// Keep manual tile order across updates (used when Auto arrange is off).
function syncOrder(v) {
  const hand = v.players?.[v.you]?.hand;
  if (!hand) return;
  const set = new Set(hand);
  S.order = S.order.filter((id) => set.has(id));
  const known = new Set(S.order);
  const fresh = sortHand(hand.filter((id) => !known.has(id) && id !== v.drawn));
  S.order.push(...fresh);
  if (v.drawn != null && set.has(v.drawn) && !known.has(v.drawn)) S.order.push(v.drawn);
}

function handOrder(v) {
  const hand = v.players[v.you].hand;
  const drawn = hand.includes(v.drawn) ? v.drawn : null;
  const base = prefs.auto.arrange ? sortHand(hand.filter((t) => t !== drawn)) : S.order.filter((t) => t !== drawn);
  return { base, drawn };
}

// ---------------- auto actions ----------------
function runAutoActions(v) {
  const o = v.options;
  if (!o || v.tablePhase !== 'playing') return;
  const key = `${v.handNo}:${v.version}`;
  if (S.autoKey === key) return;
  let action = null;
  const A = prefs.auto;
  if (o.kind === 'turn') {
    if (A.win && o.tsumo?.allowed) action = { type: 'tsumo' };
    else if (A.win && o.flowerWin) action = { type: 'flowerWin' };
    else if (A.discard && v.drawn != null && !o.mustDiscard && !o.tsumo?.allowed && !o.kongs.length && !o.flowerWin) action = { type: 'discard', tile: v.drawn };
  } else if (o.kind === 'claim' || o.kind === 'rob') {
    if (A.win && o.win) action = { type: 'win' };
    else if (A.skipCalls && !o.win) action = { type: 'pass' };
  }
  if (!action) return;
  S.autoKey = key;
  setTimeout(() => { if (S.view && S.view.version === v.version) act(action); }, action.type === 'discard' ? 450 : 250);
}

// ---------------- rendering ----------------
function render() {
  const fn = { menu: renderMenu, localSetup: renderLocalSetup, netConnect: renderNetConnect, lobby: renderLobby, room: renderRoom, game: renderGame, rules: renderRules, settings: renderSettingsPage }[S.screen];
  const node = fn();
  app.replaceChildren(node);
  if (S.screen === 'game') layoutGame();
  if (S.overlay && S.screen === 'game') app.append(renderOverlay());
  applyHover();
}

// Hovering a face-up tile highlights every revealed copy of it on the table (your hand, discards, melds).
function applyHover() {
  for (const el of document.querySelectorAll('.tile.hl')) el.classList.remove('hl');
  if (S.hoverKind == null || S.screen !== 'game') return;
  const els = document.querySelectorAll(`.table .tile[data-kind="${S.hoverKind}"]`);
  if (els.length > 1) for (const el of els) el.classList.add('hl');
}
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest?.('.table .tile[data-kind]');
  const k = t ? Number(t.dataset.kind) : null;
  if (k !== S.hoverKind) { S.hoverKind = k; applyHover(); }
});
window.addEventListener('resize', () => { if (S.screen === 'game') layoutGame(); });

function header(title, back) {
  return h('div', { class: 'header' },
    back ? h('button', { class: 'btn ghost', onclick: back }, '‹ Back') : h('span'),
    h('div', { class: 'brand' }, title),
    h('span'));
}

function renderMenu() {
  return h('div', { class: 'page' },
    h('div', { class: 'menu' },
      h('div', { class: 'menu-tiles' }, ...[31, 32, 33, 27].map((k) => KT(k, 'flat', { corner: false }))),
      h('h1', {}, 'Hong Kong Mahjong'),
      h('p', { class: 'muted' }, 'Victoria Mahjong Club scoring'),
      h('label', { class: 'field' }, 'Your name', h('input', { id: 'pname', value: prefs.name, maxlength: 20, oninput: (e) => { prefs.name = e.target.value; savePrefs(); } })),
      h('div', { class: 'menu-buttons' },
        h('button', { class: 'btn primary big', onclick: () => { S.screen = 'localSetup'; render(); } }, 'Play vs AI'),
        h('button', { class: 'btn big', onclick: () => { S.screen = 'netConnect'; render(); } }, 'Multiplayer'),
        h('button', { class: 'btn big', onclick: () => { S.screen = 'rules'; render(); } }, 'Rules & Scoring'),
        h('button', { class: 'btn big', onclick: () => openSettingsPage() }, 'Settings')),
      window.desktop ? h('p', { class: 'muted small' }, 'Desktop app') : null));
}

function openSettingsPage() { S.screen = 'settings'; render(); }
function renderSettingsPage() { return h('div', { class: 'page' }, header('Settings', () => { S.screen = 'menu'; render(); }), h('div', { class: 'panel narrow' }, settingsBody())); }

function minFanField(obj, onchange) {
  const num = h('input', { type: 'number', min: 0, max: 13, value: obj.minFan, class: 'num' });
  const range = h('input', { type: 'range', min: 0, max: 13, step: 1, value: obj.minFan });
  const set = (n) => { obj.minFan = Math.max(0, Math.min(13, Math.round(+n || 0))); range.value = obj.minFan; num.value = obj.minFan; onchange?.(); };
  range.oninput = (e) => set(e.target.value);
  num.onchange = (e) => set(e.target.value);
  return h('div', { class: 'field' }, 'Minimum fan to win',
    h('div', { class: 'row' }, range, num),
    h('div', { class: 'row' }, ...[[0, '0'], [1, '1'], [3, '3 (HK standard)'], [5, '5']].map(([n, l]) => h('button', { class: 'btn small', type: 'button', onclick: () => set(n) }, l))));
}

function select(label, value, options, onchange) {
  return h('label', { class: 'field' }, label, h('select', { onchange: (e) => onchange(e.target.value) },
    ...options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t))));
}
function checkbox(label, obj, key, onchange) {
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!obj[key], onchange: (e) => { obj[key] = e.target.checked; savePrefs(); onchange?.(obj[key]); } }), label);
}
const PLAYERS = [[4, '4 players (standard)'], [3, '3 players: no Characters 2–8, no Seung'], [2, '2 players: no Characters or Dots 2–8, no Seung']];
const ROUNDS = [[1, 'East round only'], [2, 'East + South'], [4, 'Full game (4 rounds)']];
const LEVELS = [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']];
const TIMERS = [[0, 'Off'], [15, '15 seconds'], [30, '30 seconds'], [60, '60 seconds']];

function renderLocalSetup() {
  const L = prefs.local;
  return h('div', { class: 'page' }, header('Play vs AI', () => { S.screen = 'menu'; render(); }),
    h('div', { class: 'panel narrow' },
      select('Players', L.players || 4, PLAYERS, (v) => { L.players = +v; savePrefs(); }),
      minFanField(L, savePrefs),
      select('Game length', L.rounds, ROUNDS, (v) => { L.rounds = +v; savePrefs(); }),
      select('AI strength', L.aiLevel, LEVELS, (v) => { L.aiLevel = v; savePrefs(); }),
      select('AI speed', L.aiDelay, [[250, 'Fast'], [700, 'Normal'], [1300, 'Slow']], (v) => { L.aiDelay = +v; savePrefs(); }),
      h('button', { class: 'btn primary big', onclick: startLocal }, 'Start game')));
}

function renderNetConnect() {
  const desktop = window.desktop;
  return h('div', { class: 'page' }, header('Multiplayer', () => { S.screen = 'menu'; render(); }),
    h('div', { class: 'panel narrow' },
      h('label', { class: 'field' }, 'Your name', h('input', { id: 'pname', value: prefs.name, maxlength: 20 })),
      h('label', { class: 'field' }, 'Server address', h('input', { id: 'srv', value: prefs.server, placeholder: 'host:8787' })),
      h('button', { class: 'btn primary big', onclick: connect }, 'Connect'),
      desktop ? h('div', { class: 'subpanel' },
        h('div', { class: 'muted' }, 'Host a server on this computer (LAN / port-forwarded games)'),
        h('div', { class: 'row' },
          h('input', { id: 'hostport', type: 'number', value: 8787, class: 'num' }),
          h('button', { class: 'btn', onclick: hostHere }, S.hostedServer ? 'Server running' : 'Host server here')),
        S.hostedServer ? h('div', { class: 'muted' }, 'Players connect to: ', S.hostedServer.addresses.map((a) => a.replace(/^ws:\/\//, '')).join('  ·  ') || `localhost:${S.hostedServer.port}`) : null)
        : h('p', { class: 'muted' }, 'Start a server with "npm run server" (or "Host server here" in the desktop app), then enter its address.')));
}

async function hostHere() {
  const port = +document.getElementById('hostport').value || 8787;
  try {
    const r = await window.desktop.hostServer(port);
    S.hostedServer = r;
    prefs.server = `localhost:${r.port}`;
    savePrefs();
    render();
  } catch (e) { toast('Could not start server: ' + (e.message || e)); }
}

function renderLobby() {
  const status = S.netStatus === 'open' ? 'Connected' : S.netStatus === 'connecting' ? 'Connecting…' : 'Disconnected, retrying…';
  const R = prefs.room;
  const codeIn = h('input', { placeholder: 'CODE', maxlength: 4, class: 'code' });
  return h('div', { class: 'page' }, header('Lobby', () => { S.net?.close(); S.net = null; S.mode = null; S.screen = 'netConnect'; render(); }),
    h('div', { class: 'statusline ' + S.netStatus }, `${status} — ${prefs.server}`),
    h('div', { class: 'cols' },
      h('div', { class: 'panel' },
        h('h3', {}, 'Tables'),
        h('div', { class: 'row' }, codeIn, h('button', { class: 'btn primary', onclick: () => S.net.send('joinRoom', { code: codeIn.value }) }, 'Join by code'), h('button', { class: 'btn', onclick: () => S.net.send('listRooms') }, 'Refresh')),
        h('table', { class: 'grid' },
          h('tr', {}, h('th', {}, 'Table'), h('th', {}, 'Code'), h('th', {}, 'Players'), h('th', {}, 'Min fan'), h('th', {}, 'Status'), h('th')),
          ...(S.rooms.length ? S.rooms.map((r) => h('tr', {},
            h('td', {}, r.name), h('td', {}, r.code), h('td', {}, `${r.players || 4}P · ${r.humans} seated, ${r.open} open`), h('td', {}, r.minFan), h('td', {}, r.started ? 'Playing' : 'Waiting'),
            h('td', {}, h('button', { class: 'btn small', disabled: r.started || !r.open, onclick: () => S.net.send('joinRoom', { code: r.code }) }, 'Join'))))
            : [h('tr', {}, h('td', { colspan: 6, class: 'muted' }, 'No open tables.'))]))),
      h('div', { class: 'panel' },
        h('h3', {}, 'Create table'),
        select('Players', R.players || 4, PLAYERS, (v) => { R.players = +v; savePrefs(); }),
        minFanField(R, savePrefs),
        select('Game length', R.rounds, ROUNDS, (v) => { R.rounds = +v; savePrefs(); }),
        select('AI strength', R.aiLevel, LEVELS, (v) => { R.aiLevel = v; savePrefs(); }),
        select('Turn timer', R.turnTimeout, TIMERS, (v) => { R.turnTimeout = +v; savePrefs(); }),
        checkbox('Fill empty seats with AI at start', R, 'aiFill'),
        checkbox('AI plays for disconnected players', R, 'aiTakeover'),
        checkbox('List in lobby', R, 'isPublic'),
        h('button', { class: 'btn primary', onclick: () => S.net.send('createRoom', { settings: { players: R.players || 4, minFan: R.minFan, rounds: R.rounds, aiLevel: R.aiLevel, turnTimeout: R.turnTimeout, autoNext: R.autoNext }, aiFill: R.aiFill, aiTakeover: R.aiTakeover, isPublic: R.isPublic }) }, 'Create table'))));
}

function renderRoom() {
  const r = S.room;
  if (!r) return h('div', { class: 'page' }, 'Loading…');
  const set = { ...r.settings };
  const upd = (patch) => S.net.send('updateRoom', patch);
  return h('div', { class: 'page' }, header(`Table ${r.code}`, () => S.net.send('leaveRoom')),
    h('div', { class: 'statusline' }, `${r.name} — share code `, h('b', { class: 'code-big' }, r.code)),
    h('div', { class: 'cols' },
      h('div', { class: 'panel' }, h('h3', {}, 'Seats'),
        h('table', { class: 'grid' }, ...r.seats.map((s, i) => h('tr', { class: i === S.seat ? 'me' : '' },
          h('td', {}, `Seat ${i + 1}`),
          h('td', {}, s.type === 'empty' ? h('span', { class: 'muted' }, 'Empty') : s.name, s.type === 'ai' ? h('span', { class: 'muted' }, ` AI (${s.level})`) : '', i === r.host ? h('span', { class: 'muted' }, ' host') : '', s.type === 'human' && !s.connected ? h('span', { class: 'muted' }, ' offline') : ''),
          h('td', { class: 'right' },
            s.type === 'empty' && i !== S.seat ? h('button', { class: 'btn small', onclick: () => S.net.send('sit', { seat: i }) }, 'Sit') : null,
            S.isHost && i !== S.seat && s.type !== 'ai' ? h('button', { class: 'btn small', onclick: () => S.net.send('setSeat', { seat: i, type: 'ai', level: r.settings.aiLevel }) }, 'Add AI') : null,
            S.isHost && i !== S.seat && s.type !== 'empty' ? h('button', { class: 'btn small', onclick: () => S.net.send('setSeat', { seat: i, type: 'empty' }) }, s.type === 'ai' ? 'Remove' : 'Kick') : null))))),
      h('div', { class: 'panel' }, h('h3', {}, 'Rules'),
        S.isHost ? [
          select('Players', set.players || 4, PLAYERS, (v) => upd({ settings: { players: +v } })),
          minFanField(set, () => upd({ settings: { minFan: set.minFan } })),
          select('Game length', set.rounds, ROUNDS, (v) => upd({ settings: { rounds: +v } })),
          select('AI strength', set.aiLevel, LEVELS, (v) => upd({ settings: { aiLevel: v } })),
          select('Turn timer', set.turnTimeout, TIMERS, (v) => upd({ settings: { turnTimeout: +v } })),
          checkbox('Fill empty seats with AI at start', { v: r.aiFill }, 'v', (val) => upd({ aiFill: val })),
          checkbox('AI plays for disconnected players', { v: r.aiTakeover }, 'v', (val) => upd({ aiTakeover: val })),
          h('button', { class: 'btn primary big', onclick: () => S.net.send('start') }, 'Start game'),
        ] : [
          h('table', { class: 'grid' },
            h('tr', {}, h('td', {}, 'Players'), h('td', {}, PLAYERS.find((x) => x[0] === (set.players || 4))?.[1])),
            h('tr', {}, h('td', {}, 'Minimum fan'), h('td', {}, set.minFan)),
            h('tr', {}, h('td', {}, 'Game length'), h('td', {}, ROUNDS.find((x) => x[0] === set.rounds)?.[1] || set.rounds)),
            h('tr', {}, h('td', {}, 'AI strength'), h('td', {}, set.aiLevel)),
            h('tr', {}, h('td', {}, 'Turn timer'), h('td', {}, set.turnTimeout ? set.turnTimeout + ' s' : 'Off'))),
          h('p', { class: 'muted' }, 'Waiting for the host to start.')])));
}

function renderRules() {
  return h('div', { class: 'page' }, header('Rules & Scoring', () => { S.screen = 'menu'; render(); }), rulesBody());
}
function rulesBody() {
  return h('div', { class: 'rulesgrid' },
    ...RULE_SECTIONS.map((sec) => h('div', { class: 'panel' }, h('h3', {}, sec.title),
      ...sec.items.map(([fan, name, desc, lvl]) => h('div', { class: 'rule' + (lvl ? ' sub' + lvl : '') },
        h('span', { class: 'fan' }, fan), h('div', {}, h('div', {}, name), h('div', { class: 'muted small' }, desc)))))),
    h('div', { class: 'panel' }, h('h3', {}, 'Payment table'),
      h('table', { class: 'grid' }, h('tr', {}, h('th', {}, 'Fan'), h('th', {}, 'Points'), h('th', {}, 'Fan'), h('th', {}, 'Points')),
        ...[0, 1, 2, 3, 4, 5, 6].map((i) => h('tr', {}, h('td', {}, i), h('td', {}, PAYMENT_TABLE[i]), h('td', {}, i + 7 === 13 ? '13+' : i + 7), h('td', {}, PAYMENT_TABLE[i + 7])))),
      ...RULE_NOTES.map((n) => h('p', { class: 'muted small' }, n))));
}

// ---------------- settings (table & tiles) ----------------
const FELTS = [['#1f5a45', 'Green'], ['#1e4b6e', 'Blue'], ['#6a2328', 'Red'], ['#3b3f45', 'Grey'], ['#45305e', 'Purple'], ['#2b2b2b', 'Black']];
const BACKS = [['#2f8a3c', 'Green'], ['#2459a6', 'Blue'], ['#d4a017', 'Yellow'], ['#b02f2c', 'Red'], ['#e07a1f', 'Orange'], ['#2a2a2a', 'Black']];
const FACES = [['#f3efe4', 'Ivory'], ['#fbfbf8', 'White'], ['#efe3c8', 'Bone']];

function swatchRow(label, list, key) {
  const picker = h('input', { type: 'color', value: prefs.theme[key], oninput: (e) => setTheme(key, e.target.value) });
  return h('div', { class: 'field' }, label,
    h('div', { class: 'row' },
      ...list.map(([c, name]) => h('button', { class: 'swatch' + (prefs.theme[key].toLowerCase() === c ? ' on' : ''), title: name, style: { background: c }, onclick: () => setTheme(key, c) })),
      h('label', { class: 'pick' }, picker, 'Custom')));
}
function setTheme(key, value) {
  prefs.theme[key] = value; savePrefs(); applyTheme();
  const body = document.getElementById('settings-body');
  if (body) body.replaceWith(settingsBody());
}
function volumeField() {
  const out = h('span', {}, `${prefs.volume ?? 70}%`);
  return h('label', { class: 'check' }, 'Volume',
    h('input', { type: 'range', min: 0, max: 100, step: 5, value: prefs.volume ?? 70,
      oninput: (e) => { prefs.volume = +e.target.value; out.textContent = `${prefs.volume}%`; savePrefs(); applySound(); },
      onchange: () => play('discard') }), out);
}

function sortOrderEditor() {
  const box = h('div', { class: 'sortorder', id: 'sortorder' });
  const sample = { m: 4, p: 13, s: 22, w: 27, d: 31 };
  const draw = () => {
    box.replaceChildren(...prefs.sortOrder.map((g, i) => h('div', { class: 'sortitem' },
      KT(sample[g], 'flat', { small: true }),
      h('span', {}, `${i + 1}. ${GROUP_NAMES[g]}`),
      h('button', { class: 'btn small', disabled: i === 0, onclick: () => move(i, -1), title: 'Move earlier' }, '▲'),
      h('button', { class: 'btn small', disabled: i === prefs.sortOrder.length - 1, onclick: () => move(i, 1), title: 'Move later' }, '▼'))));
  };
  const move = (i, d) => {
    const o = prefs.sortOrder; [o[i], o[i + d]] = [o[i + d], o[i]];
    savePrefs(); draw();
    if (S.screen === 'game') { S.order = sortHand(S.order); render(); }
  };
  draw();
  return box;
}

function settingsBody() {
  return h('div', { id: 'settings-body', class: 'settings' },
    h('div', { class: 'preview', style: { background: prefs.theme.felt } },
      KT(4, 'flat'), KT(31, 'flat'), KT(16, 'flat'), T(null, 'flatback'), T(null, 'flatback'), T(null, 'flatback')),
    swatchRow('Table colour', FELTS, 'felt'),
    swatchRow('Tile back colour', BACKS, 'back'),
    swatchRow('Tile face colour', FACES, 'face'),
    h('div', { class: 'field' }, 'Hand sorting order (used by Auto arrange and "Sort hand")', sortOrderEditor()),
    select('Discarding', prefs.discardMode, [['click', 'Click a tile twice to discard'], ['drag', 'Drag a tile to the table to discard (click again deselects)']], (val) => { prefs.discardMode = val; savePrefs(); if (S.screen === 'game') render(); }),
    h('div', { class: 'field' }, 'Gameplay',
      checkbox('Auto arrange my hand', prefs.auto, 'arrange', () => S.screen === 'game' && render()),
      checkbox('Auto win: declare any allowed win', prefs.auto, 'win'),
      checkbox('Auto discard: throw the drawn tile when there is nothing to declare', prefs.auto, 'discard'),
      checkbox('Skip calls: pass on Pong / Kong / Seung offers', prefs.auto, 'skipCalls')),
    h('div', { class: 'field' }, 'Display',
      checkbox('Numbers and letters on tiles (1–9, E S W N, R G W)', prefs, 'corner', () => S.screen === 'game' && render()),
      checkbox('Hints: mark discards that make you ready, show waits', prefs, 'hints', () => S.screen === 'game' && render()),
      checkbox('Show the tile wall on the table (flowers move next to each hand)', prefs, 'wall', () => S.screen === 'game' && render()),
      checkbox('Sound effects', prefs, 'sound', applySound),
      checkbox('Spoken calls (Pong, Chow, Kong, Win, Draw, scoring)', prefs, 'voice', applySound),
      volumeField()),
    h('button', { class: 'btn', onclick: () => { prefs.theme = { ...THEME_DEFAULTS }; savePrefs(); applyTheme(); setTheme('felt', THEME_DEFAULTS.felt); } }, 'Reset colours'));
}

// ---------------- game table ----------------
// Where each seat sits, relative to you (b = you at the bottom; play passes counter-clockwise).
const POS_BY_COUNT = { 4: ['b', 'r', 't', 'l'], 3: ['b', 'r', 'l'], 2: ['b', 't'] };
const seatsOf = (v) => v.players.map((_, s) => s);
const posOf = (v, s) => { const n = v.players.length; return POS_BY_COUNT[n][(s - v.you + n) % n]; };

function renderGame() {
  const v = S.view;
  if (!v || !v.players) return h('div', { class: 'game' }, h('div', { class: 'menubar' }), h('div', { class: 'stage' }, h('div', { class: 'muted center' }, 'Dealing…')));
  return h('div', { class: 'game' },
    h('div', { class: 'menubar' },
      h('button', { class: 'mb', onclick: leaveGame }, 'Leave'),
      h('button', { class: 'mb', onclick: () => { S.overlay = 'scores'; render(); } }, 'Scores'),
      h('button', { class: 'mb', onclick: () => { S.overlay = 'rules'; render(); } }, 'Fan table'),
      h('button', { class: 'mb', onclick: () => { S.overlay = 'settings'; render(); } }, 'Settings'),
      h('span', { class: 'mb-title' }, S.mode === 'net' ? `Table ${S.room?.code || ''} · ` : 'Offline · ', `${v.players.length} players · Min ${v.minFan} fan · ${ROUNDS.find((x) => x[0] === v.settings.rounds)?.[1] || ''}`)),
    h('div', { class: 'stage', id: 'stage' },
      h('div', { class: 'table' + (prefs.wall ? ' walled' : ''), id: 'table' },
        ...tableSides(v),
        centerPanel(v),
        boardActions(v),
        ...calloutsEl(v)),
      ...seatsOf(v).map((s) => seatPlate(v, s)),
      leaderboard(v),
      logBox(),
      actionPanel(v)));
}

// Each player's side of the table. With the wall on, every edge of the square gets a wall,
// including the empty edges in 3- and 2-player games.
function tableSides(v) {
  if (!prefs.wall) return seatsOf(v).map((s) => sideEl(v, s));
  const model = wallStacks(v);
  const sides = seatsOf(v).map((s) => sideEl(v, s, model));
  const used = new Set(seatsOf(v).map((s) => posOf(v, s)));
  for (const pos of WALL_POS) if (!used.has(pos)) sides.push(h('div', { class: `side pos-${pos}` }, wallEl(model, pos)));
  return sides;
}

// ---- tile wall (display only: an estimate of which stacks are gone, worked out from the tile counts) ----
// Four walls of up to 18 stacks of 2, a pinwheel inside the hands, seen from straight above.
// Live tiles are taken clockwise from the break; replacement tiles (flowers, kongs) from the other end.
const WALL_POS = ['b', 'r', 't', 'l'];
const WALL_SLOTS = 18;
function wallStacks(v) {
  const n = v.players.length;
  const totalTiles = 144 - 4 * (v.removedKinds?.length || 0);
  const totalStacks = Math.ceil(totalTiles / 2);
  // Split the stacks over the four walls (18 each with 4 players; shorter walls when tiles are removed).
  const lens = WALL_POS.map((_, q) => Math.floor(totalStacks / 4) + (q < totalStacks % 4 ? 1 : 0));
  const starts = lens.map((_, q) => lens.slice(0, q).reduce((a, b) => a + b, 0));
  const stacks = new Array(totalStacks).fill(2);
  if (totalTiles % 2) stacks[totalStacks - 1] = 1;
  const dice = 7;
  const dealerSide = WALL_POS.indexOf(posOf(v, v.dealer));
  const breakSide = (dealerSide + dice - 1) % 4;
  const gBreak = starts[breakSide] + Math.max(0, lens[breakSide] - dice);
  const back = v.players.reduce((a, p) => a + p.flowers.length + p.melds.filter((m) => m.type === 'kong').length, 0);
  const front = Math.max(0, totalTiles - v.wallCount - back);
  const take = (start, dir, count) => {
    let g = start;
    for (let i = 0; i < count; i++) {
      let guard = 0;
      while (stacks[((g % totalStacks) + totalStacks) % totalStacks] === 0 && guard++ < totalStacks) g += dir;
      const idx = ((g % totalStacks) + totalStacks) % totalStacks;
      if (stacks[idx] > 0) stacks[idx]--;
      if (stacks[idx] === 0) g += dir;
    }
  };
  take(gBreak - 1, -1, front);
  take(gBreak, 1, back);
  return { stacks, lens, starts };
}
function wallEl(model, pos) {
  const q = WALL_POS.indexOf(pos);
  const len = model.lens[q];
  const offset = Math.floor((WALL_SLOTS - len) / 2);
  const slots = [];
  for (let i = 0; i < WALL_SLOTS; i++) {
    const j = i - offset;
    const c = j >= 0 && j < len ? model.stacks[model.starts[q] + j] : 0;
    slots.push(c ? h('div', { class: 'stack c' + c }, T(null, 'flatback', { classes: ['topface'] })) : h('div', { class: 'stack c0' }));
  }
  return h('div', { class: 'wall' }, ...slots);
}

// One player's side of the table, drawn as if they sat at the bottom, then rotated to face them.
function sideEl(v, s, wallModel = null) {
  const p = v.players[s];
  const pos = posOf(v, s);
  const mine = s === v.you;
  const row = h('div', { class: 'handrow' });
  let units = 0;
  const concealed = h('div', { class: 'group concealed' });
  const ended = v.tablePhase !== 'playing';
  const winner = v.result?.type === 'win' ? v.result.winner : null;
  // Staged reveal: the winner's hand first, everyone else's a moment later.
  const showHand = p.hand && (!ended || mine || S.revealStage >= 2 || s === winner);
  if (mine && !ended) {
    const { base, drawn } = handOrder(v);
    const analysis = handAnalysis(v);
    for (const t of base) concealed.append(myTile(v, t, analysis));
    units += base.length;
    if (drawn != null) { concealed.append(h('span', { class: 'gap' }), myTile(v, drawn, analysis, true)); units += 1.3; }
  } else if (showHand) {
    for (const t of sortHand(p.hand)) concealed.append(T(t, 'flat', { classes: [ended && s === winner && t === v.result.winTile ? 'wintile' : ''] }));
    units += p.hand.length;
  } else {
    const n = p.hand ? p.hand.length : p.handCount;
    for (let i = 0; i < n; i++) concealed.append(T(null, 'flatback'));
    units += n;
  }
  // With the wall on, flowers sit at the start of the hand row instead of in their own area.
  if (wallModel && p.flowers.length) {
    row.append(h('div', { class: 'group flowers-in-row' }, ...p.flowers.map((t) => T(t, 'flat'))));
    units += p.flowers.length * 0.6 / (mine ? MY_SCALE : 1) + 0.35;
  }
  row.append(concealed);
  for (const m of p.melds) {
    row.append(h('div', { class: 'group meld' }, ...m.tiles.map((t, i) => T(t, m.concealed && (i === 1 || i === 2) ? 'flatback' : 'flat'))));
    units += m.tiles.length + 0.35;
  }
  // Your own tiles are drawn larger (MY_SCALE) and may use more of the edge.
  // Shrink a row only if it would not fit.
  const scale = mine ? MY_SCALE : 1;
  const avail = mine ? 18.6 / scale : 16;
  const fit = units > avail ? avail / units : 1;
  if (mine || fit < 1) row.style.setProperty('--rt', `calc(var(--t) * ${(scale * fit).toFixed(3)})`);

  const pond = h('div', { class: 'pond' }, ...p.discards.filter((d) => !d.claimed).map((d) => T(d.tile, 'flat', { classes: [v.lastDiscard?.tile === d.tile && v.lastDiscard.seat === s ? 'last' : ''] })));
  if (wallModel) return h('div', { class: `side pos-${pos}${mine ? ' mine' : ''}` }, wallEl(wallModel, pos), pond, row);
  const flowers = h('div', { class: 'flowerzone' }, ...p.flowers.map((t) => T(t, 'flat')));
  return h('div', { class: `side pos-${pos}${mine ? ' mine' : ''}` }, pond, flowers, row);
}

function myTile(v, t, analysis, isDrawn = false) {
  const o = v.options;
  const canDiscard = o && o.kind === 'turn';
  const k = kindOf(t);
  const readyAfter = analysis?.mode === 'discard' && analysis.ready.has(k);
  const el = T(t, 'flat', { classes: [canDiscard ? 'clickable' : '', S.selected === t ? 'selected' : '', readyAfter ? 'readyafter' : '', isDrawn ? 'drawn' : '', 'mytile'] });
  if (readyAfter) el.title += ` — discard to be ready on ${analysis.ready.get(k).map(tileName).join(', ')}`;
  el.addEventListener('click', () => {
    if (Date.now() - S.lastDragEnd < 250) return; // the click that ends a drag
    if (!canDiscard) return;
    if (S.selected === t) {
      S.selected = null;
      if (prefs.discardMode === 'click') { act({ type: 'discard', tile: t }); return; }
      render(); // drag mode: clicking again just deselects
    } else { S.selected = t; render(); }
  });
  el.addEventListener('pointerdown', (e) => startTileDrag(e, t, el));
  return el;
}

// Dragging one of your tiles: drop it on the table to discard (Drag mode), or drop it
// between your other tiles to reorder them (when Auto arrange is off).
function startTileDrag(e, t, el) {
  if (e.button !== 0) return;
  const canDragDiscard = () => prefs.discardMode === 'drag' && S.view?.options?.kind === 'turn' && S.view.players[S.view.you].hand.includes(t);
  const canReorder = () => !prefs.auto.arrange;
  if (!canDragDiscard() && !canReorder()) return;
  const sx = e.clientX, sy = e.clientY;
  const rect = el.getBoundingClientRect();
  let ghost = null;
  const zoneAt = (x, y) => {
    const row = document.querySelector('.side.mine .handrow');
    const table = document.getElementById('table');
    if (row) { const r = row.getBoundingClientRect(); if (y >= r.top - 12 && x >= r.left - 20 && x <= r.right + 20 && y <= r.bottom + 20) return 'hand'; }
    if (table) { const r = table.getBoundingClientRect(); if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return 'table'; }
    return null;
  };
  const move = (ev) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      ghost = el.cloneNode(true);
      ghost.classList.remove('selected', 'clickable', 'hl');
      ghost.classList.add('ghost');
      ghost.style.setProperty('--w', `${rect.width}px`);
      document.body.append(ghost);
      el.classList.add('dragging');
    }
    ghost.style.left = `${ev.clientX - rect.width / 2}px`;
    ghost.style.top = `${ev.clientY - rect.height / 2}px`;
    const z = zoneAt(ev.clientX, ev.clientY);
    document.getElementById('table')?.classList.toggle('dropdiscard', z === 'table' && canDragDiscard());
  };
  const end = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (!ghost) return;
    ghost.remove();
    S.lastDragEnd = Date.now();
    document.getElementById('table')?.classList.remove('dropdiscard');
    const z = ev.type === 'pointerup' ? zoneAt(ev.clientX, ev.clientY) : null;
    if (z === 'table' && canDragDiscard()) { S.selected = null; act({ type: 'discard', tile: t }); return; }
    if (z === 'hand' && canReorder()) {
      const others = [...document.querySelectorAll('.side.mine .concealed .tile')].filter((x) => Number(x.dataset.id) !== t);
      const before = others.find((x) => { const r = x.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
      S.order = S.order.filter((id) => id !== t);
      const idx = before ? S.order.indexOf(Number(before.dataset.id)) : S.order.length;
      S.order.splice(idx < 0 ? S.order.length : idx, 0, t);
    }
    render();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

function centerPanel(v) {
  const n = v.players.length;
  const dealerNo = ((v.dealer - (v.initialDealer ?? v.dealer) + n) % n) + 1;
  const turnSeat = v.tablePhase === 'playing' ? (v.phase === 'turn' ? v.turn : v.pendingTile?.from) : null;
  return h('div', { class: 'center' },
    ...seatsOf(v).map((s) => {
      const p = v.players[s];
      return h('div', { class: `cside pos-${posOf(v, s)}${turnSeat === s ? ' turn' : ''}` },
        h('span', { class: 'cscore' }, v.seats[s].score),
        h('span', { class: 'cwind' + (s === v.dealer ? ' dealer' : '') }, WIND_ZH[p.seatWind], h('small', {}, 'ESWN'[p.seatWind])));
    }),
    h('div', { class: 'cmid' },
      h('div', { class: 'cround' }, `${WIND_ZH[v.roundWind]} ${WIND_NAMES[v.roundWind]} ${dealerNo}`),
      h('div', { class: 'cwall' }, v.wallCount),
      h('div', { class: 'csub' }, 'tiles left')));
}

function seatPlate(v, s) {
  const st = v.seats[s], p = v.players[s];
  const turn = v.tablePhase === 'playing' && v.phase === 'turn' && v.turn === s;
  const status = st.away ? 'AI playing' : st.connected === false ? 'Offline' : st.type === 'ai' ? 'AI' : '';
  return h('div', { class: `plate pos-${posOf(v, s)}${turn ? ' turn' : ''}`, 'data-pos': posOf(v, s) },
    h('div', { class: 'plate-wind' + (s === v.dealer ? ' dealer' : '') }, WIND_ZH[p.seatWind], h('small', {}, 'ESWN'[p.seatWind])),
    h('div', { class: 'plate-body' },
      h('div', { class: 'plate-name' }, st.name, s === v.you ? ' (you)' : ''),
      h('div', { class: 'plate-line' },
        h('span', { class: 'plate-score' + (st.score < 0 ? ' neg' : '') }, st.score.toLocaleString()),
        h('span', { class: 'plate-status' }, [s === v.dealer ? 'Dealer' : '', status].filter(Boolean).join(' · '))),
      p.flowers.length ? h('div', { class: 'plate-flowers' }, `${p.flowers.length} flower${p.flowers.length > 1 ? 's' : ''}`) : null));
}

// Upper-left: players ranked by score, with the last hand's change. Click for the full score sheet.
function leaderboard(v) {
  const last = v.history?.[v.history.length - 1];
  const rows = v.seats.map((s, i) => ({ ...s, i })).sort((a, b) => b.score - a.score);
  const roundNames = ['East', 'South', 'West', 'North'];
  return h('div', { class: 'leaderboard', title: 'Show all scores', onclick: () => { S.overlay = 'scores'; render(); } },
    h('div', { class: 'lb-head' }, h('span', {}, 'Scores'), h('span', { class: 'muted' }, `${roundNames[v.roundWind]} round · Hand ${v.handNo}`)),
    ...rows.map((r, n) => {
      const d = last ? last.payments[r.i] : 0;
      return h('div', { class: 'lb-row' + (r.i === v.you ? ' me' : '') },
        h('span', { class: 'lb-rank' }, n + 1),
        h('span', { class: 'lb-wind' }, WIND_ZH[v.players[r.i].seatWind]),
        h('span', { class: 'lb-name' }, r.i === v.you ? `${r.name} (you)` : r.name),
        h('span', { class: 'lb-delta ' + (d > 0 ? 'pos' : d < 0 ? 'neg' : '') }, d ? (d > 0 ? '+' : '') + d : ''),
        h('span', { class: 'lb-score' + (r.score < 0 ? ' neg' : '') }, r.score.toLocaleString()));
    }));
}

function logBox() {
  const box = h('div', { class: 'logbox', id: 'logbox' }, ...S.log.slice(-80).map((l) => h('div', { class: 'logline ' + l.cls }, l.text)));
  return box;
}
function renderLogBox() {
  const old = document.getElementById('logbox');
  if (old) { const n = logBox(); old.replaceWith(n); n.scrollTop = n.scrollHeight; }
}

function handAnalysis(v) {
  if (!prefs.hints) return null;
  const me = v.players[v.you];
  const kinds = me.hand.map(kindOf);
  const total = kinds.length + me.melds.length * 3;
  const c = countsOf(kinds);
  const gone = new Set(v.removedKinds || []); // not in this variant's wall
  if (total === 14) {
    const res = new Map();
    for (let k = 0; k < 34; k++) if (c[k]) {
      c[k]--; const w = waits(c, me.melds.length).filter((x) => !gone.has(x)); c[k]++;
      if (w.length) res.set(k, w);
    }
    return { mode: 'discard', ready: res };
  }
  if (total === 13) {
    const w = waits(c, me.melds.length).filter((x) => !gone.has(x));
    return {
      mode: 'waits',
      waits: w.map((k) => {
        const sc = scoreHand({ concealed: [...kinds, k], melds: me.melds.map((m) => ({ type: m.type, kind: m.kind, concealed: m.concealed })), flowers: me.flowers.map(kindOf), seatWind: me.seatWind, roundWind: v.roundWind, winTile: k, selfDrawn: false });
        return { k, fan: sc ? sc.fan : 0 };
      }),
    };
  }
  return null;
}

// Buttons for your current decision, drawn on the table in front of your hand.
function boardActions(v) {
  const o = v.options;
  if (!o || v.tablePhase !== 'playing') return null;
  const buttons = [];
  const btn = (label, sub, onclick, cls = '') => h('button', { class: 'abtn ' + cls, onclick }, h('span', {}, label), sub ? h('small', {}, sub) : null);
  let lead = null;
  if (o.kind === 'turn') {
    if (o.tsumo) { const b = btn('Self-pick', `${o.tsumo.fan} fan${o.tsumo.allowed ? '' : ' (below min)'}`, () => act({ type: 'tsumo' }), 'win'); b.disabled = !o.tsumo.allowed; buttons.push(b); }
    if (o.flowerWin) buttons.push(btn('Flower win', `${o.flowerWin.fan} fan`, () => act({ type: 'flowerWin' }), 'win'));
    for (const kg of o.kongs) buttons.push(h('button', { class: 'abtn', onclick: () => act({ type: 'kong', kind: kg.kind }) }, h('span', {}, kg.type === 'concealed' ? 'Concealed Kong' : 'Kong'), h('span', { class: 'mini' }, KT(kg.kind, 'flat', { small: true }))));
    if (!buttons.length) return null;
  } else {
    lead = h('div', { class: 'claiminfo' }, KT(kindOf(o.tile), 'flat', { small: true }), h('span', {}, `${seatName(v, o.from)} ${o.kind === 'rob' ? 'adds to Kong' : 'discards'}`));
    for (const st of o.chows || []) buttons.push(h('button', { class: 'abtn', onclick: () => act({ type: 'chow', start: st }) }, h('span', {}, 'Seung'), h('span', { class: 'mini' }, ...[st, st + 1, st + 2].map((k) => KT(k, 'flat', { small: true })))));
    if (o.pong) buttons.push(btn('Pong', '', () => act({ type: 'pong' })));
    if (o.kong) buttons.push(btn('Kong', '', () => act({ type: 'kong' })));
    if (o.win) buttons.push(btn(o.kind === 'rob' ? 'Rob Kong' : 'Win', `${o.win.fan} fan`, () => act({ type: 'win' }), 'win'));
    buttons.push(btn('Pass', 'Esc', () => act({ type: 'pass' }), 'pass'));
  }
  return h('div', { class: 'boardactions' }, lead, ...buttons);
}

// Short labels ("Pong", "Win!") shown on the table in front of the player who made the call.
function calloutsEl(v) {
  const now = Date.now();
  return seatsOf(v).map((s) => {
    const c = S.callouts[s];
    if (!c || c.until < now) return null;
    return h('div', { class: `callout pos-${posOf(v, s)} ${c.cls || ''}` }, c.text);
  }).filter(Boolean);
}
function callout(s, text, cls = '', ms = 1700) {
  S.callouts[s] = { text, cls, until: Date.now() + ms };
  setTimeout(() => { if (S.screen === 'game') render(); }, ms + 20);
}

function actionPanel(v) {
  const o = v.options;
  const A = prefs.auto;
  const autos = h('div', { class: 'autos' },
    autoBox('Auto arrange', 'arrange', () => render()),
    autoBox('Auto win', 'win', () => runAutoActions(S.view)),
    autoBox('Auto discard', 'discard', () => runAutoActions(S.view)),
    autoBox('Skip calls', 'skipCalls', () => runAutoActions(S.view)));
  const status = h('div', { class: 'astatus' });
  let extra = null;
  if (v.tablePhase !== 'playing') {
    status.append(v.tablePhase === 'gameOver' ? 'Game over' : 'Hand over');
    extra = h('button', { class: 'btn', onclick: () => { S.overlay = 'result'; render(); } }, 'Show result');
  } else if (!o) {
    status.append(v.phase === 'claim' || v.phase === 'rob' ? 'Waiting for calls…' : `${seatName(v, v.turn)} ${v.turn === v.you ? 'are' : 'is'} playing`);
  } else if (o.kind === 'turn') {
    status.append(prefs.discardMode === 'drag' ? 'Your turn: drag a tile to the table to discard' : 'Your turn: click a tile twice to discard');
  } else {
    status.append('Your call: choose on the table');
  }
  const analysis = v.tablePhase === 'playing' ? handAnalysis(v) : null;
  const waitsEl = analysis?.mode === 'waits' && analysis.waits.length
    ? h('div', { class: 'waits' }, 'Ready on ', ...analysis.waits.map((w) => h('span', { class: 'wait' + (w.fan < v.minFan ? ' low' : '') }, KT(w.k, 'flat', { small: true }), `${w.fan}`)))
    : null;
  return h('div', { class: 'actionpanel' }, autos, h('div', { class: 'arow' }, status, v.deadline && v.tablePhase === 'playing' ? h('span', { class: 'timer', id: 'timer' }) : null), waitsEl,
    h('div', { class: 'row' }, extra,
      !A.arrange && v.tablePhase === 'playing' ? h('button', { class: 'btn small', onclick: () => { S.order = sortHand(S.order); render(); } }, 'Sort hand') : null));
}

function autoBox(label, key, after) {
  return h('label', { class: 'acheck' }, h('input', { type: 'checkbox', checked: prefs.auto[key], onchange: (e) => { prefs.auto[key] = e.target.checked; savePrefs(); S.autoKey = null; after?.(); } }), label);
}

// Size and place everything from the stage size. Units: --t = one tile width.
function layoutGame() {
  const stage = document.getElementById('stage');
  const table = document.getElementById('table');
  if (!stage || !table) return;
  const W = stage.clientWidth, H = stage.clientHeight;
  const col = Math.max(200, Math.min(300, (W - H) / 2 - 16));
  let Sz = Math.min(H - 12, W - 2 * (col + 16));
  const overlay = Sz < 520;
  if (overlay) Sz = Math.min(H - 12, W - 12);
  const t = Sz / 19.5;
  const left = (W - Sz) / 2, top = (H - Sz) / 2;
  Object.assign(table.style, { width: `${Sz}px`, height: `${Sz}px`, left: `${left}px`, top: `${top}px` });
  stage.style.setProperty('--t', `${t}px`);
  stage.classList.toggle('narrow', overlay);
  const colL = overlay ? 8 : left - col - 12, colR = overlay ? W - col - 8 : left + Sz + 12;
  const place = (sel, x, y, w) => { const el = stage.querySelector(sel); if (el) Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px` }); return el; };
  // Name plates: compact, two per side. Left: leaderboard (top), left player, you. Right: top player, right player, log, actions.
  const pw = Math.min(col, 220);
  const pxL = overlay ? 8 : left - pw - 12, pxR = overlay ? W - pw - 8 : left + Sz + 12;
  const plateH = 58;
  // Plates size to their text; left-side plates are right-aligned against the table.
  const plate = (sel, side, y) => {
    const el = stage.querySelector(sel); if (!el) return;
    Object.assign(el.style, { top: `${y}px`, width: '', maxWidth: `${pw}px` });
    if (side === 'L') Object.assign(el.style, { left: '', right: `${overlay ? W - 8 - pw : W - (left - 12)}px` });
    else Object.assign(el.style, { right: '', left: `${pxR}px` });
  };
  plate('.plate.pos-t', 'R', top + 8);
  plate('.plate.pos-l', 'L', top + Sz / 2 - plateH / 2);
  plate('.plate.pos-r', 'R', top + Sz / 2 - plateH / 2);
  plate('.plate.pos-b', 'L', top + Sz - plateH - 8);
  const board = stage.querySelector('.leaderboard');
  if (board) {
    Object.assign(board.style, { left: `${colL}px`, top: `${top + 8}px`, width: `${col}px`, maxHeight: `${Math.max(80, Sz / 2 - plateH / 2 - 24)}px`, display: overlay ? 'none' : '' });
  }
  const ap = stage.querySelector('.actionpanel');
  let apTop = H - 8;
  if (ap) {
    const w = overlay ? Math.min(W - 16, 460) : col;
    const bottom = overlay ? 8 : Math.max(8, H - (top + Sz));
    Object.assign(ap.style, { width: `${w}px`, left: `${overlay ? W - w - 8 : colR}px`, top: '', bottom: `${bottom}px` });
    apTop = H - bottom - ap.offsetHeight;
  }
  const log = stage.querySelector('.logbox');
  if (log) {
    const ltop = top + Sz / 2 + plateH / 2 + 12, lbot = apTop - 12;
    Object.assign(log.style, { left: `${colR}px`, top: `${ltop}px`, width: `${col}px`, height: `${Math.max(60, lbot - ltop)}px`, display: overlay ? 'none' : '' });
    log.scrollTop = log.scrollHeight;
  }
}

function leaveGame() {
  if (S.mode === 'local') {
    if (S.view?.tablePhase === 'playing' && !confirm('Leave this game?')) return;
    stopGame(); S.mode = null; S.screen = 'menu'; render();
  } else {
    if (!confirm('Leave the table? If AI takeover is on, an AI plays your seat.')) return;
    S.net?.send('leaveRoom'); stopGame(); S.screen = 'lobby'; render();
  }
}

// ---------------- overlays ----------------
function renderOverlay() {
  const v = S.view;
  const close = () => { S.overlay = S.overlay === 'result' ? 'dismissed-' + v.handNo : null; render(); };
  const titles = { result: null, scores: 'Scores', rules: 'Fan table', settings: 'Settings' };
  let body;
  if (S.overlay === 'result') body = resultBody(v);
  else if (S.overlay === 'scores') body = scoresBody(v);
  else if (S.overlay === 'rules') body = rulesBody();
  else if (S.overlay === 'settings') body = settingsBody();
  else return h('span');
  return h('div', { class: 'overlay', onclick: (e) => { if (e.target.classList.contains('overlay') && S.overlay !== 'result') close(); } },
    h('div', { class: 'dialog' + (S.overlay === 'rules' ? ' wide' : '') },
      h('div', { class: 'dialog-title' }, h('span', {}, titles[S.overlay] ?? (v.tablePhase === 'gameOver' ? 'Game over' : `Hand ${v.handNo} result`)), h('button', { class: 'x', onclick: close }, '×')),
      h('div', { class: 'dialog-body' }, body)));
}

function resultBody(v) {
  const r = v.result;
  const over = v.tablePhase === 'gameOver';
  const footer = over
    ? h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => { if (S.mode === 'local') { stopGame(); S.mode = null; S.screen = 'menu'; } else { S.net.send('leaveRoom'); stopGame(); S.screen = 'lobby'; } render(); } }, 'Back to menu'),
      S.mode === 'local' ? h('button', { class: 'btn primary', onclick: startLocal }, 'New game') : (S.isHost ? h('button', { class: 'btn primary', onclick: () => S.net.send('start') }, 'Play again') : null))
    : h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => { S.overlay = 'dismissed-' + v.handNo; render(); } }, 'View table'),
      v.seats[v.you].ready ? h('span', { class: 'muted' }, 'Waiting for other players…') : h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Next hand'));
  const pay = h('table', { class: 'grid' },
    h('tr', {}, h('th', {}, 'Player'), h('th', { class: 'right' }, 'This hand'), h('th', { class: 'right' }, 'Total')),
    ...v.seats.map((s, i) => h('tr', {}, h('td', {}, i === v.you ? `${s.name} (you)` : s.name),
      h('td', { class: 'right ' + (r.payments[i] > 0 ? 'pos' : r.payments[i] < 0 ? 'neg' : '') }, (r.payments[i] > 0 ? '+' : '') + r.payments[i]),
      h('td', { class: 'right' }, s.score))));
  if (r.type === 'draw') return h('div', { class: 'result' }, h('h2', {}, 'Draw'), h('p', { class: 'muted' }, 'The wall is exhausted. The dealer stays.'), pay, over ? finalStandings(v) : null, footer);
  const how = r.special === 'flowers' ? 'Flower win' : r.selfDrawn ? 'Self-pick 自摸' : `On ${seatName(v, r.discarder)}${r.discarder === v.you ? 'r' : '’s'} ${r.robbed ? 'kong (robbed)' : 'discard'}`;
  return h('div', { class: 'result' },
    h('h2', {}, r.winner === v.you ? 'You win' : `${v.seats[r.winner].name} wins`), h('p', { class: 'muted' }, how),
    h('div', { class: 'winhand' },
      h('div', { class: 'group' }, ...sortHand(r.hand).map((t) => T(t, 'flat', { classes: [t === r.winTile ? 'wintile' : ''] }))),
      ...r.melds.map((m) => h('div', { class: 'group' }, ...m.tiles.map((t, i) => T(t, m.concealed && (i === 1 || i === 2) ? 'flatback' : 'flat')))),
      r.flowers.length ? h('div', { class: 'group' }, ...r.flowers.map((t) => T(t, 'flat'))) : null),
    h('table', { class: 'grid fanlist' },
      ...r.items.map((it) => h('tr', {}, h('td', {}, it.name, ' ', h('span', { class: 'muted' }, it.zh), it.note ? h('div', { class: 'muted small' }, it.note) : null), h('td', { class: 'right' }, it.fan))),
      h('tr', { class: 'total' }, h('td', {}, 'Total fan'), h('td', { class: 'right' }, r.fan >= 13 ? `${r.fan} (limit)` : r.fan)),
      h('tr', {}, h('td', {}, 'Base points'), h('td', { class: 'right' }, r.points))),
    pay, over ? finalStandings(v) : null, footer);
}

function finalStandings(v) {
  const order = v.seats.map((s, i) => ({ ...s, i })).sort((a, b) => b.score - a.score);
  return h('div', {}, h('h3', {}, 'Final standings'),
    h('table', { class: 'grid' }, ...order.map((s, n) => h('tr', {}, h('td', {}, `${n + 1}.`), h('td', {}, s.i === v.you ? `${s.name} (you)` : s.name), h('td', { class: 'right' }, s.score)))));
}

function scoresBody(v) {
  return h('div', {},
    h('table', { class: 'grid history' },
      h('tr', {}, h('th', {}, '#'), h('th', {}, 'Round'), ...v.seats.map((s, i) => h('th', { class: 'right' }, i === v.you ? 'You' : s.name)), h('th', {}, 'Result')),
      ...v.history.map((x) => h('tr', {}, h('td', {}, x.handNo), h('td', {}, WIND_NAMES[x.roundWind]),
        ...x.payments.map((p) => h('td', { class: 'right ' + (p > 0 ? 'pos' : p < 0 ? 'neg' : '') }, p || '—')),
        h('td', {}, x.type === 'draw' ? 'Draw' : `${seatName(v, x.winner)}, ${x.fan} fan${x.selfDrawn ? ', self-pick' : ''}`))),
      h('tr', { class: 'total' }, h('td', {}, 'Total'), h('td'), ...v.seats.map((s) => h('td', { class: 'right' }, s.score)), h('td'))),
    h('p', { class: 'muted small' }, `Minimum fan ${v.settings.minFan} · ${ROUNDS.find((x) => x[0] === v.settings.rounds)?.[1] || ''} · AI ${v.settings.aiLevel}`));
}

// timer
setInterval(() => {
  const el = document.getElementById('timer');
  if (el && S.view?.deadline) {
    const left = Math.max(0, Math.ceil((S.view.deadline - Date.now()) / 1000));
    el.textContent = `${left}s`;
    el.classList.toggle('urgent', left <= 5);
  }
}, 250);

// keyboard: ←/→ select, Enter/Space discard, Esc pass
document.addEventListener('keydown', (e) => {
  if (S.screen !== 'game' || !S.view?.options || /input|select|textarea/i.test(e.target.tagName)) return;
  const o = S.view.options;
  if (o.kind === 'turn') {
    const { base, drawn } = handOrder(S.view);
    const order = drawn != null ? [...base, drawn] : base;
    const i = order.indexOf(S.selected);
    if (e.key === 'ArrowRight') { S.selected = order[Math.min(order.length - 1, i + 1)]; render(); }
    else if (e.key === 'ArrowLeft') { S.selected = order[Math.max(0, i < 0 ? order.length - 1 : i - 1)]; render(); }
    else if ((e.key === 'Enter' || e.key === ' ') && S.selected != null) { e.preventDefault(); const t = S.selected; S.selected = null; act({ type: 'discard', tile: t }); }
  } else if (e.key === 'Escape') act({ type: 'pass' });
});

render();
