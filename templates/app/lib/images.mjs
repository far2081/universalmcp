import fs from 'node:fs';
import path from 'node:path';
import { renderItemArt } from './art.mjs';

const MANIFEST_FILE = 'manifest.json';

export function manifestPath(publicDir) {
  return path.join(publicDir, 'images', MANIFEST_FILE);
}

export function readManifest(publicDir) {
  try {
    return JSON.parse(fs.readFileSync(manifestPath(publicDir), 'utf8'));
  } catch {
    return {
      generatedAt: new Date().toISOString(),
      generator: 'universal-mcp-builder/1.0.0',
      license: 'CC0-1.0 (original generated artwork)',
      assets: [],
    };
  }
}

export function writeManifest(publicDir, manifest) {
  fs.mkdirSync(path.dirname(manifestPath(publicDir)), { recursive: true });
  fs.writeFileSync(manifestPath(publicDir), JSON.stringify(manifest, null, 2));
}

export function registerAsset(manifest, entry) {
  const filtered = manifest.assets.filter((a) => a.file !== entry.file);
  filtered.push(entry);
  filtered.sort((a, b) => a.file.localeCompare(b.file));
  manifest.assets = filtered;
  manifest.generatedAt = new Date().toISOString();
  return manifest;
}

export function itemImagePath(slug) {
  return `images/items/${slug}.svg`;
}

export function writeItemImage({ publicDir, slug, motif, theme, name }) {
  const rel = itemImagePath(slug);
  const abs = path.join(publicDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const svg = renderItemArt({ seed: slug, motif, theme, title: name });
  fs.writeFileSync(abs, svg);
  const manifest = readManifest(publicDir);
  registerAsset(manifest, {
    file: rel,
    kind: 'item',
    title: name,
    motif,
    seed: slug,
    generator: 'original-svg',
    source: 'local',
    license: 'CC0-1.0',
    licenseNote: 'Original generated artwork created by the Universal MCP Builder. No third-party assets used.',
  });
  writeManifest(publicDir, manifest);
  return rel;
}
