#!/usr/bin/env node
// Standalone multiplayer server.  Usage: node server/index.js [--port 8787] [--no-static]
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.js';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const port = Number(process.env.PORT || arg('--port', 8787));
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '../dist/web');
const staticDir = args.includes('--no-static') || !fs.existsSync(webDir) ? null : webDir;

const srv = await startServer({ port, staticDir });
if (staticDir) console.log(`Web client: http://localhost:${srv.port}/`);
else console.log('(Web build not found — run "npm run build:web" to also serve the browser client.)');
for (const a of srv.addresses) console.log(`LAN: ${a.replace('ws://', 'http://')}/  (server address for desktop apps: ${a})`);
