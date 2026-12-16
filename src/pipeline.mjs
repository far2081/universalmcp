import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { projectDir, isGeneratedProject, runProcess, relativeTo } from './safety.mjs';
import { buildPlan } from './plan.mjs';
import { scaffoldProject, listFiles, fillHtmlTemplate } from './scaffold.mjs';
import { resolveTheme, themeCss, themeSummary } from './themes.mjs';
import { TEMPLATE_ROOT, REPO_ROOT } from './config.mjs';
import { generateLocalImages, fetchRemoteImages } from './images.mjs';

const STEP_LOG = [];

function step(name, fn) {
  const started = Date.now();
  return Promise.resolve()
    .then(fn)
    .then((result) => {
      STEP_LOG.push({ name, ok: true, durationMs: Date.now() - started });
      return result;
    })
    .catch((err) => {
      STEP_LOG.push({ name, ok: false, durationMs: Date.now() - started, error: err.message });
      throw err;
    });
}

function parseJsonOutput(stdout) {
  const trimmed = String(stdout || '').trim();
  const start = trimmed.lastIndexOf('\n{');
  const candidates = [trimmed, start >= 0 ? trimmed.slice(start + 1) : ''];
  for (const candidate of candidates) {
    try { return JSON.parse(candidate); } catch { /* next */ }
  }
  return null;
}

export async function runNodeScript(dir, script, { timeoutMs = 120000, env = {} } = {}) {
  return runProcess({ argv: [process.execPath, script], cwd: dir, timeoutMs, env });
}

export async function generateImages(dir) {
  const res = await runNodeScript(dir, 'scripts/images.mjs', { timeoutMs: 120000 });
  if (res.code !== 0) {
    throw new Error(`Image generation failed: ${(res.stderr || res.stdout).slice(-1500)}`);
  }
  return parseJsonOutput(res.stdout) || { ok: true };
}

export async function setupDatabase(dir, { adminEmail, adminPassword, reseed = false } = {}) {
  const dbFile = path.join(dir, 'data', 'store.db');
  if (reseed) {
    for (const suffix of ['', '-wal', '-shm']) {
      const file = dbFile + suffix;
      if (fs.existsSync(file)) fs.rmSync(file);
    }
  }
  const res = await runNodeScript(dir, 'scripts/init-db.mjs', {
    timeoutMs: 120000,
    env: {
      ...(adminEmail ? { ADMIN_EMAIL: adminEmail } : {}),
      ...(adminPassword ? { ADMIN_PASSWORD: adminPassword } : {}),
    },
  });
  if (res.code !== 0) {
    throw new Error(`Database setup failed: ${(res.stderr || res.stdout).slice(-1500)}`);
  }
  const summary = parseJsonOutput(res.stdout);
  if (!summary?.ok) throw new Error(`Database seed did not report success: ${res.stdout.slice(-800)}`);
  return summary;
}

export async function runStaticCheck(dir) {
  const res = await runNodeScript(dir, 'scripts/check.mjs', { timeoutMs: 120000 });
  let summary = null;
  try { summary = JSON.parse(res.stdout.slice(res.stdout.indexOf('{'))); } catch { summary = null; }
  return {
    ok: res.code === 0 && Boolean(summary?.ok),
    exitCode: res.code,
    durationMs: res.durationMs,
    summary,
    output: [res.stdout, res.stderr].filter(Boolean).join('\n').trim().slice(-4000),
  };
}

export async function runProjectTests(dir, { timeoutMs = 240000, env = {} } = {}) {
  const testDir = path.join(dir, 'tests');
  const files = fs.existsSync(testDir)
    ? fs.readdirSync(testDir).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join('tests', f))
    : [];
  if (!files.length) {
    return { ok: false, exitCode: -1, timedOut: false, summary: { tests: 0, pass: 0, fail: 1, durationMs: 0 }, output: 'No test files found in tests/.' };
  }
  const res = await runProcess({
    argv: [process.execPath, '--test', ...files], cwd: dir, timeoutMs, env,
  });
  const output = [res.stdout, res.stderr].filter(Boolean).join('\n');
  const pick = (label) => {
    const m = new RegExp(`(?:#|\\u2139)\\s*${label}\\s+(\\d+)`).exec(output);
    return m ? Number(m[1]) : null;
  };
  const summary = {
    tests: pick('tests'), pass: pick('pass'), fail: pick('fail'), durationMs: res.durationMs,
  };
  return {
    ok: res.code === 0 && summary.fail !== null && summary.fail === 0,
    exitCode: res.code,
    timedOut: res.timedOut,
    summary,
    output: output.trim().slice(-6000),
  };
}

/** Restore missing/known-good files from the template. Never touches data/ or user content. */
export function repairFromTemplate(dir) {
  const actions = [];
  const configPath = path.join(dir, 'app.config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const walk = (current, rel = '') => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.name === 'node_modules' || entry.name === '.builder') continue;
      if (entry.isDirectory()) { walk(path.join(current, entry.name), nextRel); continue; }
      if (entry.name.endsWith('.tmpl')) continue;
      const dest = path.join(dir, nextRel);
      if (fs.existsSync(dest)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(current, entry.name), dest);
      if (dest.endsWith('.html')) {
        fs.writeFileSync(dest, fillHtmlTemplate(fs.readFileSync(dest, 'utf8'), config));
      }
      actions.push(`restored ${nextRel}`);
    }
  };
  walk(TEMPLATE_ROOT);
  const themeCssFile = path.join(dir, 'public', 'assets', 'theme.css');
  if (!fs.existsSync(themeCssFile)) {
    const theme = resolveTheme(config.archetype, config.themeId || config.design?.themeId);
    fs.mkdirSync(path.dirname(themeCssFile), { recursive: true });
    fs.writeFileSync(themeCssFile, themeCss(theme));
    actions.push('generated public/assets/theme.css for the selected theme');
  }
  return actions;
}

export async function repairProject(dir) {
  const actions = [];
  try {
    actions.push(...repairFromTemplate(dir));
    await generateImages(dir);
    actions.push('regenerated image manifest and original artwork');
    const verification = await verifyProject(dir);
    if (verification.ok) actions.push('verification passed after repairs');
    return { ok: verification.ok, actions, verification };
  } catch (err) {
    return { ok: false, actions, error: err.message };
  }
}

export async function verifyProject(dir) {
  const staticCheck = await runStaticCheck(dir);
  const tests = await runProjectTests(dir);
  const ok = staticCheck.ok && tests.ok;
  return { ok, staticCheck, tests, verifiedAt: new Date().toISOString() };
}

function countImages(dir) {
  const manifestFile = path.join(dir, 'public', 'images', 'manifest.json');
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const bytes = manifest.assets.reduce((sum, a) => {
      try { return sum + fs.statSync(path.join(dir, 'public', a.file)).size; } catch { return sum; }
    }, 0);
    return { count: manifest.assets.length, bytes, licenses: [...new Set(manifest.assets.map((a) => a.license))] };
  } catch {
    return { count: 0, bytes: 0, licenses: [] };
  }
}

function writeReport(dir, plan, result) {
  const { verification, database, databaseBackup, images, startedAt, durationMs, repaired } = result;
  const lines = [
    `# Build report — ${plan.config.name}`,
    '',
    `Generated **${new Date().toISOString()}** by Universal MCP Builder.`,
    '',
    '## Request',
    '',
    `> ${plan.prompt}`,
    '',
    '## Plan',
    '',
    `| Field | Value |`,
    `| --- | --- |`,
    `| Archetype | ${plan.archetypeLabel} (${plan.archetype}) |`,
    `| Brand | ${plan.config.name} |`,
    `| Project slug | ${plan.projectSlug} |`,
    `| Currency | ${plan.currency} |`,
    `| Detection confidence | ${plan.confidence} |`,
    `| Matched keywords | ${plan.matchedKeywords.join(', ') || '—'} |`,
    `| Modules | ${plan.modules.join(', ')} |`,
    `| Pages | ${plan.pages.map((p) => p.route).join(', ')} |`,
    `| Stack | ${plan.stack.runtime}; ${plan.stack.frontend}; ${plan.stack.database} |`,
    `| Stack profile | ${plan.analysis.stackProfile} |`,
    `| Runtime dependencies | 0 |`,
    `| Theme | ${plan.theme?.name || plan.config.themeName || 'Default'} (${plan.theme?.id || plan.config.themeId || 'default'}) — ${plan.theme?.tagline || ''} |`,
    `| Theme system | ${plan.theme?.scheme || 'light'} scheme; ${plan.theme?.layout?.hero || 'split'} hero; ${plan.theme?.layout?.header || 'classic'} header; ${plan.theme?.layout?.cards || 'editorial'} cards; ${plan.theme?.layout?.admin || 'sidebar-dark'} admin |`,
    `| Design | ${plan.config.design?.reference || 'Original'} — ${plan.config.design?.mode || 'original'} |`,
    '',
    '## Requirements analysis',
    '',
    `- Source: **${plan.analysis.source}**${plan.analysis.provider ? ` (${plan.analysis.provider}${plan.analysis.model ? ` · ${plan.analysis.model}` : ''})` : ''}`,
    `- Audience: ${plan.analysis.audience || '—'}`,
    `- Target users: ${(plan.analysis.targetUsers || []).join(', ') || '—'}`,
    `- Summary: ${plan.analysis.summary || plan.config.description}`,
    '',
    '### Requirements',
    '',
    ...plan.requirements.map((requirement) => `- ${requirement}`),
    '',
    '### Pages, modules and entities',
    '',
    `- Pages: ${(plan.analysis.pages || []).map((p) => `${p.name} (${p.route})`).join(', ') || '—'}`,
    `- Modules: ${(plan.analysis.modules || plan.modules).join(', ')}`,
    `- Entities: ${(plan.analysis.entities || plan.entities).join(', ')}`,
    '',
    '### Features',
    '',
    ...(plan.analysis.features || []).map((feature) => `- ${feature}`),
    '',
    '### Design direction',
    '',
    plan.analysis.designDirection || plan.analysis.designBrief || plan.config.design?.notes || '—',
    '',
    '### Technology selection',
    '',
    plan.analysis.stackRationale,
    '',
    '## Generated',
    '',
    `- ${result.files.length} project files`,
    `- ${plan.seed.items.length} seeded ${plan.config.labels.items.toLowerCase()} across ${plan.seed.categories.length} categories`,
    `- ${images.count} images (${(images.bytes / 1024).toFixed(1)} KB), licenses: ${images.licenses.join(', ')}`,
    `- SQLite database seeded: ${database.items} ${plan.config.labels.items.toLowerCase()}, ${database.categories} categories, ${database.users} user account(s)`,
    `- Admin console at \`/admin\`; credential file: \`${database.admin?.credentialsFile || 'existing account'}\``,
    ...(databaseBackup ? [`- Previous database backed up to \`${databaseBackup}\` (prompt changed; catalog reseeded)`] : []),
    '',
    '## Verification',
    '',
    `| Check | Result | Detail |`,
    `| --- | --- | --- |`,
    `| Static check (\`npm run check\`) | ${verification.staticCheck.ok ? 'PASS' : 'FAIL'} | ${verification.staticCheck.summary ? `${verification.staticCheck.summary.modulesChecked} modules, ${verification.staticCheck.summary.images} licensed images, ${verification.staticCheck.summary.failures} failures` : 'see output'} |`,
    `| Tests (\`npm test\`) | ${verification.tests.ok ? 'PASS' : 'FAIL'} | ${verification.tests.summary.pass ?? '?'} passed, ${verification.tests.summary.fail ?? '?'} failed (${verification.tests.summary.durationMs} ms) |`,
    `| End-to-end status | ${verification.ok ? '**VERIFIED**' : '**NOT VERIFIED**'} | ${repaired ? 'Repair loop was used' : 'No repairs needed'} |`,
    '',
    verification.ok
      ? '> Verified with real test execution. Claims in this report are limited to checks that ran.'
      : '> The generated project did not pass verification. See the captured output below before using it.',
    '',
  ];
  if (!verification.ok) {
    lines.push('```text', (verification.tests.output || 'no test output').slice(-2500), '', (verification.staticCheck.output || 'no static-check output').slice(-1500), '```', '');
  }
  lines.push(
    '## Run it',
    '',
    '```bash',
    'cd ' + path.basename(dir),
    'npm start',
    '# http://127.0.0.1:3000        storefront',
    '# http://127.0.0.1:3000/admin operator console',
    '```',
    '',
    '## Known limitations',
    '',
    ...plan.limits.map((l) => `- ${l}`),
    '- Email delivery and password reset are out of scope for the prototype.',
    '',
    '## Image provenance',
    '',
    'All default artwork is original, deterministic SVG generated locally (CC0-1.0).',
    'See `public/images/manifest.json` for per-file seeds, licenses and generator metadata.',
    '',
    '## Timing',
    '',
    `Build start: ${startedAt}`,
    `Total build time: ${(durationMs / 1000).toFixed(1)}s`,
    '',
  );
  fs.writeFileSync(path.join(dir, 'BUILD_REPORT.md'), lines.join('\n'));
  return path.join(dir, 'BUILD_REPORT.md');
}

export async function buildProject({
  prompt,
  target = null,
  archetype,
  theme = null,
  analysis = null,
  force = false,
  imageSource = 'generated',
  adminEmail,
  adminPassword,
  verify = true,
} = {}) {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  STEP_LOG.length = 0;
  const plan = buildPlan(prompt, { archetype, theme, analysis });
  const dir = projectDir(target || plan.projectSlug, { mustExist: false });
  let existingConfig = null;
  try { existingConfig = JSON.parse(fs.readFileSync(path.join(dir, 'app.config.json'), 'utf8')); } catch { /* new project */ }

  if (fs.existsSync(dir) && fs.readdirSync(dir).length) {
    if (!force) {
      throw new Error(`Project directory "${relativeTo(REPO_ROOT, dir)}" already exists and is not empty. Choose a new name or use force with approval.`);
    }
    if (!isGeneratedProject(dir)) {
      throw new Error(`Refusing to overwrite "${relativeTo(REPO_ROOT, dir)}": it is not a generated project (missing app.config.json).`);
    }
  }

  // A forced rebuild for a different business must not leave the old catalog in
  // the database. Back the old file up first, then reseed from the new catalog.
  const needsReseed = Boolean(force && existingConfig && (
    existingConfig.prompt !== plan.prompt || existingConfig.archetype !== plan.archetype
  ));
  let databaseBackup = null;
  if (needsReseed) {
    const dbFile = path.join(dir, 'data', 'store.db');
    if (fs.existsSync(dbFile)) {
      const backupDir = path.join(dir, '.builder', 'backups');
      fs.mkdirSync(backupDir, { recursive: true });
      databaseBackup = path.join(backupDir, `store-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
      fs.copyFileSync(dbFile, databaseBackup);
    }
  }

  const scaffold = await step('scaffold', () => scaffoldProject(plan, dir, { force }));
  let remote = null;
  if (imageSource === 'openverse') {
    remote = await step('remote-images', () => fetchRemoteImages({
      dir,
      query: plan.config.categories[0]?.name || plan.archetypeLabel,
      count: Math.min(6, plan.seed.items.length),
      assignAll: true,
    }));
  }
  const images = await step('images', async () => {
    await generateLocalImages(dir);
    return countImages(dir);
  });
  const database = await step('database', () => setupDatabase(dir, { adminEmail, adminPassword, reseed: needsReseed }));
  let verification = { ok: false, staticCheck: { ok: false }, tests: { ok: false, summary: {}, output: 'not run' } };
  let repaired = false;
  if (verify) {
    verification = await step('verify', () => verifyProject(dir));
    if (!verification.ok) {
      repaired = true;
      const repair = await step('repair', () => repairProject(dir));
      const last = STEP_LOG[STEP_LOG.length - 1];
      if (last) last.ok = Boolean(repair.ok);
      verification = repair.verification || verification;
    }
  }

  const result = {
    ok: verification.ok || !verify,
    verified: verification.ok,
    dir,
    relativeDir: relativeTo(REPO_ROOT, dir),
    plan: {
      archetype: plan.archetype,
      label: plan.archetypeLabel,
      brand: plan.brand,
      slug: plan.projectSlug,
      currency: plan.currency,
      confidence: plan.confidence,
      modules: plan.modules,
      pages: plan.pages,
      stack: plan.stack,
      design: plan.config.design,
      theme: plan.theme,
      requirements: plan.requirements,
      stackRationale: plan.analysis.stackRationale,
      analysis: {
        source: plan.analysis.source,
        provider: plan.analysis.provider,
        model: plan.analysis.model,
        stackProfile: plan.analysis.stackProfile,
        designDirection: plan.analysis.designDirection,
        targetUsers: plan.analysis.targetUsers,
        features: plan.analysis.features,
        pages: plan.analysis.pages,
        modules: plan.analysis.modules,
        entities: plan.analysis.entities,
      },
    },
    analysis: plan.analysis,
    theme: plan.theme,
    design: plan.config.design,
    files: listFiles(dir),
    images,
    database,
    databaseBackup: databaseBackup ? relativeTo(REPO_ROOT, databaseBackup) : null,
    remote,
    verification: {
      ok: verification.ok,
      staticCheck: {
        ok: verification.staticCheck.ok,
        summary: verification.staticCheck.summary,
        durationMs: verification.staticCheck.durationMs,
        output: verification.staticCheck.ok ? undefined : verification.staticCheck.output,
      },
      tests: {
        ok: verification.tests.ok,
        summary: verification.tests.summary,
        timedOut: verification.tests.timedOut,
        output: verification.tests.ok ? undefined : verification.tests.output,
      },
    },
    repaired,
    steps: [...STEP_LOG],
    startedAt,
    durationMs: Date.now() - started,
  };

  if (verify) {
    result.report = writeReport(dir, plan, result);
    result.reportRelative = relativeTo(REPO_ROOT, result.report);
  }

  fs.mkdirSync(path.join(dir, '.builder'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.builder', 'status.json'), `${JSON.stringify({
    builtAt: new Date().toISOString(),
    prompt,
    archetype: plan.archetype,
    brand: plan.brand,
    currency: plan.currency,
    themeId: plan.theme?.id,
    themeName: plan.theme?.name,
    themeScheme: plan.theme?.scheme,
    analysisSource: plan.analysis.source,
    analysisProvider: plan.analysis.provider,
    analysisModel: plan.analysis.model,
    verified: result.verified,
    tests: result.verification.tests.summary,
    staticCheck: result.verification.staticCheck.summary,
    durationMs: result.durationMs,
  }, null, 2)}\n`);

  if (!verify || result.verified) {
    result.nextSteps = [
      `cd "${result.relativeDir}"`,
      'npm start',
      'Open http://127.0.0.1:3000',
      'Admin: http://127.0.0.1:3000/admin (credentials in data/ADMIN-CREDENTIALS.txt on first run)',
    ];
  } else {
    result.nextSteps = [
      'Inspect BUILD_REPORT.md and the captured test output.',
      'Run builder_fix_errors against this project directory.',
    ];
  }
  return result;
}

export function projectStatus(target) {
  const dir = projectDir(target, { mustExist: true });
  if (!isGeneratedProject(dir)) {
    throw new Error(`Not a generated project (no app.config.json + server.mjs): ${target}`);
  }
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'app.config.json'), 'utf8'));
  const files = listFiles(dir);
  const images = countImages(dir);
  let database = null;
  const dbFile = path.join(dir, 'data', 'store.db');
  if (fs.existsSync(dbFile)) {
    try {
      // Lazy require keeps the builder usable even if node:sqlite is unavailable.
      const require = createRequire(import.meta.url);
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(dbFile, { readOnly: true });
      database = {
        sizeBytes: fs.statSync(dbFile).size,
        items: db.prepare('SELECT COUNT(*) AS n FROM items').get().n,
        orders: db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,
        users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      };
      db.close();
    } catch (err) {
      database = { error: err.message };
    }
  }
  let status = null;
  try { status = JSON.parse(fs.readFileSync(path.join(dir, '.builder', 'status.json'), 'utf8')); } catch { /* none */ }
  return {
    dir,
    relativeDir: relativeTo(REPO_ROOT, dir),
    name: config.name,
    archetype: config.archetype,
    currency: config.currency || 'USD',
    requirements: Array.isArray(config.requirements) ? config.requirements : [],
    analysis: config.analysis || null,
    theme: {
      id: config.themeId || config.design?.themeId || null,
      name: config.themeName || config.design?.themeName || null,
      scheme: config.scheme || config.design?.scheme || 'light',
      layout: config.design?.layout || null,
    },
    modules: config.modules,
    files: files.length,
    sourceFiles: files.filter((f) => /\.(mjs|js|css|html)$/.test(f)).length,
    images,
    database,
    hasReport: fs.existsSync(path.join(dir, 'BUILD_REPORT.md')),
    lastBuild: status,
    run: {
      start: 'npm start',
      tests: 'npm test',
      admin: '/admin',
    },
  };
}
