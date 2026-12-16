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
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category, active);
CREATE INDEX IF NOT EXISTS idx_items_active ON items(active);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(email);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
`;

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
  return db;
}

export function readSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  return out;
}

export function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

function randomPassword() {
  return crypto.randomBytes(9).toString('base64url');
}

/** Seed catalog, default settings and the operator account once. */
export function seedDatabase(db, { config, catalog, adminEmail, adminPassword, dataDir }) {
  const createdAt = nowIso();
  const catCount = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  if (catCount === 0 && Array.isArray(catalog.categories)) {
    const insertCat = db.prepare('INSERT INTO categories (slug, name, blurb, motif, sort) VALUES (?, ?, ?, ?, ?)');
    catalog.categories.forEach((c, i) => insertCat.run(c.slug, c.name, c.blurb || '', c.motif || 'box', i));
  }

  const itemCount = db.prepare('SELECT COUNT(*) AS n FROM items').get().n;
  if (itemCount === 0 && Array.isArray(catalog.items)) {
    const insertItem = db.prepare(`
      INSERT INTO items (slug, name, category, description, details, price_cents, stock, sku, rating, featured, active, image, motif, attributes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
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

  const settings = readSettings(db);
  const defaults = {
    name: config.name,
    tagline: config.tagline,
    notice: config.notice || '',
  };
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in settings)) setSetting(db, key, value);
  }

  let admin = null;
  const adminCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
  if (adminCount === 0) {
    const email = (adminEmail || process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase();
    const password = adminPassword || process.env.ADMIN_PASSWORD || randomPassword();
    db.prepare('INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(email, 'Store Operator', hashPassword(password), 'admin', createdAt);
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
