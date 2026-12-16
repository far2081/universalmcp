#!/usr/bin/env node
/**
 * Reproducible Node.js runtime setup for desktop packaging.
 *
 * Downloads the pinned Windows x64 Node.js distribution, verifies its SHA-256
 * checksum against the official release hash, and extracts it to
 * desktop/runtime/node/ for electron-builder extraResources.
 */
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NODE_VERSION = '24.15.0';
const ARCH = 'win-x64';
const ZIP_NAME = `node-v${NODE_VERSION}-${ARCH}.zip`;
const DOWNLOAD_URL = `https://nodejs.org/dist/v${NODE_VERSION}/${ZIP_NAME}`;
const EXPECTED_SHA256 = 'cc5149eabd53779ce1e7bdc5401643622d0c7e6800ade18928a767e940bb0e62';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const runtimeDir = path.join(desktopDir, 'runtime');
const targetDir = path.join(runtimeDir, 'node');
const nodeExe = path.join(targetDir, 'node.exe');

function currentRuntimeVersion() {
  if (!fs.existsSync(nodeExe)) return null;
  try {
    return execFileSync(nodeExe, ['--version'], { encoding: 'utf8', windowsHide: true }).trim();
  } catch {
    return null;
  }
}

const existing = currentRuntimeVersion();
if (existing === `v${NODE_VERSION}`) {
  console.log(`Bundled Node.js ${existing} is already present at ${targetDir}`);
  process.exit(0);
}

if (process.platform !== 'win32') {
  console.error(`This setup script targets Windows x64 (win32); current platform: ${process.platform}`);
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'umcp-node-setup-'));
const zipPath = path.join(tmpDir, ZIP_NAME);
const extractDir = path.join(tmpDir, 'extract');

try {
  console.log(`Downloading ${DOWNLOAD_URL} ...`);
  const res = await fetch(DOWNLOAD_URL);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} ${res.statusText}`);
  const buffer = Buffer.from(await res.arrayBuffer());

  const actualSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  if (actualSha256 !== EXPECTED_SHA256) {
    throw new Error(`SHA-256 mismatch for ${ZIP_NAME}: expected ${EXPECTED_SHA256}, got ${actualSha256}`);
  }
  console.log(`SHA-256 verified: ${actualSha256}`);

  fs.writeFileSync(zipPath, buffer);
  fs.mkdirSync(extractDir, { recursive: true });
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
  ], { stdio: 'inherit', windowsHide: true });

  const innerDir = path.join(extractDir, `node-v${NODE_VERSION}-${ARCH}`);
  if (!fs.existsSync(path.join(innerDir, 'node.exe'))) {
    throw new Error(`Extracted archive missing node.exe at ${innerDir}`);
  }

  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.cpSync(innerDir, targetDir, { recursive: true });

  const verified = currentRuntimeVersion();
  if (verified !== `v${NODE_VERSION}`) {
    throw new Error(`Expected v${NODE_VERSION}, got ${verified}`);
  }
  console.log(`Node.js ${verified} installed into ${targetDir}`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
