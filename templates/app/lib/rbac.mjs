import { HttpError } from './http.mjs';

export const ROLES = Object.freeze(['owner', 'admin', 'staff', 'viewer', 'customer']);

export const ROLE_PERMISSIONS = Object.freeze({
  owner: Object.freeze(['*']),
  admin: Object.freeze([
    'stats:read',
    'items:read', 'items:write', 'items:delete',
    'orders:read', 'orders:write',
    'customers:read',
    'settings:read', 'settings:write',
    'members:read', 'members:write',
    'audit:read',
    'workflows:read', 'workflows:write',
    'account:read', 'orders:create', 'workflows:create',
  ]),
  staff: Object.freeze([
    'stats:read',
    'items:read', 'items:write',
    'orders:read', 'orders:write',
    'customers:read',
    'workflows:read', 'workflows:write',
    'account:read', 'orders:create', 'workflows:create',
  ]),
  viewer: Object.freeze([
    'stats:read',
    'items:read',
    'orders:read',
    'customers:read',
    'settings:read',
    'workflows:read',
    'account:read',
  ]),
  customer: Object.freeze([
    'account:read',
    'orders:create',
    'workflows:create',
  ]),
});

/** Check whether a role grants a specific permission string. */
export function hasPermission(role, permission) {
  const perms = ROLE_PERMISSIONS[role];
  if (!perms) return false;
  return perms.includes('*') || perms.includes(permission);
}

/**
 * Prevent privilege escalation when assigning roles:
 * - Only owners may assign 'owner' or modify an existing 'owner'.
 * - Admins may assign 'admin', 'staff', 'viewer', or 'customer' to non-owners.
 */
export function canAssignRole(actorRole, targetCurrentRole, targetNewRole) {
  if (!ROLES.includes(targetNewRole)) return false;
  if (actorRole === 'owner') return true;
  if (actorRole !== 'admin') return false;
  if (targetCurrentRole === 'owner' || targetNewRole === 'owner') return false;
  return true;
}

/**
 * Resolve tenant for public (unauthenticated) storefront endpoints.
 * Defaults to tenant 1 ('default') unless an active tenant slug is requested.
 */
export function resolvePublicTenant(db, req, url) {
  const rawSlug = String(
    req.headers['x-tenant-slug'] || url.searchParams.get('tenant') || ''
  ).trim().toLowerCase();
  if (!rawSlug || rawSlug === 'default') {
    const row = db.prepare('SELECT id, slug, name FROM tenants WHERE id = 1').get();
    return row || { id: 1, slug: 'default', name: 'Default' };
  }
  const row = db.prepare('SELECT id, slug, name FROM tenants WHERE slug = ? AND active = 1').get(rawSlug);
  if (!row) throw new HttpError(404, 'Workspace not found.');
  return row;
}

/**
 * Resolve authenticated user + strict server-side tenant membership.
 * Never trusts client-supplied tenantId in body or query parameters.
 */
export function requireAuthContext(db, sessionUser) {
  if (!sessionUser) throw new HttpError(401, 'Sign in to continue.');
  const tenantId = Number(sessionUser.tenantId) || 1;
  const membership = db.prepare(`
    SELECT tm.tenant_id, tm.role, t.slug, t.name, t.active
    FROM tenant_memberships tm
    JOIN tenants t ON t.id = tm.tenant_id
    WHERE tm.tenant_id = ? AND tm.user_id = ?
  `).get(tenantId, sessionUser.id);
  if (!membership || !membership.active) {
    throw new HttpError(403, 'You do not have access to this workspace.');
  }
  return {
    user: { ...sessionUser, role: membership.role, tenantId: membership.tenant_id },
    tenantId: membership.tenant_id,
    tenantSlug: membership.slug,
    tenantName: membership.name,
    role: membership.role,
  };
}

/** Enforce authentication, tenant membership, and granular RBAC permission. */
export function requirePermission(db, sessionUser, permission) {
  const ctx = requireAuthContext(db, sessionUser);
  if (!hasPermission(ctx.role, permission)) {
    throw new HttpError(403, `Permission denied: ${permission} required.`);
  }
  return ctx;
}

/** Append an immutable audit log entry scoped to the active tenant. */
export function recordAudit(db, { tenantId, userId = null, action, entityType, entityId = '', details = {} }) {
  db.prepare(`
    INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(tenantId) || 1,
    userId,
    String(action || ''),
    String(entityType || ''),
    String(entityId || ''),
    JSON.stringify(details || {}),
    new Date().toISOString(),
  );
}
