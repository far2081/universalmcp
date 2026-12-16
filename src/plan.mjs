import crypto from 'node:crypto';
import { ARCHETYPES, ARCHETYPE_ORDER, getArchetype } from './archetypes.mjs';
import {
  normalizeAnalysisInput, buildOfflineAnalysis, cleanHtmlText,
  pagesForArchetype, entitiesForArchetype, buildTechnologyRecommendation,
  DEFAULT_STACK_PROFILE_ID, DEFAULT_STACK_RATIONALE,
} from './requirements.mjs';
import { resolveTheme, configTheme, designForTheme, themeSummary } from './themes.mjs';

const normalize = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

function hashInt(text) {
  return parseInt(crypto.createHash('sha256').update(text).digest('hex').slice(0, 8), 16);
}

function scoreArchetype(prompt, archetype) {
  const text = normalize(prompt);
  let score = 0;
  const hits = [];
  for (const [keyword, weight] of archetype.keywords) {
    const pattern = new RegExp(`(^|[^a-z0-9])${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
    if (pattern.test(text)) {
      score += weight + (keyword.includes(' ') ? 3 : 0);
      hits.push(keyword);
    }
  }
  return { score, hits };
}

/** Pick an archetype from a free-text business request. */
export function detectArchetype(prompt) {
  const text = normalize(prompt);
  if (!text) return { id: 'generic', confidence: 0, hits: [], scores: {} };
  const scores = {};
  let best = { id: 'generic', score: 0, hits: [] };
  for (const id of ARCHETYPE_ORDER) {
    const { score, hits } = scoreArchetype(text, ARCHETYPES[id]);
    scores[id] = score;
    if (score > best.score) best = { id, score, hits };
  }
  const generic = scoreArchetype(text, ARCHETYPES.generic);
  if (best.score < 3) {
    return { id: 'generic', confidence: generic.score ? 0.35 : 0.2, hits: generic.hits, scores };
  }
  // Confidence: how clearly the winner leads the runner-up.
  const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const runnerUp = sorted[1]?.[1] || 0;
  const confidence = Math.min(0.99, 0.55 + (best.score - runnerUp) / Math.max(10, best.score) * 0.6);
  return { id: best.id, confidence: Number(confidence.toFixed(2)), hits: best.hits, scores };
}

export const SELECTABLE_ARCHETYPES = ARCHETYPE_ORDER.map((id) => ({
  id, label: ARCHETYPES[id].label, summary: ARCHETYPES[id].summary,
}));

export function slugify(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

/** Build a complete, deterministic generation plan from a prompt. */
export function buildPlan(prompt, options = {}) {
  const rawPrompt = String(prompt || '').trim();
  if (!rawPrompt) throw new Error('A project prompt is required, e.g. "Build me an online store".');
  const analysisInput = normalizeAnalysisInput(options.analysis);
  const detectedFromPrompt = detectArchetype(rawPrompt);
  let detected;
  if (options.archetype) {
    detected = { id: options.archetype, confidence: 1, hits: [options.archetype], scores: {} };
  } else if (analysisInput?.archetype) {
    detected = analysisInput.archetype === detectedFromPrompt.id
      ? detectedFromPrompt
      : { id: analysisInput.archetype, confidence: 0.85, hits: [], scores: detectedFromPrompt.scores };
  } else {
    detected = detectedFromPrompt;
  }
  const archetype = getArchetype(detected.id);
  const upper = rawPrompt.toUpperCase();
  if (upper.includes('WOODMART') && detected.id !== 'ecommerce') {
    throw new Error('WoodMart references require an ecommerce request.');
  }

  const seedBase = `${rawPrompt}::${archetype.id}`;
  const hash = hashInt(seedBase);
  const brand = options.name || analysisInput?.brandName || archetype.brandNames[hash % archetype.brandNames.length];
  const projectSlug = options.slug
    || (options.name ? slugify(options.name) : analysisInput?.projectSlug)
    || slugify(brand);
  const currency = options.currency || analysisInput?.currency || 'USD';
  const locale = currency === 'USD' ? 'en-US' : 'en-US';
  const tagline = cleanHtmlText(analysisInput?.tagline, 140) || archetype.hero.subtitle.split('.')[0] + '.';
  const description = cleanHtmlText(analysisInput?.description, 500) || archetype.summary;

  const selectedTheme = resolveTheme(archetype.id, options.theme);
  const pages = pagesForArchetype(archetype.id);

  const notice = archetype.orderKind === 'cart'
    ? 'Free shipping over $75 · 30-day returns'
    : `${archetype.label} · demo workspace with sample data`;

  const config = {
    id: archetype.id,
    archetype: archetype.id,
    archetypeLabel: archetype.label,
    name: brand,
    tagline,
    description,
    prompt: rawPrompt,
    locale,
    currency,
    theme: configTheme(selectedTheme),
    themeId: selectedTheme.id,
    themeName: selectedTheme.name,
    scheme: selectedTheme.scheme,
    labels: archetype.labels,
    modules: archetype.modules,
    orderKind: archetype.orderKind,
    orderPrefix: archetype.orderPrefix,
    requestNote: archetype.requestNote,
    statuses: archetype.statuses,
    categories: archetype.categories,
    hero: archetype.hero,
    banner: archetype.banner,
    features: archetype.features,
    fields: archetype.fields,
    notice,
    demo: true,
    demoNotice: 'Demo build · sample catalog and original generated artwork, not real inventory.',
    payment: {
      mode: 'demo',
      note: 'Checkout records orders without charging a card. Taking live payments requires your own Stripe/PayPal merchant credentials and a server-side integration.',
    },
    design: designForTheme(selectedTheme),
    nav: [
      { label: 'Home', href: '#/' },
      { label: archetype.labels.catalog, href: '#/shop' },
      { label: archetype.labels.track, href: '#/track' },
      { label: 'Account', href: '#/account' },
    ],
    build: {
      generator: 'universal-mcp-builder',
      generatorVersion: '1.0.0',
      createdAt: new Date().toISOString(),
      prompt: rawPrompt,
      confidence: detected.confidence,
      matchedKeywords: detected.hits,
    },
  };

  const plan = {
    prompt: rawPrompt,
    archetype: archetype.id,
    archetypeLabel: archetype.label,
    confidence: detected.confidence,
    matchedKeywords: detected.hits,
    scores: detected.scores,
    brand,
    projectSlug,
    currency,
    theme: themeSummary(selectedTheme),
    config,
    seed: {
      categories: archetype.categories,
      items: archetype.seedItems,
    },
    pages,
    modules: archetype.modules,
    entities: entitiesForArchetype(),
    stack: {
      profile: DEFAULT_STACK_PROFILE_ID,
      runtime: 'Node.js 22.5+ (built-in node:http and node:sqlite)',
      frontend: 'Vanilla ES modules + hand-written CSS (no build step)',
      database: 'SQLite (file-backed, WAL)',
      auth: 'scrypt password hashing + HttpOnly session cookies',
      dependencies: 'none at runtime',
      tests: 'node:test integration + unit tests',
      rationale: DEFAULT_STACK_RATIONALE,
    },
    imageStrategy: {
      mode: 'original-generated-svg',
      note: 'Deterministic original artwork generated locally; every file registered in public/images/manifest.json with its license and generator.',
      remoteSource: 'Optional Openverse (CC-licensed) download via the MCP image tool; disabled by default to stay offline-first.',
    },
    limits: [
      'No live payment processor is connected; checkout records orders only.',
      'No outbound email is sent (order/account notifications are in-app).',
      'Admin console is designed for a single store operator role.',
      'Demo catalog is sample data, not verified inventory.',
    ],
    createdAt: new Date().toISOString(),
  };

  // Effective requirements analysis: supplied analysis fields win where present,
  // with deterministic offline defaults filling the gaps. This object is safe
  // to persist because normalizeAnalysisInput already dropped unknown fields.
  const offline = buildOfflineAnalysis(plan);
  const designDirection = analysisInput?.designDirection || analysisInput?.designBrief
    || offline.designDirection || offline.designBrief;
  const effectiveAnalysis = {
    ...offline,
    ...(analysisInput || {}),
    archetype: archetype.id,
    archetypeLabel: archetype.label,
    brandName: brand,
    projectSlug,
    currency,
    tagline,
    description,
    // These fields describe the app that is actually generated, so they always
    // come from the selected archetype's plan rather than free-form provider text.
    pages: plan.pages,
    modules: [...plan.modules],
    entities: [...plan.entities],
    targetUsers: analysisInput?.targetUsers && analysisInput.targetUsers.length
      ? [...analysisInput.targetUsers]
      : offline.targetUsers,
    features: analysisInput?.features && analysisInput.features.length
      ? [...analysisInput.features]
      : offline.features,
    designDirection,
    designBrief: designDirection,
    stackProfile: DEFAULT_STACK_PROFILE_ID,
    source: analysisInput?.source || 'offline',
    provider: analysisInput?.provider || analysisInput?.source || 'offline',
    model: analysisInput?.model || 'deterministic',
  };
  effectiveAnalysis.requirements = Array.isArray(effectiveAnalysis.requirements) && effectiveAnalysis.requirements.length
    ? effectiveAnalysis.requirements
    : offline.requirements;
  effectiveAnalysis.stackRationale = effectiveAnalysis.stackRationale || DEFAULT_STACK_RATIONALE;
  effectiveAnalysis.technology = buildTechnologyRecommendation(effectiveAnalysis.stackRationale);

  plan.analysis = effectiveAnalysis;
  plan.requirements = effectiveAnalysis.requirements;
  plan.stack = { ...plan.stack, profile: effectiveAnalysis.stackProfile, rationale: effectiveAnalysis.stackRationale };
  plan.config.requirements = [...effectiveAnalysis.requirements];
  plan.config.stack = { profile: effectiveAnalysis.stackProfile, rationale: effectiveAnalysis.stackRationale };
  plan.config.analysis = {
    source: effectiveAnalysis.source,
    provider: effectiveAnalysis.provider,
    model: effectiveAnalysis.model,
    audience: effectiveAnalysis.audience,
    targetUsers: effectiveAnalysis.targetUsers,
    summary: effectiveAnalysis.summary,
    pages: effectiveAnalysis.pages,
    modules: effectiveAnalysis.modules,
    entities: effectiveAnalysis.entities,
    features: effectiveAnalysis.features,
    designDirection: effectiveAnalysis.designDirection,
    designBrief: effectiveAnalysis.designBrief,
    technology: effectiveAnalysis.technology,
  };
  return plan;
}
