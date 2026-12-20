// Bundles the browser client into dist/web (used by the web host, the server and the desktop app).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist/web');
fs.mkdirSync(out, { recursive: true });
const watch = process.argv.includes('--watch');

const opts = {
  entryPoints: [path.join(root, 'client/src/main.js')],
  bundle: true, format: 'iife', target: ['es2020'], minify: !watch, sourcemap: watch,
  outfile: path.join(out, 'app.js'), logLevel: 'info',
};
for (const f of ['index.html', 'style.css']) fs.copyFileSync(path.join(root, 'client', f), path.join(out, f));
fs.cpSync(path.join(root, 'client/tiles'), path.join(out, 'tiles'), { recursive: true });
fs.cpSync(path.join(root, 'client/sounds'), path.join(out, 'sounds'), { recursive: true });

if (watch) {
  const { context } = await import('esbuild');
  const ctx = await context(opts);
  await ctx.watch();
  console.log('Watching client… (static files copied once; re-run for html/css changes)');
} else {
  await build(opts);
  console.log('Web build ready in dist/web');
}
