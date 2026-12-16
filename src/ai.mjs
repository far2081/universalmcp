/**
 * Optional AI requirements analysis.
 *
 * Modes (configured through environment variables, never tool arguments):
 *   - offline (default): deterministic analysis derived from the existing planner
 *   - ollama: local Ollama server (/api/chat)
 *   - openai-compatible: any OpenAI-compatible /chat/completions endpoint
 *
 * API keys are read from BUILDER_AI_API_KEY only. They are never included in
 * errors, logs, analysis output, generated projects or tool responses. Provider
 * responses are validated into a strict, bounded shape before they are applied
 * to the real planning and generation pipeline. Any provider failure falls back
 * to the deterministic offline analysis and reports why.
 */
import { buildPlan } from './plan.mjs';
import { getArchetype } from './archetypes.mjs';
import {
  VALID_ARCHETYPES,
  MODULE_VOCABULARY,
  DEFAULT_STACK_PROFILE_ID,
  DEFAULT_STACK_RATIONALE,
  describeArchetypesForPrompt,
  buildOfflineAnalysis,
  normalizeAnalysisInput,
  pagesForArchetype,
  entitiesForArchetype,
  targetUsersForArchetype,
  featuresForModules,
  buildTechnologyRecommendation,
  cleanText,
  cleanHtmlText,
  slugify,
  isSupportedCurrency,
} from './requirements.mjs';

class ProviderError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProviderError';
    this.code = 'AI_PROVIDER';
  }
}

const PROVIDERS = ['offline', 'ollama', 'openai-compatible'];
const DEFAULT_TIMEOUT_MS = 45000;
const MAX_TOKENS = 900;

export const FREE_CLOUD_PRESETS = Object.freeze([
  Object.freeze({
    id: 'groq',
    label: 'Groq (Free tier · Llama 3.3 70B)',
    provider: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
  }),
  Object.freeze({
    id: 'gemini',
    label: 'Google Gemini (Free tier · Flash)',
    provider: 'openai-compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.0-flash',
  }),
  Object.freeze({
    id: 'github-models',
    label: 'GitHub Models (Free tier · GPT-4o mini)',
    provider: 'openai-compatible',
    baseUrl: 'https://models.inference.ai.azure.com',
    model: 'gpt-4o-mini',
  }),
  Object.freeze({
    id: 'openrouter-free',
    label: 'OpenRouter (Free models · Llama 3.3 70B)',
    provider: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
  }),
]);

function normalizeBaseUrl(raw, provider) {
  let value = cleanText(raw, 300);
  if (!value && provider === 'ollama') value = 'http://127.0.0.1:11434';
  if (!value) return { error: 'Base URL is required for the openai-compatible provider.' };
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { error: 'Base URL must be a valid http:// or https:// URL.' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { error: 'Base URL must use http:// or https://.' };
  }
  if (parsed.username || parsed.password) {
    return { error: 'Base URL must not contain a username or password.' };
  }
  if (parsed.search || parsed.hash) {
    return { error: 'Base URL must not contain a query string or fragment.' };
  }
  return { baseUrl: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}` };
}

/**
 * Read provider configuration from the environment. The returned object keeps
 * the API key in memory for the request only; callers must never serialize it.
 */
export function readAiConfig(env = process.env) {
  const rawProvider = cleanText(env.BUILDER_AI_PROVIDER, 40).toLowerCase();
  const requestedProvider = rawProvider || 'offline';
  let provider = requestedProvider === 'none' ? 'offline' : rawProvider === 'openai' ? 'openai-compatible' : requestedProvider;
  if (!PROVIDERS.includes(provider)) {
    return {
      provider: 'offline',
      requestedProvider: cleanText(requestedProvider, 40) || 'unknown',
      baseUrl: '',
      model: '',
      apiKey: '',
      timeoutMs: DEFAULT_TIMEOUT_MS,
      error: 'Unknown AI provider. Choose offline, ollama or openai-compatible.',
    };
  }
  if (provider === 'offline') {
    return {
      provider: 'offline',
      requestedProvider: 'offline',
      baseUrl: '',
      model: 'deterministic',
      apiKey: '',
      timeoutMs: 0,
      error: null,
    };
  }

  const base = normalizeBaseUrl(env.BUILDER_AI_BASE_URL, provider);
  const model = cleanText(env.BUILDER_AI_MODEL, 120);
  const apiKey = cleanText(env.BUILDER_AI_API_KEY, 600);
  const timeoutRaw = Number(env.BUILDER_AI_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutRaw)
    ? Math.max(3000, Math.min(120000, Math.round(timeoutRaw)))
    : DEFAULT_TIMEOUT_MS;

  let error = base.error || null;
  if (!error && !model) error = 'Model name is required for the selected AI provider.';
  return {
    provider,
    requestedProvider: provider,
    baseUrl: base.baseUrl || '',
    model,
    apiKey,
    timeoutMs,
    error,
  };
}

/** Safe, human-readable error text. Never includes raw provider bodies or headers. */
function safeProviderReason(err) {
  if (err instanceof ProviderError) return err.message;
  if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return 'AI provider request timed out.';
  }
  return 'AI provider request failed.';
}

async function requestChat(config, messages, { fetchImpl = globalThis.fetch, maxTokens = MAX_TOKENS } = {}) {
  if (typeof fetchImpl !== 'function') throw new ProviderError('No fetch implementation is available.');
  const timeoutMs = config.timeoutMs || DEFAULT_TIMEOUT_MS;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let url;
  let body;

  if (config.provider === 'ollama') {
    url = `${config.baseUrl}/api/chat`;
    body = {
      model: config.model,
      stream: false,
      format: 'json',
      options: { temperature: 0.2, num_predict: maxTokens },
      messages,
    };
  } else if (config.provider === 'openai-compatible') {
    url = `${config.baseUrl}/chat/completions`;
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    body = {
      model: config.model,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages,
    };
  } else {
    throw new ProviderError('The AI provider is offline.');
  }

  let response;
  try {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
      redirect: 'error',
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ProviderError(`AI provider did not respond within ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw new ProviderError('Could not reach the AI provider. Check that it is running and the base URL is correct.');
  }

  if (!response || !response.ok) {
    const status = response && Number.isInteger(response.status) ? response.status : 0;
    throw new ProviderError(status ? `AI provider returned HTTP ${status}.` : 'AI provider returned an invalid response.');
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new ProviderError('AI provider returned a non-JSON response.');
  }

  let content;
  if (config.provider === 'ollama') {
    content = data?.message?.content ?? data?.response;
  } else {
    const rawContent = data?.choices?.[0]?.message?.content;
    content = Array.isArray(rawContent)
      ? rawContent.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('')
      : rawContent;
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw new ProviderError('AI provider returned an empty response.');
  }
  return content;
}

function extractJsonObject(text) {
  if (text && typeof text === 'object' && !Array.isArray(text)) return text;
  let source = String(text ?? '').replace(/^\uFEFF/, '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(source);
  if (fenced) source = fenced[1].trim();
  const candidates = [source];
  const first = source.indexOf('{');
  const last = source.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(source.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* try the next candidate */ }
  }
  throw new ProviderError('AI provider returned an invalid JSON analysis.');
}

function buildAnalysisMessages(prompt, { baseline, forcedArchetype }) {
  const archetype = getArchetype(baseline.archetype);
  const system = [
    'You are the requirements analyst for Universal MCP Builder, a tool that generates small full-stack business apps.',
    'Return exactly ONE JSON object and nothing else (no markdown, no code fences, no commentary).',
    '',
    'Supported archetypes:',
    describeArchetypesForPrompt(),
    '',
    `Supported stack profiles: only "${DEFAULT_STACK_PROFILE_ID}" exists. Select it and explain why it fits the request.`,
    'Generator constraints you must respect:',
    '- Frontend is a config-driven vanilla JS + CSS app; backend is Node.js built-ins; database is SQLite; auth is customer accounts plus a single operator admin console.',
    '- Checkout records orders/requests in demo mode; there is no live payment processor, outbound email, multi-tenant SaaS or third-party integration.',
    `- Module ids: ${MODULE_VOCABULARY.join(', ')}. Only list modules the selected archetype supports.`,
    '- Pages and entities describe the generated app; the builder canonicalises them to the selected archetype\'s fixed routes and SQLite tables.',
    '- brandName must be original and must not use real trademarks. Use plain text, no HTML, no quotes that could break markup.',
    '- requirements must list 4 to 10 concrete capabilities, each tied to a supported module.',
    '- No secrets, credentials, code snippets or URLs in the output.',
    '',
    'JSON shape:',
    '{',
    `  "archetype": "one of ${VALID_ARCHETYPES.join(', ')}",`,
    '  "brandName": "original business name",',
    '  "projectSlug": "lowercase-kebab-case slug",',
    '  "currency": "3-letter ISO 4217 code such as USD",',
    '  "tagline": "short single-line tagline",',
    '  "description": "one or two sentence description for metadata",',
    '  "audience": "who the app serves",',
    '  "targetUsers": ["target user group", "..."],',
    '  "summary": "short requirements summary",',
    '  "requirements": ["concrete capability", "..."],',
    '  "pages": [{"name": "Home", "route": "/"}, "..."],',
    '  "modules": ["catalog", "admin", "..."],',
    '  "entities": ["items", "orders", "..."],',
    '  "features": ["short functional feature", "..."],',
    '  "designDirection": "original visual direction notes (no copyrighted themes)",',
    `  "stackProfile": "${DEFAULT_STACK_PROFILE_ID}",`,
    '  "stackRationale": "why this stack fits, including low resource use"',
    '}',
  ].join('\n');

  const hint = {
    detectedArchetype: baseline.archetype,
    detectedLabel: baseline.archetypeLabel,
    modulesForDetectedArchetype: baseline.config.modules,
    categoriesForDetectedArchetype: baseline.config.categories.map((c) => c.name),
    defaultBrandSuggestion: baseline.brand,
    defaultCurrency: 'USD',
  };
  const user = [
    `Business request: ${cleanText(prompt, 2000)}`,
    forcedArchetype
      ? `The operator explicitly selected archetype "${forcedArchetype}". Use it even if the wording suggests another type.`
      : `Deterministic keyword detection suggests "${baseline.archetype}" (${baseline.archetypeLabel}). Choose the best supported archetype for the request.`,
    `Deterministic context for honesty (archetype module lists are fixed by the template): ${JSON.stringify(hint)}`,
    'Analyse the request and return only the JSON object.',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function validateProviderAnalysis(raw, { baseline, forcedArchetype, provider, model }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ProviderError('AI provider returned an invalid analysis object.');
  }

  const archetype = forcedArchetype || cleanText(raw.archetype, 30).toLowerCase();
  if (!VALID_ARCHETYPES.includes(archetype)) {
    throw new ProviderError('AI provider returned an unsupported archetype.');
  }

  const brandName = cleanHtmlText(raw.brandName, 60);
  if (brandName.length < 2) {
    throw new ProviderError('AI provider returned an invalid brand name.');
  }

  const projectSlug = slugify(cleanText(raw.projectSlug, 80) || brandName).slice(0, 60);
  if (!projectSlug) {
    throw new ProviderError('AI provider returned an invalid project slug.');
  }

  const currencyRaw = cleanText(raw.currency, 3).toUpperCase() || 'USD';
  if (!isSupportedCurrency(currencyRaw)) {
    throw new ProviderError('AI provider returned an unsupported currency code.');
  }

  const tagline = cleanHtmlText(raw.tagline, 140) || baseline.config.tagline;
  const description = cleanHtmlText(raw.description, 500) || baseline.config.description;
  const audience = cleanText(raw.audience, 300) || `Customers and operators for ${getArchetype(archetype).label}.`;
  const summary = cleanText(raw.summary, 600) || description;

  if (!Array.isArray(raw.requirements)) {
    throw new ProviderError('AI provider returned no requirements list.');
  }
  const requirements = [];
  for (const entry of raw.requirements) {
    const value = cleanText(entry, 180);
    if (!value || requirements.includes(value)) continue;
    requirements.push(value);
    if (requirements.length >= 10) break;
  }
  if (!requirements.length) {
    throw new ProviderError('AI provider returned an empty requirements list.');
  }

  // Structured planning fields. When present they are validated strictly;
  // pages/modules/entities always resolve to the selected archetype's actual
  // generated shape so the analysis never over-promises unsupported pages.
  const selectedArchetype = getArchetype(archetype);
  const canonicalModules = [...selectedArchetype.modules];
  const canonicalPages = pagesForArchetype(archetype);
  const canonicalEntities = entitiesForArchetype();

  let targetUsers = targetUsersForArchetype(archetype);
  if (raw.targetUsers !== undefined) {
    if (!Array.isArray(raw.targetUsers) || raw.targetUsers.length === 0 || raw.targetUsers.length > 8) {
      throw new ProviderError('AI provider returned an invalid target users list.');
    }
    const cleaned = [];
    for (const entry of raw.targetUsers) {
      if (typeof entry !== 'string') throw new ProviderError('AI provider returned an invalid target user entry.');
      const value = cleanText(entry, 100);
      if (!value) throw new ProviderError('AI provider returned an empty target user entry.');
      if (!cleaned.includes(value)) cleaned.push(value);
    }
    if (!cleaned.length) throw new ProviderError('AI provider returned an empty target users list.');
    targetUsers = cleaned;
  }

  if (raw.pages !== undefined) {
    if (!Array.isArray(raw.pages) || raw.pages.length === 0 || raw.pages.length > 15) {
      throw new ProviderError('AI provider returned an invalid pages list.');
    }
    for (const entry of raw.pages) {
      if (typeof entry === 'string') {
        if (!cleanText(entry, 80)) throw new ProviderError('AI provider returned an empty page entry.');
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        if (!cleanText(entry.name, 80) && !cleanText(entry.route, 80)) {
          throw new ProviderError('AI provider returned an empty page entry.');
        }
      } else {
        throw new ProviderError('AI provider returned an invalid page entry.');
      }
    }
  }

  if (raw.modules !== undefined) {
    if (!Array.isArray(raw.modules) || raw.modules.length === 0 || raw.modules.length > 20) {
      throw new ProviderError('AI provider returned an invalid modules list.');
    }
    for (const entry of raw.modules) {
      const id = typeof entry === 'string' ? entry.trim().toLowerCase() : '';
      if (!MODULE_VOCABULARY.includes(id)) {
        throw new ProviderError('AI provider returned an unsupported module.');
      }
      if (!canonicalModules.includes(id)) {
        throw new ProviderError('AI provider returned a module the selected archetype does not support.');
      }
    }
  }

  if (raw.entities !== undefined) {
    if (!Array.isArray(raw.entities) || raw.entities.length === 0 || raw.entities.length > 20) {
      throw new ProviderError('AI provider returned an invalid entities list.');
    }
    for (const entry of raw.entities) {
      if (typeof entry !== 'string' || !cleanText(entry, 60)) {
        throw new ProviderError('AI provider returned an invalid entity entry.');
      }
    }
  }

  let features = featuresForModules(canonicalModules);
  if (raw.features !== undefined) {
    if (!Array.isArray(raw.features) || raw.features.length === 0 || raw.features.length > 10) {
      throw new ProviderError('AI provider returned an invalid features list.');
    }
    const cleaned = [];
    for (const entry of raw.features) {
      if (typeof entry !== 'string') throw new ProviderError('AI provider returned an invalid feature entry.');
      const value = cleanText(entry, 160);
      if (!value) throw new ProviderError('AI provider returned an empty feature entry.');
      if (!cleaned.includes(value)) cleaned.push(value);
    }
    if (!cleaned.length) throw new ProviderError('AI provider returned an empty features list.');
    features = cleaned;
  }

  if (raw.designDirection !== undefined && typeof raw.designDirection !== 'string') {
    throw new ProviderError('AI provider returned an invalid design direction.');
  }
  if (raw.designBrief !== undefined && typeof raw.designBrief !== 'string') {
    throw new ProviderError('AI provider returned an invalid design direction.');
  }
  if (raw.stackRationale !== undefined && typeof raw.stackRationale !== 'string') {
    throw new ProviderError('AI provider returned an invalid technology rationale.');
  }

  const stackProfile = cleanText(raw.stackProfile, 60);
  if (stackProfile !== DEFAULT_STACK_PROFILE_ID) {
    throw new ProviderError('AI provider selected an unsupported stack profile.');
  }
  const stackRationale = cleanText(raw.stackRationale, 500) || DEFAULT_STACK_RATIONALE;
  const designDirection = cleanText(raw.designDirection, 400)
    || cleanText(raw.designBrief, 400)
    || selectedArchetype.design?.notes
    || 'Clean, content-led layout tailored to the business.';

  return normalizeAnalysisInput({
    archetype,
    brandName,
    projectSlug,
    currency: currencyRaw,
    tagline,
    description,
    audience,
    targetUsers,
    summary,
    requirements,
    pages: canonicalPages,
    modules: canonicalModules,
    entities: canonicalEntities,
    features,
    designDirection,
    designBrief: designDirection,
    stackProfile,
    stackRationale,
    source: provider,
    provider,
    model,
  }) || {
    archetype,
    archetypeLabel: selectedArchetype.label,
    brandName,
    projectSlug,
    currency: currencyRaw,
    tagline,
    description,
    audience,
    targetUsers,
    summary,
    requirements,
    pages: canonicalPages,
    modules: canonicalModules,
    entities: canonicalEntities,
    features,
    designDirection,
    designBrief: designDirection,
    stackProfile: DEFAULT_STACK_PROFILE_ID,
    stackRationale,
    technology: { ...buildTechnologyRecommendation(stackRationale), profile: DEFAULT_STACK_PROFILE_ID },
    source: provider,
    provider,
    model,
  };
}

function generationFromAnalysis(analysis) {
  return {
    archetype: analysis.archetype,
    archetypeLabel: analysis.archetypeLabel || getArchetype(analysis.archetype).label,
    name: analysis.brandName,
    slug: analysis.projectSlug,
    currency: analysis.currency,
    tagline: analysis.tagline,
    description: analysis.description,
  };
}

function baselineSummary(baseline) {
  return {
    detectedArchetype: baseline.archetype,
    detectedLabel: baseline.archetypeLabel,
    confidence: baseline.confidence,
    matchedKeywords: baseline.matchedKeywords,
    modules: baseline.modules,
    categories: baseline.config.categories.map((c) => c.name),
    defaultBrand: baseline.brand,
    stackProfile: DEFAULT_STACK_PROFILE_ID,
  };
}

/** Add the display label to an analysis object without changing stored fields. */
function withLabel(analysis) {
  const archetype = analysis.archetype;
  return {
    ...analysis,
    archetypeLabel: getArchetype(archetype).label,
  };
}

function offlineResult(baseline, offline, extraProvider = {}, notice) {
  const analysis = withLabel(offline);
  return {
    ok: true,
    mode: 'offline',
    provider: extraProvider,
    analysis,
    generation: generationFromAnalysis(analysis),
    baseline: baselineSummary(baseline),
    ...(notice ? { notice } : {}),
  };
}

/**
 * Analyse a natural-language request into structured requirements and a
 * technology rationale. Always resolves with a usable analysis for a valid
 * prompt: provider failures fall back to the deterministic offline result.
 */
export async function analyzeProject({
  prompt,
  archetype,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const baseline = buildPlan(prompt, { archetype });
  const offline = buildOfflineAnalysis(baseline);
  const config = readAiConfig(env);
  const forcedArchetype = archetype && VALID_ARCHETYPES.includes(archetype) ? archetype : null;

  if (config.error) {
    return offlineResult(baseline, offline, {
      id: 'offline',
      model: 'deterministic',
      requestedProvider: config.requestedProvider || 'offline',
      fallback: true,
      fallbackReason: config.error,
      durationMs: 0,
    }, `Used deterministic offline analysis: ${config.error}`);
  }

  if (config.provider === 'offline') {
    return offlineResult(baseline, offline, {
      id: 'offline',
      model: 'deterministic',
      fallback: false,
      durationMs: 0,
    });
  }

  const started = Date.now();
  try {
    const messages = buildAnalysisMessages(prompt, { baseline, forcedArchetype });
    let content = await requestChat(config, messages, { fetchImpl });
    // Defensive: never let a provider echo the configured API key back into
    // analysis output, logs or generated projects.
    if (config.apiKey) content = content.split(config.apiKey).join('[redacted]');
    const raw = extractJsonObject(content);
    const analysis = withLabel(validateProviderAnalysis(raw, {
      baseline,
      forcedArchetype,
      provider: config.provider,
      model: config.model,
    }));
    return {
      ok: true,
      mode: config.provider,
      provider: {
        id: config.provider,
        model: config.model,
        fallback: false,
        durationMs: Date.now() - started,
      },
      analysis,
      generation: generationFromAnalysis(analysis),
      baseline: baselineSummary(baseline),
    };
  } catch (err) {
    const reason = safeProviderReason(err);
    return offlineResult(baseline, offline, {
      id: 'offline',
      model: 'deterministic',
      requestedProvider: config.provider,
      requestedModel: config.model,
      fallback: true,
      fallbackReason: reason,
      durationMs: Date.now() - started,
    }, `Used deterministic offline analysis after the AI provider failed: ${reason}`);
  }
}

/**
 * Probe the configured provider with a tiny request. Returns configuration or
 * connectivity errors as data (never throws for provider failures) and never
 * includes credentials.
 */
export async function testAiProvider({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const config = readAiConfig(env);
  if (config.error) {
    return {
      ok: false,
      provider: config.requestedProvider || config.provider || 'offline',
      error: config.error,
    };
  }
  if (config.provider === 'offline') {
    return {
      ok: true,
      provider: 'offline',
      mode: 'offline',
      model: 'deterministic',
      latencyMs: 0,
      message: 'Offline deterministic mode is active. No external AI provider is configured.',
    };
  }

  const started = Date.now();
  try {
    await requestChat(config, [
      { role: 'user', content: 'Reply with a short JSON object confirming you are ready.' },
    ], { fetchImpl, maxTokens: 24 });
    return {
      ok: true,
      provider: config.provider,
      model: config.model,
      latencyMs: Date.now() - started,
      message: 'AI provider responded successfully.',
    };
  } catch (err) {
    return {
      ok: false,
      provider: config.provider,
      model: config.model,
      latencyMs: Date.now() - started,
      error: safeProviderReason(err),
    };
  }
}
