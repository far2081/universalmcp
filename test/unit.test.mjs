import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* Isolate the builder state and sandbox inside a temp workspace *before*
   importing modules that capture WORKSPACE_ROOT at load time. */
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'umb-unit-'));
process.env.BUILDER_WORKSPACE = workspace;

const { detectArchetype, buildPlan, slugify } = await import('../src/plan.mjs');
const { resolveInside, tokenize, classifyCommand, SafetyError, requestApproval, decideApproval, consumeApproval, getApproval, listApprovals, safeEnv } = await import('../src/safety.mjs');
const { scaffoldProject } = await import('../src/scaffold.mjs');
const { analyzeProject, testAiProvider, readAiConfig } = await import('../src/ai.mjs');
const { normalizeAnalysisInput, DEFAULT_STACK_PROFILE_ID, DEFAULT_STACK_RATIONALE } = await import('../src/requirements.mjs');
const {
  THEME_LIST, THEMES_BY_ARCHETYPE, THEME_ARCHETYPE_ORDER, validateThemes, resolveTheme,
  themeCss, buildThemeCatalog,
} = await import('../src/themes.mjs');

test.after(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
});

test('detects every supported archetype from a natural request', () => {
  const cases = [
    ['Build me an online store with a cart and checkout', 'ecommerce'],
    ['I need a website for my primary school with admissions', 'school'],
    ['A hospital site with departments and appointment booking', 'hospital'],
    ['Restaurant website with menu and table reservations', 'restaurant'],
    ['A CRM to track leads and deals for my agency', 'crm'],
    ['ERP with invoices, inventory and accounting', 'erp'],
    ['Warehouse stock control and purchase orders', 'inventory'],
    ['A portfolio site for a photographer', 'generic'],
  ];
  for (const [prompt, expected] of cases) {
    const result = detectArchetype(prompt);
    assert.equal(result.id, expected, `${prompt} → ${result.id}`);
    assert.ok(result.confidence > 0);
    assert.ok(Array.isArray(result.hits));
  }
});

test('an explicit archetype overrides detection', () => {
  const plan = buildPlan('Build me an online store', { archetype: 'restaurant' });
  assert.equal(plan.archetype, 'restaurant');
  assert.equal(plan.config.orderKind, 'request');
});

test('a plan contains a complete, consistent app specification', () => {
  const plan = buildPlan('Build me an online store');
  assert.equal(plan.archetype, 'ecommerce');
  assert.equal(plan.config.orderKind, 'cart');
  assert.ok(plan.config.name.length > 2);
  assert.ok(plan.config.categories.length >= 3);
  assert.ok(plan.seed.items.length >= 6);
  assert.ok(plan.config.features.length >= 3);
  assert.ok(plan.config.statuses.length >= 3);
  assert.ok(plan.pages.some((p) => p.route === '/admin'));
  assert.ok(plan.modules.includes('checkout'));
  assert.equal(plan.stack.dependencies, 'none at runtime');
  assert.equal(plan.config.design.reference, 'WoodMart');
  assert.ok(plan.limits.length > 0);
  for (const item of plan.seed.items) {
    assert.ok(item.name && item.category && item.price >= 0);
    assert.ok(plan.config.categories.some((c) => c.slug === item.category), `${item.name} has a known category`);
    assert.ok(item.motif, `${item.name} has an artwork motif`);
  }
});

test('slugify produces safe, lowercase identifiers', () => {
  assert.equal(slugify('Harbor & Pine'), 'harbor-pine');
  assert.equal(slugify('Café Über — 2026!'), 'cafe-uber-2026');
  assert.equal(slugify('???'), '');
});

test('path sandbox refuses traversal and absolute escapes', () => {
  assert.equal(resolveInside(workspace, 'app/public'), path.join(workspace, 'app', 'public'));
  assert.throws(() => resolveInside(workspace, '../other'), /escapes/);
  assert.throws(() => resolveInside(workspace, 'C:\\Windows\\System32'), /escapes/);
  assert.throws(() => resolveInside(workspace, '/etc/passwd'), /escapes/);
});

test('command tokenizer never allows shell composition', () => {
  assert.deepEqual(tokenize('node --test tests/api.test.mjs'), ['node', '--test', 'tests/api.test.mjs']);
  assert.deepEqual(tokenize('node -e "console.log(1)"'), ['node', '-e', 'console.log(1)']);
  for (const bad of ['node a.js && node b.js', 'node a.js | more', 'node a.js; rm -rf .', 'node a.js > out.txt', 'node `whoami`']) {
    assert.throws(() => tokenize(bad), /Shell operator/, bad);
  }
  assert.throws(() => tokenize('node "unterminated'), /Unclosed quote/);
  assert.throws(() => tokenize('   '), /Empty command/);
});

test('command policy blocks unsafe executables and destructive git/npm', () => {
  const cwd = workspace;
  assert.equal(classifyCommand(['curl', 'http://example.com'], cwd).level, 'blocked');
  assert.equal(classifyCommand(['powershell', '-Command', 'x'], cwd).level, 'blocked');
  assert.equal(classifyCommand(['npm', 'install', 'left-pad'], cwd).level, 'blocked');
  assert.equal(classifyCommand(['npm', 'publish'], cwd).level, 'blocked');
  assert.equal(classifyCommand(['git', 'push', 'origin', 'main'], cwd).level, 'blocked');
  assert.equal(classifyCommand(['git', 'reset', '--hard'], cwd).level, 'approval');
  assert.equal(classifyCommand(['node', 'scripts/check.mjs'], cwd).level, 'safe');
  assert.equal(classifyCommand(['node', '--test', 'tests/api.test.mjs'], cwd).level, 'safe');
});

test('approvals are fingerprinted, single-use and expire', () => {
  const payload = { project: 'demo', command: 'node cleanup.js' };
  const rec = requestApproval({ action: 'run_command', payload, reason: 'test', cwd: workspace });
  assert.equal(rec.status, 'pending');
  assert.match(rec.id, /^ap_[a-f0-9]{10}$/);
  assert.equal(getApproval(rec.id).id, rec.id);
  assert.ok(listApprovals().some((a) => a.id === rec.id));
  assert.throws(() => consumeApproval(rec.id, 'run_command', payload), /not approved/);
  decideApproval(rec.id, 'approved');
  assert.throws(() => consumeApproval(rec.id, 'run_command', { ...payload, command: 'other' }), /does not match/);
  assert.equal(consumeApproval(rec.id, 'run_command', payload), true);
  assert.throws(() => consumeApproval(rec.id, 'run_command', payload), /already used/);
});

test('scaffolding writes a complete project and replaces placeholders', () => {
  const plan = buildPlan('Build me a neighborhood restaurant');
  const target = path.join(workspace, 'bistro');
  const result = scaffoldProject(plan, target);

  assert.ok(result.files > 20);
  const required = [
    'server.mjs', 'app.config.json', 'data/catalog.json', 'package.json',
    'README.md', '.gitignore', 'robots.txt', 'public/index.html', 'public/admin.html',
    'public/assets/store.js', 'public/assets/admin.js', 'public/assets/styles.css',
    'public/assets/ui.js', 'lib/db.mjs', 'lib/auth.mjs', 'lib/art.mjs',
    'tests/api.test.mjs', 'scripts/images.mjs', 'scripts/init-db.mjs', 'scripts/check.mjs',
  ];
  for (const file of required) assert.ok(fs.existsSync(path.join(target, file)), `missing ${file}`);

  const html = fs.readFileSync(path.join(target, 'public/index.html'), 'utf8');
  assert.ok(!html.includes('__APP_NAME__'));
  assert.ok(html.includes(plan.config.name));

  const pkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.deepEqual(pkg.dependencies, {});

  const catalog = JSON.parse(fs.readFileSync(path.join(target, 'data/catalog.json'), 'utf8'));
  assert.equal(catalog.items.length, plan.seed.items.length);
  assert.ok(catalog.items.every((i) => i.slug && i.image.startsWith('images/items/')));

  const config = JSON.parse(fs.readFileSync(path.join(target, 'app.config.json'), 'utf8'));
  assert.equal(config.orderKind, 'request');

  assert.throws(() => scaffoldProject(plan, target), /not empty/);
  assert.throws(() => scaffoldProject(buildPlan('CRM'), target), /not empty/);
});

test('scaffolding refuses to take over a directory with unrelated files', () => {
  const target = path.join(workspace, 'not-empty');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'important.txt'), 'user content');
  assert.throws(() => scaffoldProject(buildPlan('Build me a shop'), target), /not empty/);
  assert.equal(fs.readFileSync(path.join(target, 'important.txt'), 'utf8'), 'user content');
});

test('SafetyError carries a stable code', () => {
  const err = new SafetyError('nope', 'CUSTOM');
  assert.equal(err.name, 'SafetyError');
  assert.equal(err.code, 'CUSTOM');
});

/* ------------------------------------------------------------------ */
/* Phase 2A — requirements analysis, AI providers and stack selection  */
/* ------------------------------------------------------------------ */

function providerAnalysisJson(overrides = {}) {
  return {
    archetype: 'restaurant',
    brandName: 'Cedar Table',
    projectSlug: 'cedar-table',
    currency: 'CAD',
    tagline: 'Seasonal plates for the neighbourhood.',
    description: 'A neighbourhood restaurant with an editable menu and table requests.',
    audience: 'Local diners and restaurant staff',
    targetUsers: ['Local diners', 'Restaurant staff'],
    summary: 'Menu, table requests and simple restaurant admin.',
    requirements: [
      'Publish a seasonal menu with prices and original artwork',
      'Accept table requests with server-side validation and a reference',
      'Manage menu items and request statuses in the admin console',
      'Keep restaurant settings editable by the operator',
    ],
    pages: [
      { name: 'Home', route: '/' },
      { name: 'Menu', route: '#/shop' },
      { name: 'Admin console', route: '/admin' },
    ],
    modules: ['catalog', 'requests', 'admin'],
    entities: ['items', 'orders', 'settings'],
    features: ['Editable seasonal menu', 'Table request tracking with references'],
    designDirection: 'Warm, editorial layout with large menu typography.',
    stackProfile: DEFAULT_STACK_PROFILE_ID,
    stackRationale: 'Zero-dependency Node.js and SQLite keep the app small and easy to run locally.',
    ...overrides,
  };
}

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

test('requirements analysis is sanitized and applied to the real plan', () => {
  const raw = {
    archetype: 'ecommerce',
    brandName: '  Atlas & <b>Co</b>  ',
    projectSlug: '../Unsafe Slug!!',
    currency: 'eur',
    tagline: '<script>alert(1)</script> A calm shop.',
    description: 'Books "and" prints',
    audience: 'Readers',
    targetUsers: ['  Book lovers ', 'Gift shoppers', 'Book lovers', '', 42],
    summary: 'Shop summary',
    requirements: ['  Sell books  ', 'Sell books', '', null, 'Track orders', ...Array.from({ length: 12 }, (_, i) => `Extra requirement ${i}`)],
    pages: [{ name: 'Home', route: '/' }, 'Catalog', { name: '', route: '  ' }],
    modules: ['catalog', 'checkout', 'not-a-module', 'catalog'],
    entities: ['items', 'orders', 'items'],
    features: ['Browse curated shelves', 'Fast checkout', 'Browse curated shelves'],
    stackProfile: 'nextjs-postgres',
    stackRationale: 'Prefer the built-in zero-dependency stack.',
    designBrief: 'Paper and ink',
    designDirection: 'Paper and ink editorial layout',
    source: 'openai-compatible',
    provider: 'openai-compatible',
    model: 'mock-model',
    apiKey: 'sk-must-not-survive',
    password: 'must-not-survive',
  };

  assert.equal(normalizeAnalysisInput(null), null);
  assert.equal(normalizeAnalysisInput({ apiKey: 'sk-only-a-credential' }), null, 'credential-only payloads are rejected');

  const normalized = normalizeAnalysisInput(raw);
  assert.equal(normalized.stackProfile, DEFAULT_STACK_PROFILE_ID);
  assert.equal(normalized.currency, 'EUR');
  assert.equal(normalized.projectSlug, 'unsafe-slug');
  assert.equal(normalized.requirements.length, 10);
  assert.equal(normalized.requirements[0], 'Sell books');
  assert.ok(normalized.requirements.every((r) => typeof r === 'string' && r.trim().length > 0));
  assert.ok(!/[<>"]/.test(normalized.brandName));
  assert.ok(!/[<>"]/.test(normalized.tagline));
  assert.deepEqual(normalized.targetUsers, ['Book lovers', 'Gift shoppers']);
  assert.deepEqual(normalized.pages, [{ name: 'Home', route: '/' }, { name: 'Catalog', route: '' }]);
  assert.deepEqual(normalized.modules, ['catalog', 'checkout']);
  assert.deepEqual(normalized.entities, ['items', 'orders']);
  assert.deepEqual(normalized.features, ['Browse curated shelves', 'Fast checkout']);
  assert.equal(normalized.designDirection, 'Paper and ink editorial layout');
  assert.equal(normalized.designBrief, 'Paper and ink');
  assert.equal(normalized.technology.profile, DEFAULT_STACK_PROFILE_ID);
  assert.equal(normalized.technology.runtime, 'Node.js 22.5+ (built-in node:http and node:sqlite)');
  assert.equal(normalized.technology.rationale, normalized.stackRationale);
  assert.ok(!JSON.stringify(normalized).includes('sk-must-not-survive'));
  assert.ok(!('apiKey' in normalized));
  assert.ok(!('password' in normalized));

  const baseline = buildPlan('Build me an online store');
  const plan = buildPlan('Build me an online store', { analysis: raw });
  assert.equal(plan.archetype, 'ecommerce');
  assert.equal(plan.brand, normalized.brandName);
  assert.equal(plan.projectSlug, normalized.projectSlug);
  assert.equal(plan.currency, 'EUR');
  assert.deepEqual(plan.requirements, normalized.requirements);
  assert.deepEqual(plan.config.requirements, plan.requirements);
  assert.equal(plan.config.stack.profile, DEFAULT_STACK_PROFILE_ID);
  assert.equal(plan.stack.profile, DEFAULT_STACK_PROFILE_ID);
  assert.equal(plan.stack.rationale, normalized.stackRationale);
  assert.equal(plan.analysis.source, 'openai-compatible');
  assert.equal(plan.analysis.provider, 'openai-compatible');
  assert.equal(plan.analysis.model, 'mock-model');
  assert.equal(plan.config.analysis.source, 'openai-compatible');
  assert.equal(plan.config.analysis.model, 'mock-model');
  assert.deepEqual(plan.analysis.targetUsers, normalized.targetUsers);
  assert.deepEqual(plan.analysis.features, normalized.features);
  assert.equal(plan.analysis.designDirection, 'Paper and ink editorial layout');
  assert.equal(plan.analysis.technology.profile, DEFAULT_STACK_PROFILE_ID);
  // Pages, modules and entities reflect the generated app shape, not free-form input.
  assert.deepEqual(plan.analysis.pages, plan.pages);
  assert.deepEqual(plan.analysis.modules, plan.modules);
  assert.deepEqual(plan.analysis.entities, plan.entities);
  assert.deepEqual(plan.config.analysis.pages, plan.pages);
  assert.deepEqual(plan.config.analysis.modules, plan.modules);
  assert.equal(plan.config.analysis.designDirection, 'Paper and ink editorial layout');
  assert.equal(plan.config.analysis.technology.profile, DEFAULT_STACK_PROFILE_ID);
  assert.deepEqual(plan.config.theme, baseline.config.theme, 'AI analysis does not override the fixed archetype theme');
  for (const field of [plan.brand, plan.config.tagline, plan.config.description]) {
    assert.ok(!/[<>"]/.test(field), 'HTML-sensitive characters are removed from generated branding text');
  }
  assert.ok(!JSON.stringify(plan).includes('sk-must-not-survive'));

  // Explicit options keep precedence over analysis fields.
  const explicit = buildPlan('Build me an online store', {
    archetype: 'crm', name: 'Explicit Brand', slug: 'explicit-slug', currency: 'JPY', analysis: raw,
  });
  assert.equal(explicit.archetype, 'crm');
  assert.equal(explicit.brand, 'Explicit Brand');
  assert.equal(explicit.projectSlug, 'explicit-slug');
  assert.equal(explicit.currency, 'JPY');
  assert.equal(explicit.analysis.currency, 'JPY');
  assert.equal(explicit.analysis.brandName, 'Explicit Brand');

  // A plain deterministic plan still carries requirements and stack-selection metadata.
  assert.equal(baseline.analysis.source, 'offline');
  assert.equal(baseline.analysis.provider, 'offline');
  assert.ok(baseline.requirements.length >= 3);
  assert.equal(baseline.stack.profile, DEFAULT_STACK_PROFILE_ID);
  assert.equal(baseline.stack.rationale, DEFAULT_STACK_RATIONALE);
  assert.equal(baseline.config.analysis.source, 'offline');
  assert.ok(baseline.analysis.targetUsers.length >= 2);
  assert.deepEqual(baseline.analysis.pages, baseline.pages);
  assert.deepEqual(baseline.analysis.modules, baseline.modules);
  assert.deepEqual(baseline.analysis.entities, baseline.entities);
  assert.ok(baseline.analysis.features.length >= 3);
  assert.ok(baseline.analysis.designDirection.length > 0);
  assert.equal(baseline.analysis.technology.profile, DEFAULT_STACK_PROFILE_ID);
  assert.equal(baseline.analysis.technology.rationale, DEFAULT_STACK_RATIONALE);
});

test('offline analysis is deterministic, supports forced archetypes and makes no network calls', async () => {
  const env = { BUILDER_AI_PROVIDER: 'offline' };
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls++;
    throw new Error('network should not be used in offline mode');
  };

  const result = await analyzeProject({ prompt: 'Build me an online store', env, fetchImpl });
  assert.equal(fetchCalls, 0);
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'offline');
  assert.equal(result.provider.id, 'offline');
  assert.equal(result.provider.fallback, false);
  assert.equal(result.analysis.archetype, 'ecommerce');
  assert.equal(result.analysis.source, 'offline');
  assert.equal(result.analysis.provider, 'offline');
  assert.equal(result.analysis.model, 'deterministic');
  assert.equal(result.analysis.stackProfile, DEFAULT_STACK_PROFILE_ID);
  assert.ok(result.analysis.requirements.length >= 4);
  assert.ok(result.analysis.audience.length > 0);
  assert.ok(result.analysis.stackRationale.length > 0);
  assert.deepEqual(result.analysis.targetUsers, ['Online shoppers', 'Store operators', 'Customer support staff']);
  assert.ok(result.analysis.pages.some((p) => p.route === '/' && p.name === 'Home'));
  assert.ok(result.analysis.pages.some((p) => p.route === '#/cart'));
  assert.ok(result.analysis.pages.some((p) => p.route === '/admin'));
  assert.ok(result.analysis.modules.includes('catalog') && result.analysis.modules.includes('checkout'));
  assert.deepEqual(result.analysis.entities, ['users', 'sessions', 'categories', 'items', 'orders', 'order_items', 'subscribers', 'settings']);
  assert.ok(result.analysis.features.length >= 5);
  assert.ok(result.analysis.designDirection.length > 0);
  assert.equal(result.analysis.technology.profile, DEFAULT_STACK_PROFILE_ID);
  assert.equal(result.analysis.technology.runtime, 'Node.js 22.5+ (built-in node:http and node:sqlite)');
  assert.equal(result.analysis.technology.database, 'SQLite (file-backed, WAL)');
  assert.equal(result.analysis.technology.dependencies, 'none at runtime');
  assert.equal(result.analysis.technology.rationale, result.analysis.stackRationale);
  assert.equal(result.generation.name, result.analysis.brandName);
  assert.equal(result.generation.slug, result.analysis.projectSlug);
  assert.equal(result.generation.currency, result.analysis.currency);

  const again = await analyzeProject({ prompt: 'Build me an online store', env, fetchImpl });
  assert.deepEqual(again.analysis, result.analysis);
  assert.equal(fetchCalls, 0);

  const forced = await analyzeProject({ prompt: 'Build me an online store', archetype: 'school', env, fetchImpl });
  assert.equal(forced.analysis.archetype, 'school');
  assert.equal(forced.generation.archetype, 'school');
  assert.equal(fetchCalls, 0);

  const probe = await testAiProvider({ env, fetchImpl });
  assert.equal(probe.ok, true);
  assert.equal(probe.provider, 'offline');
  assert.equal(probe.mode, 'offline');
  assert.equal(fetchCalls, 0);

  await assert.rejects(analyzeProject({ prompt: '', env, fetchImpl }), /prompt is required/i);
});

test('Ollama analysis validates fenced JSON and feeds brand, currency and requirements into generation', async () => {
  const calls = [];
  const payload = providerAnalysisJson();
  const env = { BUILDER_AI_PROVIDER: 'ollama', BUILDER_AI_MODEL: 'llama3.2-test' };

  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return jsonResponse({ message: { content: `\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`` } });
  };

  const result = await analyzeProject({ prompt: 'Build me a restaurant', env, fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.headers.Authorization, undefined);
  assert.equal(calls[0].body.model, 'llama3.2-test');
  assert.equal(calls[0].body.stream, false);
  assert.equal(calls[0].body.format, 'json');

  assert.equal(result.ok, true);
  assert.equal(result.mode, 'ollama');
  assert.equal(result.provider.id, 'ollama');
  assert.equal(result.provider.model, 'llama3.2-test');
  assert.equal(result.provider.fallback, false);
  assert.equal(result.analysis.archetype, 'restaurant');
  assert.equal(result.analysis.source, 'ollama');
  assert.equal(result.analysis.provider, 'ollama');
  assert.equal(result.analysis.currency, 'CAD');
  assert.equal(result.analysis.brandName, 'Cedar Table');
  assert.deepEqual(result.analysis.requirements, payload.requirements);
  assert.deepEqual(result.analysis.targetUsers, payload.targetUsers);
  assert.deepEqual(result.analysis.features, payload.features);
  assert.equal(result.analysis.designDirection, payload.designDirection);
  assert.equal(result.analysis.technology.profile, DEFAULT_STACK_PROFILE_ID);
  assert.equal(result.analysis.technology.runtime, 'Node.js 22.5+ (built-in node:http and node:sqlite)');
  assert.equal(result.analysis.technology.rationale, payload.stackRationale);
  assert.equal(result.generation.name, 'Cedar Table');
  assert.equal(result.generation.slug, 'cedar-table');
  assert.equal(result.generation.currency, 'CAD');

  const plan = buildPlan('Build me a restaurant', { analysis: result.analysis });
  assert.equal(plan.archetype, 'restaurant');
  assert.equal(plan.config.name, 'Cedar Table');
  assert.equal(plan.config.currency, 'CAD');
  assert.deepEqual(plan.requirements, payload.requirements);
  assert.equal(plan.config.requirements[0], 'Publish a seasonal menu with prices and original artwork');
  assert.equal(plan.config.stack.rationale, payload.stackRationale);
  // Provider text drives narrative fields; generated shape drives pages/modules/entities.
  assert.deepEqual(plan.analysis.targetUsers, payload.targetUsers);
  assert.deepEqual(plan.analysis.features, payload.features);
  assert.equal(plan.analysis.designDirection, payload.designDirection);
  assert.deepEqual(plan.analysis.pages, plan.pages);
  assert.deepEqual(plan.analysis.modules, plan.modules);
  assert.deepEqual(plan.analysis.entities, plan.entities);
  assert.ok(plan.analysis.modules.includes('requests') && plan.analysis.modules.includes('newsletter'));
  assert.ok(!plan.analysis.pages.some((p) => p.route === '#/cart'));
  assert.equal(plan.config.analysis.designDirection, payload.designDirection);
  assert.equal(plan.config.analysis.technology.runtime, 'Node.js 22.5+ (built-in node:http and node:sqlite)');
  assert.equal(plan.analysis.source, 'ollama');
  assert.equal(plan.analysis.model, 'llama3.2-test');
  assert.ok(plan.config.categories.every((c) => c.name && c.slug));
  assert.ok(plan.seed.items.length >= 6);

  const probeCalls = [];
  const probe = await testAiProvider({
    env,
    fetchImpl: async (url) => {
      probeCalls.push(url);
      return jsonResponse({ message: { content: '{"ready":true}' } });
    },
  });
  assert.equal(probe.ok, true);
  assert.equal(probe.provider, 'ollama');
  assert.equal(probe.model, 'llama3.2-test');
  assert.match(probeCalls[0], /\/api\/chat$/);
});

test('provider-selected archetype canonicalises pages, modules and entities for the generated app', async () => {
  const payload = providerAnalysisJson({
    archetype: 'school',
    brandName: 'Northbridge Academy',
    projectSlug: 'northbridge-academy',
    currency: 'USD',
    modules: ['catalog', 'requests', 'admin'],
    pages: [{ name: 'Custom page', route: '/custom' }],
    entities: ['students'],
    features: ['Publish programmes', 'Collect admission requests'],
    designDirection: 'Calm blue academic layout',
  });
  const env = { BUILDER_AI_PROVIDER: 'ollama', BUILDER_AI_MODEL: 'school-model' };
  const result = await analyzeProject({
    prompt: 'Build me an online store',
    env,
    fetchImpl: async () => jsonResponse({ message: { content: JSON.stringify(payload) } }),
  });
  assert.equal(result.mode, 'ollama');
  assert.equal(result.provider.fallback, false);
  assert.equal(result.analysis.archetype, 'school');
  assert.equal(result.analysis.brandName, 'Northbridge Academy');
  assert.ok(result.analysis.modules.includes('requests'));
  assert.ok(!result.analysis.modules.includes('cart'));
  assert.ok(!result.analysis.pages.some((p) => p.route === '#/cart'));
  assert.ok(result.analysis.pages.some((p) => p.route === '/admin'));
  assert.ok(!result.analysis.pages.some((p) => p.route === '/custom'));
  assert.ok(result.analysis.entities.includes('orders'));
  assert.ok(!result.analysis.entities.includes('students'));
  assert.deepEqual(result.analysis.features, payload.features);
  assert.equal(result.analysis.designDirection, 'Calm blue academic layout');

  const plan = buildPlan('Build me an online store', { analysis: result.analysis });
  assert.equal(plan.archetype, 'school');
  assert.equal(plan.brand, 'Northbridge Academy');
  assert.deepEqual(plan.analysis.modules, plan.modules);
  assert.deepEqual(plan.analysis.pages, plan.pages);
  assert.deepEqual(plan.analysis.entities, plan.entities);
  assert.deepEqual(plan.analysis.features, payload.features);
  assert.equal(plan.analysis.technology.profile, DEFAULT_STACK_PROFILE_ID);
});

test('OpenAI-compatible provider uses the configured endpoint, optional Bearer key and redacts echoed secrets', async () => {
  const secret = `sk-unit-secret-${'a'.repeat(24)}`;
  const calls = [];
  const env = {
    BUILDER_AI_PROVIDER: 'openai-compatible',
    BUILDER_AI_BASE_URL: 'https://llm.example.test/v1/',
    BUILDER_AI_MODEL: 'unit-model',
    BUILDER_AI_API_KEY: secret,
    BUILDER_AI_TIMEOUT_MS: '5000',
  };

  const config = readAiConfig(env);
  assert.equal(config.provider, 'openai-compatible');
  assert.equal(config.baseUrl, 'https://llm.example.test/v1');
  assert.equal(config.model, 'unit-model');
  assert.equal(config.apiKey, secret);
  assert.equal(config.timeoutMs, 5000);
  assert.equal(config.error, null);

  const payload = providerAnalysisJson({
    brandName: 'Cedar & Sage',
    tagline: `Warm plates ${secret} nightly.`,
    description: 'A <b>bold</b> "seasonal" restaurant.',
  });
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return jsonResponse({ choices: [{ message: { content: JSON.stringify(payload) } }] });
  };

  const result = await analyzeProject({ prompt: 'Build me a restaurant', env, fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://llm.example.test/v1/chat/completions');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${secret}`);
  assert.equal(calls[0].body.model, 'unit-model');
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'openai-compatible');
  assert.equal(result.provider.id, 'openai-compatible');
  assert.equal(result.provider.model, 'unit-model');
  assert.equal(result.provider.fallback, false);
  assert.equal(result.analysis.source, 'openai-compatible');
  assert.equal(result.analysis.brandName, 'Cedar & Sage');
  assert.ok(!/[<>"]/.test(result.analysis.tagline));
  assert.ok(!/[<>"]/.test(result.analysis.description));
  assert.ok(result.analysis.tagline.includes('[redacted]'));
  const blob = JSON.stringify(result);
  assert.ok(!blob.includes(secret), 'API key never appears in the analysis result');

  // A local OpenAI-compatible endpoint does not require a key and gets no Authorization header.
  let keylessAuth = 'unset';
  const keyless = await analyzeProject({
    prompt: 'Build me a restaurant',
    env: { BUILDER_AI_PROVIDER: 'openai-compatible', BUILDER_AI_BASE_URL: 'http://127.0.0.1:8080/v1', BUILDER_AI_MODEL: 'local-model' },
    fetchImpl: async (url, init) => {
      keylessAuth = init.headers.Authorization;
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(providerAnalysisJson()) } }] });
    },
  });
  assert.equal(keyless.ok, true);
  assert.equal(keyless.mode, 'openai-compatible');
  assert.equal(keylessAuth, undefined);

  let probeAuth = null;
  const probe = await testAiProvider({
    env,
    fetchImpl: async (url, init) => {
      probeAuth = init.headers.Authorization;
      return jsonResponse({ choices: [{ message: { content: '{"ready":true}' } }] });
    },
  });
  assert.equal(probe.ok, true);
  assert.equal(probe.provider, 'openai-compatible');
  assert.equal(probe.model, 'unit-model');
  assert.equal(probeAuth, `Bearer ${secret}`);
  assert.ok(!JSON.stringify(probe).includes(secret));
});

test('AI provider failures, invalid configs and malformed replies fall back to offline analysis without leaking secrets', async () => {
  const secret = `sk-fallback-secret-${'b'.repeat(20)}`;
  const env = {
    BUILDER_AI_PROVIDER: 'openai-compatible',
    BUILDER_AI_BASE_URL: 'https://llm.example.test/v1',
    BUILDER_AI_MODEL: 'unit-model',
    BUILDER_AI_API_KEY: secret,
  };

  // HTTP error: never include the response body or key.
  const http = await analyzeProject({
    prompt: 'Build me an online store',
    env,
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({ error: secret }) }),
  });
  assert.equal(http.ok, true);
  assert.equal(http.mode, 'offline');
  assert.equal(http.provider.id, 'offline');
  assert.equal(http.provider.fallback, true);
  assert.match(http.provider.fallbackReason, /HTTP 500/);
  assert.match(http.notice, /offline analysis/i);
  assert.equal(http.analysis.source, 'offline');
  assert.equal(http.analysis.stackProfile, DEFAULT_STACK_PROFILE_ID);
  assert.ok(!JSON.stringify(http).includes(secret));

  const httpProbe = await testAiProvider({
    env,
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: secret }) }),
  });
  assert.equal(httpProbe.ok, false);
  assert.match(httpProbe.error, /HTTP 401/);
  assert.ok(!JSON.stringify(httpProbe).includes(secret));

  // A network error message could embed the key; the reported reason must be generic.
  const network = await analyzeProject({
    prompt: 'Build me an online store',
    env,
    fetchImpl: async () => { throw new Error(`connect failed with ${secret}`); },
  });
  assert.equal(network.provider.fallback, true);
  assert.equal(network.provider.fallbackReason, 'Could not reach the AI provider. Check that it is running and the base URL is correct.');
  assert.ok(!JSON.stringify(network).includes(secret));

  // Invalid JSON, wrong stack profile, empty requirements, unknown archetype or blank brand all fall back.
  for (const badContent of [
    'not json at all',
    JSON.stringify(providerAnalysisJson({ stackProfile: 'nextjs-postgres' })),
    JSON.stringify(providerAnalysisJson({ requirements: [] })),
    JSON.stringify(providerAnalysisJson({ archetype: 'spaceship' })),
    JSON.stringify(providerAnalysisJson({ brandName: '' })),
    JSON.stringify(providerAnalysisJson({ currency: 'NOT-A-CURRENCY' })),
    JSON.stringify(providerAnalysisJson({ targetUsers: [] })),
    JSON.stringify(providerAnalysisJson({ targetUsers: 'diners' })),
    JSON.stringify(providerAnalysisJson({ pages: [] })),
    JSON.stringify(providerAnalysisJson({ pages: 'Home' })),
    JSON.stringify(providerAnalysisJson({ modules: [] })),
    JSON.stringify(providerAnalysisJson({ modules: ['catalog', 'not-a-module'] })),
    JSON.stringify(providerAnalysisJson({ modules: ['cart'] })),
    JSON.stringify(providerAnalysisJson({ entities: [] })),
    JSON.stringify(providerAnalysisJson({ entities: [42] })),
    JSON.stringify(providerAnalysisJson({ features: [] })),
    JSON.stringify(providerAnalysisJson({ features: [''] })),
    JSON.stringify(providerAnalysisJson({ designDirection: 42 })),
    JSON.stringify(providerAnalysisJson({ stackRationale: { text: 'bad' } })),
  ]) {
    const bad = await analyzeProject({
      prompt: 'Build me a restaurant',
      env,
      fetchImpl: async () => jsonResponse({ choices: [{ message: { content: badContent } }] }),
    });
    assert.equal(bad.ok, true, 'provider failures resolve with a usable offline fallback');
    assert.equal(bad.mode, 'offline');
    assert.equal(bad.provider.fallback, true);
    assert.equal(bad.analysis.source, 'offline');
    assert.equal(bad.analysis.archetype, 'restaurant');
    assert.ok(bad.analysis.requirements.length >= 3);
    assert.equal(bad.analysis.stackProfile, DEFAULT_STACK_PROFILE_ID);
    assert.ok(!JSON.stringify(bad).includes(secret));
  }

  // Invalid provider settings and unknown providers fail safe without fetching.
  let fetchAttempted = false;
  const noFetch = async () => { fetchAttempted = true; throw new Error('should not fetch'); };

  const badConfig = {
    BUILDER_AI_PROVIDER: 'openai-compatible',
    BUILDER_AI_BASE_URL: 'ftp://llm.example.test',
    BUILDER_AI_MODEL: 'x',
    BUILDER_AI_API_KEY: secret,
  };
  const badConfigResult = await analyzeProject({ prompt: 'Build me an online store', env: badConfig, fetchImpl: noFetch });
  assert.equal(badConfigResult.mode, 'offline');
  assert.equal(badConfigResult.provider.fallback, true);
  assert.match(badConfigResult.notice, /Base URL must use http/);
  assert.ok(!JSON.stringify(badConfigResult).includes(secret));
  const badProbe = await testAiProvider({ env: badConfig, fetchImpl: noFetch });
  assert.equal(badProbe.ok, false);
  assert.match(badProbe.error, /Base URL must use http/);
  assert.ok(!JSON.stringify(badProbe).includes(secret));

  const unknown = await analyzeProject({
    prompt: 'Build me an online store',
    env: { BUILDER_AI_PROVIDER: 'mystery', BUILDER_AI_API_KEY: secret, BUILDER_AI_MODEL: 'x' },
    fetchImpl: noFetch,
  });
  assert.equal(unknown.mode, 'offline');
  assert.equal(unknown.provider.fallback, true);
  assert.match(unknown.notice, /Unknown AI provider/);
  assert.ok(!JSON.stringify(unknown).includes(secret));
  assert.equal(fetchAttempted, false);
});

test('safeEnv strips AI provider credentials and configuration from child processes', () => {
  const keys = ['BUILDER_AI_PROVIDER', 'BUILDER_AI_BASE_URL', 'BUILDER_AI_MODEL', 'BUILDER_AI_API_KEY', 'BUILDER_AI_TIMEOUT_MS'];
  const previous = {};
  for (const key of keys) previous[key] = process.env[key];
  try {
    process.env.BUILDER_AI_PROVIDER = 'openai-compatible';
    process.env.BUILDER_AI_BASE_URL = 'https://llm.example.test/v1';
    process.env.BUILDER_AI_MODEL = 'unit-model';
    process.env.BUILDER_AI_API_KEY = 'sk-env-secret-that-must-not-pass';
    process.env.BUILDER_AI_TIMEOUT_MS = '5000';
    const env = safeEnv({ ADMIN_EMAIL: 'owner@example.test' });
    for (const key of keys) assert.equal(env[key], undefined, `${key} must not be forwarded to child processes`);
    assert.equal(env.ADMIN_EMAIL, 'owner@example.test');
    assert.ok(!JSON.stringify(env).includes('sk-env-secret-that-must-not-pass'));
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

/* ------------------------------------------------------------------ */
/* Phase 2B - professional theme library and live previews            */
/* ------------------------------------------------------------------ */

test('theme library defines 24 valid original directions, three per archetype', () => {
  const validation = validateThemes();
  assert.deepEqual(validation, { ok: true, errors: [], count: 24 });
  assert.equal(THEME_LIST.length, 24);
  assert.deepEqual(THEME_ARCHETYPE_ORDER, [
    'ecommerce', 'school', 'hospital', 'restaurant', 'crm', 'erp', 'inventory', 'generic',
  ]);

  const ids = new Set();
  const names = new Set();
  for (const archetype of THEME_ARCHETYPE_ORDER) {
    const themes = THEMES_BY_ARCHETYPE[archetype];
    assert.equal(themes.length, 3, `${archetype} must have exactly three themes`);
    assert.equal(themes.filter((theme) => theme.isDefault).length, 1, `${archetype} needs exactly one default`);
    for (const theme of themes) {
      assert.equal(theme.archetype, archetype);
      assert.match(theme.id, /^[a-z0-9-]+$/);
      assert.ok(theme.name.length > 2 && theme.tagline.length > 5 && theme.description.length > 20);
      assert.ok(!ids.has(theme.id), `duplicate theme id ${theme.id}`);
      assert.ok(!names.has(theme.name), `duplicate theme name ${theme.name}`);
      ids.add(theme.id);
      names.add(theme.name);
      for (const key of ['accent', 'accentDeep', 'tint', 'ink', 'muted', 'surface', 'bg', 'line']) {
        assert.match(theme.tokens[key], /^#[0-9a-f]{6}$/i, `${theme.id}.${key}`);
      }
      assert.ok(theme.tokens.display.length > 4 && theme.tokens.sans.length > 4);
      assert.ok(theme.tokens.onAccent && theme.tokens.onInk);
    }

    // The three directions must differ in structure and typography, not only colour.
    for (let i = 0; i < themes.length; i += 1) {
      for (let j = i + 1; j < themes.length; j += 1) {
        const a = themes[i];
        const b = themes[j];
        const layoutDiff = Object.keys(a.layout).filter((key) => a.layout[key] !== b.layout[key]);
        assert.ok(layoutDiff.length >= 9, `${a.id} and ${b.id} differ in only ${layoutDiff.length} layout keys`);
        assert.notEqual(a.tokens.accent, b.tokens.accent);
        assert.notEqual(a.tokens.display, b.tokens.display);
        assert.notEqual(a.tokens.surface, b.tokens.surface);
      }
    }
  }
});

test('theme resolution is deterministic, archetype-aware and backward compatible', () => {
  for (const archetype of THEME_ARCHETYPE_ORDER) {
    const fallback = THEMES_BY_ARCHETYPE[archetype].find((theme) => theme.isDefault);
    for (const alias of ['', 'default', 'signature', 'auto', null, undefined]) {
      assert.equal(resolveTheme(archetype, alias).id, fallback.id, `${archetype} ${alias}`);
    }
    assert.equal(resolveTheme(archetype, fallback.id).id, fallback.id);
  }

  assert.equal(resolveTheme('ecommerce', 'ecommerce-gallery').layout.hero, 'overlay');
  assert.equal(resolveTheme('restaurant', 'restaurant-nocturne').scheme, 'dark');
  assert.throws(() => resolveTheme('ecommerce', 'nope-theme'), /Unknown theme/);
  assert.throws(() => resolveTheme('ecommerce', 'crm-indigo'), /belongs to crm, not ecommerce/);
});

test('theme CSS and desktop catalog are deterministic and genuinely distinct', () => {
  const cssOutputs = new Map();
  for (const theme of THEME_LIST) {
    const css = themeCss(theme);
    assert.equal(css, themeCss(theme), `${theme.id} CSS must be deterministic`);
    assert.match(css, /:root \{/);
    for (const variable of ['--accent:', '--ink:', '--surface:', '--display:', '--sans:', '--radius:', '--on-accent:', '--on-ink:', '--max:', '--header-h:', '--btn-radius:']) {
      assert.ok(css.includes(variable), `${theme.id} CSS missing ${variable}`);
    }
    if (theme.scheme === 'dark') {
      assert.match(css, /--sidebar-bg:/);
      assert.match(css, /--admin-bg:/);
      assert.match(css, /--promo-bg:/);
    } else {
      assert.doesNotMatch(css, /--sidebar-bg:/);
      if (!theme.isDefault) assert.match(css, /--surface-2: color-mix\(/);
    }
    assert.ok(!cssOutputs.has(css), `${theme.id} duplicates CSS from ${cssOutputs.get(css)}`);
    cssOutputs.set(css, theme.id);
  }
  assert.equal(cssOutputs.size, 24);

  const catalog = buildThemeCatalog();
  assert.deepEqual(catalog, buildThemeCatalog());
  assert.equal(catalog.length, 24);
  for (const entry of catalog) {
    assert.ok(THEME_LIST.some((theme) => theme.id === entry.id));
    assert.equal(entry.preview.archetype, entry.archetype);
    assert.ok(entry.preview.brand && entry.preview.title && entry.preview.subtitle);
    assert.ok(entry.preview.categories.length >= 3);
    assert.ok(entry.preview.items.length >= 3);
    assert.ok(entry.preview.admin.kpis.length >= 3);
    assert.ok(entry.preview.admin.rows.length >= 2);
    assert.ok(entry.preview.promo && entry.preview.promo.title);
  }
  const previewKeys = new Set(catalog.map((entry) => JSON.stringify(entry.preview)));
  assert.ok(previewKeys.size >= 8, 'previews are generated per archetype, not copied verbatim');
});

test('planning applies the selected theme and keeps the legacy default look', () => {
  const defaultPlan = buildPlan('Build me an online store');
  assert.equal(defaultPlan.theme.id, 'ecommerce-atelier');
  assert.equal(defaultPlan.config.themeId, 'ecommerce-atelier');
  assert.equal(defaultPlan.config.design.reference, 'WoodMart');
  assert.equal(defaultPlan.config.design.themeId, 'ecommerce-atelier');
  assert.equal(defaultPlan.config.theme.onAccent, '#ffffff');
  assert.equal(defaultPlan.config.theme.sans.length > 4, true);
  assert.equal(defaultPlan.config.layout, undefined);

  const gallery = buildPlan('Build me an online store', { theme: 'ecommerce-gallery' });
  assert.equal(gallery.theme.id, 'ecommerce-gallery');
  assert.equal(gallery.config.themeId, 'ecommerce-gallery');
  assert.equal(gallery.config.themeName, 'Gallery Mono');
  assert.equal(gallery.config.scheme, 'light');
  assert.equal(gallery.config.theme.accent, '#c0263f');
  assert.equal(gallery.config.theme.onAccent, '#ffffff');
  assert.equal(gallery.config.design.themeId, 'ecommerce-gallery');
  assert.equal(gallery.config.design.layout.hero, 'overlay');
  assert.match(gallery.config.design.reference, /Gallery Mono/);

  const dark = buildPlan('Build me a restaurant with table reservations', { theme: 'restaurant-nocturne' });
  assert.equal(dark.theme.id, 'restaurant-nocturne');
  assert.equal(dark.config.scheme, 'dark');
  assert.equal(dark.config.design.layout.admin, 'console');
  assert.equal(dark.theme.layout.promo, 'quote');

  const auto = buildPlan('Build me a CRM', { theme: 'auto' });
  assert.equal(auto.theme.id, 'crm-indigo');
  assert.throws(() => buildPlan('Build me a CRM', { theme: 'ecommerce-gallery' }), /belongs to ecommerce/);
});

test('scaffolding writes theme.css, root layout attributes and distinct rendered themes', () => {
  const galleryPlan = buildPlan('Build me an online store', { theme: 'ecommerce-gallery' });
  const galleryDir = path.join(workspace, 'theme-gallery');
  const gallery = scaffoldProject(galleryPlan, galleryDir);
  assert.equal(gallery.theme.id, 'ecommerce-gallery');
  assert.equal(gallery.theme.scheme, 'light');

  const galleryHtml = fs.readFileSync(path.join(galleryDir, 'public/index.html'), 'utf8');
  const galleryAdmin = fs.readFileSync(path.join(galleryDir, 'public/admin.html'), 'utf8');
  const galleryCss = fs.readFileSync(path.join(galleryDir, 'public/assets/theme.css'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(galleryDir, 'public/assets/styles.css'), 'utf8');
  for (const page of [galleryHtml, galleryAdmin]) {
    assert.match(page, /<html lang="en" data-theme="ecommerce-gallery" data-scheme="light"/);
    assert.match(page, /data-hero="overlay"/);
    assert.match(page, /data-header="centered"/);
    assert.match(page, /data-admin="topbar"/);
    assert.match(page, /href="\/assets\/theme.css"/);
    assert.ok(!page.includes('__THEME_'));
  }
  assert.match(galleryCss, /--accent: #c0263f/);
  assert.match(galleryCss, /--btn-radius: 2px/);
  assert.match(galleryCss, /--surface-2: color-mix\(/);
  assert.match(stylesCss, /html\[data-hero="overlay"\]/);
  assert.match(stylesCss, /html\[data-admin="topbar"\]/);
  assert.match(stylesCss, /@media \(max-width: 900px\)/);
  assert.match(stylesCss, /var\(--sidebar-bg\)/);
  assert.match(stylesCss, /var\(--promo-bg/);

  const readme = fs.readFileSync(path.join(galleryDir, 'README.md'), 'utf8');
  assert.match(readme, /Gallery Mono \(`ecommerce-gallery`\)/);
  assert.match(readme, /public\/assets\/theme\.css/);

  const marketPlan = buildPlan('Build me an online store', { theme: 'ecommerce-market' });
  const marketDir = path.join(workspace, 'theme-market');
  scaffoldProject(marketPlan, marketDir);
  const marketHtml = fs.readFileSync(path.join(marketDir, 'public/index.html'), 'utf8');
  const marketCss = fs.readFileSync(path.join(marketDir, 'public/assets/theme.css'), 'utf8');
  assert.match(marketHtml, /data-theme="ecommerce-market"/);
  assert.match(marketHtml, /data-hero="showcase"/);
  assert.match(marketHtml, /data-admin="sidebar-light"/);
  assert.notEqual(galleryHtml, marketHtml);
  assert.notEqual(galleryCss, marketCss);

  const darkPlan = buildPlan('Build me a restaurant', { theme: 'restaurant-nocturne' });
  const darkDir = path.join(workspace, 'theme-nocturne');
  scaffoldProject(darkPlan, darkDir);
  const darkHtml = fs.readFileSync(path.join(darkDir, 'public/index.html'), 'utf8');
  const darkCss = fs.readFileSync(path.join(darkDir, 'public/assets/theme.css'), 'utf8');
  assert.match(darkHtml, /data-scheme="dark"/);
  assert.match(darkHtml, /data-admin="console"/);
  assert.match(darkHtml, /data-promo="quote"/);
  assert.match(darkCss, /--sidebar-bg: #0d0b09/);
  assert.match(darkCss, /--admin-bg: #110e0c/);
  assert.match(darkCss, /--toast-bg: #f2e9dd/);
});

test('all 8 archetypes define valid state-machine workflows', async () => {
  const { ARCHETYPE_ORDER } = await import('../src/archetypes.mjs');
  const { WORKFLOW_DEFINITIONS, canTransition } = await import('../templates/app/lib/workflows.mjs');
  for (const id of [...ARCHETYPE_ORDER, 'generic']) {
    const wfMap = WORKFLOW_DEFINITIONS[id];
    assert.ok(wfMap, `missing workflows for archetype ${id}`);
    const types = Object.keys(wfMap);
    assert.ok(types.length >= 2, `${id} should define at least 2 workflows`);
    for (const wfType of types) {
      const spec = wfMap[wfType];
      assert.ok(spec.initial && spec.transitions[spec.initial], `${id}.${wfType} needs valid initial state`);
      const next = spec.transitions[spec.initial][0];
      assert.ok(next, `${id}.${wfType} needs at least one transition from initial`);
      assert.equal(canTransition(id, wfType, spec.initial, next), true);
      assert.equal(canTransition(id, wfType, spec.initial, 'nonexistent_state'), false);
    }
  }
});

test('versioned database migration upgrades a legacy Phase 1/2B database safely', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { openDatabase, readSettings } = await import('../templates/app/lib/db.mjs');
  const legacyFile = path.join(workspace, 'legacy-migrate', 'store.db');
  fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
  const raw = new DatabaseSync(legacyFile);
  raw.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer', created_at TEXT NOT NULL);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE categories (slug TEXT PRIMARY KEY, name TEXT NOT NULL, blurb TEXT NOT NULL DEFAULT '', motif TEXT NOT NULL DEFAULT 'box', sort INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '', price_cents INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0, sku TEXT NOT NULL DEFAULT '', rating REAL NOT NULL DEFAULT 4.7, featured INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, image TEXT NOT NULL DEFAULT '', motif TEXT NOT NULL DEFAULT 'box', attributes TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL UNIQUE, user_id INTEGER, customer_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, subtotal_cents INTEGER NOT NULL DEFAULT 0, shipping_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, item_id INTEGER, name TEXT NOT NULL, slug TEXT NOT NULL, unit_price_cents INTEGER NOT NULL, qty INTEGER NOT NULL);
    CREATE TABLE subscribers (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
    INSERT INTO users (email, name, password_hash, role, created_at) VALUES ('legacy@example.com', 'Legacy Admin', 'hash', 'admin', '2026-01-01T00:00:00Z');
    INSERT INTO categories (slug, name) VALUES ('home', 'Home');
    INSERT INTO items (slug, name, category, price_cents, stock, created_at, updated_at) VALUES ('legacy-lamp', 'Legacy Lamp', 'home', 5000, 3, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO settings (key, value) VALUES ('name', 'Legacy Shop');
  `);
  raw.close();

  const migrated = openDatabase(legacyFile);
  try {
    const ver = migrated.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
    assert.ok(ver >= 2);
    const cat = migrated.prepare('SELECT tenant_id FROM categories WHERE slug = ?').get('home');
    assert.equal(cat.tenant_id, 1);
    const membership = migrated.prepare('SELECT role FROM tenant_memberships WHERE tenant_id = 1 AND user_id = 1').get();
    assert.equal(membership.role, 'owner');
    const item = migrated.prepare('SELECT tenant_id, name FROM items WHERE slug = ?').get('legacy-lamp');
    assert.equal(item.tenant_id, 1);
    assert.equal(item.name, 'Legacy Lamp');
    const settings = readSettings(migrated, 1);
    assert.equal(settings.name, 'Legacy Shop');
  } finally {
    migrated.close();
  }
});

test('curated free cloud AI presets use openai-compatible HTTPS endpoints without local LLM', async () => {
  const { FREE_CLOUD_PRESETS, readAiConfig } = await import('../src/ai.mjs');
  assert.ok(Array.isArray(FREE_CLOUD_PRESETS) && FREE_CLOUD_PRESETS.length >= 4);
  for (const preset of FREE_CLOUD_PRESETS) {
    assert.equal(preset.provider, 'openai-compatible');
    assert.match(preset.baseUrl, /^https:\/\//);
    assert.ok(preset.model.length > 0);
    const cfg = readAiConfig({
      BUILDER_AI_PROVIDER: preset.provider,
      BUILDER_AI_BASE_URL: preset.baseUrl,
      BUILDER_AI_MODEL: preset.model,
    });
    assert.equal(cfg.error, null);
    assert.equal(cfg.provider, 'openai-compatible');
  }
});
