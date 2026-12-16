/**
 * Zero-dependency project consistency check:
 * syntax-checks every JS module, validates JSON and verifies generated images.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS = ['server.mjs', 'lib', 'scripts', 'public/assets', 'tests'];
const SKIP = new Set(['node_modules', 'data', 'public/images']);

function walk(entry, out = []) {
  const stat = fs.statSync(entry);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(entry)) {
      if (SKIP.has(name)) continue;
      walk(path.join(entry, name), out);
    }
  } else if (/\.(mjs|js)$/.test(entry)) {
    out.push(entry);
  }
  return out;
}

const files = TARGETS.flatMap((t) => {
  const abs = path.join(ROOT, t);
  return fs.existsSync(abs) ? walk(abs) : [];
});

let failures = 0;
for (const file of files) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status !== 0) {
    failures += 1;
    console.error(`FAIL ${path.relative(ROOT, file)}\n${res.stderr}`);
  }
}

for (const jsonFile of ['app.config.json', 'package.json', 'data/catalog.json', 'public/images/manifest.json']) {
  const abs = path.join(ROOT, jsonFile);
  try {
    JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (err) {
    failures += 1;
    console.error(`FAIL ${jsonFile}: ${err.message}`);
  }
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/images/manifest.json'), 'utf8'));
for (const asset of manifest.assets) {
  if (!fs.existsSync(path.join(ROOT, 'public', asset.file))) {
    failures += 1;
    console.error(`FAIL missing image asset: ${asset.file}`);
  }
  if (!asset.license) {
    failures += 1;
    console.error(`FAIL image without license metadata: ${asset.file}`);
  }
}

const totalImages = manifest.assets.length;
const bytes = manifest.assets.reduce((n, a) => {
  try { return n + fs.statSync(path.join(ROOT, 'public', a.file)).size; } catch { return n; }
}, 0);

console.log(JSON.stringify({
  ok: failures === 0,
  modulesChecked: files.length,
  images: totalImages,
  imageBytes: bytes,
  failures,
}, null, 2));

process.exit(failures ? 1 : 0);
