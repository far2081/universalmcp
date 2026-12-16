import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderItemArt, renderBannerArt, renderMonogram, motifFor } from '../lib/art.mjs';
import { readManifest, registerAsset, writeManifest, itemImagePath } from '../lib/images.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8'));
const CATALOG_FILE = path.join(ROOT, 'data', 'catalog.json');
const catalog = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));

const manifest = readManifest(PUBLIC);
const write = (rel, contents) => {
  const abs = path.join(PUBLIC, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, contents);
};

// Item artwork — one file per catalog item, deterministic from its slug.
// Items assigned remote, licensed photography keep their own image file.
for (const item of catalog.items) {
  if (item.image && !item.image.endsWith('.svg')) continue;
  const motif = item.motif || motifFor(item.slug);
  item.motif = motif;
  item.image = item.image || itemImagePath(item.slug);
  write(item.image, renderItemArt({ seed: item.slug, motif, theme: CONFIG.theme, title: item.name }));
  registerAsset(manifest, {
    file: item.image, kind: 'item', title: item.name, motif, seed: item.slug,
    generator: 'original-svg', source: 'local', license: 'CC0-1.0',
    licenseNote: 'Original generated artwork. Not a photograph of real inventory.',
  });
}

// Prune stale manifest entries (for example, artwork removed by a test run).
manifest.assets = manifest.assets.filter((a) => {
  try { return fs.statSync(path.join(PUBLIC, a.file)).isFile(); } catch { return false; }
});

// Category artwork.
for (const category of catalog.categories) {
  const rel = `images/categories/${category.slug}.svg`;
  const motif = category.motif || motifFor(category.slug);
  write(rel, renderItemArt({ seed: `category-${category.slug}`, motif, theme: CONFIG.theme, title: category.name }));
  registerAsset(manifest, {
    file: rel, kind: 'category', title: category.name, motif, seed: `category-${category.slug}`,
    generator: 'original-svg', source: 'local', license: 'CC0-1.0',
    licenseNote: 'Original generated artwork.',
  });
}

// Hero, banner and monogram.
const heroMotif = catalog.items.find((i) => i.featured)?.motif || catalog.categories[0]?.motif || 'box';
const secondMotif = catalog.items[1]?.motif || 'gear';
write('images/hero.svg', renderBannerArt({ seed: `${CONFIG.name}-hero`, theme: CONFIG.theme, motif: heroMotif, label: `${CONFIG.name} hero illustration` }));
write('images/banner.svg', renderBannerArt({ seed: `${CONFIG.name}-banner`, theme: CONFIG.theme, motif: secondMotif, label: `${CONFIG.name} promotional illustration` }));
write('images/monogram.svg', renderMonogram({ seed: CONFIG.name, theme: CONFIG.theme, letter: (CONFIG.name.match(/[A-Za-z]/) || ['A'])[0].toUpperCase() }));
write('images/favicon.svg', renderMonogram({ seed: CONFIG.name, theme: CONFIG.theme, letter: (CONFIG.name.match(/[A-Za-z]/) || ['A'])[0].toUpperCase(), size: 64 }));

for (const [rel, label] of [
  ['images/hero.svg', 'Hero illustration'],
  ['images/banner.svg', 'Promotional illustration'],
  ['images/monogram.svg', 'Brand monogram'],
  ['images/favicon.svg', 'Favicon monogram'],
]) {
  registerAsset(manifest, {
    file: rel, kind: 'brand', title: `${CONFIG.name} ${label}`, generator: 'original-svg',
    source: 'local', license: 'CC0-1.0', licenseNote: 'Original generated artwork.',
  });
}

writeManifest(PUBLIC, manifest);
fs.writeFileSync(CATALOG_FILE, `${JSON.stringify(catalog, null, 2)}\n`);

const totalBytes = manifest.assets.reduce((sum, a) => {
  try { return sum + fs.statSync(path.join(PUBLIC, a.file)).size; } catch { return sum; }
}, 0);

console.log(JSON.stringify({
  ok: true,
  images: manifest.assets.length,
  totalBytes,
  manifest: 'public/images/manifest.json',
}, null, 2));
