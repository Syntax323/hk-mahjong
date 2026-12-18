// One hand (deal) of Hong Kong Mahjong. Pure state machine, no timers.
// Seats 0..3 sit counter-clockwise; play passes s -> s+1. The player on your left is s-1.
import { kindOf, isBonus, makeRng, shuffle, countsOf, sortTiles, NUM_KINDS } from './tiles.js';
import { isComplete } from './hand.js';
import { scoreHand, scoreFlowerWin } from './scoring.js';

// Tiles taken out for short-handed variants (kinds): 3 players drop Characters 2-8,
// 2 players also drop Dots 2-8. Short-handed games have no Seung (chow).
export function removedKindsFor(n) {
  const out = [];
  if (n <= 3) for (let k = 1; k <= 7; k++) out.push(k);
  if (n <= 2) for (let k = 10; k <= 16; k++) out.push(k);
  return out;
}

export class Hand {
  /**
   * opts: { dealer, roundWind, minFan, seed }
   */
  constructor(opts) {
    this.dealer = opts.dealer;
    this.roundWind = opts.roundWind;
    this.minFan = opts.minFan ?? 0;
    this.n = [2, 3, 4].includes(opts.numPlayers) ? opts.numPlayers : 4;
    this.allowChow = this.n === 4;
    this.removedKinds = removedKindsFor(this.n);
    this.rng = makeRng(opts.seed ?? (Math.random() * 2 ** 32) >>> 0);
    const removed = new Set(this.removedKinds);
    this.wall = shuffle(Array.from({ length: 144 }, (_, i) => i).filter((id) => !removed.has(kindOf(id))), this.rng);
    this.players = Array.from({ length: this.n }, () => ({
      hand: [], melds: [], flowers: [], discards: [], drawCount: 0,
    }));
    this.log = [];
    this.anyCall = false; // any pong/chow/kong has happened (breaks blessings)
    this.phase = 'deal';
    this.turn = this.dealer;
    this.pending = null; // claim window
    this.result = null;
    this.lastDiscard = null; // {seat, tile}
    this.drawInfo = null; // {tile, replacement, kongChain}
    this.kongChain = 0;
    this.deal();
  }

  seatWind(s) { return (s - this.dealer + this.n) % this.n; }
  next(s) { return (s + 1) % this.n; }
  get wallCount() { return this.wall.length; }
  claimOrder(from) { return Array.from({ length: this.n - 1 }, (_, i) => (from + 1 + i) % this.n); }

  event(e) { this.log.push(e); }

  drawFront() { return this.wall.length ? this.wall.shift() : null; }
  drawBack() { return this.wall.length ? this.wall.pop() : null; }

  deal() {
    for (let r = 0; r < 13; r++) for (let i = 0; i < this.n; i++) {
      const s = (this.dealer + i) % this.n;
      this.players[s].hand.push(this.drawFront());
    }
    this.players[this.dealer].hand.push(this.drawFront());
    // Declare flowers starting with dealer, repeat until clean.
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < this.n; i++) {
        const s = (this.dealer + i) % this.n;
        const p = this.players[s];
        for (const t of p.hand.slice()) {
          if (isBonus(kindOf(t))) {
            p.hand.splice(p.hand.indexOf(t), 1);
            p.flowers.push(t);
            this.event({ type: 'flower', seat: s, tile: t });
            const r = this.drawBack();
            if (r === null) { this.endDraw(); return; }
            p.hand.push(r);
            changed = true;
          }
        }
      }
    }
    this.phase = 'turn';
    this.turn = this.dealer;
    const dh = this.players[this.dealer].hand;
    this.drawInfo = { tile: dh[dh.length - 1], replacement: false, kongChain: 0, initial: true };
  }

  // Draw for seat (from front or back); handles flowers. Returns false if the wall ran out.
  drawFor(s, fromBack) {
    const p = this.players[s];
    let t = fromBack ? this.drawBack() : this.drawFront();
    if (t === null) { this.endDraw(); return false; }
    if (!fromBack) p.drawCount++;
    let replacement = fromBack;
    while (isBonus(kindOf(t))) {
      p.flowers.push(t);
      this.event({ type: 'flower', seat: s, tile: t });
      t = this.drawBack();
      if (t === null) { this.endDraw(); return false; }
      replacement = true;
    }
    p.hand.push(t);
    this.drawInfo = { tile: t, replacement, kongChain: fromBack ? this.kongChain : 0, fromKong: fromBack && this.kongChain > 0 };
    this.event({ type: 'draw', seat: s });
    return true;
  }

  endDraw() {
    this.phase = 'ended';
    this.result = { type: 'draw' };
    this.event({ type: 'exhausted' });
  }

  // ---------- Queries ----------
  scoreCtx(s, extraKind, opts) {
    const p = this.players[s];
    const concealed = p.hand.map(kindOf);
    if (extraKind != null) concealed.push(extraKind);
    return {
      concealed,
      melds: p.melds.map((m) => ({ type: m.type, kind: m.kind, concealed: !!m.concealed })),
      flowers: p.flowers.map(kindOf),
      seatWind: this.seatWind(s),
      roundWind: this.roundWind,
      ...opts,
    };
  }

  // Evaluate a self-drawn win for current player
  tsumoScore(s) {
    const p = this.players[s];
    if (!isComplete(countsOf(p.hand.map(kindOf)), p.melds.length)) return null;
    const di = this.drawInfo || {};
    const isDealer = s === this.dealer;
    const ctx = this.scoreCtx(s, null, {
      winTile: di.tile != null ? kindOf(di.tile) : null,
      selfDrawn: true,
      kongReplacement: !!di.fromKong,
      doubleKongReplacement: !!di.fromKong && di.kongChain >= 2,
      lastTile: this.wall.length === 0 && !di.initial,
      heaven: isDealer && !!di.initial && !this.anyCall,
      man: !isDealer && !this.anyCall && p.drawCount === 1 && p.discards.length === 0 && !di.fromKong,
    });
    return scoreHand(ctx);
  }

  discardWinScore(s, tile, { robbing = false } = {}) {
    const p = this.players[s];
    const k = kindOf(tile);
    const counts = countsOf(p.hand.map(kindOf));
    counts[k]++;
    if (!isComplete(counts, p.melds.length)) return null;
    const d = this.players[this.dealer];
    const earth = !robbing && s !== this.dealer && !this.anyCall && this.lastDiscard?.seat === this.dealer
      && d.discards.length === 1 && d.drawCount === 0;
    return scoreHand(this.scoreCtx(s, k, {
      winTile: k, selfDrawn: false, robbingKong: robbing,
      lastTile: !robbing && this.wall.length === 0, earth,
    }));
  }

  turnOptions(s) {
    if (this.phase !== 'turn' || this.turn !== s) return null;
    const p = this.players[s];
    const opts = { kind: 'turn', discard: true, tsumo: null, kongs: [], flowerWin: null, mustDiscard: !!this.afterClaim };
    if (!this.afterClaim) {
      const sc = this.tsumoScore(s);
      if (sc) opts.tsumo = { fan: sc.fan, allowed: sc.fan >= this.minFan };
      if (this.wall.length > 0) {
        const counts = countsOf(p.hand.map(kindOf));
        for (let k = 0; k < NUM_KINDS; k++) if (counts[k] === 4) opts.kongs.push({ kind: k, type: 'concealed' });
        for (const m of p.melds) if (m.type === 'pung' && counts[m.kind] >= 1) opts.kongs.push({ kind: m.kind, type: 'promoted' });
      }
    }
    if (p.flowers.length >= 7) {
      const sc = scoreFlowerWin(p.flowers.map(kindOf), this.seatWind(s));
      if (sc.fan >= this.minFan) opts.flowerWin = { fan: sc.fan };
    }
    return opts;
  }

  claimOptionsFor(s, tile, discarder) {
    const p = this.players[s];
    const k = kindOf(tile);
    const counts = countsOf(p.hand.map(kindOf));
    const o = { kind: 'claim', tile, from: discarder, win: null, pong: false, kong: false, chows: [] };
    const sc = this.discardWinScore(s, tile);
    if (sc && sc.fan >= this.minFan) o.win = { fan: sc.fan };
    if (this.wall.length > 0) {
      if (counts[k] >= 2) o.pong = true;
      if (counts[k] >= 3) o.kong = true;
      if (this.allowChow && s === this.next(discarder) && k < 27) {
        const r = k % 9;
        if (r >= 2 && counts[k - 2] && counts[k - 1]) o.chows.push(k - 2);
        if (r >= 1 && r <= 7 && counts[k - 1] && counts[k + 1]) o.chows.push(k - 1);
        if (r <= 6 && counts[k + 1] && counts[k + 2]) o.chows.push(k);
      }
    }
    if (!o.win && !o.pong && !o.kong && !o.chows.length) return null;
    return o;
  }

  // What does seat s need to decide right now?
  optionsFor(s) {
    if (this.phase === 'turn') return this.turnOptions(s);
    if ((this.phase === 'claim' || this.phase === 'rob') && this.pending) {
      const o = this.pending.options[s];
      if (o && !(s in this.pending.responses)) return o;
    }
    return null;
  }

  // ---------- Actions ----------
  act(s, a) {
    if (this.phase === 'ended') throw new Error('Hand is over');
    if (this.phase === 'turn') return this.actTurn(s, a);
    if (this.phase === 'claim' || this.phase === 'rob') return this.actClaim(s, a);
    throw new Error('Bad phase');
  }

  actTurn(s, a) {
    if (s !== this.turn) throw new Error('Not your turn');
    const o = this.turnOptions(s);
    const p = this.players[s];
    if (a.type === 'discard') {
      const idx = p.hand.indexOf(a.tile);
      if (idx < 0) throw new Error('Tile not in hand');
      p.hand.splice(idx, 1);
      p.discards.push({ tile: a.tile, claimed: false });
      this.afterClaim = false;
      this.kongChain = 0;
      this.lastDiscard = { seat: s, tile: a.tile };
      this.event({ type: 'discard', seat: s, tile: a.tile });
      this.openClaimWindow(s, a.tile);
      return;
    }
    if (a.type === 'tsumo') {
      if (!o.tsumo || !o.tsumo.allowed) throw new Error('Cannot win');
      const sc = this.tsumoScore(s);
      this.finishWin({ winner: s, selfDrawn: true, score: sc, winTile: this.drawInfo?.tile });
      return;
    }
    if (a.type === 'flowerWin') {
      if (!o.flowerWin) throw new Error('Cannot win');
      const sc = scoreFlowerWin(p.flowers.map(kindOf), this.seatWind(s));
      this.finishWin({ winner: s, selfDrawn: true, score: sc, winTile: null });
      return;
    }
    if (a.type === 'kong') {
      const opt = o.kongs.find((x) => x.kind === a.kind);
      if (!opt) throw new Error('Cannot kong');
      if (opt.type === 'concealed') {
        const tiles = p.hand.filter((t) => kindOf(t) === a.kind);
        p.hand = p.hand.filter((t) => kindOf(t) !== a.kind);
        p.melds.push({ type: 'kong', kind: a.kind, tiles, concealed: true, from: null });
        this.anyCall = true;
        this.event({ type: 'kong', seat: s, kind: a.kind, concealed: true });
        this.kongChain++;
        this.drawFor(s, true);
      } else {
        const tile = p.hand.find((t) => kindOf(t) === a.kind);
        // Others may rob the kong
        const options = {};
        let any = false;
        for (let q = 0; q < this.n; q++) if (q !== s) {
          const sc = this.discardWinScore(q, tile, { robbing: true });
          if (sc && sc.fan >= this.minFan) { options[q] = { kind: 'rob', tile, from: s, win: { fan: sc.fan } }; any = true; }
        }
        p.hand.splice(p.hand.indexOf(tile), 1);
        this.anyCall = true;
        if (any) {
          this.phase = 'rob';
          this.pending = { tile, from: s, options, responses: {}, kongKind: a.kind };
          this.event({ type: 'promoteAttempt', seat: s, kind: a.kind });
          return;
        }
        this.completePromotedKong(s, tile, a.kind);
      }
      return;
    }
    throw new Error('Unknown action');
  }

  completePromotedKong(s, tile, kind) {
    const p = this.players[s];
    const m = p.melds.find((x) => x.type === 'pung' && x.kind === kind);
    m.type = 'kong';
    m.tiles.push(tile);
    this.event({ type: 'kong', seat: s, kind, promoted: true });
    this.kongChain++;
    this.phase = 'turn';
    this.turn = s;
    this.drawFor(s, true);
  }

  openClaimWindow(discarder, tile) {
    const options = {};
    let any = false;
    for (let q = 0; q < this.n; q++) if (q !== discarder) {
      const o = this.claimOptionsFor(q, tile, discarder);
      if (o) { options[q] = o; any = true; }
    }
    if (!any) return this.advanceAfterDiscard(discarder);
    this.phase = 'claim';
    this.pending = { tile, from: discarder, options, responses: {} };
  }

  advanceAfterDiscard(discarder) {
    this.pending = null;
    if (this.wall.length === 0) return this.endDraw();
    this.phase = 'turn';
    this.turn = this.next(discarder);
    this.drawFor(this.turn, false);
  }

  actClaim(s, a) {
    const pd = this.pending;
    const o = pd.options[s];
    if (!o) throw new Error('No claim available');
    if (s in pd.responses) throw new Error('Already responded');
    // validate
    if (a.type === 'win' && !o.win) throw new Error('Cannot win');
    if (a.type === 'pong' && !o.pong) throw new Error('Cannot pong');
    if (a.type === 'kong' && !o.kong) throw new Error('Cannot kong');
    if (a.type === 'chow' && !(o.chows || []).includes(a.start)) throw new Error('Cannot chow');
    if (!['win', 'pong', 'kong', 'chow', 'pass'].includes(a.type)) throw new Error('Bad claim');
    pd.responses[s] = a;
    // Early resolution: if the best possible remaining claim can't beat a received one, resolve.
    const waiting = Object.keys(pd.options).map(Number).filter((q) => !(q in pd.responses));
    if (waiting.length === 0) this.resolveClaims();
    else {
      // If someone already won and it's the closest possible winner, resolve early.
      const order = this.claimOrder(pd.from);
      const firstWinner = order.find((q) => pd.responses[q]?.type === 'win');
      if (firstWinner !== undefined) {
        const blocking = order.slice(0, order.indexOf(firstWinner)).some((q) => waiting.includes(q) && pd.options[q].win);
        if (!blocking) this.resolveClaims();
      }
    }
  }

  resolveClaims() {
    const pd = this.pending;
    const order = this.claimOrder(pd.from);
    const resp = (q) => pd.responses[q] || { type: 'pass' };
    // Win (head bump: closest in turn order)
    const winner = order.find((q) => resp(q).type === 'win');
    if (this.phase === 'rob') {
      if (winner !== undefined) {
        const sc = this.discardWinScore(winner, pd.tile, { robbing: true });
        this.players[winner].hand.push(pd.tile);
        this.finishWin({ winner, selfDrawn: false, discarder: pd.from, score: sc, winTile: pd.tile, robbed: true });
      } else {
        this.pending = null;
        this.completePromotedKong(pd.from, pd.tile, pd.kongKind);
      }
      return;
    }
    if (winner !== undefined) {
      const sc = this.discardWinScore(winner, pd.tile);
      const disc = this.players[pd.from].discards;
      disc[disc.length - 1].claimed = true;
      this.players[winner].hand.push(pd.tile);
      this.finishWin({ winner, selfDrawn: false, discarder: pd.from, score: sc, winTile: pd.tile });
      return;
    }
    const pk = order.find((q) => ['pong', 'kong'].includes(resp(q).type));
    if (pk !== undefined) return this.doMeld(pk, resp(pk));
    const ch = order.find((q) => resp(q).type === 'chow');
    if (ch !== undefined) return this.doMeld(ch, resp(ch));
    this.advanceAfterDiscard(pd.from);
  }

  doMeld(s, a) {
    const pd = this.pending;
    const p = this.players[s];
    const k = kindOf(pd.tile);
    const take = (kind, n) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        const idx = p.hand.findIndex((t) => kindOf(t) === kind);
        out.push(p.hand.splice(idx, 1)[0]);
      }
      return out;
    };
    const disc = this.players[pd.from].discards;
    disc[disc.length - 1].claimed = true;
    this.anyCall = true;
    this.pending = null;
    this.phase = 'turn';
    this.turn = s;
    this.drawInfo = { tile: null, replacement: false, kongChain: 0 };
    if (a.type === 'chow') {
      const tiles = [];
      for (let i = 0; i < 3; i++) {
        const kk = a.start + i;
        tiles.push(kk === k ? pd.tile : take(kk, 1)[0]);
      }
      p.melds.push({ type: 'chow', kind: a.start, tiles, from: pd.from, concealed: false });
      this.event({ type: 'chow', seat: s, kind: a.start, tile: pd.tile });
      this.afterClaim = true;
    } else if (a.type === 'pong') {
      p.melds.push({ type: 'pung', kind: k, tiles: [...take(k, 2), pd.tile], from: pd.from, concealed: false });
      this.event({ type: 'pong', seat: s, kind: k });
      this.afterClaim = true;
    } else {
      p.melds.push({ type: 'kong', kind: k, tiles: [...take(k, 3), pd.tile], from: pd.from, concealed: false });
      this.event({ type: 'kong', seat: s, kind: k });
      this.afterClaim = false;
      this.kongChain = 1;
      this.drawFor(s, true);
    }
  }

  finishWin({ winner, selfDrawn, discarder, score, winTile, robbed }) {
    this.phase = 'ended';
    this.pending = null;
    const p = this.players[winner];
    this.result = {
      type: 'win', winner, selfDrawn, discarder: selfDrawn ? null : discarder,
      fan: score.fan, items: score.items, special: score.special || null,
      winTile: winTile ?? null, robbed: !!robbed,
      hand: sortTiles(p.hand), melds: p.melds, flowers: p.flowers,
    };
    this.event({ type: 'win', seat: winner, selfDrawn });
  }

  // ---------- Views ----------
  viewFor(viewer) {
    const reveal = this.phase === 'ended';
    return {
      phase: this.phase,
      turn: this.turn,
      dealer: this.dealer,
      roundWind: this.roundWind,
      wallCount: this.wall.length,
      minFan: this.minFan,
      numPlayers: this.n,
      removedKinds: this.removedKinds,
      lastDiscard: this.lastDiscard,
      pendingTile: this.pending ? { tile: this.pending.tile, from: this.pending.from, rob: this.phase === 'rob' } : null,
      players: this.players.map((p, s) => ({
        seatWind: this.seatWind(s),
        handCount: p.hand.length,
        hand: s === viewer || reveal ? sortTiles(p.hand) : null,
        melds: p.melds.map((m) => ({ type: m.type, kind: m.kind, tiles: m.tiles, concealed: !!m.concealed, from: m.from })),
        flowers: p.flowers,
        discards: p.discards,
      })),
      drawn: viewer === this.turn && this.phase === 'turn' && this.drawInfo ? this.drawInfo.tile : null,
      options: viewer != null ? this.optionsFor(viewer) : null,
      result: this.result,
    };
  }
}
