import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { BUILDER_STATE_DIR, WORKSPACE_ROOT } from './config.mjs';

export class SafetyError extends Error {
  constructor(message, code = 'SAFETY') {
    super(message);
    this.name = 'SafetyError';
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Path sandbox                                                        */
/* ------------------------------------------------------------------ */

/** Resolve `rel` inside `root`; refuse traversal, absolute escapes and symlink escapes. */
export function resolveInside(root, rel = '.') {
  const base = path.resolve(root);
  const target = path.resolve(base, rel);
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  if (target !== base && !target.startsWith(prefix)) {
    throw new SafetyError(`Path escapes the allowed workspace: ${rel}`, 'PATH_ESCAPE');
  }
  if (fs.existsSync(base)) {
    // Also check the real path of the nearest existing ancestor so a symlinked
    // directory cannot redirect a read or write outside the sandbox.
    const realBase = fs.realpathSync(base);
    let probe = target;
    const suffix = [];
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) {
      suffix.unshift(path.basename(probe));
      probe = path.dirname(probe);
    }
    if (fs.existsSync(probe)) {
      const realTarget = path.resolve(fs.realpathSync(probe), ...suffix);
      const relReal = path.relative(realBase, realTarget);
      if (relReal && (relReal.startsWith('..') || path.isAbsolute(relReal))) {
        throw new SafetyError(`Path resolves outside the allowed workspace: ${rel}`, 'PATH_ESCAPE');
      }
    }
  }
  return target;
}

export function projectDir(input, { mustExist = false } = {}) {
  const dir = resolveInside(WORKSPACE_ROOT, input);
  if (dir === WORKSPACE_ROOT) {
    throw new SafetyError('Refusing to operate on the workspace root itself; pass a project directory.', 'ROOT_TARGET');
  }
  if (mustExist && !fs.existsSync(dir)) {
    throw new SafetyError(`Project directory does not exist: ${input}`, 'NOT_FOUND');
  }
  return dir;
}

export function isInside(root, target) {
  try {
    resolveInside(root, path.relative(path.resolve(root), path.resolve(target)));
    return true;
  } catch {
    return false;
  }
}

export function relativeTo(root, target) {
  return path.relative(path.resolve(root), path.resolve(target)).split(path.sep).join('/');
}

export function isGeneratedProject(dir) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'app.config.json'), 'utf8'));
    return Boolean(cfg && cfg.name && fs.existsSync(path.join(dir, 'server.mjs')));
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Command parsing + policy                                           */
/* ------------------------------------------------------------------ */

const ALLOWED_BINARIES = new Set(['node', 'npm', 'npx', 'git', 'tsc']);
const APPROVAL_PATTERNS = [
  /\brm\b/i, /\brmdir\b/i, /\bdel\b/i, /\berase\b/i, /\bRemove-Item\b/i,
  /\bformat\b/i, /\bdiskpart\b/i, /\bmkfs\b/i, /\bshutdown\b/i, /\btaskkill\b/i,
  /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|push\s+--force|checkout\s+--\s)/i,
  /\b(npm|npx)\s+publish\b/i,
  /\b(DROP|TRUNCATE)\s+(TABLE|DATABASE)\b/i,
  /\bDELETE\s+FROM\b/i,
  /--reset\b/i, /--wipe\b/i, /--force\b/i, /(^|\s)-rf?\b/,
];

/** Split a command into argv without invoking a shell. */
export function tokenize(command) {
  const tokens = [];
  let current = '';
  let quote = null;
  let hasToken = false;
  for (const ch of String(command)) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) { tokens.push(current); current = ''; hasToken = false; }
      continue;
    }
    if (';|&<>`'.includes(ch)) {
      throw new SafetyError(`Shell operator "${ch}" is not allowed. Run one command at a time.`, 'SHELL_OPERATOR');
    }
    current += ch;
    hasToken = true;
  }
  if (quote) throw new SafetyError('Unclosed quote in command.', 'BAD_QUOTE');
  if (hasToken) tokens.push(current);
  if (!tokens.length) throw new SafetyError('Empty command.', 'EMPTY_COMMAND');
  return tokens;
}

function commandText(argv) {
  return argv.join(' ');
}

/** Classify a command: safe | approval | blocked. */
export function classifyCommand(argv, cwd) {
  const bin = argv[0].toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  if (!ALLOWED_BINARIES.has(bin)) {
    return { level: 'blocked', reason: `Executable "${bin}" is not on the allowlist (${[...ALLOWED_BINARIES].join(', ')}).` };
  }
  if (bin === 'npm' || bin === 'npx') {
    const sub = (argv[1] || '').toLowerCase();
    if (['install', 'i', 'add', 'ci'].includes(sub)) {
      return { level: 'blocked', reason: 'Use builder_install_dependencies so installs run with --ignore-scripts and a timeout.' };
    }
    if (['publish', 'unpublish', 'exec'].includes(sub)) {
      return { level: 'blocked', reason: `npm ${sub} is not permitted.` };
    }
  }
  if (bin === 'git') {
    const rest = argv.slice(1).join(' ');
    if (/^(push|remote|config|credential|filter-branch)\b/.test(rest)) {
      return { level: 'blocked', reason: `git ${rest.split(' ')[0]} is not permitted by the builder.` };
    }
  }
  const text = commandText(argv);
  if (APPROVAL_PATTERNS.some((re) => re.test(text))) {
    return { level: 'approval', reason: 'Command matches a destructive pattern and needs explicit human approval.' };
  }
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('-')) continue;
    if (/^[A-Za-z]:[\\/]/.test(arg) || arg.startsWith('/') || arg.startsWith('..')) {
      const abs = path.resolve(cwd, arg);
      if (!isInside(cwd, abs) && fs.existsSync(arg)) {
        return { level: 'blocked', reason: `Argument points outside the project directory: ${arg}` };
      }
    }
  }
  return { level: 'safe', reason: 'Allowed command.' };
}

/** Resolve a binary to an argv prefix without using a shell. */
export function binaryPrefix(bin) {
  const clean = bin.toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  if (clean === 'npm' || clean === 'npx') {
    const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (!fs.existsSync(npmCli)) {
      throw new SafetyError('Cannot locate npm-cli.js next to the Node executable.', 'NPM_MISSING');
    }
    return clean === 'npm'
      ? [process.execPath, npmCli]
      : [process.execPath, path.join(path.dirname(npmCli), 'npx-cli.js')];
  }
  if (clean === 'node') return [process.execPath];
  return [clean];
}

const SECRET_ENV = /(KEY|SECRET|TOKEN|PASS|CREDENTIAL|AUTH)/i;

export function safeEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (SECRET_ENV.test(k) || /^NODE_TEST_/.test(k) || /^BUILDER_AI_/i.test(k)) continue;
    env[k] = v;
  }
  env.NO_COLOR = '1';
  env.CI = '1';
  return { ...env, ...extra };
}

/** Run a process without a shell. Never throws on non-zero exit. */
export function runProcess({ argv, cwd, timeoutMs = 120000, env = {}, input = null, maxOutput = 200000 }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), {
        cwd,
        env: safeEnv(env),
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: `Failed to start: ${err.message}`, timedOut, durationMs: 0 });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    }, Math.max(1000, Math.min(timeoutMs, 15 * 60 * 1000)));

    const cap = (buf, chunk) => (buf.length > maxOutput ? buf : buf + chunk.toString());
    child.stdout.on('data', (c) => { stdout = cap(stdout, c); });
    child.stderr.on('data', (c) => { stderr = cap(stderr, c); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}\n${err.message}`, timedOut, durationMs: Date.now() - started });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, timedOut, durationMs: Date.now() - started });
    });
    if (input != null) {
      try { child.stdin.end(input); } catch { /* ignore */ }
    } else {
      try { child.stdin.end(); } catch { /* ignore */ }
    }
  });
}

/* ------------------------------------------------------------------ */
/* Human approval gate                                                 */
/* ------------------------------------------------------------------ */

function approvalsFile() {
  return path.join(BUILDER_STATE_DIR, 'approvals.json');
}

function loadApprovals() {
  try {
    const data = JSON.parse(fs.readFileSync(approvalsFile(), 'utf8'));
    return Array.isArray(data.approvals) ? data.approvals : [];
  } catch {
    return [];
  }
}

function saveApprovals(list) {
  fs.mkdirSync(BUILDER_STATE_DIR, { recursive: true });
  const tmp = `${approvalsFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ approvals: list }, null, 2));
  fs.renameSync(tmp, approvalsFile());
}

export function fingerprint(action, payload) {
  return crypto.createHash('sha256').update(JSON.stringify({ action, payload })).digest('hex').slice(0, 32);
}

const APPROVAL_TTL_MS = 15 * 60 * 1000;

/** Create (or reuse) a pending approval request for a destructive action. */
export function requestApproval({ action, payload, reason, cwd }) {
  const fp = fingerprint(action, payload);
  const list = loadApprovals();
  const existing = list.find((a) => a.fingerprint === fp && a.status === 'pending' && a.expiresAt > Date.now());
  if (existing) return existing;
  const record = {
    id: 'ap_' + crypto.randomBytes(5).toString('hex'),
    action,
    reason: reason || 'Destructive action requires approval.',
    fingerprint: fp,
    status: 'pending',
    cwd,
    createdAt: new Date().toISOString(),
    expiresAt: Date.now() + APPROVAL_TTL_MS,
  };
  list.push(record);
  saveApprovals(list.slice(-200));
  return record;
}

export function getApproval(id) {
  return loadApprovals().find((a) => a.id === id) || null;
}

export function listApprovals() {
  return loadApprovals()
    .filter((a) => a.status === 'pending' && a.expiresAt > Date.now())
    .map(({ id, action, reason, cwd, createdAt, expiresAt }) => ({ id, action, reason, cwd, createdAt, expiresAt }));
}

/** Consume an approved request exactly once. */
export function consumeApproval(id, action, payload) {
  const fp = fingerprint(action, payload);
  const list = loadApprovals();
  const rec = list.find((a) => a.id === id);
  if (!rec) throw new SafetyError(`No approval request with id "${id}".`, 'APPROVAL_NOT_FOUND');
  if (rec.fingerprint !== fp) throw new SafetyError('Approval does not match this exact operation.', 'APPROVAL_MISMATCH');
  if (rec.status === 'used') throw new SafetyError('Approval was already used.', 'APPROVAL_USED');
  if (rec.status !== 'approved') throw new SafetyError(`Approval is ${rec.status}, not approved.`, 'APPROVAL_PENDING');
  if (rec.expiresAt < Date.now()) throw new SafetyError('Approval expired.', 'APPROVAL_EXPIRED');
  rec.status = 'used';
  rec.usedAt = new Date().toISOString();
  saveApprovals(list);
  return true;
}

export function approvalNotice(rec) {
  return {
    approvalRequired: true,
    approvalId: rec.id,
    action: rec.action,
    reason: rec.reason,
    expiresAt: new Date(rec.expiresAt).toISOString(),
    howToApprove: `A human must run this in the builder terminal: npm run approve -- ${rec.id}`,
  };
}

/** Human decision, normally called by `npm run approve -- <id>` / `--deny`. */
export function decideApproval(id, decision = 'approved') {
  if (!['approved', 'denied'].includes(decision)) {
    throw new SafetyError(`Unknown approval decision "${decision}".`, 'BAD_DECISION');
  }
  const list = loadApprovals();
  const rec = list.find((a) => a.id === id);
  if (!rec) throw new SafetyError(`No approval request with id "${id}".`, 'APPROVAL_NOT_FOUND');
  if (rec.status !== 'pending') throw new SafetyError(`Approval ${id} is already ${rec.status}.`, 'APPROVAL_DONE');
  if (rec.expiresAt < Date.now()) throw new SafetyError(`Approval ${id} expired.`, 'APPROVAL_EXPIRED');
  rec.status = decision;
  rec.decidedAt = new Date().toISOString();
  saveApprovals(list);
  return rec;
}
