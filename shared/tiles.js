// Tile model for Hong Kong Mahjong (144 tiles).
// Kinds 0..33 are playable tiles (4 copies each); 34..41 are bonus tiles (1 copy each).
//   0-8   Characters (Man) 1-9
//   9-17  Dots 1-9
//   18-26 Sticks (Bamboo) 1-9
//   27-30 Winds East, South, West, North
//   31-33 Dragons Red (Hung Zung 中), Green (Faat Coi 發), White (Baak Baan 白)
//   34-37 Flowers 1-4 (Plum, Orchid, Mum, Bamboo)
//   38-41 Seasons 1-4 (Spring, Summer, Autumn, Winter)
// Tile ids 0..143: id < 136 -> kind = id >> 2; else kind = 34 + (id - 136).

export const NUM_KINDS = 34;
export const TOTAL_TILES = 144;

export const SUITS = ['m', 'p', 's'];
export const SUIT_NAMES = ['Characters', 'Dots', 'Sticks'];
export const WIND_NAMES = ['East', 'South', 'West', 'North'];
export const WIND_ZH = ['東', '南', '西', '北'];
export const DRAGON_NAMES = ['Red Dragon', 'Green Dragon', 'White Dragon'];
export const DRAGON_ZH = ['中', '發', '白'];
export const FLOWER_NAMES = ['Plum', 'Orchid', 'Chrysanthemum', 'Bamboo'];
export const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];

export const kindOf = (id) => (id < 136 ? id >> 2 : 34 + (id - 136));
export const isBonus = (k) => k >= 34;
export const isFlower = (k) => k >= 34 && k <= 37;
export const isSeason = (k) => k >= 38 && k <= 41;
export const bonusNumber = (k) => ((k - 34) % 4) + 1; // 1..4, matches seat number
export const isSuit = (k) => k < 27;
export const suitOf = (k) => (k < 27 ? Math.floor(k / 9) : -1);
export const rankOf = (k) => (k < 27 ? (k % 9) + 1 : 0);
export const isHonor = (k) => k >= 27 && k < 34;
export const isWind = (k) => k >= 27 && k <= 30;
export const isDragon = (k) => k >= 31 && k <= 33;
export const isTerminal = (k) => k < 27 && (k % 9 === 0 || k % 9 === 8);
export const isTerminalOrHonor = (k) => isTerminal(k) || isHonor(k);
export const windKind = (w) => 27 + w;

export const ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

export function tileName(k) {
  if (k < 27) return `${rankOf(k)} ${SUIT_NAMES[suitOf(k)]}`;
  if (isWind(k)) return `${WIND_NAMES[k - 27]} Wind`;
  if (isDragon(k)) return DRAGON_NAMES[k - 31];
  if (isFlower(k)) return `Flower ${bonusNumber(k)} (${FLOWER_NAMES[k - 34]})`;
  if (isSeason(k)) return `Season ${bonusNumber(k)} (${SEASON_NAMES[k - 38]})`;
  return '?';
}

export function shortName(k) {
  if (k < 27) return `${rankOf(k)}${SUITS[suitOf(k)]}`;
  if (isWind(k)) return 'ESWN'[k - 27];
  if (isDragon(k)) return ['Rd', 'Gd', 'Wd'][k - 31];
  if (isFlower(k)) return `F${bonusNumber(k)}`;
  return `S${bonusNumber(k)}`;
}

// Sort order for display: suits, then honours. Bonus last.
export const sortTiles = (ids) => ids.slice().sort((a, b) => kindOf(a) - kindOf(b) || a - b);

export function countsOf(kinds) {
  const c = new Array(NUM_KINDS).fill(0);
  for (const k of kinds) if (k < NUM_KINDS) c[k]++;
  return c;
}

// Small seedable RNG (mulberry32)
export function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
