import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, seedDatabase } from '../lib/db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog.json'), 'utf8'));
const dbFile = process.env.DB_FILE || path.join(ROOT, 'data', 'store.db');

const db = openDatabase(dbFile);
const admin = seedDatabase(db, {
  config,
  catalog,
  adminEmail: process.env.ADMIN_EMAIL,
  adminPassword: process.env.ADMIN_PASSWORD,
  dataDir: path.dirname(dbFile),
});

const counts = {
  items: db.prepare('SELECT COUNT(*) AS n FROM items').get().n,
  categories: db.prepare('SELECT COUNT(*) AS n FROM categories').get().n,
  users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
};
db.close();

console.log(JSON.stringify({
  ok: true,
  database: path.relative(ROOT, dbFile).split(path.sep).join('/'),
  ...counts,
  admin: admin
    ? { email: admin.email, credentialsGenerated: admin.generated, credentialsFile: admin.generated ? 'data/ADMIN-CREDENTIALS.txt' : null }
    : { email: null, note: 'Admin account already existed.' },
}, null, 2));
