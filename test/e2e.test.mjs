import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'umb-e2e-'));
process.env.BUILDER_WORKSPACE = workspace;

const { buildProject, projectStatus, verifyProject } = await import('../src/pipeline.mjs');
const { analyzeProject } = await import('../src/ai.mjs');

const projectName = 'online-store';
const projectDir = path.join(workspace, projectName);
let build = null;
let mcp = null;
let app = null;

test.after(async () => {
  if (app) await app.close();
  if (mcp && !mcp.killed) mcp.kill();
  fs.rmSync(workspace, { recursive: true, force: true });
});

test.describe('one-prompt build', { concurrency: false }, () => {
  test('builds, seeds and verifies a full online store', { timeout: 180000 }, async () => {
    const analysisResult = await analyzeProject({
      prompt: 'Build me an online store',
      env: { BUILDER_AI_PROVIDER: 'offline' },
    });
    assert.equal(analysisResult.ok, true);
    assert.equal(analysisResult.mode, 'offline');
    assert.equal(analysisResult.provider.fallback, false);
    assert.equal(analysisResult.analysis.archetype, 'ecommerce');
    assert.ok(analysisResult.analysis.requirements.length >= 4);
    assert.equal(analysisResult.analysis.stackProfile, 'node-sqlite-zero-deps');

    build = await buildProject({
      prompt: 'Build me an online store',
      target: projectName,
      analysis: analysisResult.analysis,
      adminEmail: 'owner@shop.test',
      adminPassword: 'integration-password-123',
    });

    assert.equal(build.verified, true, build.verification.tests.output || 'not verified');
    assert.equal(build.plan.archetype, 'ecommerce');
    assert.equal(build.analysis.source, 'offline');
    assert.equal(build.analysis.provider, 'offline');
    assert.equal(build.analysis.model, 'deterministic');
    assert.deepEqual(build.analysis.requirements, analysisResult.analysis.requirements);
    assert.equal(build.plan.brand, analysisResult.analysis.brandName);
    assert.equal(build.plan.currency, analysisResult.analysis.currency);
    assert.deepEqual(build.plan.requirements, analysisResult.analysis.requirements);
    assert.equal(build.plan.stack.profile, 'node-sqlite-zero-deps');
    assert.equal(build.plan.stackRationale, analysisResult.analysis.stackRationale);
    assert.equal(build.theme.id, 'ecommerce-atelier');
    assert.equal(build.theme.scheme, 'light');
    assert.equal(build.plan.theme.id, 'ecommerce-atelier');
    assert.equal(build.plan.design.reference, 'WoodMart');
    assert.ok(build.analysis.targetUsers.length >= 2);
    assert.ok(build.analysis.pages.length >= 6);
    assert.ok(build.analysis.modules.length >= 5);
    assert.ok(build.analysis.entities.length >= 6);
    assert.ok(build.analysis.features.length >= 5);
    assert.ok(build.analysis.designDirection.length > 0);
    assert.equal(build.analysis.technology.profile, 'node-sqlite-zero-deps');
    assert.equal(build.analysis.technology.dependencies, 'none at runtime');
    assert.deepEqual(build.plan.analysis.pages, build.plan.pages);
    assert.deepEqual(build.plan.analysis.modules, build.plan.modules);
    assert.ok(build.files.length > 25);
    assert.ok(build.images.count >= 12);
    assert.deepEqual(build.images.licenses, ['CC0-1.0']);
    assert.ok(build.database.items >= 6);
    assert.ok(build.report && fs.existsSync(build.report));

    const verification = build.verification;
    assert.equal(verification.staticCheck.ok, true, JSON.stringify(verification.staticCheck.summary));
    assert.equal(verification.staticCheck.summary.failures, 0);
    assert.equal(verification.tests.ok, true, verification.tests.output);
    assert.equal(verification.tests.summary.fail, 0);
    assert.ok(verification.tests.summary.pass >= 10);
    assert.ok(verification.tests.summary.tests >= verification.tests.summary.pass);

    const report = fs.readFileSync(path.join(projectDir, 'BUILD_REPORT.md'), 'utf8');
    assert.match(report, /VERIFIED/);
    assert.match(report, /Build me an online store/);
    assert.match(report, /CC0-1\.0/);
    assert.match(report, /## Requirements analysis/);
    assert.match(report, /### Pages, modules and entities/);
    assert.match(report, /### Features/);
    assert.match(report, /### Design direction/);
    assert.match(report, /### Technology selection/);
    assert.match(report, /\| Stack profile \| node-sqlite-zero-deps \|/);
    assert.match(report, /\| Theme \| Atelier Warm \(ecommerce-atelier\)/);
    assert.match(report, /\| Theme system \| light scheme; split hero; classic header; editorial cards; sidebar-dark admin \|/);
    assert.ok(report.includes(analysisResult.analysis.requirements[0]));
    assert.ok(report.includes(analysisResult.analysis.stackRationale));
    assert.ok(report.includes(analysisResult.analysis.features[0]));
    assert.ok(report.includes(analysisResult.analysis.designDirection));

    const readme = fs.readFileSync(path.join(projectDir, 'README.md'), 'utf8');
    assert.match(readme, /## Requirements/);
    assert.match(readme, /Technology choice \(node-sqlite-zero-deps\)/);
    assert.match(readme, /\*\*Target users:\*\*/);
    assert.match(readme, /\*\*Pages:\*\*/);
    assert.match(readme, /\*\*Modules:\*\*/);
    assert.match(readme, /\*\*Design direction:\*\*/);
    assert.ok(readme.includes(analysisResult.analysis.requirements[0]));
    assert.ok(readme.includes(analysisResult.analysis.features[0]));

    const manifest = JSON.parse(fs.readFileSync(path.join(projectDir, 'public/images/manifest.json'), 'utf8'));
    assert.ok(manifest.assets.length >= 12);
    for (const asset of manifest.assets) {
      assert.ok(asset.license, `${asset.file} has a license`);
      assert.ok(fs.existsSync(path.join(projectDir, 'public', asset.file)), `${asset.file} exists`);
    }

    const config = JSON.parse(fs.readFileSync(path.join(projectDir, 'app.config.json'), 'utf8'));
    assert.equal(config.orderKind, 'cart');
    assert.equal(config.demo, true);
    assert.match(config.demoNotice, /not real inventory/);
    assert.equal(config.theme.accent.length > 0, true);
    assert.equal(config.themeId, 'ecommerce-atelier');
    assert.equal(config.themeName, 'Atelier Warm');
    assert.equal(config.scheme, 'light');
    assert.equal(config.design.themeId, 'ecommerce-atelier');
    assert.equal(config.theme.onAccent, '#ffffff');
    assert.equal(config.theme.sans.length > 4, true);
    assert.deepEqual(config.requirements, analysisResult.analysis.requirements);
    assert.equal(config.analysis.source, 'offline');
    assert.equal(config.analysis.provider, 'offline');
    assert.equal(config.analysis.model, 'deterministic');
    assert.equal(config.analysis.audience, analysisResult.analysis.audience);
    assert.equal(config.analysis.summary, analysisResult.analysis.summary);
    assert.deepEqual(config.analysis.targetUsers, analysisResult.analysis.targetUsers);
    assert.deepEqual(config.analysis.pages, analysisResult.analysis.pages);
    assert.deepEqual(config.analysis.modules, analysisResult.analysis.modules);
    assert.deepEqual(config.analysis.entities, analysisResult.analysis.entities);
    assert.deepEqual(config.analysis.features, analysisResult.analysis.features);
    assert.equal(config.analysis.designDirection, analysisResult.analysis.designDirection);
    assert.equal(config.analysis.technology.profile, 'node-sqlite-zero-deps');
    assert.equal(config.analysis.technology.runtime, 'Node.js 22.5+ (built-in node:http and node:sqlite)');
    assert.equal(config.stack.profile, 'node-sqlite-zero-deps');
    assert.equal(config.stack.rationale, analysisResult.analysis.stackRationale);
    assert.equal('apiKey' in config, false);
    assert.equal('apiKey' in config.analysis, false);
    assert.equal(JSON.stringify(config).includes('"apiKey"'), false);

    const status = projectStatus(projectName);
    assert.equal(status.name, config.name);
    assert.equal(status.archetype, 'ecommerce');
    assert.ok(status.images.count >= 12);
    assert.ok(status.database.items >= 6);
    assert.equal(status.hasReport, true);
    assert.equal(status.lastBuild.verified, true);
    assert.deepEqual(status.requirements, analysisResult.analysis.requirements);
    assert.equal(status.analysis.source, 'offline');
    assert.equal(status.analysis.provider, 'offline');
    assert.equal(status.analysis.model, 'deterministic');
    assert.equal(status.lastBuild.analysisSource, 'offline');
    assert.equal(status.lastBuild.analysisProvider, 'offline');
    assert.equal(status.lastBuild.analysisModel, 'deterministic');
    assert.equal(status.lastBuild.brand, analysisResult.analysis.brandName);
    assert.equal(status.lastBuild.currency, 'USD');
    assert.equal(status.theme.id, 'ecommerce-atelier');
    assert.equal(status.theme.scheme, 'light');
    assert.equal(status.theme.layout.hero, 'split');
    assert.equal(status.lastBuild.themeId, 'ecommerce-atelier');

    const themeStylesheet = fs.readFileSync(path.join(projectDir, 'public/assets/theme.css'), 'utf8');
    assert.match(themeStylesheet, /--accent: #b4451f/);
    assert.match(themeStylesheet, /--btn-radius: 999px/);
    const storeHtml = fs.readFileSync(path.join(projectDir, 'public/index.html'), 'utf8');
    const adminHtml = fs.readFileSync(path.join(projectDir, 'public/admin.html'), 'utf8');
    for (const page of [storeHtml, adminHtml]) {
      assert.match(page, /data-theme="ecommerce-atelier"/);
      assert.match(page, /data-scheme="light"/);
      assert.match(page, /data-admin="sidebar-dark"/);
      assert.match(page, /href="\/assets\/theme.css"/);
    }
  });

  test('verification is repeatable against the built project', { timeout: 120000 }, async () => {
    const again = await verifyProject(projectDir);
    assert.equal(again.ok, true, again.tests.output);
    assert.equal(again.tests.summary.fail, 0);
  });

  test('a forced rebuild for a different business reseeds and backs up the database', { timeout: 120000 }, async () => {
    const configBefore = JSON.parse(fs.readFileSync(path.join(projectDir, 'app.config.json'), 'utf8'));
    assert.equal(configBefore.archetype, 'ecommerce');
    const dbBefore = fs.statSync(path.join(projectDir, 'data', 'store.db'));

    const forced = await buildProject({
      prompt: 'Build me a restaurant with table reservations',
      target: projectName,
      force: true,
      theme: 'restaurant-nocturne',
      adminEmail: 'owner@shop.test',
      adminPassword: 'integration-password-123',
    });
    assert.equal(forced.verified, true, forced.verification.tests.output);
    assert.equal(forced.plan.archetype, 'restaurant');
    assert.equal(forced.theme.id, 'restaurant-nocturne');
    assert.equal(forced.theme.scheme, 'dark');
    assert.equal(forced.plan.design.layout.admin, 'console');
    assert.equal(forced.plan.design.layout.promo, 'quote');
    assert.equal(forced.analysis.source, 'offline');
    assert.equal(forced.analysis.stackProfile, 'node-sqlite-zero-deps');
    assert.ok(forced.analysis.requirements.length >= 3);
    assert.ok(forced.databaseBackup, 'old database is backed up');
    assert.ok(fs.existsSync(path.join(workspace, forced.databaseBackup)) || fs.existsSync(forced.databaseBackup), 'backup file exists');
    assert.ok(fs.statSync(path.join(projectDir, 'data', 'store.db')).size > 0);

    const configAfter = JSON.parse(fs.readFileSync(path.join(projectDir, 'app.config.json'), 'utf8'));
    assert.equal(configAfter.archetype, 'restaurant');
    assert.equal(configAfter.orderKind, 'request');
    assert.equal(configAfter.analysis.source, 'offline');
    assert.equal(configAfter.stack.profile, 'node-sqlite-zero-deps');
    assert.equal(configAfter.themeId, 'restaurant-nocturne');
    assert.equal(configAfter.themeName, 'Nocturne Dining');
    assert.equal(configAfter.scheme, 'dark');
    assert.equal(configAfter.design.themeId, 'restaurant-nocturne');
    assert.equal(configAfter.theme.accent, '#d9a566');
    assert.ok(Array.isArray(configAfter.requirements) && configAfter.requirements.length >= 3);
    assert.deepEqual(configAfter.requirements, forced.analysis.requirements);

    const darkCss = fs.readFileSync(path.join(projectDir, 'public/assets/theme.css'), 'utf8');
    assert.match(darkCss, /--accent: #d9a566/);
    assert.match(darkCss, /--sidebar-bg: #0d0b09/);
    assert.match(darkCss, /--admin-bg: #110e0c/);
    assert.match(darkCss, /--promo-bg: #0b0907/);
    const darkStore = fs.readFileSync(path.join(projectDir, 'public/index.html'), 'utf8');
    const darkAdmin = fs.readFileSync(path.join(projectDir, 'public/admin.html'), 'utf8');
    for (const page of [darkStore, darkAdmin]) {
      assert.match(page, /data-theme="restaurant-nocturne"/);
      assert.match(page, /data-scheme="dark"/);
      assert.match(page, /data-hero="overlay"/);
      assert.match(page, /data-admin="console"/);
      assert.match(page, /data-promo="quote"/);
      assert.match(page, /href="\/assets\/theme.css"/);
    }

    const themedStatus = projectStatus(projectName);
    assert.equal(themedStatus.theme.id, 'restaurant-nocturne');
    assert.equal(themedStatus.theme.scheme, 'dark');
    assert.equal(themedStatus.theme.layout.admin, 'console');
    assert.equal(themedStatus.lastBuild.themeId, 'restaurant-nocturne');

    const report = fs.readFileSync(path.join(projectDir, 'BUILD_REPORT.md'), 'utf8');
    assert.match(report, /Previous database backed up/);
    assert.match(report, /Table reservation|restaurant/i);
    assert.match(report, /## Requirements analysis/);
    assert.match(report, /\| Theme \| Nocturne Dining \(restaurant-nocturne\)/);
    assert.match(report, /\| Theme system \| dark scheme; overlay hero; centered header; borderless cards; console admin \|/);
    assert.ok(dbBefore.size >= 0);
  });

  test('a refused overwrite leaves unrelated projects untouched', async () => {
    const unrelated = path.join(workspace, 'unrelated-app');
    fs.mkdirSync(unrelated, { recursive: true });
    fs.writeFileSync(path.join(unrelated, 'notes.txt'), 'do not touch');
    process.env.BUILDER_WORKSPACE = workspace;
    await assert.rejects(
      buildProject({ prompt: 'Build me a CRM', target: 'unrelated-app' }),
      /already exists|not a generated project/,
    );
    assert.equal(fs.readFileSync(path.join(unrelated, 'notes.txt'), 'utf8'), 'do not touch');
  });

  test('the generated app serves its storefront and API', { timeout: 60000 }, async () => {
    const mod = await import(pathToFileURL(path.join(projectDir, 'server.mjs')).href);
    app = await mod.startApp({
      port: 0,
      dbFile: path.join(workspace, 'http-test.db'),
      quiet: true,
      adminEmail: 'owner@shop.test',
      adminPassword: 'integration-password-123',
    });
    const base = app.url;

    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);

    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /assets\/store\.js/);
    assert.match(String(page.headers.get('content-security-policy')), /script-src 'self'/);

    // Builder planning metadata stays internal and is not served to browsers.
    const publicConfigRes = await fetch(`${base}/api/config`);
    assert.equal(publicConfigRes.status, 200);
    const publicConfig = await publicConfigRes.json();
    assert.equal(publicConfig.archetype, 'restaurant');
    assert.ok(Array.isArray(publicConfig.statuses));
    assert.equal('requirements' in publicConfig, false);
    assert.equal('analysis' in publicConfig, false);
    assert.equal('stack' in publicConfig, false);
    const publicScript = await (await fetch(`${base}/app-config.js`)).text();
    assert.match(publicScript, /window\.__APP_CONFIG__/);
    assert.equal(publicScript.includes('requirements'), false);

    const catalog = await fetch(`${base}/api/items?limit=3`);
    const data = await catalog.json();
    assert.equal(data.items.length, 3);
    assert.ok(data.items.every((i) => i.priceCents > 0 && i.image.startsWith('images/items/')));

    const placed = await fetch(`${base}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'E2E Buyer',
        email: 'buyer@e2e.test',
        address: '1 Test Road, Testville',
        items: [{ slug: data.items[0].slug, qty: 1 }],
      }),
    });
    assert.equal(placed.status, 201);
    const { order } = await placed.json();
    assert.ok(order.reference);
    assert.equal(order.totalCents, data.items[0].priceCents + order.shippingCents);

    const tracked = await fetch(`${base}/api/orders/lookup?reference=${encodeURIComponent(order.reference)}&email=buyer%40e2e.test`);
    assert.equal(tracked.status, 200);
    assert.equal((await tracked.json()).order.reference, order.reference);

    await app.close();
    app = null;
  });

  test('the MCP stdio server initialises, lists tools and plans a project', { timeout: 60000 }, async () => {
    const mcpEnv = { ...process.env, BUILDER_WORKSPACE: workspace, NO_COLOR: '1' };
    for (const key of Object.keys(mcpEnv)) {
      if (/^BUILDER_AI_/i.test(key)) delete mcpEnv[key];
    }
    mcpEnv.BUILDER_AI_PROVIDER = 'offline';
    mcp = spawn(process.execPath, [path.join(REPO_ROOT, 'mcp', 'server.mjs')], {
      cwd: REPO_ROOT,
      env: mcpEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const pending = new Map();
    const lines = readline.createInterface({ input: mcp.stdout });
    lines.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.id != null && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });
    let stderr = '';
    mcp.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });

    let nextId = 1;
    const request = (method, params) => new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out. stderr: ${stderr}`)), 20000);
      pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

    const init = await request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'builder-e2e', version: '1.0.0' },
    });
    assert.equal(init.result.serverInfo.name, 'universal-mcp-builder');
    assert.ok(init.result.instructions.includes('builder_build_project'));
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const tools = await request('tools/list', {});
    const names = tools.result.tools.map((t) => t.name);
    const originalTools = [
      'builder_plan_project', 'builder_build_project', 'builder_scaffold_project',
      'builder_generate_images', 'builder_setup_database', 'builder_verify_project',
      'builder_run_static_check', 'builder_run_tests', 'builder_fix_errors',
      'builder_list_files', 'builder_read_file', 'builder_write_file', 'builder_edit_file',
      'builder_install_dependencies', 'builder_run_command', 'builder_delete_path',
      'builder_check_approval', 'builder_start_preview', 'builder_stop_preview',
      'builder_project_status',
    ];
    for (const expected of originalTools) {
      assert.ok(names.includes(expected), `missing original MCP tool ${expected}`);
    }
    for (const expected of ['builder_analyze_project', 'builder_test_ai_provider']) {
      assert.ok(names.includes(expected), `missing Phase 2A MCP tool ${expected}`);
    }
    assert.equal(names.length, 22, 'MCP exposes the 20 original tools plus 2 Phase 2A tools');
    assert.equal(new Set(names).size, names.length);

    const toolSchemas = new Map(tools.result.tools.map((t) => [t.name, t.inputSchema]));
    assert.equal(toolSchemas.get('builder_plan_project').properties.analysis.type, 'object');
    assert.equal(toolSchemas.get('builder_build_project').properties.analysis.type, 'object');
    assert.equal(toolSchemas.get('builder_scaffold_project').properties.analysis.type, 'object');
    for (const name of ['builder_plan_project', 'builder_build_project', 'builder_scaffold_project']) {
      assert.equal(toolSchemas.get(name).properties.theme.type, 'string', `${name} must accept an optional theme`);
      assert.equal(toolSchemas.get(name).properties.theme.maxLength, 80);
    }
    assert.ok(!JSON.stringify(toolSchemas.get('builder_plan_project')).includes('apiKey'));

    const planned = await request('tools/call', {
      name: 'builder_plan_project',
      arguments: { prompt: 'Build me a restaurant with reservations' },
    });
    const plan = JSON.parse(planned.result.content[0].text);
    assert.equal(plan.ok, true);
    assert.equal(plan.archetype, 'restaurant');
    assert.equal(plan.stack.dependencies, 'none at runtime');
    assert.equal(plan.stack.profile, 'node-sqlite-zero-deps');
    assert.equal(plan.analysis.source, 'offline');
    assert.equal(plan.analysis.provider, 'offline');
    assert.ok(plan.requirements.length >= 3);
    assert.ok(plan.seedItems.length >= 6);
    assert.equal(plan.theme.id, 'restaurant-ember');
    assert.equal(plan.theme.scheme, 'light');

    const themed = JSON.parse((await request('tools/call', {
      name: 'builder_plan_project',
      arguments: { prompt: 'Build me a restaurant with reservations', theme: 'restaurant-nocturne' },
    })).result.content[0].text);
    assert.equal(themed.ok, true);
    assert.equal(themed.theme.id, 'restaurant-nocturne');
    assert.equal(themed.theme.scheme, 'dark');
    assert.equal(themed.theme.layout.hero, 'overlay');
    assert.equal(themed.theme.theme.accent, '#d9a566');

    const badTheme = await request('tools/call', {
      name: 'builder_plan_project',
      arguments: { prompt: 'Build me a restaurant', theme: 'ecommerce-gallery' },
    });
    assert.equal(badTheme.result.isError, true);
    assert.match(badTheme.result.content[0].text, /belongs to ecommerce/);

    // Phase 2A: requirements analysis over MCP, offline by default.
    const analyzed = await request('tools/call', {
      name: 'builder_analyze_project',
      arguments: { prompt: 'Build me a restaurant with reservations' },
    });
    const analysis = JSON.parse(analyzed.result.content[0].text);
    assert.equal(analysis.ok, true);
    assert.equal(analysis.mode, 'offline');
    assert.equal(analysis.provider.id, 'offline');
    assert.equal(analysis.provider.fallback, false);
    assert.equal(analysis.analysis.archetype, 'restaurant');
    assert.equal(analysis.analysis.stackProfile, 'node-sqlite-zero-deps');
    assert.ok(analysis.analysis.requirements.length >= 3);
    assert.ok(analysis.analysis.targetUsers.length >= 2);
    assert.ok(analysis.analysis.pages.length >= 6);
    assert.ok(analysis.analysis.modules.length >= 5);
    assert.ok(analysis.analysis.entities.length >= 6);
    assert.ok(analysis.analysis.features.length >= 5);
    assert.ok(analysis.analysis.designDirection.length > 0);
    assert.equal(analysis.analysis.technology.profile, 'node-sqlite-zero-deps');
    assert.equal(analysis.analysis.technology.database, 'SQLite (file-backed, WAL)');
    assert.equal(JSON.stringify(analysis).includes('apiKey'), false);

    const providerProbe = JSON.parse((await request('tools/call', {
      name: 'builder_test_ai_provider',
      arguments: {},
    })).result.content[0].text);
    assert.equal(providerProbe.ok, true);
    assert.equal(providerProbe.provider, 'offline');
    assert.equal(providerProbe.mode, 'offline');

    // A supplied analysis feeds planning (brand, currency, requirements and stack rationale).
    const analyzedPlan = JSON.parse((await request('tools/call', {
      name: 'builder_plan_project',
      arguments: {
        prompt: 'Build me a shop',
        analysis: {
          archetype: 'ecommerce',
          brandName: 'Harbor Supply',
          projectSlug: 'harbor-supply',
          currency: 'EUR',
          tagline: 'Practical goods for the coast.',
          description: 'A compact coastal general store.',
          audience: 'Coastal residents',
          summary: 'Everyday goods with simple checkout.',
          requirements: ['Sell curated goods', 'Track orders by reference', 'Manage stock in admin'],
          targetUsers: ['Coastal residents', 'Shop staff'],
          features: ['Curated coastal catalogue', 'Order tracking by reference'],
          designDirection: 'Salt-air coastal palette with editorial product cards.',
          stackProfile: 'node-sqlite-zero-deps',
          stackRationale: 'Keeps the generated app dependency-free and portable.',
          source: 'user',
          provider: 'user',
          model: 'hand-authored',
          apiKey: 'sk-analysis-secret-must-not-leak',
        },
      },
    })).result.content[0].text);
    assert.equal(analyzedPlan.ok, true);
    assert.equal(analyzedPlan.archetype, 'ecommerce');
    assert.equal(analyzedPlan.brand, 'Harbor Supply');
    assert.equal(analyzedPlan.projectSlug, 'harbor-supply');
    assert.equal(analyzedPlan.currency, 'EUR');
    assert.deepEqual(analyzedPlan.requirements, ['Sell curated goods', 'Track orders by reference', 'Manage stock in admin']);
    assert.equal(analyzedPlan.stack.profile, 'node-sqlite-zero-deps');
    assert.equal(analyzedPlan.stack.rationale, 'Keeps the generated app dependency-free and portable.');
    assert.equal(analyzedPlan.analysis.source, 'user');
    assert.deepEqual(analyzedPlan.analysis.targetUsers, ['Coastal residents', 'Shop staff']);
    assert.deepEqual(analyzedPlan.analysis.features, ['Curated coastal catalogue', 'Order tracking by reference']);
    assert.equal(analyzedPlan.analysis.designDirection, 'Salt-air coastal palette with editorial product cards.');
    assert.equal(analyzedPlan.analysis.technology.profile, 'node-sqlite-zero-deps');
    assert.ok(analyzedPlan.analysis.pages.some((p) => p.route === '#/cart'));
    assert.ok(analyzedPlan.analysis.modules.includes('checkout'));
    assert.ok(analyzedPlan.analysis.entities.includes('orders'));
    assert.equal(JSON.stringify(analyzedPlan).includes('sk-analysis-secret-must-not-leak'), false);

    // Unknown analysis fields (including credentials) are stripped at the MCP boundary.
    const stray = JSON.parse((await request('tools/call', {
      name: 'builder_plan_project',
      arguments: {
        prompt: 'Build me a school',
        analysis: { apiKey: 'sk-stray-must-not-leak', password: 'nope' },
      },
    })).result.content[0].text);
    assert.equal(stray.ok, true);
    assert.equal(stray.archetype, 'school');
    assert.equal(JSON.stringify(stray).includes('sk-stray-must-not-leak'), false);
    assert.equal(JSON.stringify(stray).includes('"nope"'), false);

    // Destructive command requests an approval instead of running.
    const blocked = await request('tools/call', {
      name: 'builder_run_command',
      arguments: { project: projectName, command: 'node --force migrate.js' },
    });
    const approval = JSON.parse(blocked.result.content[0].text);
    assert.equal(approval.approvalRequired, true);
    assert.match(approval.howToApprove, /npm run approve/);
    assert.equal((await request('tools/call', {
      name: 'builder_check_approval',
      arguments: { approvalId: approval.approvalId },
    }).then((r) => JSON.parse(r.result.content[0].text))).status, 'pending');

    mcp.kill();
    mcp = null;
  });
});
