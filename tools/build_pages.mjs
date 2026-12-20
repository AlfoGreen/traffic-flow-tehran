#!/usr/bin/env node
// Build the minimal static site that is published by GitHub Actions.
// Usage: npm run build:pages  (or: node tools/build_pages.mjs)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = path.join(ROOT, '_site');

// Only runtime assets belong in the Pages artifact. Tests, tools, raw build data
// and node_modules stay in the repository but are never uploaded to the site.
const RUNTIME_ENTRIES = [
  'index.html',
  'simulator.html',
  'home.css',
  'styles.css',
  'README.md',
  'js',
  'vendor',
  'fonts',
  'tiles',
  'data/google-traffic',
  'data/google-traffic-city',
  'data/city/speed-overlay.png',
];

function walk(dir) {
  let count = 0;
  let bytes = 0;
  let largest = { bytes: 0, file: '' };
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const child = walk(full);
      count += child.count;
      bytes += child.bytes;
      if (child.largest.bytes > largest.bytes) largest = child.largest;
    } else if (entry.isFile()) {
      const size = statSync(full).size;
      count += 1;
      bytes += size;
      if (size > largest.bytes) largest = { bytes: size, file: path.relative(ROOT, full) };
    }
  }
  return { count, bytes, largest };
}

const packageJson = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// _site is generated from scratch on every run so removed source files also
// disappear from the next deployment.
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const relative of RUNTIME_ENTRIES) {
  const source = path.join(ROOT, relative);
  if (!existsSync(source)) throw new Error(`Missing runtime entry: ${relative}`);
  const destination = path.join(OUT, relative);
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true });
}

writeFileSync(path.join(OUT, '.nojekyll'), '');
writeFileSync(path.join(OUT, 'build-info.json'), `${JSON.stringify({
  version: packageJson.version,
  commit: process.env.GITHUB_SHA || 'local',
  ref: process.env.GITHUB_REF_NAME || 'local',
  runId: process.env.GITHUB_RUN_ID || null,
  builtAt: new Date().toISOString(),
}, null, 2)}\n`);

const stats = walk(OUT);
if (stats.count > 20000) throw new Error(`Too many files for Pages: ${stats.count}`);
if (stats.bytes > 1024 * 1024 * 1024) throw new Error(`Site exceeds 1 GiB: ${stats.bytes}`);

console.log(`Built ${path.relative(ROOT, OUT)}: ${stats.count} files, ${(stats.bytes / 1024 / 1024).toFixed(1)} MiB`);
console.log(`Largest file: ${stats.largest.file} (${(stats.largest.bytes / 1024 / 1024).toFixed(1)} MiB)`);
console.log(`Commit: ${process.env.GITHUB_SHA || 'local'} | version: ${packageJson.version}`);
