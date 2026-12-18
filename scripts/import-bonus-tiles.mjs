// Installs your own flower/season tile faces (e.g. downloaded from
// https://commons.wikimedia.org/wiki/Category:SVG_Planar_illustrations_of_Mahjong_tiles) as client/tiles/34-41.svg.
//
// Usage: node scripts/import-bonus-tiles.mjs <folder> ["Credit line for client/tiles/README.txt"]
//
// The folder must hold 8 SVG files. They are matched by name, case-insensitive:
//   flowers: plum | orchid | chrysanthemum (or mum) | bamboo   — or flower-1 … flower-4
//   seasons: spring | summer | autumn (or fall) | winter       — or season-1 … season-4
// Each file is scaled to fit the tile (its own viewBox is kept), so any drawing size works.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [dir, credit] = process.argv.slice(2);
if (!dir || !fs.existsSync(dir)) {
  console.error('Usage: node scripts/import-bonus-tiles.mjs <folder-with-8-svgs> ["credit line"]');
  process.exit(1);
}
const slots = [
  [34, ['plum', 'flower-1', 'flower1', 'f1']],
  [35, ['orchid', 'flower-2', 'flower2', 'f2']],
  [36, ['chrysanthemum', 'mum', 'flower-3', 'flower3', 'f3']],
  [37, ['bamboo', 'flower-4', 'flower4', 'f4']],
  [38, ['spring', 'season-1', 'season1', 's1']],
  [39, ['summer', 'season-2', 'season2', 's2']],
  [40, ['autumn', 'fall', 'season-3', 'season3', 's3']],
  [41, ['winter', 'season-4', 'season4', 's4']],
];
const files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.svg'));
const out = path.join(root, 'client/tiles');
let done = 0;
for (const [kind, names] of slots) {
  const file = files.find((f) => names.some((n) => path.parse(f).name.toLowerCase() === n))
    || files.find((f) => names.some((n) => n.length > 3 && f.toLowerCase().includes(n)));
  if (!file) { console.warn(`No file found for ${names[0]} (tile ${kind}); keeping the current one.`); continue; }
  let svg = fs.readFileSync(path.join(dir, file), 'utf8');
  if (/<script|\son\w+\s*=|javascript:/i.test(svg)) { console.warn(`Skipping ${file}: contains scripts.`); continue; }
  svg = svg.replace(/<\?xml[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '').replace(/<!--[\s\S]*?-->/g, '').trim();
  const open = svg.match(/<svg\b[^>]*>/i);
  if (!open) { console.warn(`Skipping ${file}: not an SVG.`); continue; }
  let vb = open[0].match(/viewBox\s*=\s*"([^"]+)"/i)?.[1];
  if (!vb) {
    const w = parseFloat(open[0].match(/\swidth\s*=\s*"([\d.]+)/i)?.[1] || '0');
    const h = parseFloat(open[0].match(/\sheight\s*=\s*"([\d.]+)/i)?.[1] || '0');
    if (!w || !h) { console.warn(`Skipping ${file}: no viewBox or size.`); continue; }
    vb = `0 0 ${w} ${h}`;
  }
  // Re-open the source's root <svg> as a nested, fitted viewport.
  const inner = svg.replace(open[0], open[0]
    .replace(/\s(width|height|x|y|preserveAspectRatio)\s*=\s*"[^"]*"/gi, '')
    .replace(/<svg\b/i, `<svg x="10" y="14" width="300" height="418" viewBox="${vb}" preserveAspectRatio="xMidYMid meet"`));
  fs.writeFileSync(path.join(out, `${kind}.svg`),
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 320 446" width="320" height="446">\n${inner}\n</svg>\n`);
  console.log(`${file} -> client/tiles/${kind}.svg`);
  done++;
}
if (done && credit) fs.appendFileSync(path.join(out, 'README.txt'), `Flower/season faces: ${credit}\n`);
console.log(`\nInstalled ${done}/8 faces. Run "npm run build:web" (or npm run desktop) to see them.`);
if (done && !credit) console.log('Remember to add the author and licence of these files to client/tiles/README.txt.');
