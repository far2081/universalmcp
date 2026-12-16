import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  blurb TEXT NOT NULL DEFAULT '',
  motif TEXT NOT NULL DEFAULT 'box',
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL REFERENCES categories(slug),
  description TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  sku TEXT NOT NULL DEFAULT '',
  rating REAL NOT NULL DEFAULT 4.7,
  featured INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  image TEXT NOT NULL DEFAULT '',
  motif TEXT NOT NULL DEFAULT 'box',
  attributes TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  shipping_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0)
);
CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tenant_memberships (
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'customer',
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);
CREATE TABLE IF NOT EXISTS tenant_settings (
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, key)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflow_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  archetype TEXT NOT NULL,
  workflow_type TEXT NOT NULL,
  reference TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  assigned_to TEXT NOT NULL DEFAULT '',
  actor_email TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, reference)
);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category, active);
CREATE INDEX IF NOT EXISTS idx_items_active ON items(active);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(email);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs(tenant_id, id);
CREATE INDEX IF NOT EXISTS idx_workflows_tenant ON workflow_records(tenant_id, workflow_type, status);
`;

function hasColumn(db, table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some((c) => c.name === column);
}

function addColumnIfMissing(db, table, column, definition) {
  if (!hasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const MIGRATIONS = [
  {
    version: 1,
    name: 'multi_tenant_core',
    up(db) {
      addColumnIfMissing(db, 'sessions', 'tenant_id', 'INTEGER NOT NULL DEFAULT 1');
      addColumnIfMissing(db, 'items', 'tenant_id', 'INTEGER NOT NULL DEFAULT 1');
      addColumnIfMissing(db, 'orders', 'tenant_id', 'INTEGER NOT NULL DEFAULT 1');
      addColumnIfMissing(db, 'subscribers', 'tenant_id', 'INTEGER NOT NULL DEFAULT 1');
      db.exec('CREATE INDEX IF NOT EXISTS idx_items_tenant_active ON items(tenant_id, active);');
      db.exec('CREATE INDEX IF NOT EXISTS idx_orders_tenant_status ON orders(tenant_id, status);');

      const now = nowIso();
      db.prepare('INSERT OR IGNORE INTO tenants (id, slug, name, active, created_at) VALUES (1, ?, ?, 1, ?)')
        .run('default', 'Default Workspace', now);

      // Copy legacy global settings into tenant 1 settings if not already present.
      const legacy = db.prepare('SELECT key, value FROM settings').all();
      const upsert = db.prepare('INSERT OR IGNORE INTO tenant_settings (tenant_id, key, value) VALUES (1, ?, ?)');
      for (const row of legacy) upsert.run(row.key, row.value);

      // Backfill tenant memberships for any pre-existing users.
      const users = db.prepare('SELECT id, role FROM users').all();
      const insertMember = db.prepare('INSERT OR IGNORE INTO tenant_memberships (tenant_id, user_id, role, created_at) VALUES (1, ?, ?, ?)');
      for (const u of users) {
        const mappedRole = u.role === 'admin' ? 'owner' : (u.role || 'customer');
        insertMember.run(u.id, mappedRole, now);
      }
    },
  },
  {
    version: 2,
    name: 'tenant_scoped_categories',
    up(db) {
      addColumnIfMissing(db, 'categories', 'tenant_id', 'INTEGER NOT NULL DEFAULT 1');
      db.exec('CREATE INDEX IF NOT EXISTS idx_categories_tenant ON categories(tenant_id, sort);');
    },
  },
];

export function runMigrations(db) {
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      m.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(m.version, m.name, nowIso());
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function openDatabase(dbFile) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  runMigrations(db);
  return db;
}

export function readSettings(db, tenantId = 1) {
  const tid = Number(tenantId) || 1;
  const rows = db.prepare('SELECT key, value FROM tenant_settings WHERE tenant_id = ?').all(tid);
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  if (tid === 1 && Object.keys(out).length === 0) {
    for (const row of db.prepare('SELECT key, value FROM settings').all()) out[row.key] = row.value;
  }
  return out;
}

export function setSetting(db, key, value, tenantId = 1) {
  const tid = Number(tenantId) || 1;
  db.prepare(`
    INSERT INTO tenant_settings (tenant_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT(tenant_id, key) DO UPDATE SET value = excluded.value
  `).run(tid, key, String(value));
  if (tid === 1) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, String(value));
  }
}

function randomPassword() {
  return crypto.randomBytes(9).toString('base64url');
}

/** Seed catalog, default settings and the operator account once. */
export function seedDatabase(db, { config, catalog, adminEmail, adminPassword, dataDir }) {
  const createdAt = nowIso();
  db.prepare('INSERT OR IGNORE INTO tenants (id, slug, name, active, created_at) VALUES (1, ?, ?, 1, ?)')
    .run('default', config.name || 'Default Workspace', createdAt);
  db.prepare('UPDATE tenants SET name = ? WHERE id = 1 AND name = ?')
    .run(config.name || 'Default Workspace', 'Default Workspace');

  const catCount = db.prepare('SELECT COUNT(*) AS n FROM categories WHERE tenant_id = 1').get().n;
  if (catCount === 0 && Array.isArray(catalog.categories)) {
    const insertCat = db.prepare('INSERT INTO categories (tenant_id, slug, name, blurb, motif, sort) VALUES (1, ?, ?, ?, ?, ?)');
    catalog.categories.forEach((c, i) => insertCat.run(c.slug, c.name, c.blurb || '', c.motif || 'box', i));
  }

  const itemCount = db.prepare('SELECT COUNT(*) AS n FROM items').get().n;
  if (itemCount === 0 && Array.isArray(catalog.items)) {
    const insertItem = db.prepare(`
      INSERT INTO items (tenant_id, slug, name, category, description, details, price_cents, stock, sku, rating, featured, active, image, motif, attributes, created_at, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
    `);
    for (const it of catalog.items) {
      insertItem.run(
        it.slug, it.name, it.category, it.description || '', it.details || '',
        Math.round(Number(it.price) * 100), Number(it.stock) || 0, it.sku || '',
        Number(it.rating) || 4.7, it.featured ? 1 : 0, it.image || '',
        it.motif || 'box', JSON.stringify(it.attributes || {}), createdAt, createdAt,
      );
    }
  }

  const settings = readSettings(db, 1);
  const defaults = {
    name: config.name,
    tagline: config.tagline,
    notice: config.notice || '',
  };
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in settings)) setSetting(db, key, value, 1);
  }

  let admin = null;
  const adminCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role IN ('admin', 'owner')").get().n;
  if (adminCount === 0) {
    const email = (adminEmail || process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase();
    const password = adminPassword || process.env.ADMIN_PASSWORD || randomPassword();
    const inserted = db.prepare('INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(email, 'Store Operator', hashPassword(password), 'owner', createdAt);
    db.prepare('INSERT OR IGNORE INTO tenant_memberships (tenant_id, user_id, role, created_at) VALUES (1, ?, ?, ?)')
      .run(Number(inserted.lastInsertRowid), 'owner', createdAt);
    admin = { email, password, generated: !(adminPassword || process.env.ADMIN_PASSWORD) };
    if (admin.generated) {
      fs.mkdirSync(dataDir, { recursive: true });
      const credFile = path.join(dataDir, 'ADMIN-CREDENTIALS.txt');
      fs.writeFileSync(credFile, [
        `Admin console: /admin`,
        `Email: ${email}`,
        `Password: ${password}`,
        '',
        'Generated once on first database seed. Change it by deleting the database',
        'or by setting ADMIN_EMAIL / ADMIN_PASSWORD before the database is created.',
        'Do not commit this file.',
      ].join('\n'));
      fs.chmodSync(credFile, 0o600);
    }
  }

  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  return admin;
}

export function initDatabase({ dbFile, config, catalog, adminEmail, adminPassword }) {
  const db = openDatabase(dbFile);
  const admin = seedDatabase(db, {
    config, catalog, adminEmail, adminPassword, dataDir: path.dirname(dbFile),
  });
  return { db, admin };
}
