// Match controller: runs hands, rotates dealer/rounds, settles payments, drives AI seats and timers.
// Used both by the browser (offline play) and by the multiplayer server.
import { Hand } from './game.js';
import { computePayments, basePoints } from './scoring.js';
import { decide } from './ai.js';

export const DEFAULT_SETTINGS = {
  minFan: 3,          // minimum fan to declare a win (0..13)
  rounds: 4,          // 1 = East only, 2 = East+South, 4 = full game
  aiLevel: 'normal',  // easy | normal | hard
  aiDelay: 700,       // ms the AI "thinks"
  turnTimeout: 0,     // seconds a human has to act (0 = unlimited); on timeout the AI plays for them
  autoNext: 0,        // seconds before the next hand starts automatically (0 = wait for players)
  startScore: 0,
  players: 4,         // 4 = standard; 3 or 2 = short-handed variants (see game.js)
};

export function normalizeSettings(s = {}) {
  const o = { ...DEFAULT_SETTINGS, ...s };
  o.minFan = Math.max(0, Math.min(13, Math.round(Number(o.minFan) || 0)));
  o.rounds = [1, 2, 3, 4].includes(Number(o.rounds)) ? Number(o.rounds) : 4;
  if (!['easy', 'normal', 'hard'].includes(o.aiLevel)) o.aiLevel = 'normal';
  o.aiDelay = Math.max(0, Math.min(5000, Number(o.aiDelay) || 0));
  o.turnTimeout = Math.max(0, Math.min(300, Number(o.turnTimeout) || 0));
  o.autoNext = Math.max(0, Math.min(120, Number(o.autoNext) || 0));
  o.startScore = Number(o.startScore) || 0;
  o.players = [2, 3, 4].includes(Number(o.players)) ? Number(o.players) : 4;
  return o;
}

export class Table {
  /**
   * seats: [{ name, type: 'human'|'ai', level? }]
   * onUpdate: () => void  (called after any state change; call viewFor(seat) to get views)
   */
  constructor({ settings, seats, onUpdate, seed }) {
    this.settings = normalizeSettings(settings);
    this.seats = seats.map((s) => ({ name: s.name, type: s.type, level: s.level || this.settings.aiLevel, away: false }));
    this.onUpdate = onUpdate || (() => {});
    this.n = this.seats.length;
    this.settings.players = this.n;
    this.scores = this.seats.map(() => this.settings.startScore);
    this.seedBase = seed ?? ((Math.random() * 2 ** 32) >>> 0);
    this.timers = new Set();
    this.version = 0;
    this.history = [];
    this.phase = 'idle';
  }

  start() {
    this.initialDealer = Math.floor(Math.random() * this.n);
    this.dealer = this.initialDealer;
    this.roundWind = 0;
    this.handNo = 0;
    this.newHand();
  }

  destroy() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.destroyed = true;
  }

  later(ms, fn) {
    const t = setTimeout(() => { this.timers.delete(t); if (!this.destroyed) fn(); }, ms);
    this.timers.add(t);
    return t;
  }

  newHand() {
    this.handNo++;
    this.ready = new Set();
    this.lastResult = null;
    this.hand = new Hand({
      dealer: this.dealer, roundWind: this.roundWind, minFan: this.settings.minFan, numPlayers: this.n,
      seed: (this.seedBase + this.handNo * 7919) >>> 0,
    });
    this.phase = 'playing';
    this.changed();
  }

  // A seat is AI-controlled if it is an AI or a human that is away (disconnected with takeover).
  aiControlled(s) { return this.seats[s].type === 'ai' || this.seats[s].away; }

  setAway(s, away) {
    this.seats[s].away = away;
    this.changed();
  }

  setSeat(s, info) {
    Object.assign(this.seats[s], info);
    this.changed();
  }

  act(seat, action) {
    if (this.phase === 'handOver') {
      if (action.type === 'next') { this.ready.add(seat); this.checkNext(); this.onUpdate(); return; }
      throw new Error('Hand is over');
    }
    if (this.phase !== 'playing') throw new Error('Game not running');
    this.hand.act(seat, action);
    if (this.hand.phase === 'ended') this.settle();
    this.changed();
  }

  settle() {
    const r = this.hand.result;
    let delta = new Array(this.n).fill(0);
    if (r.type === 'win') {
      delta = computePayments({ winner: r.winner, fan: r.fan, selfDrawn: r.selfDrawn, discarder: r.discarder, dealer: this.dealer, numPlayers: this.n });
      r.points = basePoints(r.fan);
    }
    for (let s = 0; s < this.n; s++) this.scores[s] += delta[s];
    r.payments = delta;
    r.handNo = this.handNo;
    r.roundWind = this.roundWind;
    r.dealer = this.dealer;
    this.history.push({ handNo: this.handNo, roundWind: this.roundWind, dealer: this.dealer, type: r.type, winner: r.winner ?? null, fan: r.fan ?? 0, selfDrawn: !!r.selfDrawn, discarder: r.discarder ?? null, payments: delta });
    this.lastResult = r;
    // dealer rotation
    if (r.type === 'win' && r.winner !== this.dealer) {
      this.dealer = (this.dealer + 1) % this.n;
      if (this.dealer === this.initialDealer) this.roundWind++;
    }
    this.phase = this.roundWind >= this.settings.rounds ? 'gameOver' : 'handOver';
    this.ready = new Set();
  }

  checkNext() {
    if (this.phase !== 'handOver') return;
    const humans = this.seats.map((_, s) => s).filter((s) => !this.aiControlled(s));
    if (humans.every((s) => this.ready.has(s))) this.newHand();
  }

  changed() {
    this.version++;
    const v = this.version;
    if (this.phase === 'playing') {
      for (let s = 0; s < this.n; s++) {
        const opts = this.hand.optionsFor(s);
        if (!opts) continue;
        if (this.aiControlled(s)) {
          const delay = opts.kind === 'turn' ? this.settings.aiDelay : Math.min(this.settings.aiDelay, 400) + 150;
          this.later(delay, () => this.runAi(s, v));
        } else if (this.settings.turnTimeout > 0) {
          this.deadline = Date.now() + this.settings.turnTimeout * 1000;
          this.later(this.settings.turnTimeout * 1000, () => this.runAi(s, v, true));
        }
      }
    } else if (this.phase === 'handOver') {
      this.checkNext();
      if (this.phase === 'handOver' && this.settings.autoNext > 0) {
        this.later(this.settings.autoNext * 1000, () => { if (this.version === v && this.phase === 'handOver') this.newHand(); });
      }
    }
    this.onUpdate();
  }

  runAi(s, v, timeout = false) {
    if (this.version !== v || this.phase !== 'playing') return;
    if (!timeout && !this.aiControlled(s)) return;
    const view = this.hand.viewFor(s);
    if (!view.options) return;
    const level = this.seats[s].type === 'ai' ? this.seats[s].level : 'normal';
    let a = decide(view, s, timeout ? 'easy' : level);
    if (timeout && view.options.kind === 'claim') a = view.options.win ? { type: 'win' } : { type: 'pass' };
    if (timeout && view.options.kind === 'turn' && !(view.options.tsumo?.allowed)) {
      // On timeout, discard the drawn tile (or rightmost) like a real table would.
      const me = view.players[s];
      a = { type: 'discard', tile: view.drawn ?? me.hand[me.hand.length - 1] };
    }
    try { this.act(s, a); } catch (e) { console.error('AI action failed', e, a); }
  }

  viewFor(seat) {
    const hv = this.hand ? this.hand.viewFor(seat) : null;
    return {
      ...(hv || {}),
      you: seat,
      tablePhase: this.phase,
      handNo: this.handNo,
      roundWind: hv ? hv.roundWind : this.roundWind,
      dealer: hv ? hv.dealer : this.dealer,
      nextRoundWind: this.roundWind,
      initialDealer: this.initialDealer,
      settings: this.settings,
      seats: this.seats.map((s, i) => ({ name: s.name, type: s.type, away: s.away, score: this.scores[i], ready: this.ready?.has(i) || false })),
      result: this.lastResult,
      history: this.history,
      log: this.hand ? this.hand.log.slice(-40).map((e, i, arr) => ({ ...e, n: this.hand.log.length - arr.length + i })) : [],
      deadline: this.settings.turnTimeout > 0 ? this.deadline : null,
      version: this.version,
    };
  }
}
