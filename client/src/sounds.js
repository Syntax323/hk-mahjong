// Sound effects and spoken calls. Files live in client/sounds (see client/sounds/README.txt).
const FILES = {
  discard: ['discard-1', 'discard-2', 'discard-3', 'discard-4'],
  pong: ['pong'], chow: ['chow'], kong: ['kong'], win: ['win'], drawGame: ['draw-game'],
  flower: ['flower'], reveal: ['reveal'], meld: ['meld-1', 'meld-2'],
  payout: ['payout-1', 'payout-2', 'payout-3', 'payout-4'],
  shuffle: ['shuffle'], dice: ['dice'], deal: ['deal'],
  yakuAllSequences: ['yaku-all-sequences'], yakuValueTiles: ['yaku-value-tiles'],
};
// Spoken announcements, switchable separately from effects.
const VOICE = new Set(['pong', 'chow', 'kong', 'win', 'drawGame', 'yakuAllSequences', 'yakuValueTiles']);

const cache = new Map();
function base(name) {
  if (!cache.has(name)) {
    const a = new Audio(`sounds/${name}.mp3`);
    a.preload = 'auto';
    cache.set(name, a);
  }
  return cache.get(name);
}

let opts = { effects: true, voice: true, volume: 0.7 };
export function configureSounds(o) { opts = { ...opts, ...o }; }

// Preload everything once so the first discard isn't delayed.
export function preloadSounds() { for (const list of Object.values(FILES)) for (const n of list) base(n); }

/** play('discard') — picks a random variation; delay in ms; gain 0..1 relative to the volume setting */
export function play(kind, { delay = 0, gain = 1 } = {}) {
  const list = FILES[kind];
  if (!list) return;
  if (VOICE.has(kind) ? !opts.voice : !opts.effects) return;
  const go = () => {
    try {
      const a = base(list[Math.floor(Math.random() * list.length)]).cloneNode();
      a.volume = Math.max(0, Math.min(1, opts.volume * gain));
      a.play().catch(() => {}); // autoplay rules can block sound until the first click
    } catch {}
  };
  if (delay) setTimeout(go, delay); else go();
}
