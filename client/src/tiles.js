// Tile elements. Faces are images in tiles/<kind>.svg (see client/tiles/README.txt).
// Variants:
//   'stand'     – your own standing hand tile (face, tile-back colour on the top edge)
//   'standback' – an opponent's standing tile (back facing you)
//   'flat'      – face-up tile lying on the table (discards, melds, flowers)
//   'flatback'  – face-down tile lying on the table (middle tiles of a concealed kong)
import { kindOf, rankOf, isWind, isDragon, tileName } from '../../shared/tiles.js';

export function cornerLabel(kind) {
  if (kind < 27) return String(rankOf(kind));
  if (isWind(kind)) return 'ESWN'[kind - 27];
  if (isDragon(kind)) return ['R', 'G', 'W'][kind - 31];
  return '';
}

/** opts: { variant, kind, corner, small, classes: [] } */
export function tileEl(id, opts = {}) {
  const variant = opts.variant || 'flat';
  const el = document.createElement('div');
  el.className = `tile ${variant}${opts.small ? ' small' : ''} ${(opts.classes || []).filter(Boolean).join(' ')}`;
  const showFace = variant === 'stand' || variant === 'flat';
  if (showFace && id != null) {
    const k = opts.kind ?? kindOf(id);
    const img = document.createElement('img');
    img.src = `tiles/${k}.svg`;
    img.alt = tileName(k);
    img.draggable = false;
    el.append(img);
    if (opts.corner && cornerLabel(k)) {
      const c = document.createElement('span');
      c.className = 'corner';
      c.textContent = cornerLabel(k);
      el.append(c);
    }
    el.title = tileName(k);
    el.dataset.kind = k;
  }
  if (id != null) el.dataset.id = id;
  return el;
}
