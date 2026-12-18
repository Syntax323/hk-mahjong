// Local release build: tests, web build, desktop app for THIS operating system, and a web+server zip.
// Usage: npm run release            (add -- --skip-tests to skip the tests)
// macOS apps can only be built on a Mac; use the GitHub Actions workflow (ci/release.yml → .github/workflows/release.yml)
// to build Windows, macOS and Linux together.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd) => { console.log(`\n> ${cmd}`); execSync(cmd, { stdio: 'inherit', cwd: root }); };
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const target = { win32: '--win', darwin: '--mac', linux: '--linux' }[process.platform];
if (!target) throw new Error(`Unsupported platform ${process.platform}`);

if (!process.argv.includes('--skip-tests')) run('npm test');
run('npm run build:web');
run(`npx electron-builder ${target} --publish never`);

// Web client + multiplayer server package
const stage = path.join(root, 'release', 'hk-mahjong-server');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const item of ['dist', 'server', 'shared', 'package.json', 'package-lock.json', 'README.md']) {
  fs.cpSync(path.join(root, item), path.join(stage, item), { recursive: true });
}
const zip = path.join(root, 'release', `hk-mahjong-web-server-${pkg.version}.zip`);
fs.rmSync(zip, { force: true });
if (process.platform === 'win32') {
  run(`powershell -NoProfile -Command "Compress-Archive -Path '${stage}' -DestinationPath '${zip}'"`);
} else {
  execSync(`zip -qr "${zip}" hk-mahjong-server`, { stdio: 'inherit', cwd: path.join(root, 'release') });
}
fs.rmSync(stage, { recursive: true, force: true });

console.log('\nRelease files in release/:');
for (const f of fs.readdirSync(path.join(root, 'release'))) if (/\.(exe|dmg|zip|AppImage|deb)$/.test(f)) console.log('  ' + f);
