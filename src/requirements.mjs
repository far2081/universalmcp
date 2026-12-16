/**
 * Requirements analysis helpers shared by the deterministic planner, the
 * optional AI provider layer and the MCP tools.
 *
 * Everything returned from here is plain, length-limited text. Unknown fields
 * (including anything that looks like a credential) are always dropped, so an
 * analysis object can safely be passed back into planning and generation.
 */
import { ARCHETYPES, ARCHETYPE_ORDER } from './archetypes.mjs';

export const VALID_ARCHETYPES = [...ARCHETYPE_ORDER, 'generic'];

export const DEFAULT_STACK_PROFILE_ID = 'node-sqlite-zero-deps';

export const SUPPORTED_STACK_PROFILES = {
  'node-sqlite-zero-deps': {
    id: 'node-sqlite-zero-deps',
    label: 'Node.js 22.5+ with built-in HTTP and SQLite',
    runtime: 'Node.js 22.5+ (built-in node:http and node:sqlite)',
    frontend: 'Vanilla ES modules + hand-written CSS (no build step)',
    database: 'SQLite (file-backed, WAL)',
    auth: 'scrypt password hashing + HttpOnly session cookies',
    dependencies: 'none at runtime',
    tests: 'node:test integration + unit tests',
  },
};

export const DEFAULT_STACK_RATIONALE = 'Selected because the generated app uses only Node.js built-ins and a file-backed SQLite database: zero runtime dependencies, no framework or external database service, low memory use on 8 GB machines, and a single `npm start` command.';

/** Complete technology recommendation for an analysis object. */
export function buildTechnologyRecommendation(rationale) {
  return {
    ...SUPPORTED_STACK_PROFILES[DEFAULT_STACK_PROFILE_ID],
    profile: DEFAULT_STACK_PROFILE_ID,
    rationale: cleanText(rationale, 500) || DEFAULT_STACK_RATIONALE,
  };
}

const AUDIENCE_BY_ARCHETYPE = {
  ecommerce: 'Online shoppers and store operators',
  school: 'Prospective students, families and academic staff',
  hospital: 'Patients, carers and clinic staff',
  restaurant: 'Diners and restaurant front-of-house staff',
  crm: 'Sales teams, account managers and agency leadership',
  erp: 'Operations, finance and procurement teams',
  inventory: 'Warehouse and stock-control teams',
  generic: 'Customers and service-business operators',
};

/** Lowercase, hyphenated identifier safe for directory and package names. */
export function slugify(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

/** Collapse control characters/whitespace and enforce a maximum length. */
export function cleanText(value, max = 200) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * Sanitise text that is substituted into generated HTML shells (brand name,
 * tagline, description). Angle brackets and double quotes are removed so a
 * provider response can never inject markup or break meta attributes.
 */
export function cleanHtmlText(value, max = 200) {
  return cleanText(String(value ?? '').replace(/[<>"]/g, ' '), max);
}

let SUPPORTED_CURRENCIES = null;
function currencySet() {
  if (SUPPORTED_CURRENCIES) return SUPPORTED_CURRENCIES;
  try {
    SUPPORTED_CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
  } catch {
    SUPPORTED_CURRENCIES = null;
  }
  return SUPPORTED_CURRENCIES;
}

export function isSupportedCurrency(code) {
  const value = String(code || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(value)) return false;
  const set = currencySet();
  return set ? set.has(value) : true;
}

const ANALYSIS_SOURCES = ['offline', 'ollama', 'openai-compatible', 'user'];

export const MODULE_VOCABULARY = [
  'catalog', 'search', 'filters', 'cart', 'checkout', 'requests', 'accounts',
  'orders', 'admin', 'inventory', 'customers', 'settings', 'newsletter',
];

const TARGET_USERS_BY_ARCHETYPE = {
  ecommerce: ['Online shoppers', 'Store operators', 'Customer support staff'],
  school: ['Prospective students', 'Families and guardians', 'Academic staff'],
  hospital: ['Patients', 'Carers', 'Clinic staff'],
  restaurant: ['Diners', 'Front-of-house staff', 'Kitchen and management'],
  crm: ['Sales representatives', 'Account managers', 'Agency leadership'],
  erp: ['Operations planners', 'Finance teams', 'Procurement staff'],
  inventory: ['Warehouse operators', 'Stock controllers', 'Purchasing managers'],
  generic: ['Customers', 'Service staff', 'Business owners'],
};

const MODULE_FEATURE_LABELS = {
  catalog: 'Publish structured catalog content with original artwork',
  search: 'Keyword search across the catalog',
  filters: 'Category and price filters with sorting and pagination',
  cart: 'Persistent shopping cart with server-recalculated totals',
  checkout: 'Validated checkout/request form with server-side repricing',
  requests: 'Request intake with validation and reference tracking',
  accounts: 'Customer registration, sign-in and account history',
  orders: 'Order/request lookup by reference and email',
  admin: 'Admin console with KPIs, catalog CRUD and status pipeline',
  inventory: 'Stock tracking with low-stock indicators and oversell protection',
  customers: 'Customer directory with order and request history',
  settings: 'Editable storefront settings and operator password rotation',
  newsletter: 'Newsletter sign-up stored locally',
};

/** Target-user groups for an archetype (deterministic default). */
export function targetUsersForArchetype(archetypeId) {
  const list = TARGET_USERS_BY_ARCHETYPE[archetypeId] || TARGET_USERS_BY_ARCHETYPE.generic;
  return [...list];
}

/** Canonical page map for an archetype (mirrors the generated SPA routes). */
export function pagesForArchetype(archetypeId) {
  const archetype = ARCHETYPES[archetypeId] || ARCHETYPES.generic;
  return [
    { route: '/', name: 'Home' },
    { route: '#/shop', name: archetype.labels.catalog },
    { route: '#/product/:slug', name: `${archetype.labels.item} detail` },
    ...(archetype.orderKind === 'cart'
      ? [{ route: '#/cart', name: 'Cart' }, { route: '#/checkout', name: 'Checkout' }, { route: '#/order/:reference', name: 'Order confirmation' }]
      : [{ route: '#/checkout', name: archetype.labels.checkout }, { route: '#/order/:reference', name: `${archetype.labels.order} confirmation` }]),
    { route: '#/track', name: archetype.labels.track },
    { route: '#/account', name: 'Account' },
    { route: '/admin', name: 'Admin console' },
  ];
}

/** SQLite entities/tables present in every generated app. */
export function entitiesForArchetype() {
  return ['users', 'sessions', 'categories', 'items', 'orders', 'order_items', 'subscribers', 'settings'];
}

/** Functional feature list derived from the modules actually generated. */
export function featuresForModules(modules) {
  const features = [];
  for (const id of modules || []) {
    const label = MODULE_FEATURE_LABELS[id];
    if (label && !features.includes(label)) features.push(label);
    if (features.length >= 10) break;
  }
  return features;
}

/** Clean a list of short strings against an optional allow-list. */
export function sanitizeStringList(rawValue, { maxItems = 10, maxLen = 120, allowed = null } = {}) {
  if (!Array.isArray(rawValue)) return [];
  const items = [];
  for (const entry of rawValue) {
    if (typeof entry !== 'string') continue;
    const value = cleanText(entry, maxLen);
    if (!value) continue;
    if (allowed && !allowed.includes(value)) continue;
    if (items.includes(value)) continue;
    items.push(value);
    if (items.length >= maxItems) break;
  }
  return items;
}

/** Clean a list of pages ({name, route} or plain strings). */
export function sanitizePages(rawValue, maxItems = 12) {
  if (!Array.isArray(rawValue)) return [];
  const pages = [];
  const seen = new Set();
  for (const entry of rawValue) {
    let name = '';
    let route = '';
    if (typeof entry === 'string') {
      name = cleanText(entry, 80);
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      name = cleanText(entry.name, 80);
      route = cleanText(entry.route, 80);
    }
    if (!name && route) name = route;
    if (!name) continue;
    const key = `${name}::${route}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pages.push({ name, route });
    if (pages.length >= maxItems) break;
  }
  return pages;
}

/**
 * Validate and whitelist an analysis object supplied by a caller. Returns null
 * when nothing meaningful is present. Only known, bounded fields survive.
 */
export function normalizeAnalysisInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  let meaningful = 0;

  const archetype = cleanText(raw.archetype, 30).toLowerCase();
  if (VALID_ARCHETYPES.includes(archetype)) {
    out.archetype = archetype;
    meaningful++;
  }

  const brandName = cleanHtmlText(raw.brandName, 60);
  if (brandName) {
    out.brandName = brandName;
    meaningful++;
  }

  const projectSlug = slugify(cleanText(raw.projectSlug, 80) || brandName);
  if (projectSlug) {
    out.projectSlug = projectSlug;
    meaningful++;
  }

  const currency = cleanText(raw.currency, 3).toUpperCase();
  if (isSupportedCurrency(currency)) {
    out.currency = currency;
    meaningful++;
  }

  const textFields = [
    ['tagline', 140, true],
    ['description', 500, true],
    ['audience', 300, false],
    ['summary', 600, false],
    ['stackRationale', 500, false],
    ['designBrief', 400, false],
  ];
  for (const [key, max, htmlBound] of textFields) {
    const value = htmlBound ? cleanHtmlText(raw[key], max) : cleanText(raw[key], max);
    if (value) {
      out[key] = value;
      meaningful++;
    }
  }

  const designDirection = cleanText(raw.designDirection, 400) || out.designBrief || '';
  if (designDirection) {
    out.designDirection = designDirection;
    if (!out.designBrief) out.designBrief = designDirection;
    meaningful++;
  }

  if (Array.isArray(raw.requirements)) {
    const items = [];
    for (const entry of raw.requirements) {
      const value = cleanText(entry, 180);
      if (!value || items.includes(value)) continue;
      items.push(value);
      if (items.length >= 10) break;
    }
    if (items.length) {
      out.requirements = items;
      meaningful++;
    }
  }

  const targetUsers = sanitizeStringList(raw.targetUsers, { maxItems: 8, maxLen: 100 });
  if (targetUsers.length) {
    out.targetUsers = targetUsers;
    meaningful++;
  }

  const pages = sanitizePages(raw.pages, 12);
  if (pages.length) {
    out.pages = pages;
    meaningful++;
  }

  const listFields = [
    ['modules', { maxItems: 20, maxLen: 40, allowed: MODULE_VOCABULARY }],
    ['entities', { maxItems: 20, maxLen: 60 }],
    ['features', { maxItems: 10, maxLen: 160 }],
  ];
  for (const [key, options] of listFields) {
    const items = sanitizeStringList(raw[key], options);
    if (items.length) {
      out[key] = items;
      meaningful++;
    }
  }

  if (!meaningful) return null;

  const source = cleanText(raw.source, 30).toLowerCase();
  if (ANALYSIS_SOURCES.includes(source)) out.source = source;
  const provider = cleanText(raw.provider, 40).toLowerCase();
  if (ANALYSIS_SOURCES.includes(provider)) out.provider = provider;
  const model = cleanText(raw.model, 120);
  if (model) out.model = model;

  // Only the built-in zero-dependency profile is supported by the generator.
  out.stackProfile = DEFAULT_STACK_PROFILE_ID;
  if (!out.stackRationale && raw.technology && typeof raw.technology === 'object') {
    const techRationale = cleanText(raw.technology.rationale, 500);
    if (techRationale) out.stackRationale = techRationale;
  }
  out.stackRationale = out.stackRationale || DEFAULT_STACK_RATIONALE;
  out.technology = buildTechnologyRecommendation(out.stackRationale);
  return out;
}

const MODULE_REQUIREMENTS = {
  catalog: (c) => `Publish ${c.labels.items.toLowerCase()} with descriptions, pricing and original artwork`,
  search: (c) => `Keyword search across ${c.labels.items.toLowerCase()}`,
  filters: () => 'Category and price filters with sorting and pagination',
  cart: () => 'Persistent cart with quantity controls and server-recalculated totals',
  checkout: () => 'Validated checkout that reprices on the server and records orders in SQLite',
  requests: () => 'Request form with server-side validation, confirmation and reference tracking',
  accounts: () => 'Customer registration, sign-in, sessions and account history',
  orders: (c) => `${c.labels.orders} lookup by reference and email with status tracking`,
  admin: (c) => `Admin console with KPI dashboard, ${c.labels.items.toLowerCase()} CRUD and status pipeline`,
  inventory: () => 'Stock tracking with low-stock indicators and oversell protection',
  customers: () => 'Customer overview with order and request history',
  settings: (c) => `Editable ${c.labels.catalog.toLowerCase()} settings and operator password rotation`,
  newsletter: () => 'Newsletter sign-up stored locally without outbound email',
};

/** Deterministic analysis used when no AI provider is configured or as fallback. */
export function buildOfflineAnalysis(plan) {
  const config = plan.config;
  const labels = config.labels || {};
  const requirements = [];
  for (const moduleId of plan.modules || []) {
    const builder = MODULE_REQUIREMENTS[moduleId];
    if (!builder) continue;
    const text = builder(config);
    if (text && !requirements.includes(text)) requirements.push(text);
    if (requirements.length >= 10) break;
  }
  if (!requirements.length) {
    requirements.push(`Manage ${labels.items?.toLowerCase?.() || 'catalog items'} and requests from one admin workspace`);
  }

  const archetype = plan.archetype;
  const design = config.design || {};
  const designBrief = [design.reference, design.notes].filter(Boolean).join(' — ')
    || 'Clean, content-led layout tailored to the business.';
  const modules = [...(plan.modules || config.modules || [])];

  return {
    archetype,
    archetypeLabel: plan.archetypeLabel,
    brandName: plan.brand,
    projectSlug: plan.projectSlug,
    currency: 'USD',
    tagline: config.tagline,
    description: config.description,
    audience: AUDIENCE_BY_ARCHETYPE[archetype] || `Customers and operators for ${plan.archetypeLabel}`,
    targetUsers: targetUsersForArchetype(archetype),
    summary: config.description,
    requirements,
    pages: pagesForArchetype(archetype),
    modules,
    entities: entitiesForArchetype(),
    features: featuresForModules(modules),
    designDirection: designBrief,
    designBrief,
    stackProfile: DEFAULT_STACK_PROFILE_ID,
    stackRationale: DEFAULT_STACK_RATIONALE,
    technology: buildTechnologyRecommendation(DEFAULT_STACK_RATIONALE),
    source: 'offline',
    provider: 'offline',
    model: 'deterministic',
  };
}

/** Short description of available archetypes for the provider prompt. */
export function describeArchetypesForPrompt() {
  return VALID_ARCHETYPES.map((id) => {
    const a = ARCHETYPES[id];
    return `- ${id}: ${a.label} — ${a.summary}`;
  }).join('\n');
}
