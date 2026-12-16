#!/usr/bin/env node
/**
 * Universal MCP Builder — Model Context Protocol server (stdio).
 *
 * Exposes the builder as tools an AI coding agent can call: plan a business
 * app, scaffold it, generate original artwork, seed SQLite, run tests, repair
 * failures, edit files, run allowlisted commands and preview the result.
 *
 * The server never uses a shell. All paths resolve inside the workspace.
 * Destructive operations require a human approval created out-of-band with
 * `npm run approve -- <id>`.
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { VERSION, REPO_ROOT } from '../src/config.mjs';
import { buildPlan } from '../src/plan.mjs';
import { analyzeProject, testAiProvider } from '../src/ai.mjs';
import { buildProject, projectStatus, verifyProject, repairProject, setupDatabase, generateImages, runProjectTests, runStaticCheck } from '../src/pipeline.mjs';
import { scaffoldProject, listFiles as listProjectFiles } from '../src/scaffold.mjs';
import { fetchRemoteImages } from '../src/images.mjs';
import {
  SafetyError, projectDir, resolveInside, isGeneratedProject, relativeTo,
  tokenize, classifyCommand, binaryPrefix, runProcess, safeEnv,
  requestApproval, consumeApproval, getApproval, listApprovals, approvalNotice,
} from '../src/safety.mjs';

const log = (...args) => console.error('[builder]', ...args);

/* ------------------------------------------------------------------ */
/* Result helpers                                                      */
/* ------------------------------------------------------------------ */

function json(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function failure(err) {
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        ok: false,
        error: err.message || String(err),
        ...(err.code ? { code: err.code } : {}),
      }, null, 2),
    }],
    isError: true,
  };
}

async function guard(fn) {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof SafetyError)) log('tool error:', err.message);
    return failure(err);
  }
}

function requireProject(input) {
  const dir = projectDir(input, { mustExist: true });
  if (!isGeneratedProject(dir)) {
    throw new SafetyError(
      `"${input}" is not a generated project (missing app.config.json or server.mjs).`,
      'NOT_GENERATED_PROJECT',
    );
  }
  return dir;
}

function projectLabel(dir) {
  return relativeTo(REPO_ROOT, dir) || dir;
}

const MAX_READ_BYTES = 400_000;
const MAX_WRITE_BYTES = 600_000;

/* ------------------------------------------------------------------ */
/* Preview process registry                                            */
/* ------------------------------------------------------------------ */

const previews = new Map(); // absolutePath -> { child, url, port, startedAt }

function freePort(start = 3100) {
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      if (port > start + 40) { reject(new Error('No free port found in the preview range.')); return; }
      const srv = net.createServer();
      srv.once('error', () => tryPort(port + 1));
      srv.once('listening', () => {
        srv.close(() => resolve(port));
      });
      srv.listen(port, '127.0.0.1');
    };
    tryPort(start);
  });
}

async function waitForHealth(url, { timeoutMs = 15000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return await res.json();
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

function stopPreview(dir) {
  const entry = previews.get(dir);
  if (!entry) return false;
  try { entry.child.kill(); } catch { /* already gone */ }
  previews.delete(dir);
  return true;
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

const server = new McpServer(
  { name: 'universal-mcp-builder', version: VERSION },
  {
    instructions: [
      'Universal MCP Builder turns one natural-language business request into a working full-stack app.',
      'Typical workflow: call builder_plan_project, then builder_build_project with the same prompt.',
      'Optionally call builder_analyze_project first and pass its analysis object to builder_plan_project / builder_build_project so requirements, brand, currency and stack rationale are applied to the generated app.',
      'builder_build_project scaffolds, generates licensed artwork, seeds SQLite, runs tests and writes BUILD_REPORT.md.',
      'Only report success when the returned `verified` field is true. If it is false, read the failure output,',
      'edit the project with builder_read_file / builder_edit_file, then rerun builder_verify_project or builder_fix_errors.',
      'Use builder_project_status to inspect an existing project and builder_start_preview to show it to the person.',
      'Never ask the person to install a framework: generated apps have zero runtime dependencies.',
      'Destructive tools return an approvalId; ask the person to run `npm run approve -- <id>` in the builder terminal.',
      'All operations stay inside the configured workspace. Secrets are never returned by the API.',
    ].join(' '),
  },
);

/* ------------------------------- analysis -------------------------------- */

const archetypeEnum = z.enum(['ecommerce', 'school', 'hospital', 'restaurant', 'crm', 'erp', 'inventory', 'generic']);
const themeInput = z.string().max(80).optional().describe('Optional original theme id for the selected archetype (for example ecommerce-gallery). Defaults to the archetype signature theme; mismatch or unknown ids return an error.');

// Optional structured requirements analysis (normally the `analysis` field
// returned by builder_analyze_project). Unknown fields such as credentials are
// stripped here and again by normalizeAnalysisInput before planning.
const analysisInputSchema = z.object({
  archetype: archetypeEnum.optional(),
  brandName: z.string().max(200).optional(),
  projectSlug: z.string().max(200).optional(),
  currency: z.string().max(3).optional(),
  tagline: z.string().max(400).optional(),
  description: z.string().max(1500).optional(),
  audience: z.string().max(600).optional(),
  targetUsers: z.array(z.string().max(120)).max(8).optional(),
  summary: z.string().max(1500).optional(),
  requirements: z.array(z.string().max(300)).max(12).optional(),
  pages: z.array(z.union([
    z.string().max(120),
    z.object({ name: z.string().max(120).optional(), route: z.string().max(120).optional() }),
  ])).max(15).optional(),
  modules: z.array(z.string().max(40)).max(20).optional(),
  entities: z.array(z.string().max(80)).max(20).optional(),
  features: z.array(z.string().max(200)).max(12).optional(),
  stackProfile: z.string().max(80).optional(),
  stackRationale: z.string().max(1200).optional(),
  designDirection: z.string().max(800).optional(),
  designBrief: z.string().max(800).optional(),
  technology: z.object({
    profile: z.string().max(80).optional(),
    rationale: z.string().max(1200).optional(),
  }).optional(),
  source: z.string().max(40).optional(),
  provider: z.string().max(40).optional(),
  model: z.string().max(120).optional(),
}).optional();

server.registerTool('builder_analyze_project', {
  title: 'Analyze requirements and select technology',
  description: 'Analyze a business request into structured requirements, audience, brand, currency, archetype and a technology-selection rationale. Uses the configured provider from environment variables (offline deterministic by default, optional Ollama or OpenAI-compatible API); failures fall back to offline. Pass the returned `analysis` to builder_plan_project or builder_build_project to apply it to real planning and generation. Does not write files.',
  inputSchema: {
    prompt: z.string().min(3).max(2000).describe('What the person wants, e.g. "Build me an online store".'),
    archetype: archetypeEnum.optional().describe('Force an archetype instead of letting the analysis choose.'),
  },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ prompt, archetype }) => guard(async () => {
  const result = await analyzeProject({ prompt, archetype });
  return json(result);
}));

server.registerTool('builder_test_ai_provider', {
  title: 'Test the configured AI provider',
  description: 'Probe the AI provider configured through BUILDER_AI_* environment variables and report whether it responds. Offline deterministic mode reports ready without network access. Never returns credentials or provider response bodies.',
  inputSchema: {},
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async () => guard(async () => {
  return json(await testAiProvider());
}));

/* ------------------------------- planning ------------------------------- */

server.registerTool('builder_plan_project', {
  title: 'Plan a business app',
  description: 'Analyse a one-line business request and return the detected archetype, modules, pages, design direction, seed catalog and build stack. Optionally pass `analysis` from builder_analyze_project so AI-selected brand, currency, requirements and stack rationale are applied to the plan. Does not write files.',
  inputSchema: {
    prompt: z.string().min(3).max(2000).describe('What the person wants, e.g. "Build me an online store".'),
    archetype: archetypeEnum.optional()
      .describe('Force an archetype instead of auto-detection.'),
    theme: themeInput,
    analysis: analysisInputSchema.describe('Optional requirements analysis returned by builder_analyze_project.'),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ prompt, archetype, theme, analysis }) => guard(async () => {
  const plan = buildPlan(prompt, { archetype, theme, analysis });
  return json({
    ok: true,
    prompt,
    archetype: plan.archetype,
    archetypeLabel: plan.archetypeLabel,
    confidence: plan.confidence,
    matchedKeywords: plan.matchedKeywords,
    brand: plan.brand,
    projectSlug: plan.projectSlug,
    currency: plan.currency,
    modules: plan.modules,
    pages: plan.pages,
    stack: plan.stack,
    design: plan.config.design,
    theme: plan.theme,
    requirements: plan.requirements,
    analysis: plan.analysis,
    categories: plan.config.categories.map((c) => ({ slug: c.slug, name: c.name, blurb: c.blurb })),
    seedItems: plan.seed.items.map((i) => ({ name: i.name, category: i.category, price: i.price })),
    labels: plan.config.labels,
    statuses: plan.config.statuses,
    orderKind: plan.config.orderKind,
    limits: plan.limits,
    next: 'Call builder_build_project with the same prompt (and optional analysis) to generate and verify the app.',
  });
}));

/* -------------------------------- building ------------------------------- */

const buildInput = {
  prompt: z.string().min(3).max(2000).describe('The person\'s request, e.g. "Build me a school website with admissions".'),
  target: z.string().max(200).optional().describe('Workspace-relative output directory. Defaults to a slug of the brand.'),
  archetype: archetypeEnum.optional(),
  theme: themeInput,
  analysis: analysisInputSchema.describe('Optional requirements analysis from builder_analyze_project. Applied to the generated app config and build report.'),
  force: z.boolean().optional().describe('Allow reusing a non-empty directory. Only generated projects are overwritten.'),
  imageSource: z.enum(['generated', 'openverse']).optional().describe('`generated` (default) uses original local SVG art. `openverse` adds CC-licensed photos with attribution.'),
  verify: z.boolean().optional().describe('Run syntax checks and the integration test suite (default true). Always keep true unless debugging.'),
  adminEmail: z.string().email().max(200).optional().describe('Optional operator email for first database seed (default admin@example.com).'),
};

server.registerTool('builder_build_project', {
  title: 'Build and verify a business app',
  description: 'One-prompt build: analyze requirements (or apply supplied analysis), scaffold the app, generate original artwork, seed SQLite, run the static check + integration tests, repair known issues, and write BUILD_REPORT.md. Returns `verified` with real test counts.',
  inputSchema: buildInput,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false, timeoutHint: 600 },
}, async (args) => guard(async () => {
  log('building project…');
  const result = await buildProject({
    prompt: args.prompt,
    target: args.target,
    archetype: args.archetype,
    theme: args.theme,
    analysis: args.analysis,
    force: Boolean(args.force),
    imageSource: args.imageSource || 'generated',
    verify: args.verify !== false,
    adminEmail: args.adminEmail,
  });
  const condensed = {
    ...result,
    files: result.files.slice(0, 120),
    fileCount: result.files.length,
  };
  return json(condensed);
}));

server.registerTool('builder_scaffold_project', {
  title: 'Scaffold project files only',
  description: 'Write the generated app source, config and catalog without generating artwork, seeding the database or running tests. Use builder_build_project for the full verified flow.',
  inputSchema: {
    prompt: z.string().min(3).max(2000),
    target: z.string().max(200).optional(),
    archetype: buildInput.archetype,
    theme: buildInput.theme,
    analysis: analysisInputSchema,
    force: z.boolean().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async ({ prompt, target, archetype, theme, analysis, force }) => guard(async () => {
  const plan = buildPlan(prompt, { archetype, theme, analysis });
  const dir = projectDir(target || plan.projectSlug, { mustExist: false });
  const result = scaffoldProject(plan, dir, { force: Boolean(force) });
  return json({
    ok: true,
    dir: projectLabel(result.dir),
    fileCount: result.files,
    items: result.items,
    categories: result.categories,
    archetype: plan.archetypeLabel,
    theme: result.theme,
    next: 'Run builder_generate_images, builder_setup_database and builder_verify_project next.',
  });
}));

server.registerTool('builder_generate_images', {
  title: 'Generate licensed artwork',
  description: 'Generate the deterministic original SVG artwork and manifest, or optionally download CC-licensed photos from Openverse with attribution. Never overwrites unrelated files.',
  inputSchema: {
    project: z.string().min(1).max(200),
    source: z.enum(['generated', 'openverse']).optional(),
    count: z.number().int().min(1).max(6).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
}, async ({ project, source, count }) => guard(async () => {
  const dir = requireProject(project);
  const local = await generateImages(dir);
  let remote = null;
  if (source === 'openverse') {
    remote = await fetchRemoteImages({ dir, count: count || 3, assignAll: true });
  }
  return json({ ok: true, project: projectLabel(dir), generated: local, remote });
}));

server.registerTool('builder_setup_database', {
  title: 'Create and seed the SQLite database',
  description: 'Initialise the schema and seed the catalog plus one operator account. Credentials come from env or are written once to data/ADMIN-CREDENTIALS.txt. Set reseed=true only with an approval.',
  inputSchema: {
    project: z.string().min(1).max(200),
    reseed: z.boolean().optional(),
    adminEmail: z.string().email().max(200).optional(),
    approvalId: z.string().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
}, async ({ project, reseed, adminEmail, approvalId }) => guard(async () => {
  const dir = requireProject(project);
  if (reseed) {
    const payload = { project: projectLabel(dir), reseed: true };
    if (!approvalId) {
      const rec = requestApproval({ action: 'reseed_database', payload, reason: 'Deleting the existing SQLite database removes all orders and accounts.', cwd: dir });
      return json({ ok: false, ...approvalNotice(rec), warning: 'Reseeding deletes real orders. Ask the operator to approve first.' });
    }
    consumeApproval(approvalId, 'reseed_database', payload);
  }
  const result = await setupDatabase(dir, { reseed: Boolean(reseed), adminEmail });
  return json({ ok: true, project: projectLabel(dir), ...result });
}));

/* -------------------------------- verify --------------------------------- */

server.registerTool('builder_verify_project', {
  title: 'Run static checks and tests',
  description: 'Run syntax/asset consistency checks and the generated project\'s integration tests. Returns real pass/fail counts; never assumes success.',
  inputSchema: { project: z.string().min(1).max(200) },
  annotations: { readOnlyHint: true, openWorldHint: false, timeoutHint: 300 },
}, async ({ project }) => guard(async () => {
  const dir = requireProject(project);
  const verification = await verifyProject(dir);
  return json({
    ok: verification.ok,
    verified: verification.ok,
    project: projectLabel(dir),
    staticCheck: {
      ok: verification.staticCheck.ok,
      summary: verification.staticCheck.summary,
      output: verification.staticCheck.ok ? undefined : verification.staticCheck.output,
    },
    tests: {
      ok: verification.tests.ok,
      summary: verification.tests.summary,
      timedOut: verification.tests.timedOut,
      output: verification.tests.ok ? undefined : verification.tests.output,
    },
  });
}));

server.registerTool('builder_run_static_check', {
  title: 'Run the static check only',
  description: 'Syntax-check every generated module, validate JSON and confirm each image in the license manifest exists.',
  inputSchema: { project: z.string().min(1).max(200) },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ project }) => guard(async () => {
  const dir = requireProject(project);
  return json({ ok: true, project: projectLabel(dir), ...(await runStaticCheck(dir)) });
}));

server.registerTool('builder_run_tests', {
  title: 'Run the integration tests',
  description: 'Run the generated project\'s node:test suite and return the pass/fail summary plus output on failure.',
  inputSchema: { project: z.string().min(1).max(200) },
  annotations: { readOnlyHint: true, openWorldHint: false, timeoutHint: 300 },
}, async ({ project }) => guard(async () => {
  const dir = requireProject(project);
  const tests = await runProjectTests(dir);
  return json({ ok: tests.ok, project: projectLabel(dir), ...tests });
}));

server.registerTool('builder_fix_errors', {
  title: 'Repair and re-verify',
  description: 'Restore missing template files, regenerate artwork and rerun verification. Use after a failed build or a broken edit. Never deletes data/ or user-authored app files.',
  inputSchema: { project: z.string().min(1).max(200) },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, timeoutHint: 300 },
}, async ({ project }) => guard(async () => {
  const dir = requireProject(project);
  const repair = await repairProject(dir);
  return json({ ok: repair.ok, project: projectLabel(dir), actions: repair.actions, error: repair.error, verification: repair.verification ? {
    ok: repair.verification.ok,
    staticCheck: { ok: repair.verification.staticCheck.ok, summary: repair.verification.staticCheck.summary },
    tests: { ok: repair.verification.tests.ok, summary: repair.verification.tests.summary, output: repair.verification.tests.ok ? undefined : repair.verification.tests.output },
  } : undefined });
}));

/* -------------------------------- files ---------------------------------- */

server.registerTool('builder_list_files', {
  title: 'List project files',
  description: 'List source files in a generated project (excludes node_modules, data, .builder and .git).',
  inputSchema: {
    project: z.string().min(1).max(200),
    depth: z.number().int().min(1).max(8).optional(),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ project, depth }) => guard(async () => {
  const dir = requireProject(project);
  const files = listProjectFiles(dir, { depth: depth || 4 });
  return json({ ok: true, project: projectLabel(dir), count: files.length, files });
}));

server.registerTool('builder_read_file', {
  title: 'Read a project file',
  description: 'Read a UTF-8 text file inside the generated project. Refuses paths that escape the project.',
  inputSchema: {
    project: z.string().min(1).max(200),
    path: z.string().min(1).max(300),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ project, path: rel }) => guard(async () => {
  const dir = requireProject(project);
  const abs = resolveInside(dir, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new SafetyError(`File not found: ${rel}`, 'NOT_FOUND');
  const stat = fs.statSync(abs);
  if (stat.size > MAX_READ_BYTES) throw new SafetyError(`File is larger than ${MAX_READ_BYTES} bytes: ${rel}`, 'TOO_LARGE');
  return json({ ok: true, project: projectLabel(dir), path: rel, bytes: stat.size, content: fs.readFileSync(abs, 'utf8') });
}));

server.registerTool('builder_write_file', {
  title: 'Write a project file',
  description: 'Create or replace a text file inside a generated project. Parent directories are created. Refuses paths outside the project.',
  inputSchema: {
    project: z.string().min(1).max(200),
    path: z.string().min(1).max(300),
    content: z.string().max(MAX_WRITE_BYTES),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
}, async ({ project, path: rel, content }) => guard(async () => {
  const dir = requireProject(project);
  const abs = resolveInside(dir, rel);
  if (path.basename(rel) === 'app.config.json' && !content.trim().startsWith('{')) {
    throw new SafetyError('app.config.json must be a JSON object.', 'BAD_CONFIG');
  }
  if (rel.endsWith('.json')) {
    try { JSON.parse(content); } catch (err) {
      throw new SafetyError(`Refusing to write invalid JSON to ${rel}: ${err.message}`, 'BAD_JSON');
    }
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return json({ ok: true, project: projectLabel(dir), path: rel, bytes: Buffer.byteLength(content) });
}));

server.registerTool('builder_edit_file', {
  title: 'Edit a project file',
  description: 'Replace an exact string in a UTF-8 file. Use replaceAll for every occurrence. Fails when the search text is missing or ambiguous (unless replaceAll).',
  inputSchema: {
    project: z.string().min(1).max(200),
    path: z.string().min(1).max(300),
    find: z.string().min(1).max(20000),
    replace: z.string().max(20000),
    replaceAll: z.boolean().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
}, async ({ project, path: rel, find, replace, replaceAll }) => guard(async () => {
  const dir = requireProject(project);
  const abs = resolveInside(dir, rel);
  if (!fs.existsSync(abs)) throw new SafetyError(`File not found: ${rel}`, 'NOT_FOUND');
  const before = fs.readFileSync(abs, 'utf8');
  const occurrences = before.split(find).length - 1;
  if (!occurrences) throw new SafetyError('The search text was not found in the file.', 'NOT_FOUND');
  if (occurrences > 1 && !replaceAll) {
    throw new SafetyError(`The search text occurs ${occurrences} times. Provide more context or set replaceAll=true.`, 'AMBIGUOUS');
  }
  const after = replaceAll ? before.split(find).join(replace) : before.replace(find, replace);
  fs.writeFileSync(abs, after);
  return json({ ok: true, project: projectLabel(dir), path: rel, occurrences, bytes: Buffer.byteLength(after) });
}));

/* ------------------------------ commands --------------------------------- */

server.registerTool('builder_install_dependencies', {
  title: 'Install npm dependencies',
  description: 'Install named packages into a project with --ignore-scripts, --no-audit and --no-fund. Generated apps need none by default. Package names are validated; shell syntax is impossible.',
  inputSchema: {
    project: z.string().min(1).max(200),
    packages: z.array(z.string().min(1).max(120)).min(1).max(10),
    dev: z.boolean().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, timeoutHint: 600 },
}, async ({ project, packages, dev }) => guard(async () => {
  const dir = requireProject(project);
  const pattern = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[~^]?[0-9][0-9a-z.*-]*)?$/i;
  for (const name of packages) {
    if (!pattern.test(name)) throw new SafetyError(`Invalid npm package specifier: ${name}`, 'BAD_PACKAGE');
  }
  const prefix = binaryPrefix('npm');
  const argv = [...prefix, 'install', '--ignore-scripts', '--no-audit', '--no-fund', ...(dev ? ['--save-dev'] : []), ...packages];
  const res = await runProcess({ argv, cwd: dir, timeoutMs: 300000 });
  return json({
    ok: res.code === 0,
    project: projectLabel(dir),
    packages,
    code: res.code,
    timedOut: res.timedOut,
    durationMs: res.durationMs,
    output: `${res.stdout}\n${res.stderr}`.trim().slice(-4000),
  });
}));

server.registerTool('builder_run_command', {
  title: 'Run an allowlisted command',
  description: 'Run one command without a shell inside the generated project. Executables: node, npm, npx, git, tsc. npm install/publish/exec and shell operators are blocked. Destructive patterns need a human approval.',
  inputSchema: {
    project: z.string().min(1).max(200),
    command: z.string().min(1).max(1000),
    approvalId: z.string().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, timeoutHint: 300 },
}, async ({ project, command, approvalId }) => guard(async () => {
  const dir = requireProject(project);
  const argv = tokenize(command);
  const verdict = classifyCommand(argv, dir);
  if (verdict.level === 'blocked') throw new SafetyError(verdict.reason, 'COMMAND_BLOCKED');
  const payload = { project: projectLabel(dir), command };
  if (verdict.level === 'approval') {
    if (!approvalId) {
      const rec = requestApproval({ action: 'run_command', payload, reason: verdict.reason, cwd: dir });
      return json({ ok: false, ...approvalNotice(rec) });
    }
    consumeApproval(approvalId, 'run_command', payload);
  }
  const bin = argv[0].toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  const prefix = binaryPrefix(bin);
  const res = await runProcess({ argv: prefix.length > 1 ? [...prefix, ...argv.slice(1)] : argv, cwd: dir, timeoutMs: 240000 });
  return json({
    ok: res.code === 0,
    project: projectLabel(dir),
    command,
    code: res.code,
    timedOut: res.timedOut,
    durationMs: res.durationMs,
    stdout: res.stdout.slice(-6000),
    stderr: res.stderr.slice(-4000),
  });
}));

/* ------------------------------- approvals -------------------------------- */

server.registerTool('builder_delete_path', {
  title: 'Delete a project path',
  description: 'Delete a file or directory inside a generated project. Always requires a human approval; the returned approvalId is single-use and expires after 15 minutes.',
  inputSchema: {
    project: z.string().min(1).max(200),
    path: z.string().min(1).max(300),
    approvalId: z.string().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
}, async ({ project, path: rel, approvalId }) => guard(async () => {
  const dir = requireProject(project);
  if (rel === '.' || rel === '' || path.resolve(dir, rel) === dir) {
    throw new SafetyError('Refusing to delete the project root. Delete individual paths instead.', 'ROOT_DELETE');
  }
  const abs = resolveInside(dir, rel);
  if (!fs.existsSync(abs)) throw new SafetyError(`Path not found: ${rel}`, 'NOT_FOUND');
  const payload = { project: projectLabel(dir), path: rel };
  if (!approvalId) {
    const stat = fs.statSync(abs);
    const files = stat.isDirectory()
      ? fs.readdirSync(abs).length
      : 1;
    const rec = requestApproval({ action: 'delete_path', payload, reason: `Deleting ${rel} cannot be undone.`, cwd: dir });
    return json({ ok: false, ...approvalNotice(rec), target: { path: rel, type: stat.isDirectory() ? 'directory' : 'file', bytes: stat.isDirectory() ? null : stat.size, entries: files } });
  }
  consumeApproval(approvalId, 'delete_path', payload);
  fs.rmSync(abs, { recursive: true, force: false });
  return json({ ok: true, project: projectLabel(dir), deleted: rel });
}));

server.registerTool('builder_check_approval', {
  title: 'Check approval status',
  description: 'Check a specific approval by id, or list all pending approvals. Humans approve out-of-band with `npm run approve -- <id>`.',
  inputSchema: { approvalId: z.string().optional() },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ approvalId }) => guard(async () => {
  if (!approvalId) return json({ ok: true, pending: listApprovals() });
  const rec = getApproval(approvalId);
  if (!rec) throw new SafetyError(`No approval request with id "${approvalId}".`, 'APPROVAL_NOT_FOUND');
  return json({
    ok: true,
    id: rec.id,
    status: rec.status,
    action: rec.action,
    reason: rec.reason,
    cwd: rec.cwd,
    createdAt: rec.createdAt,
    expiresAt: new Date(rec.expiresAt).toISOString(),
    expired: rec.expiresAt < Date.now(),
  });
}));

/* -------------------------------- preview --------------------------------- */

server.registerTool('builder_start_preview', {
  title: 'Start a local preview',
  description: 'Start the generated app on 127.0.0.1 with a free port and wait for /api/health. Returns the storefront and admin URLs. Stops automatically when the MCP server exits.',
  inputSchema: {
    project: z.string().min(1).max(200),
    port: z.number().int().min(1024).max(65535).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async ({ project, port }) => guard(async () => {
  const dir = requireProject(project);
  if (previews.has(dir)) {
    const existing = previews.get(dir);
    return json({ ok: true, alreadyRunning: true, project: projectLabel(dir), url: existing.url, port: existing.port, admin: `${existing.url}/admin` });
  }
  const chosen = port || await freePort();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: dir,
    env: safeEnv({ PORT: String(chosen), HOST: '127.0.0.1' }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-2000); });
  child.stdout.resume();
  child.on('exit', () => { if (previews.get(dir)?.child === child) previews.delete(dir); });
  const url = `http://127.0.0.1:${chosen}`;
  const health = await waitForHealth(url);
  if (!health) {
    try { child.kill(); } catch { /* ignore */ }
    throw new SafetyError(`Preview did not become healthy on ${url}. ${stderr.slice(-800)}`, 'PREVIEW_FAILED');
  }
  previews.set(dir, { child, url, port: chosen, startedAt: new Date().toISOString() });
  return json({
    ok: true,
    project: projectLabel(dir),
    url,
    admin: `${url}/admin`,
    port: chosen,
    health,
    note: 'Open the storefront URL. Admin credentials are in data/ADMIN-CREDENTIALS.txt on first seed.',
  });
}));

server.registerTool('builder_stop_preview', {
  title: 'Stop a local preview',
  description: 'Stop a preview started by builder_start_preview. Stops all previews when project is omitted.',
  inputSchema: { project: z.string().max(200).optional() },
  annotations: { readOnlyHint: false, openWorldHint: false },
}, async ({ project }) => guard(async () => {
  if (project) {
    const dir = projectDir(project, { mustExist: true });
    return json({ ok: true, stopped: stopPreview(dir), project: projectLabel(dir) });
  }
  const stopped = [...previews.keys()].map((dir) => { stopPreview(dir); return projectLabel(dir); });
  return json({ ok: true, stopped });
}));

/* -------------------------------- status ---------------------------------- */

server.registerTool('builder_project_status', {
  title: 'Inspect a generated project',
  description: 'Report config summary, file and artwork counts, database row counts, whether a build report exists and the last recorded build outcome.',
  inputSchema: { project: z.string().min(1).max(200) },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ project }) => guard(async () => {
  const status = projectStatus(project);
  return json({
    ok: true,
    ...status,
    preview: previews.has(status.dir) ? previews.get(status.dir).url : null,
  });
}));

/* ------------------------------------------------------------------ */

async function shutdown() {
  for (const dir of [...previews.keys()]) stopPreview(dir);
}

process.on('SIGINT', async () => { await shutdown(); process.exit(0); });
process.on('SIGTERM', async () => { await shutdown(); process.exit(0); });

const transport = new StdioServerTransport();
await server.connect(transport);
log(`universal-mcp-builder ${VERSION} ready on stdio (workspace: ${REPO_ROOT})`);
