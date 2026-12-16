import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp } from '../server.mjs';
import { escapeHtml, formatMoney, slugify } from '../public/assets/ui.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8'));
const prefix = config.orderPrefix;
const isCart = config.orderKind === 'cart';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'umb-app-'));
const dbFile = path.join(tmpDir, 'test.db');
let app;
let base;

test.before(async () => {
  app = await startApp({
    port: 0,
    dbFile,
    quiet: true,
    adminEmail: 'admin@test.local',
    adminPassword: 'correct-horse-battery',
  });
  base = app.url;
});

test.after(async () => {
  await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  const testArt = path.join(ROOT, 'public', 'images', 'items', 'test-widget.svg');
  if (fs.existsSync(testArt)) fs.rmSync(testArt);
  const manifestFile = path.join(ROOT, 'public', 'images', 'manifest.json');
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    manifest.assets = manifest.assets.filter((a) => !a.file.includes('test-widget'));
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  } catch { /* manifest is generated; nothing to clean */ }
});

async function call(pathname, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(base + pathname, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  return { status: res.status, data, headers: res.headers, text };
}

async function login(adminEmail, password) {
  const res = await call('/api/auth/login', { method: 'POST', body: { email: adminEmail, password } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const cookie = String(res.headers.get('set-cookie') || '').split(';')[0];
  return { cookie, user: res.data.user };
}

test('health and public config are available', async () => {
  const health = await call('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  const cfg = await call('/api/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.name, config.name);
  assert.equal(cfg.data.archetype, config.archetype);
  assert.ok(Array.isArray(cfg.data.statuses));
});

test('static shell and config script are served with security headers', async () => {
  const page = await call('/');
  assert.equal(page.status, 200);
  assert.match(page.text, /assets\/store\.js/);
  assert.match(String(page.headers.get('content-security-policy')), /script-src 'self'/);
  const cfgScript = await call('/app-config.js');
  assert.equal(cfgScript.status, 200);
  assert.match(cfgScript.text, /window\.__APP_CONFIG__/);
  assert.equal((await call('/../package.json')).status, 404);
});

test('catalog lists, searches and filters items', async () => {
  const all = await call('/api/items?limit=4');
  assert.equal(all.status, 200);
  assert.ok(all.data.items.length > 0);
  assert.ok(all.data.categories.length > 0);
  assert.equal(all.data.items[0].priceCents > 0, true);
  const category = all.data.categories[0].slug;
  const filtered = await call(`/api/items?category=${category}`);
  assert.ok(filtered.data.items.every((i) => i.category === category));
  const term = all.data.items[0].name.split(' ')[0];
  const searched = await call(`/api/items?q=${encodeURIComponent(term)}`);
  assert.ok(searched.data.items.length > 0);
  const forbiddenSort = await call('/api/items?sort=;DROP TABLE items');
  assert.equal(forbiddenSort.status, 200);
  const detail = await call(`/api/items/${all.data.items[0].slug}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.item.slug, all.data.items[0].slug);
  assert.ok(Array.isArray(detail.data.related));
  assert.equal((await call('/api/items/does-not-exist')).status, 404);
});

test('checkout validates input and rejects unknown items', async () => {
  const missing = await call('/api/orders', {
    method: 'POST',
    body: { customerName: 'Test Buyer', email: 'buyer@example.com', items: [{ slug: 'ghost-item', qty: 1 }] },
  });
  assert.equal(missing.status, 400);
  const badEmail = await call('/api/orders', {
    method: 'POST',
    body: { customerName: 'Test Buyer', email: 'not-an-email', items: [{ slug: (await call('/api/items?limit=1')).data.items[0].slug, qty: 1 }] },
  });
  assert.equal(badEmail.status, 400);
  if (isCart) {
    const noAddress = await call('/api/orders', {
      method: 'POST',
      body: { customerName: 'Test Buyer', email: 'buyer@example.com', items: [{ slug: (await call('/api/items?limit=1')).data.items[0].slug, qty: 1 }] },
    });
    assert.equal(noAddress.status, 400);
  }
});

test('an order is repriced server-side, stock is decremented and can be tracked', async () => {
  const catalog = await call('/api/items?limit=2');
  const [a, b] = catalog.data.items;
  const before = { a: a.stock, b: b.stock };
  const placed = await call('/api/orders', {
    method: 'POST',
    body: {
      customerName: 'Ada Customer',
      email: 'ada@example.com',
      phone: '555-0100',
      address: '12 Test Street, Testville, TS1 1AA',
      notes: 'Leave at the door',
      items: [{ slug: a.slug, qty: 2, priceCents: 1 }, { slug: b.slug, qty: 1 }],
    },
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const order = placed.data.order;
  assert.match(order.reference, new RegExp(`^${prefix}-`));
  assert.equal(order.totalCents, a.priceCents * 2 + b.priceCents + order.shippingCents);
  assert.notEqual(order.totalCents, 1);
  assert.equal(order.items.length, 2);

  const afterA = await call(`/api/items/${a.slug}`);
  assert.equal(afterA.data.item.stock, before.a - 2);
  const afterB = await call(`/api/items/${b.slug}`);
  assert.equal(afterB.data.item.stock, before.b - 1);

  const tracked = await call(`/api/orders/lookup?reference=${encodeURIComponent(order.reference)}&email=ada%40example.com`);
  assert.equal(tracked.status, 200);
  assert.equal(tracked.data.order.reference, order.reference);
  const wrongEmail = await call(`/api/orders/lookup?reference=${encodeURIComponent(order.reference)}&email=other%40example.com`);
  assert.equal(wrongEmail.status, 404);

  // Oversell protection: order more than is available. Pick a low-stock item
  // so stock + 1 stays within the per-line quantity limit (1-99) yet still
  // exceeds what is on hand. Every archetype seeds at least one such item.
  const allItems = await call('/api/items?limit=50');
  const target = allItems.data.items.find((i) => i.stock <= 98);
  assert.ok(target, 'need a low-stock item for the oversell test');
  const oversell = await call('/api/orders', {
    method: 'POST',
    body: {
      customerName: 'Ada Customer', email: 'ada@example.com', address: '12 Test Street, Testville',
      items: [{ slug: target.slug, qty: target.stock + 1 }],
    },
  });
  assert.equal(oversell.status, 409);
});

test('auth protects admin routes and admin can manage items and orders', async () => {
  assert.equal((await call('/api/admin/stats')).status, 401);
  assert.equal((await call('/api/admin/stats', { cookie: 'sid=forged' })).status, 401);
  const bad = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@test.local', password: 'wrong' } });
  assert.equal(bad.status, 401);
  const { cookie } = await login('admin@test.local', 'correct-horse-battery');

  const stats = await call('/api/admin/stats', { cookie });
  assert.equal(stats.status, 200);
  assert.ok(stats.data.orderCount >= 1);

  const created = await call('/api/admin/items', {
    method: 'POST',
    cookie,
    body: {
      name: 'Test Widget', category: (await call('/api/items?limit=1')).data.categories[0].slug,
      price: '19.50', stock: 7, description: 'Created by the integration test.',
      details: 'Test details', featured: true, attributes: { material: 'Test' },
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const item = created.data.item;
  assert.equal(item.priceCents, 1950);
  assert.match(item.image, /^images\/items\/test-widget/);
  assert.ok(fs.existsSync(path.join(ROOT, 'public', item.image)));

  const publicDetail = await call(`/api/items/${item.slug}`);
  assert.equal(publicDetail.status, 200);

  const patched = await call(`/api/admin/items/${item.id}`, { method: 'PATCH', cookie, body: { stock: 3, price: '21.00' } });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.item.stock, 3);
  assert.equal(patched.data.item.priceCents, 2100);

  const orders = await call('/api/admin/orders', { cookie });
  assert.equal(orders.status, 200);
  const target = orders.data.orders[0];
  const status = config.statuses.find((s) => !['cancelled', 'refunded', 'declined', 'lost', 'no-show'].includes(s.id))?.id || config.statuses[0].id;
  const updated = await call(`/api/admin/orders/${target.reference}`, { method: 'PATCH', cookie, body: { status } });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.order.status, status);

  const invalid = await call(`/api/admin/orders/${target.reference}`, { method: 'PATCH', cookie, body: { status: 'not-a-status' } });
  assert.equal(invalid.status, 400);

  const hidden = await call(`/api/admin/items/${item.id}`, { method: 'DELETE', cookie });
  assert.equal(hidden.status, 200);
  assert.equal((await call(`/api/items/${item.slug}`)).status, 404);
  const restored = await call(`/api/admin/items/${item.id}`, { method: 'PATCH', cookie, body: { active: true } });
  assert.equal(restored.status, 200);
});

test('customer accounts register, sign in and see their orders', async () => {
  const email = `account-${Date.now()}@example.com`;
  const registered = await call('/api/auth/register', {
    method: 'POST',
    body: { name: 'Casey Account', email, password: 'a-long-password' },
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const cookie = String(registered.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('sid='));

  const me = await call('/api/auth/me', { cookie });
  assert.equal(me.data.user.email, email);

  const item = (await call('/api/items?limit=1')).data.items[0];
  const placed = await call('/api/orders', {
    method: 'POST', cookie,
    body: {
      customerName: 'Casey Account', email, address: '1 Account Lane, Testville',
      items: [{ slug: item.slug, qty: 1 }],
    },
  });
  assert.equal(placed.status, 201);

  const orders = await call('/api/account/orders', { cookie });
  assert.equal(orders.status, 200);
  assert.ok(orders.data.orders.some((o) => o.reference === placed.data.order.reference));

  const duplicate = await call('/api/auth/register', {
    method: 'POST', body: { name: 'Casey Again', email, password: 'another-password' },
  });
  assert.equal(duplicate.status, 409);

  const logout = await call('/api/auth/logout', { method: 'POST', cookie });
  assert.equal(logout.status, 200);
  assert.equal((await call('/api/auth/me', { cookie })).data.user, null);
});

test('admin credentials are never exposed by the API', async () => {
  const cfg = await call('/api/config');
  const raw = JSON.stringify(cfg.data).toLowerCase();
  assert.ok(!raw.includes('password'));
  assert.ok(!raw.includes('correct-horse-battery'));
});

test('newsletter subscription validates and is idempotent', async () => {
  const bad = await call('/api/newsletter', { method: 'POST', body: { email: 'nope' } });
  assert.equal(bad.status, 400);
  const first = await call('/api/newsletter', { method: 'POST', body: { email: 'news@example.com' } });
  assert.equal(first.status, 201);
  const second = await call('/api/newsletter', { method: 'POST', body: { email: 'news@example.com' } });
  assert.equal(second.status, 201);
});

test('admin can update storefront settings', async () => {
  const { cookie } = await login('admin@test.local', 'correct-horse-battery');
  const patched = await call('/api/admin/settings', {
    method: 'PATCH', cookie, body: { name: `${config.name} Test`, notice: 'Test notice' },
  });
  assert.equal(patched.status, 200);
  const cfg = await call('/api/config');
  assert.equal(cfg.data.name, `${config.name} Test`);
  assert.equal(cfg.data.notice, 'Test notice');
  await call('/api/admin/settings', { method: 'PATCH', cookie, body: { name: config.name, notice: config.notice } });
});

test('admin password can be changed and old sessions are invalidated', async () => {
  const { cookie } = await login('admin@test.local', 'correct-horse-battery');
  const changed = await call('/api/admin/password', {
    method: 'POST', cookie,
    body: { currentPassword: 'correct-horse-battery', newPassword: 'a-brand-new-secret' },
  });
  assert.equal(changed.status, 200);
  const oldLogin = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@test.local', password: 'correct-horse-battery' } });
  assert.equal(oldLogin.status, 401);
  const newLogin = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@test.local', password: 'a-brand-new-secret' } });
  assert.equal(newLogin.status, 200);
});

test('html escaping and formatting helpers behave', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(formatMoney(1950, 'USD', 'en-US'), '$19.50');
  assert.equal(slugify('Hello, World! 2024'), 'hello-world-2024');
});

test('multi-tenancy enforces strict server-side workspace isolation', async () => {
  const { cookie: ownerCookie } = await login('admin@test.local', 'a-brand-new-secret');
  const createdTenant = await call('/api/tenants', {
    method: 'POST',
    cookie: ownerCookie,
    body: { name: 'Isolated Branch', slug: 'isolated-branch' },
  });
  assert.equal(createdTenant.status, 201);
  const t2Id = createdTenant.data.tenant.id;
  assert.ok(t2Id > 1);

  const t2Cats = await call('/api/categories?tenant=isolated-branch');
  const firstCat = t2Cats.data.categories[0].slug;
  const t1Cats = await call('/api/categories');
  assert.equal(t1Cats.data.categories.some((c) => c.slug === firstCat), false);
  // Tenant 2 cannot use Tenant 1's private category slug.
  assert.equal((await call('/api/admin/items', {
    method: 'POST', cookie: ownerCookie,
    body: { name: 'Cross Cat Attempt', category: t1Cats.data.categories[0].slug, price: '10.00', stock: 1 },
  })).status, 400);

  const t2Item = await call('/api/admin/items', {
    method: 'POST',
    cookie: ownerCookie,
    body: { name: 'Tenant Two Exclusive', category: firstCat, price: '49.00', stock: 5 },
  });
  assert.equal(t2Item.status, 201);
  const t2ItemId = t2Item.data.item.id;

  // Switch back to tenant 1: Tenant 2's item must not be visible or mutable from tenant 1.
  const switched = await call('/api/tenants/switch', { method: 'POST', cookie: ownerCookie, body: { tenantId: 1 } });
  assert.equal(switched.status, 200);
  const t1Items = await call('/api/admin/items', { cookie: ownerCookie });
  assert.equal(t1Items.data.items.some((i) => i.id === t2ItemId), false);
  const crossPatch = await call(`/api/admin/items/${t2ItemId}`, {
    method: 'PATCH', cookie: ownerCookie, body: { name: 'Cross-Tenant Tamper' },
  });
  assert.equal(crossPatch.status, 404);
  const crossDelete = await call(`/api/admin/items/${t2ItemId}`, {
    method: 'DELETE', cookie: ownerCookie,
  });
  assert.equal(crossDelete.status, 404);

  // Cross-tenant workflow IDOR: create workflow in Tenant 2, attempt read/transition from Tenant 1.
  await call('/api/tenants/switch', { method: 'POST', cookie: ownerCookie, body: { tenantId: t2Id } });
  const wfCatalog = await call('/api/workflows/catalog');
  const wfType = Object.keys(wfCatalog.data.workflows)[0];
  const wfNext = wfCatalog.data.workflows[wfType].transitions[wfCatalog.data.workflows[wfType].initial][0];
  const t2Wf = await call('/api/workflows', {
    method: 'POST', cookie: ownerCookie, body: { workflowType: wfType, title: 'T2 Secret Workflow' },
  });
  assert.equal(t2Wf.status, 201);
  await call('/api/tenants/switch', { method: 'POST', cookie: ownerCookie, body: { tenantId: 1 } });
  const t1Wfs = await call('/api/workflows', { cookie: ownerCookie });
  assert.equal(t1Wfs.data.workflows.some((w) => w.reference === t2Wf.data.workflow.reference), false);
  assert.equal((await call(`/api/workflows/${t2Wf.data.workflow.reference}`, {
    method: 'PATCH', cookie: ownerCookie, body: { status: wfNext },
  })).status, 404);

  // Customer in tenant 1 cannot switch into tenant 2 and cannot access privileged APIs.
  const custReg = await call('/api/auth/register', {
    method: 'POST',
    body: { name: 'Tenant1 Customer', email: 't1cust@example.com', password: 'password-1234' },
  });
  assert.equal(custReg.status, 201);
  const custCookie = String(custReg.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(custCookie.startsWith('sid='));
  assert.equal((await call('/api/tenants/switch', {
    method: 'POST', cookie: custCookie, body: { tenantId: t2Id },
  })).status, 403);
  assert.equal((await call('/api/admin/stats', { cookie: custCookie })).status, 403);
  assert.equal((await call('/api/admin/items', { cookie: custCookie })).status, 403);
  assert.equal((await call('/api/workflows', { cookie: custCookie })).status, 403);
  assert.equal((await call('/api/admin/audit', { cookie: custCookie })).status, 403);

  // Logout invalidates the session immediately.
  assert.equal((await call('/api/auth/logout', { method: 'POST', cookie: custCookie })).status, 200);
  assert.equal((await call('/api/account/orders', { cookie: custCookie })).status, 401);
});

test('granular RBAC and archetype workflows enforce permissions, transitions, and audit logs', async () => {
  const { cookie: ownerCookie } = await login('admin@test.local', 'a-brand-new-secret');
  const cats = await call('/api/categories');
  const firstCat = cats.data.categories[0].slug;

  const viewerRes = await call('/api/admin/members', {
    method: 'POST', cookie: ownerCookie,
    body: { email: 'viewer@test.local', name: 'Read Only', role: 'viewer', password: 'viewer-password-1' },
  });
  assert.equal(viewerRes.status, 201);
  const staffRes = await call('/api/admin/members', {
    method: 'POST', cookie: ownerCookie,
    body: { email: 'staff@test.local', name: 'Staff User', role: 'staff', password: 'staff-password-1' },
  });
  assert.equal(staffRes.status, 201);
  const adminRes = await call('/api/admin/members', {
    method: 'POST', cookie: ownerCookie,
    body: { email: 'subadmin@test.local', name: 'Sub Admin', role: 'admin', password: 'subadmin-password-1' },
  });
  assert.equal(adminRes.status, 201);

  const { cookie: viewerCookie } = await login('viewer@test.local', 'viewer-password-1');
  assert.equal((await call('/api/admin/items', { cookie: viewerCookie })).status, 200);
  assert.equal((await call('/api/admin/items', {
    method: 'POST', cookie: viewerCookie, body: { name: 'Viewer Denied', category: firstCat, price: '10', stock: 1 },
  })).status, 403);
  assert.equal((await call('/api/admin/audit', { cookie: viewerCookie })).status, 403);

  const { cookie: staffCookie } = await login('staff@test.local', 'staff-password-1');
  const staffCreate = await call('/api/admin/items', {
    method: 'POST', cookie: staffCookie, body: { name: 'Staff Allowed', category: firstCat, price: '15', stock: 3 },
  });
  assert.equal(staffCreate.status, 201);
  assert.equal((await call(`/api/admin/items/${staffCreate.data.item.id}`, { method: 'DELETE', cookie: staffCookie })).status, 403);
  assert.equal((await call('/api/admin/members', { cookie: staffCookie })).status, 403);

  // Admin cannot escalate a user to 'owner' (neither existing nor brand-new).
  const { cookie: adminCookie } = await login('subadmin@test.local', 'subadmin-password-1');
  const escalate = await call('/api/admin/members', {
    method: 'POST', cookie: adminCookie,
    body: { email: 'viewer@test.local', role: 'owner' },
  });
  assert.equal(escalate.status, 403);
  const escalateNew = await call('/api/admin/members', {
    method: 'POST', cookie: adminCookie,
    body: { email: 'new-owner-attempt@test.local', role: 'owner', password: 'password-1234' },
  });
  assert.equal(escalateNew.status, 403);

  // Non-member invitation requires password uniformly (prevents passwordless email enumeration).
  assert.equal((await call('/api/admin/members', {
    method: 'POST', cookie: ownerCookie,
    body: { email: 'probe-nonexistent@test.local', role: 'staff' },
  })).status, 400);

  const audit = await call('/api/admin/audit', { cookie: ownerCookie });
  assert.equal(audit.status, 200);
  assert.ok(audit.data.logs.some((l) => l.action === 'member.upsert'));

  // Archetype workflows: valid transition, invalid transition (409), and RBAC enforcement.
  const catalog = await call('/api/workflows/catalog');
  assert.equal(catalog.status, 200);
  const wfTypes = Object.keys(catalog.data.workflows);
  assert.ok(wfTypes.length >= 2);
  const wfType = wfTypes[0];
  const spec = catalog.data.workflows[wfType];
  const nextValid = spec.transitions[spec.initial]?.[0];
  assert.ok(nextValid, 'expected at least one valid transition from initial state');

  const created = await call('/api/workflows', {
    method: 'POST', cookie: ownerCookie,
    body: { workflowType: wfType, title: 'Verification Workflow', payload: { source: 'test' } },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.workflow.status, spec.initial);

  const invalid = await call(`/api/workflows/${created.data.workflow.reference}`, {
    method: 'PATCH', cookie: ownerCookie, body: { status: 'nonexistent_invalid_state' },
  });
  assert.equal(invalid.status, 409);

  assert.equal((await call(`/api/workflows/${created.data.workflow.reference}`, {
    method: 'PATCH', cookie: viewerCookie, body: { status: nextValid },
  })).status, 403);

  const transitioned = await call(`/api/workflows/${created.data.workflow.reference}`, {
    method: 'PATCH', cookie: ownerCookie, body: { status: nextValid },
  });
  assert.equal(transitioned.status, 200);
  assert.equal(transitioned.data.workflow.status, nextValid);
});
