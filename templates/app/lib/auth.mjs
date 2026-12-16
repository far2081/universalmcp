import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }).toString('hex');
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt}$${key}`;
}

export function verifyPassword(password, stored) {
  try {
    const [algo, N, r, p, salt, key] = String(stored || '').split('$');
    if (algo !== 'scrypt' || !salt || !key) return false;
    const derived = crypto.scryptSync(String(password), salt, Buffer.from(key, 'hex').length, {
      N: Number(N), r: Number(r), p: Number(p),
    });
    const expected = Buffer.from(key, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function newSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export const SESSION_COOKIE = 'sid';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(value); } catch { out[key] = value; }
  }
  return out;
}

export function sessionCookie(token, { maxAgeMs = SESSION_TTL_MS, secure = false } = {}) {
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function createSession(db, userId, tenantId = 1) {
  const token = newSessionToken();
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(hashToken(token), userId, Number(tenantId) || 1, now + SESSION_TTL_MS, new Date(now).toISOString());
  return token;
}

export function resolveSession(db, token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.email, u.name, COALESCE(tm.role, u.role) AS role,
           COALESCE(s.tenant_id, 1) AS tenant_id, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN tenant_memberships tm ON tm.user_id = u.id AND tm.tenant_id = COALESCE(s.tenant_id, 1)
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(hashToken(token), Date.now());
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role, tenantId: row.tenant_id };
}

export function switchSessionTenant(db, token, tenantId) {
  if (!token) return;
  db.prepare('UPDATE sessions SET tenant_id = ? WHERE token_hash = ?').run(Number(tenantId), hashToken(token));
}

export function destroySession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function pruneSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}
