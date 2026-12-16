import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { runProcess } from './safety.mjs';

/* ------------------------------------------------------------------ */
/* Local, original SVG artwork (default, offline)                      */
/* ------------------------------------------------------------------ */

export async function generateLocalImages(dir) {
  const res = await runProcess({
    argv: [process.execPath, 'scripts/images.mjs'], cwd: dir, timeoutMs: 120000,
  });
  if (res.code !== 0) {
    throw new Error(`Image generation failed: ${(res.stderr || res.stdout).slice(-1500)}`);
  }
  const stdout = res.stdout.trim();
  try { return JSON.parse(stdout.slice(stdout.indexOf('{'))); } catch { return { ok: true }; }
}

/* ------------------------------------------------------------------ */
/* Optional remote, CC-licensed photography (Openverse API, no key)     */
/* ------------------------------------------------------------------ */

const OPENVERSE_API = 'https://api.openverse.org/v1/images/';
const ALLOWED_LICENSE = 'commercial,modification';
const MAX_BYTES = 4 * 1024 * 1024;

function manifestPath(dir) {
  return path.join(dir, 'public', 'images', 'manifest.json');
}

function readManifest(dir) {
  try { return JSON.parse(fs.readFileSync(manifestPath(dir), 'utf8')); } catch {
    return { generatedAt: new Date().toISOString(), generator: 'universal-mcp-builder/1.0.0', license: 'CC0-1.0 (original generated artwork)', assets: [] };
  }
}

function writeManifest(dir, manifest) {
  fs.writeFileSync(manifestPath(dir), JSON.stringify(manifest, null, 2));
}

function extFromType(type) {
  if (type.includes('png')) return 'png';
  if (type.includes('webp')) return 'webp';
  if (type.includes('gif')) return 'gif';
  return 'jpg';
}

async function openverseSearch(query, pageSize = 3) {
  const url = new URL(OPENVERSE_API);
  url.searchParams.set('q', query);
  url.searchParams.set('page_size', String(pageSize));
  url.searchParams.set('license_type', ALLOWED_LICENSE);
  url.searchParams.set('size', 'medium');
  url.searchParams.set('mature', 'false');
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'UniversalMCPBuilder/1.0 (local prototype; contact: local operator)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Openverse returned ${res.status}.`);
  const data = await res.json();
  return Array.isArray(data.results) ? data.results : [];
}

async function downloadImage(url, dest) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'UniversalMCPBuilder/1.0 (local prototype)' },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Image download failed (${res.status}).`);
  const type = String(res.headers.get('content-type') || '');
  if (!type.startsWith('image/')) throw new Error('Remote file is not an image.');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_BYTES) throw new Error('Remote image is larger than the 4 MB safety limit.');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buffer);
  return { bytes: buffer.length, type };
}

function webpSafeUrl(value) {
  try {
    const parsed = new URL(String(value));
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Download CC-licensed photos for generated catalog items and record complete
 * attribution. Never throws: remote imagery is an optional enhancement and the
 * build always falls back to local original artwork.
 */
export async function fetchRemoteImages({
  dir, query = null, count = 3, assignTo = null, assignAll = false,
} = {}) {
  try {
    const catalogFile = path.join(dir, 'data', 'catalog.json');
    const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
    if (!catalog.items?.length) return { ok: false, error: 'No catalog items to illustrate.' };
    const manifest = readManifest(dir);
    const downloaded = [];
    const targets = assignAll
      ? catalog.items.slice(0, Math.max(1, Math.min(6, count)))
      : (assignTo ? catalog.items.filter((i) => i.slug === assignTo) : []);

    if (!targets.length) {
      // No assignment requested: fetch a small set for the requested query.
      const results = await openverseSearch(query || 'editorial product still life', count);
      for (const [i, result] of results.entries()) {
        const remoteUrl = webpSafeUrl(result.thumbnail || result.url);
        if (!remoteUrl) continue;
        const rel = `images/remote/${slugPart(query || 'search')}-${i + 1}.${extFromType(String(result.filetype || ''))}`;
        const saved = await downloadImage(remoteUrl, path.join(dir, 'public', rel));
        downloaded.push({ rel, result, ...saved });
        await new Promise((r) => setTimeout(r, 250));
      }
    } else {
      for (const item of targets) {
        if (item.imageSource === 'openverse' && item.image && fs.existsSync(path.join(dir, 'public', item.image))) continue;
        const results = await openverseSearch(item.name, 3);
        const result = results.find((r) => r.license && webpSafeUrl(r.thumbnail || r.url));
        if (!result) continue;
        const remoteUrl = webpSafeUrl(result.thumbnail || result.url);
        const ext = extFromType(String(result.filetype || ''));
        const rel = `images/remote/${item.slug}.${ext}`;
        const saved = await downloadImage(remoteUrl, path.join(dir, 'public', rel));
        item.image = rel;
        item.imageSource = 'openverse';
        item.remoteAttribution = {
          provider: 'Openverse', creator: result.creator || 'Unknown', license: result.license,
          licenseVersion: result.license_version || '', licenseUrl: result.license_url || '',
          source: result.source || '', landingUrl: result.foreign_landing_url || '', query: item.name,
        };
        downloaded.push({ rel, result, ...saved, item: item.slug });
        await new Promise((r) => setTimeout(r, 250));
      }
      fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`);
      const dbFile = path.join(dir, 'data', 'store.db');
      if (fs.existsSync(dbFile)) {
        try {
          const { DatabaseSync } = await import('node:sqlite');
          const db = new DatabaseSync(dbFile);
          const update = db.prepare('UPDATE items SET image = ? WHERE slug = ?');
          for (const hit of downloaded) if (hit.item) update.run(hit.rel, hit.item);
          db.close();
        } catch { /* database may be locked; catalog remains authoritative for reseeds */ }
      }
    }

    for (const hit of downloaded) {
      const entry = {
        file: hit.rel,
        kind: 'photo',
        title: hit.result.title || hit.item || 'Untitled',
        generator: 'openverse-download',
        source: 'openverse',
        provider: 'Openverse',
        creator: hit.result.creator || 'Unknown',
        license: hit.result.license || 'unknown',
        licenseVersion: hit.result.license_version || '',
        licenseUrl: hit.result.license_url || '',
        foreignLandingUrl: hit.result.foreign_landing_url || '',
        query: hit.result.title ? (hit.item || query) : query,
        bytes: hit.bytes,
        downloadedAt: new Date().toISOString(),
      };
      manifest.assets = manifest.assets.filter((a) => a.file !== entry.file);
      manifest.assets.push(entry);
    }
    manifest.assets.sort((a, b) => a.file.localeCompare(b.file));
    manifest.generatedAt = new Date().toISOString();
    writeManifest(dir, manifest);

    if (downloaded.length) {
      const lines = [
        '# Remote image attribution',
        '',
        'These photographs were downloaded from the Openverse API under the licenses listed below.',
        'Openverse aggregates openly licensed media; verify each license before commercial use.',
        '',
        ...downloaded.map((h) => `- **${h.result.title || h.item}** by ${h.result.creator || 'Unknown'} — ${h.result.license?.toUpperCase() || 'UNKNOWN'} ${h.result.license_version || ''} · [source](${h.result.foreign_landing_url || h.result.url})`),
        '',
      ];
      fs.writeFileSync(path.join(dir, 'public', 'images', 'REMOTE-ATTRIBUTION.md'), lines.join('\n'));
    }

    return {
      ok: true,
      provider: 'openverse',
      downloaded: downloaded.map((h) => ({
        file: h.rel, bytes: h.bytes, license: h.result.license,
        creator: h.result.creator, landingUrl: h.result.foreign_landing_url,
        item: h.item || null,
      })),
      assigned: downloaded.filter((h) => h.item).length,
      note: downloaded.length ? 'Attribution stored in the image manifest and REMOTE-ATTRIBUTION.md.' : 'No suitable CC-licensed images were found; local artwork remains in place.',
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'openverse',
      error: err.message,
      note: 'Remote imagery is optional. The project keeps its original generated artwork.',
    };
  }
}

function slugPart(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || crypto.randomBytes(3).toString('hex');
}
