/**
 * Universal MCP Builder — Desktop Renderer Application
 *
 * Drives the desktop UI. All builder operations go through window.builderAPI
 * (the preload bridge), which invokes the Electron main process, which in turn
 * talks to the existing MCP stdio server. No builder source is imported here.
 * API keys live only in the main process and are never requested back by the
 * renderer; the settings form only receives booleans describing key storage.
 */

import { THEME_CATALOG } from './theme-catalog.mjs';

const THEME_STORAGE_KEY = 'umb:theme:selected';
const THEME_FILTER_KEY = 'umb:theme:filter';

const state = {
  mcpReady: false,
  tools: [],
  archetypes: [],
  themes: THEME_CATALOG,
  selectedThemeId: null,
  themeFilter: 'all',
  projects: [],
  currentSection: 'dashboard',
  buildSteps: [
    { name: 'analyze', label: 'Analyze requirements', status: 'pending' },
    { name: 'scaffold', label: 'Scaffold project', status: 'pending' },
    { name: 'images', label: 'Generate artwork', status: 'pending' },
    { name: 'database', label: 'Seed database', status: 'pending' },
    { name: 'verify', label: 'Static check + tests', status: 'pending' },
    { name: 'repair', label: 'Repair (if needed)', status: 'pending' },
  ],
  currentBuild: null,
  previewUrl: null,
  analysis: null,
  analysisKey: null,
  analyzing: false,
  aiSettings: null,
  aiBusy: false,
};

const SECTION_TITLES = {
  dashboard: 'Dashboard',
  'new-project': 'New Project',
  'existing-projects': 'Existing Projects',
  'build-logs': 'Build Logs',
  'ai-settings': 'AI Settings',
};

/* ------------------------------------------------------------------ */
/* DOM elements                                                       */
/* ------------------------------------------------------------------ */

const els = {
  pageTitle: document.getElementById('page-title'),
  mcpStatus: document.getElementById('mcp-status'),
  statProjects: document.getElementById('stat-projects'),
  statBuilder: document.getElementById('stat-builder'),
  archetypeList: document.getElementById('archetype-list'),
  inputPrompt: document.getElementById('input-prompt'),
  inputDir: document.getElementById('input-dir'),
  inputArchetype: document.getElementById('input-archetype'),
  inputImages: document.getElementById('input-images'),
  inputAdminEmail: document.getElementById('input-admin-email'),
  themeFilters: document.getElementById('theme-filters'),
  themeGallery: document.getElementById('theme-gallery'),
  themeSelectedLabel: document.getElementById('theme-selected-label'),
  btnNewProject: document.getElementById('btn-new-project'),
  btnRefresh: document.getElementById('btn-refresh'),
  btnBrowseDir: document.getElementById('btn-browse-dir'),
  projectsContainer: document.getElementById('projects-table-container'),
  buildLog: document.getElementById('build-log'),
  btnClearLogs: document.getElementById('btn-clear-logs'),
  progressOverlay: document.getElementById('progress-overlay'),
  progressSteps: document.getElementById('progress-steps'),
  progressFill: document.getElementById('progress-fill'),
  progressText: document.getElementById('progress-text'),
  progressDetails: document.getElementById('progress-details'),
  previewOverlay: document.getElementById('preview-overlay'),
  previewFrame: document.getElementById('preview-frame'),
  analysisStatus: document.getElementById('analysis-status'),
  analysisProviderBadge: document.getElementById('analysis-provider-badge'),
  analysisEmpty: document.getElementById('analysis-empty'),
  analysisResult: document.getElementById('analysis-result'),
  analysisArchetype: document.getElementById('analysis-archetype'),
  analysisBrand: document.getElementById('analysis-brand'),
  analysisSlug: document.getElementById('analysis-slug'),
  analysisCurrency: document.getElementById('analysis-currency'),
  analysisTagline: document.getElementById('analysis-tagline'),
  analysisAudience: document.getElementById('analysis-audience'),
  analysisSummary: document.getElementById('analysis-summary'),
  analysisTargetUsers: document.getElementById('analysis-target-users'),
  analysisRequirements: document.getElementById('analysis-requirements'),
  analysisFeatures: document.getElementById('analysis-features'),
  analysisPages: document.getElementById('analysis-pages'),
  analysisModules: document.getElementById('analysis-modules'),
  analysisEntities: document.getElementById('analysis-entities'),
  analysisDesign: document.getElementById('analysis-design'),
  analysisStack: document.getElementById('analysis-stack'),
  analysisNotice: document.getElementById('analysis-notice'),
  aiProvider: document.getElementById('ai-provider'),
  aiCloudPreset: document.getElementById('ai-cloud-preset'),
  aiConnectionFields: document.getElementById('ai-connection-fields'),
  aiBaseUrl: document.getElementById('ai-base-url'),
  aiModel: document.getElementById('ai-model'),
  aiApiKey: document.getElementById('ai-api-key'),
  aiKeyStatus: document.getElementById('ai-key-status'),
  aiSettingsStatus: document.getElementById('ai-settings-status'),
};

const sections = document.querySelectorAll('.section');
const navItems = document.querySelectorAll('.nav-item');

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const CLOUD_PRESETS = {
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash' },
  'github-models': { baseUrl: 'https://models.inference.ai.azure.com', model: 'gpt-4o-mini' },
  'openrouter-free': { baseUrl: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct:free' },
};

function providerDisplayName(provider) {
  if (provider === 'openai-compatible') return 'Free Cloud AI';
  return 'Offline deterministic';
}

function providerBadgeText(provider) {
  if (provider === 'openai-compatible') return 'Cloud AI';
  return 'Offline';
}

function providerBaseStatus(settings) {
  const provider = settings && settings.provider ? settings.provider : 'offline';
  if (provider === 'offline') return 'Offline deterministic mode is active — no network or account needed.';
  return 'Requests go directly from the builder engine to your configured cloud endpoint.';
}

function escapeHtml(value) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (ch) => map[ch]);
}

/* ------------------------------------------------------------------ */
/* MCP connection status indicator                                    */
/* ------------------------------------------------------------------ */

function updateMcpStatus(connected, isError = false) {
  if (!els.mcpStatus) return;
  els.mcpStatus.classList.remove('online', 'offline', 'error');
  if (isError) {
    els.mcpStatus.classList.add('error');
  } else {
    els.mcpStatus.classList.add(connected ? 'online' : 'offline');
  }
  const label = els.mcpStatus.querySelector('.status-label');
  if (label) {
    label.textContent = connected ? 'Builder engine online' : 'Builder engine offline';
  }
}

/* ------------------------------------------------------------------ */
/* Logging                                                            */
/* ------------------------------------------------------------------ */

function log(message, level = 'info') {
  const entry = document.createElement('div');
  entry.className = `log-entry log-${level}`;
  const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  entry.textContent = `[${ts}] ${message}`;
  els.buildLog.appendChild(entry);
  els.buildLog.scrollTop = els.buildLog.scrollHeight;
}

function clearLogs() {
  els.buildLog.innerHTML = '<div class="log-entry log-info">Logs cleared.</div>';
}

/* ------------------------------------------------------------------ */
/* Section navigation                                                 */
/* ------------------------------------------------------------------ */

function showSection(sectionId) {
  sections.forEach((s) => s.classList.remove('active'));
  navItems.forEach((n) => n.classList.remove('active'));

  const section = document.getElementById(`section-${sectionId}`);
  const nav = document.querySelector(`.nav-item[data-section="${sectionId}"]`);

  if (section) section.classList.add('active');
  if (nav) nav.classList.add('active');

  state.currentSection = sectionId;
  els.pageTitle.textContent = SECTION_TITLES[sectionId] || sectionId;

  if (sectionId === 'existing-projects') app.listExistingProjects();
  if (sectionId === 'dashboard') app.refreshDashboard();
  if (sectionId === 'ai-settings') app.loadAiSettings();
}

navItems.forEach((item) => {
  item.addEventListener('click', (e) => {
    e.preventDefault();
    showSection(item.dataset.section);
  });
});

/* ------------------------------------------------------------------ */
/* Application logic                                                  */
/* ------------------------------------------------------------------ */

const app = {
  init() {
    // MCP events from main process
    window.builderAPI.onMcpReady((payload) => {
      state.mcpReady = true;
      updateMcpStatus(true);
      log('Builder engine connected.');
      app.loadArchetypes();
      app.refreshDashboard();
      app.refreshAnalysisBadge();
    });

    window.builderAPI.onMcpTools((payload) => {
      state.tools = payload.tools;
      log(`Loaded ${state.tools.length} builder tools.`);
    });

    window.builderAPI.onMcpError((payload) => {
      updateMcpStatus(false);
      log(`Builder engine error: ${payload.error}`, 'error');
    });

    window.builderAPI.onMcpClosed((payload) => {
      state.mcpReady = false;
      updateMcpStatus(false);
      log(`Builder engine closed (code ${payload.code}).`, 'warn');
    });

    // UI bindings
    els.btnNewProject.addEventListener('click', (e) => { e.preventDefault(); showSection('new-project'); });
    els.btnRefresh.addEventListener('click', () => app.refreshDashboard());
    els.btnBrowseDir.addEventListener('click', async () => {
      const result = await window.builderAPI.showOpenDialog({
        properties: ['openDirectory', 'createDirectory'],
        title: 'Select project directory',
      });
      if (!result.canceled && result.filePaths[0]) {
        els.inputDir.value = result.filePaths[0];
      }
    });
    els.inputPrompt.addEventListener('input', () => app.markAnalysisStale());
    els.inputArchetype.addEventListener('change', () => { app.markAnalysisStale(); app.onArchetypeChange(); });
    els.aiProvider.addEventListener('change', () => app.updateAiFormState());
    if (els.aiCloudPreset) els.aiCloudPreset.addEventListener('change', () => app.applyCloudPreset());

    // CSP-safe event delegation: no inline event handlers in HTML or injected markup.
    document.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-action]');
      if (!trigger) return;
      event.preventDefault();
      const actions = {
        'new-project': () => app.openNewProject(),
        'browse-projects': () => app.listExistingProjects(),
        'open-workspace': () => app.openWorkspace(),
        'reset-form': () => app.resetForm(),
        'create-project': () => app.createProject(),
        'analyze-prompt': () => app.analyzePrompt(),
        'clear-logs': () => clearLogs(),
        'hide-progress': () => app.hideProgress(),
        'hide-preview': () => app.hidePreview(),
        'stop-preview': () => app.stopPreview(),
        'open-preview-url': () => app.openPreviewUrl(),
        'open-folder': () => app.openProjectFolder(trigger.dataset.project),
        'preview-project': () => app.previewProject(trigger.dataset.project),
        'verify-project': () => app.verifyProject(trigger.dataset.project),
        'save-ai-settings': () => app.saveAiSettings(),
        'test-ai-provider': () => app.testAiProvider(),
        'clear-ai-key': () => app.clearAiKey(),
        'select-theme': () => app.selectTheme(trigger.dataset.themeId),
        'filter-themes': () => app.setThemeFilter(trigger.dataset.filter),
      };
      const handler = actions[trigger.dataset.action];
      if (handler) handler();
    });

    log('Desktop ready. Waiting for builder engine…');
    updateMcpStatus(false);
    app.initThemes();
    app.updateAiFormState();
    app.loadAiSettings();
  },

  async loadArchetypes() {
    // Static catalog of supported archetypes; populated as soon as the engine connects.
    const archetypeNames = ['ecommerce', 'school', 'hospital', 'restaurant', 'crm', 'erp', 'inventory', 'generic'];
    const labels = {
      ecommerce: 'Online Store',
      school: 'School Management System',
      hospital: 'Hospital Management System',
      restaurant: 'Restaurant Management System',
      crm: 'CRM',
      erp: 'ERP',
      inventory: 'Inventory Management',
      generic: 'Business Software',
    };
    const descriptions = {
      ecommerce: 'Storefront, cart, checkout, customer accounts, inventory.',
      school: 'Program catalog, admissions, admin workspace.',
      hospital: 'Clinic services, appointments, patient records.',
      restaurant: 'Menu, table reservations, admin pass.',
      crm: 'Leads, deals, pipeline, contacts.',
      erp: 'Catalog, sales orders, stock, reporting.',
      inventory: 'Stock control, locations, movements.',
      generic: 'Service catalog, request intake, admin.',
    };
    state.archetypes = archetypeNames.map((id) => ({
      id,
      label: labels[id] || id,
      description: descriptions[id] || '',
    }));
    app.renderArchetypes();
    app.populateArchetypeSelect();
  },

  renderArchetypes() {
    els.archetypeList.innerHTML = state.archetypes.map((a) => `
      <div class="archetype-item" title="${escapeHtml(a.description)}">
        <div class="archetype-id">${escapeHtml(a.id)}</div>
        <div class="archetype-name">${escapeHtml(a.label)}</div>
        <div class="archetype-desc">${escapeHtml(a.description)}</div>
      </div>
    `).join('');
  },

  populateArchetypeSelect() {
    els.inputArchetype.innerHTML = '<option value="">Auto-detect</option>' +
      state.archetypes.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.label)}</option>`).join('');
  },

  async refreshDashboard() {
    try {
      const tools = await window.builderAPI.listTools();
      if (Array.isArray(tools)) state.tools = tools;
      els.statProjects.textContent = String(state.projects.length);
      els.statBuilder.textContent = state.mcpReady ? 'Online' : 'Offline';
    } catch (err) {
      els.statProjects.textContent = String(state.projects.length);
      els.statBuilder.textContent = state.mcpReady ? 'Online' : 'Offline';
    }
  },

  async listExistingProjects() {
    // The packaged workspace is Documents/Universal MCP Builder, not the repo's
    // examples directory, so the known example project is only a dev fallback.
    try {
      const result = await window.builderAPI.projectStatus('examples/online-store');
      const data = result || {};
      if (!data.ok) throw new Error(data.error || 'Example project not available');
      state.projects = [
        {
          name: data.name || 'Harbor & Pine',
          archetype: data.archetype || 'ecommerce',
          dir: 'examples/online-store',
          files: typeof data.files === 'number' ? data.files : 0,
          images: data.images ? data.images.count : 0,
          verified: Boolean(data.lastBuild && data.lastBuild.verified),
        },
      ];
    } catch (err) {
      state.projects = [];
    }
    app.renderProjects();
  },

  renderProjects() {
    if (!state.projects || state.projects.length === 0) {
      els.projectsContainer.innerHTML = '<div class="placeholder">No projects found yet. Generate one from New Project.</div>';
      return;
    }

    const html = `
      <table>
        <thead>
          <tr>
            <th>Project</th>
            <th>Archetype</th>
            <th>Directory</th>
            <th>Files</th>
            <th>Images</th>
            <th>Verified</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${state.projects.map((p) => `
            <tr>
              <td>
                <div class="project-name">${escapeHtml(p.name)}</div>
              </td>
              <td><span class="badge badge-archetype">${escapeHtml(p.archetype)}</span></td>
              <td class="project-dir">${escapeHtml(p.dir)}</td>
              <td>${Number(p.files) || 0}</td>
              <td>${Number(p.images) || 0}</td>
              <td>
                <span class="badge badge-${p.verified ? 'verification-pass' : 'verification-fail'}">
                  ${p.verified ? 'Verified' : 'Not verified'}
                </span>
              </td>
              <td class="td-actions">
                <button class="btn-icon" data-action="open-folder" data-project="${escapeHtml(p.dir)}" title="Open folder">⇗</button>
                <button class="btn-icon" data-action="preview-project" data-project="${escapeHtml(p.dir)}" title="Preview">▶</button>
                <button class="btn-icon" data-action="verify-project" data-project="${escapeHtml(p.dir)}" title="Verify">✓</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    els.projectsContainer.innerHTML = html;
  },

  openNewProject() {
    showSection('new-project');
    els.inputPrompt.focus();
  },

  resetForm() {
    els.inputPrompt.value = '';
    els.inputDir.value = '';
    els.inputArchetype.value = '';
    els.inputImages.value = 'generated';
    els.inputAdminEmail.value = '';
    state.analysis = null;
    state.analysisKey = null;
    state.themeFilter = 'all';
    app.renderThemeFilters();
    app.renderThemeGallery();
    app.showAnalysisPlaceholder();
  },

  /* ------------------------------------------------------------------ */
  /* Requirements analysis UI                                           */
  /* ------------------------------------------------------------------ */

  currentAnalysisKey() {
    return `${els.inputPrompt.value.trim()}::${els.inputArchetype.value || ''}`;
  },

  refreshAnalysisBadge() {
    if (!els.analysisProviderBadge) return;
    if (state.analysis && state.analysis.ok) {
      els.analysisProviderBadge.textContent = providerBadgeText(state.analysis.mode);
    } else {
      const provider = state.aiSettings && state.aiSettings.provider ? state.aiSettings.provider : 'offline';
      els.analysisProviderBadge.textContent = providerBadgeText(provider);
    }
  },

  showAnalysisPlaceholder(statusText) {
    if (!els.analysisResult) return;
    els.analysisResult.classList.add('hidden');
    els.analysisEmpty.classList.remove('hidden');
    const provider = state.aiSettings && state.aiSettings.provider ? state.aiSettings.provider : 'offline';
    els.analysisProviderBadge.textContent = providerBadgeText(provider);
    els.analysisStatus.textContent = statusText || (
      provider === 'offline'
        ? 'Offline deterministic analysis is ready. Click Analyze to review requirements and technology selection before generating.'
        : `Analysis will use ${providerDisplayName(provider)}. Click Analyze to review requirements and technology selection before generating.`
    );
  },

  markAnalysisStale() {
    if (!state.analysisKey) return;
    if (state.analysisKey === app.currentAnalysisKey()) return;
    state.analysis = null;
    state.analysisKey = null;
    els.analysisResult.classList.add('hidden');
    els.analysisEmpty.classList.remove('hidden');
    app.refreshAnalysisBadge();
    els.analysisStatus.textContent = 'Request changed — analysis will refresh when you generate.';
  },

  renderAnalysis(result) {
    const a = (result && result.analysis) || {};
    const providerInfo = (result && result.provider) || {};
    const modeLabel = result && result.mode === 'offline' ? 'Offline' : providerBadgeText(result && result.mode);
    const modelText = result && result.mode !== 'offline' && providerInfo.model ? ` · ${providerInfo.model}` : '';
    const durationText = Number.isFinite(providerInfo.durationMs) ? ` · ${providerInfo.durationMs} ms` : '';
    els.analysisStatus.textContent = `Analysis ready · ${modeLabel}${modelText}${durationText}`;
    els.analysisProviderBadge.textContent = modeLabel;
    els.analysisEmpty.classList.add('hidden');
    els.analysisResult.classList.remove('hidden');

    els.analysisArchetype.textContent = `${a.archetypeLabel || a.archetype || '—'} (${a.archetype || '—'})`;
    els.analysisBrand.textContent = a.brandName || '—';
    els.analysisSlug.textContent = a.projectSlug || '—';
    els.analysisCurrency.textContent = a.currency || 'USD';
    els.analysisTagline.textContent = a.tagline || '—';
    els.analysisAudience.textContent = a.audience || '—';
    els.analysisSummary.textContent = a.summary || a.description || '—';

    const renderList = (target, items) => {
      if (!target) return;
      target.replaceChildren(...items.map((item) => {
        const li = document.createElement('li');
        li.textContent = item;
        return li;
      }));
    };
    const renderChips = (target, items) => {
      if (!target) return;
      target.replaceChildren(...items.map((item) => {
        const chip = document.createElement('span');
        chip.className = 'analysis-chip';
        chip.textContent = item;
        return chip;
      }));
    };

    const requirements = Array.isArray(a.requirements) ? a.requirements : [];
    renderList(els.analysisRequirements, requirements);
    const features = Array.isArray(a.features) ? a.features : [];
    renderList(els.analysisFeatures, features.length ? features : ['Derived from the supported modules during generation']);
    const targetUsers = Array.isArray(a.targetUsers) && a.targetUsers.length
      ? a.targetUsers
      : (a.audience ? [a.audience] : []);
    renderChips(els.analysisTargetUsers, targetUsers);
    const pages = (Array.isArray(a.pages) ? a.pages : []).map((page) => {
      if (typeof page === 'string') return page;
      return page.route ? `${page.name} (${page.route})` : (page.name || '');
    }).filter(Boolean);
    renderChips(els.analysisPages, pages);
    renderChips(els.analysisModules, Array.isArray(a.modules) ? a.modules : []);
    renderChips(els.analysisEntities, Array.isArray(a.entities) ? a.entities : []);
    els.analysisDesign.textContent = a.designDirection || a.designBrief || '—';
    const technology = a.technology || {};
    const techRationale = a.stackRationale || technology.rationale || '';
    els.analysisStack.textContent = `${a.stackProfile || technology.profile || 'node-sqlite-zero-deps'} — ${techRationale}`;

    const fallbackReason = providerInfo.fallbackReason ? `: ${providerInfo.fallbackReason}` : '';
    const noticeText = (result && result.notice)
      || (providerInfo.fallback ? `Used deterministic offline analysis after the AI provider failed${fallbackReason}` : '');
    if (noticeText) {
      els.analysisNotice.textContent = noticeText;
      els.analysisNotice.classList.remove('hidden');
    } else {
      els.analysisNotice.textContent = '';
      els.analysisNotice.classList.add('hidden');
    }
  },

  async analyzePrompt(silent = false) {
    const prompt = els.inputPrompt.value.trim();
    if (!prompt) {
      if (!silent) {
        log('Please enter a business request before analyzing.', 'warn');
        els.inputPrompt.focus();
      }
      return null;
    }
    if (state.analyzing) return null;
    const key = app.currentAnalysisKey();
    const archetype = els.inputArchetype.value || undefined;
    state.analyzing = true;
    els.analysisStatus.textContent = 'Analyzing requirements…';
    if (!silent) log(`Analyzing requirements: "${prompt}"`);
    try {
      const result = await window.builderAPI.analyzeProject(prompt, archetype);
      if (!result || !result.ok || !result.analysis) {
        const message = (result && result.error) || 'Analysis failed.';
        state.analysis = null;
        state.analysisKey = null;
        els.analysisResult.classList.add('hidden');
        els.analysisEmpty.classList.remove('hidden');
        els.analysisStatus.textContent = message;
        if (!silent) log(`Analysis failed: ${message}`, 'error');
        return null;
      }
      if (app.currentAnalysisKey() !== key) {
        state.analysis = null;
        state.analysisKey = null;
        els.analysisStatus.textContent = 'Request changed during analysis — run Analyze again.';
        if (!silent) log('Request changed during analysis. Run Analyze again.', 'warn');
        return null;
      }
      state.analysis = result;
      state.analysisKey = key;
      app.renderAnalysis(result);
      app.syncThemeForArchetype(result.analysis.archetype);
      const providerInfo = result.provider || {};
      const providerLabel = result.mode === 'offline'
        ? 'offline deterministic'
        : `${providerDisplayName(result.mode)}${providerInfo.model ? ` · ${providerInfo.model}` : ''}`;
      if (!silent) {
        log(
          `Analysis ready: ${result.analysis.archetypeLabel || result.analysis.archetype} · ${result.analysis.brandName} (${providerLabel}${providerInfo.fallback ? ', offline fallback' : ''})`,
          providerInfo.fallback ? 'warn' : 'success'
        );
        if (result.notice) log(result.notice, 'warn');
      }
      return result;
    } catch (err) {
      const message = (err && err.message) || String(err);
      state.analysis = null;
      state.analysisKey = null;
      els.analysisResult.classList.add('hidden');
      els.analysisEmpty.classList.remove('hidden');
      els.analysisStatus.textContent = `Analysis failed: ${message}`;
      if (!silent) log(`Analysis failed: ${message}`, 'error');
      return null;
    } finally {
      state.analyzing = false;
    }
  },

  /* ------------------------------------------------------------------ */
  /* Theme gallery and live previews                                    */
  /* ------------------------------------------------------------------ */

  initThemes() {
    const saved = app.storageGet(THEME_STORAGE_KEY);
    const initial = state.themes.find((theme) => theme.id === saved)
      || state.themes.find((theme) => theme.isDefault)
      || state.themes[0];
    state.selectedThemeId = initial ? initial.id : null;
    const savedFilter = app.storageGet(THEME_FILTER_KEY) || 'all';
    state.themeFilter = savedFilter === 'all' || state.themes.some((theme) => theme.archetype === savedFilter)
      ? savedFilter
      : 'all';
    app.renderThemeFilters();
    app.renderThemeGallery();
  },

  storageGet(key) {
    try { return localStorage.getItem(key) || ''; } catch { return ''; }
  },

  storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
  },

  selectedTheme() {
    return state.themes.find((theme) => theme.id === state.selectedThemeId) || null;
  },

  themeForArchetype(archetype) {
    const saved = app.storageGet(`umb:theme:${archetype}`);
    return state.themes.find((theme) => theme.id === saved && theme.archetype === archetype)
      || state.themes.find((theme) => theme.archetype === archetype && theme.isDefault)
      || state.themes.find((theme) => theme.archetype === archetype)
      || null;
  },

  onArchetypeChange() {
    const archetype = els.inputArchetype.value || '';
    if (archetype) {
      state.themeFilter = archetype;
      const current = app.selectedTheme();
      if (!current || current.archetype !== archetype) {
        const next = app.themeForArchetype(archetype);
        if (next) {
          state.selectedThemeId = next.id;
          app.storageSet(THEME_STORAGE_KEY, next.id);
        }
      }
    } else {
      state.themeFilter = 'all';
    }
    app.storageSet(THEME_FILTER_KEY, state.themeFilter);
    app.renderThemeFilters();
    app.renderThemeGallery();
  },

  setThemeFilter(filter) {
    const next = filter === 'all' || state.themes.some((theme) => theme.archetype === filter) ? filter : 'all';
    state.themeFilter = next;
    app.storageSet(THEME_FILTER_KEY, next);
    app.renderThemeFilters();
    app.renderThemeGallery();
  },

  selectTheme(themeId) {
    const theme = state.themes.find((item) => item.id === themeId);
    if (!theme) return;
    state.selectedThemeId = theme.id;
    app.storageSet(THEME_STORAGE_KEY, theme.id);
    app.storageSet(`umb:theme:${theme.archetype}`, theme.id);
    app.renderThemeFilters();
    app.renderThemeGallery();
  },

  syncThemeForArchetype(archetype) {
    if (!archetype) return;
    const current = app.selectedTheme();
    if (current && current.archetype === archetype) return;
    const next = app.themeForArchetype(archetype);
    if (!next) return;
    state.selectedThemeId = next.id;
    app.storageSet(THEME_STORAGE_KEY, next.id);
    app.renderThemeFilters();
    app.renderThemeGallery();
  },

  themeArchetypeLabel(archetype) {
    const found = state.archetypes.find((item) => item.id === archetype);
    return found ? found.label : archetype;
  },

  renderThemeFilters() {
    if (!els.themeFilters) return;
    const counts = {};
    for (const theme of state.themes) counts[theme.archetype] = (counts[theme.archetype] || 0) + 1;
    const archetypes = [...new Set(state.themes.map((theme) => theme.archetype))];
    const chips = [
      { id: 'all', label: `All ${state.themes.length}` },
      ...archetypes.map((id) => ({ id, label: app.themeArchetypeLabel(id), count: counts[id] || 0 })),
    ];
    els.themeFilters.innerHTML = chips.map((chip) => `
      <button type="button" class="theme-filter ${state.themeFilter === chip.id ? 'is-active' : ''}" data-action="filter-themes" data-filter="${escapeHtml(chip.id)}" aria-pressed="${state.themeFilter === chip.id ? 'true' : 'false'}">
        ${escapeHtml(chip.label)}${chip.count ? `<span class="theme-filter-count">${chip.count}</span>` : ''}
      </button>`).join('');
  },

  themeCardHtml(theme, selected) {
    const p = theme.preview;
    const l = theme.layout;
    const attrs = [
      ['data-theme-id', theme.id], ['data-scheme', theme.scheme], ['data-hero', l.hero],
      ['data-header', l.header], ['data-cards', l.cards], ['data-cats', l.categories],
      ['data-promo', l.promo], ['data-density', l.density], ['data-buttons', l.buttons],
      ['data-type', l.type], ['data-admin', l.admin], ['data-admin-density', l.adminDensity],
    ].map(([name, value]) => `${name}="${escapeHtml(value)}"`).join(' ');
    const nav = p.nav.slice(0, 4).map((item) => `<span class="${item.active ? 'is-active' : ''}">${escapeHtml(item.label)}</span>`).join('');
    const categories = p.categories.slice(0, 4).map((category) => `
      <div class="tp-cat">
        <span class="tp-cat-art" aria-hidden="true"></span>
        <strong>${escapeHtml(category.name)}</strong>
        <em>${Number(category.count) || 0}</em>
      </div>`).join('');
    const products = p.items.slice(0, 3).map((item) => `
      <div class="tp-product">
        <span class="tp-prod-art" aria-hidden="true"></span>
        <strong>${escapeHtml(item.name)}</strong>
        <span>${escapeHtml(item.price)}</span>
      </div>`).join('');
    const sideNav = p.admin.nav.slice(0, 5).map((label, index) => `
      <span class="${index === 0 ? 'is-active' : ''}"><i class="tp-side-ico" aria-hidden="true"></i><span>${escapeHtml(label)}</span></span>`).join('');
    const kpis = p.admin.kpis.slice(0, 4).map((kpi) => `
      <div class="tp-kpi"><span>${escapeHtml(kpi.label)}</span><strong>${escapeHtml(kpi.value)}</strong></div>`).join('');
    const rows = p.admin.rows.slice(0, 2).map((row) => `
      <div class="tp-row">
        <span>${escapeHtml(row.reference)}</span>
        <span>${escapeHtml(row.customer)}</span>
        <em class="tone-${escapeHtml(row.tone)}">${escapeHtml(row.status)}</em>
        <b>${escapeHtml(row.total)}</b>
      </div>`).join('');
    const layoutText = `${l.hero} hero ? ${l.header} header ? ${l.admin} admin`;
    const defaultBadge = theme.isDefault ? '<span class="theme-default-badge">Default</span>' : '';
    const selectedClass = selected ? ' is-selected' : '';
    return `
      <article class="theme-card${selectedClass}" data-theme-id="${escapeHtml(theme.id)}" data-archetype="${escapeHtml(theme.archetype)}">
        <div class="theme-card-preview">
          <div class="tp" ${attrs}>
            <div class="tp-shop">
              <div class="tp-announce">${escapeHtml(p.notice)}</div>
              <div class="tp-head">
                <div class="tp-brand"><span class="tp-mark" aria-hidden="true"></span><span class="tp-brand-name">${escapeHtml(p.brand)}</span></div>
                <div class="tp-nav">${nav}</div>
                <div class="tp-tools" aria-hidden="true"><span></span><span></span><span class="tp-tool-cart"></span></div>
              </div>
              <div class="tp-hero">
                <div class="tp-copy">
                  <span class="tp-eyebrow">${escapeHtml(p.eyebrow)}</span>
                  <div class="tp-title">${escapeHtml(p.title)}</div>
                  <p class="tp-sub">${escapeHtml(p.subtitle)}</p>
                  <div class="tp-btns">
                    <span class="tp-btn">${escapeHtml(p.cta)}</span>
                    <span class="tp-btn tp-btn--ghost">${escapeHtml(p.secondaryCta)}</span>
                  </div>
                </div>
                <div class="tp-art" aria-hidden="true"><span class="tp-art-mark">${escapeHtml((p.brand || 'U').slice(0, 1))}</span></div>
              </div>
              <div class="tp-cats">${categories}</div>
              <div class="tp-products">${products}</div>
              <div class="tp-promo">
                <div>
                  <span class="tp-eyebrow">${escapeHtml(p.promo.eyebrow)}</span>
                  <strong>${escapeHtml(p.promo.title)}</strong>
                </div>
                <span class="tp-btn">${escapeHtml(p.promo.cta)}</span>
              </div>
            </div>
            <div class="tp-admin">
              <aside class="tp-side">
                <div class="tp-side-brand"><span class="tp-mark" aria-hidden="true"></span><span>${escapeHtml(p.admin.brand)}</span></div>
                <div class="tp-side-nav">${sideNav}</div>
              </aside>
              <div class="tp-admin-main">
                <div class="tp-admin-top"><strong>${escapeHtml(p.admin.title)}</strong><span>${escapeHtml(p.admin.subtitle)}</span></div>
                <div class="tp-kpis">${kpis}</div>
                <div class="tp-rows">${rows}</div>
              </div>
            </div>
          </div>
        </div>
        <div class="theme-card-body">
          <div class="theme-card-meta">
            <div class="theme-card-title">
              <span class="theme-card-name">${escapeHtml(theme.name)}</span>
              ${defaultBadge}
              <span class="theme-scheme-badge">${escapeHtml(theme.scheme)}</span>
            </div>
            <div class="theme-card-tagline">${escapeHtml(theme.tagline)}</div>
            <div class="theme-card-layout">${escapeHtml(app.themeArchetypeLabel(theme.archetype))} ? ${escapeHtml(layoutText)}</div>
          </div>
          <button type="button" class="btn ${selected ? 'btn-primary' : 'btn-secondary'} btn-sm theme-select-btn" data-action="select-theme" data-theme-id="${escapeHtml(theme.id)}" aria-pressed="${selected ? 'true' : 'false'}">
            ${selected ? 'Selected' : 'Use theme'}
          </button>
        </div>
      </article>`;
  },

  renderThemeGallery() {
    if (!els.themeGallery) return;
    const scrollTop = els.themeGallery.scrollTop;
    const selected = app.selectedTheme();
    const list = state.themeFilter === 'all'
      ? state.themes
      : state.themes.filter((theme) => theme.archetype === state.themeFilter);
    els.themeGallery.innerHTML = list.map((theme) => app.themeCardHtml(theme, Boolean(selected && selected.id === theme.id))).join('');
    els.themeGallery.scrollTop = scrollTop;
    if (els.themeSelectedLabel) {
      if (selected) {
        els.themeSelectedLabel.textContent = `Selected: ${selected.name} ? ${app.themeArchetypeLabel(selected.archetype)} (${selected.layout.hero} hero, ${selected.layout.admin} admin)`;
      } else {
        els.themeSelectedLabel.textContent = 'Select a theme to preview and apply it.';
      }
    }
  },

  /* ------------------------------------------------------------------ */
  /* Build flow                                                         */
  /* ------------------------------------------------------------------ */

  resetBuildSteps() {
    state.buildSteps.forEach((step) => { step.status = 'pending'; });
    app.renderProgressSteps();
  },

  async createProject() {
    const prompt = els.inputPrompt.value.trim();
    if (!prompt) {
      log('Please enter a business request.', 'warn');
      els.inputPrompt.focus();
      return;
    }

    const dir = els.inputDir.value.trim() || undefined;
    const archetype = els.inputArchetype.value || undefined;
    const imageSource = els.inputImages.value || 'generated';
    const adminEmail = els.inputAdminEmail.value.trim() || undefined;

    log(`Starting build: "${prompt}"`);
    showSection('build-logs');
    app.resetBuildSteps();
    app.updateStep('analyze', 'active');
    app.showProgress(4, 'Analyzing requirements…');

    try {
      let analysisResult = state.analysis && state.analysisKey === app.currentAnalysisKey() ? state.analysis : null;
      if (!analysisResult) {
        analysisResult = await app.analyzePrompt(true);
        if (!analysisResult) {
          log('Analysis did not complete. Build cancelled.', 'error');
          app.hideProgress();
          return;
        }
        const providerInfo = analysisResult.provider || {};
        log(
          `Analysis ready: ${analysisResult.analysis.archetypeLabel || analysisResult.analysis.archetype} · ${analysisResult.analysis.brandName} (${analysisResult.analysis.source}${providerInfo.fallback ? ', offline fallback' : ''})`,
          providerInfo.fallback ? 'warn' : 'success'
        );
        if (analysisResult.notice) log(analysisResult.notice, 'warn');
      }

      const analysisPayload = analysisResult.analysis;
      app.syncThemeForArchetype(analysisPayload.archetype);
      const chosenTheme = app.selectedTheme();
      app.updateStep('analyze', 'done');
      app.updateStep('scaffold', 'active');
      app.showProgress(18, 'Building project — scaffold, artwork, database, verification…');
      log(`Plan: ${analysisResult.analysis.archetypeLabel || analysisResult.analysis.archetype} · ${analysisResult.analysis.brandName} → ${dir || analysisResult.analysis.projectSlug}`);
      log(`Requirements: ${(analysisResult.analysis.requirements || []).length} · Stack: ${analysisResult.analysis.stackProfile || 'node-sqlite-zero-deps'}`);

      const result = await window.builderAPI.buildProject({
        prompt,
        target: dir,
        archetype,
        force: false,
        imageSource,
        verify: true,
        adminEmail,
        theme: chosenTheme ? chosenTheme.id : undefined,
        analysis: analysisPayload,
      });

      const data = result || {};

      if (Array.isArray(data.steps)) {
        for (const s of data.steps) {
          app.updateStep(s.name, data.verified ? 'done' : (s.ok === false ? 'failed' : 'done'));
        }
      }
      if (data.repaired) app.updateStep('repair', data.verified ? 'done' : 'failed');

      if (data.verified) {
        app.updateStep('analyze', 'done');
        app.showProgress(68, 'Build verified.');
        log(`Build verified: ${data.relativeDir || dir || data.plan?.slug || 'project'}`, 'success');
        log(`Files: ${(data.files || []).length}, Images: ${data.images?.count ?? 0}, Items: ${data.database?.items ?? 362}`, 'success');
        log(`Tests: ${data.verification?.tests?.summary?.pass ?? '?'} passed, ${data.verification?.tests?.summary?.fail ?? 0} failed`, 'success');
        app.showProgress(100, 'Build verified');
        app.hideProgress();
        app.refreshDashboard();
        app.listExistingProjects();
        showSection('dashboard');
      } else {
        log('Build completed but verification failed.', 'warn');
        log(data.error || 'See build report for details.', 'error');
        if (data.verification?.tests?.output) log(data.verification.tests.output, 'error');
        app.hideProgress();
      }
    } catch (err) {
      log(`Build failed: ${err.message}`, 'error');
      app.hideProgress();
    }
  },

  async verifyProject(project) {
    log(`Verifying project: ${project}`);
    try {
      const result = await window.builderAPI.verifyProject(String(project));
      const data = result || {};
      if (data.verified) {
        log(`Verification passed: ${project}`, 'success');
      } else {
        log(`Verification failed: ${project}`, 'warn');
      }
    } catch (err) {
      log(`Verify failed: ${err.message}`, 'error');
    }
  },

  async openProjectFolder(project) {
    try {
      const result = await window.builderAPI.openFolder(String(project));
      if (result && result.ok === false) {
        log(`Cannot open folder: ${result.error}`, 'error');
        return;
      }
      log(`Opened folder: ${project}`);
    } catch (err) {
      log(`Cannot open folder: ${err.message}`, 'error');
    }
  },

  async previewProject(project) {
    try {
      const result = await window.builderAPI.startPreview(String(project));
      const data = result || {};
      if (data.ok && data.url) {
        state.previewUrl = data.url;
        els.previewFrame.src = data.url;
        showSection('build-logs');
        app.showPreview();
        log(`Preview started: ${data.url}`, 'success');
      } else {
        log(`Preview failed: ${data.error || 'unknown error'}`, 'error');
      }
    } catch (err) {
      log(`Preview error: ${err.message}`, 'error');
    }
  },

  stopPreview() {
    if (state.previewUrl) {
      window.builderAPI.stopPreview().catch(() => {});
      state.previewUrl = null;
      els.previewFrame.src = 'about:blank';
      log('Preview stopped.');
    }
    app.hidePreview();
  },

  async openPreviewUrl() {
    if (state.previewUrl) {
      try {
        const result = await window.builderAPI.openExternal(state.previewUrl);
        if (result && result.ok === false) log(`Cannot open preview: ${result.error}`, 'error');
      } catch (err) {
        log(`Cannot open preview: ${err.message}`, 'error');
      }
    }
  },

  async openWorkspace() {
    const result = await window.builderAPI.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Open builder workspace',
    });
    if (!result.canceled && result.filePaths[0]) {
      await window.builderAPI.openFolder(result.filePaths[0]);
    }
  },

  /* ------------------------------------------------------------------ */
  /* AI settings UI                                                     */
  /* ------------------------------------------------------------------ */

  async loadAiSettings() {
    try {
      const response = await window.builderAPI.getAiSettings();
      if (!response || !response.ok || !response.settings) {
        app.setAiSettingsStatus('Could not load AI settings.', 'error');
        return;
      }
      state.aiSettings = response.settings;
      app.populateAiForm(response.settings);
      app.refreshAnalysisBadge();
    } catch (err) {
      app.setAiSettingsStatus('Could not load AI settings.', 'error');
      log(`AI settings failed to load: ${err.message}`, 'error');
    }
  },

  populateAiForm(settings) {
    els.aiProvider.value = settings.provider === 'ollama' ? 'openai-compatible' : (settings.provider || 'offline');
    els.aiBaseUrl.value = settings.baseUrl || '';
    els.aiModel.value = settings.model || '';
    els.aiApiKey.value = '';
    if (els.aiCloudPreset) {
      const match = Object.entries(CLOUD_PRESETS).find(([, p]) => p.baseUrl === (settings.baseUrl || '').replace(/\/+$/, ''));
      els.aiCloudPreset.value = match ? match[0] : 'custom';
    }
    app.updateAiFormState();
    app.setAiSettingsStatus(providerBaseStatus(settings));
  },

  applyCloudPreset() {
    if (!els.aiCloudPreset) return;
    const preset = CLOUD_PRESETS[els.aiCloudPreset.value];
    if (!preset) return;
    els.aiBaseUrl.value = preset.baseUrl;
    els.aiModel.value = preset.model;
    app.updateAiFormState();
  },

  updateAiFormState() {
    const provider = els.aiProvider.value || 'offline';
    const offline = provider === 'offline';
    els.aiConnectionFields.classList.toggle('hidden', offline);
    if (provider === 'openai-compatible') {
      els.aiBaseUrl.placeholder = 'https://api.groq.com/openai/v1';
      els.aiModel.placeholder = 'llama-3.3-70b-versatile';
    }
    const settings = state.aiSettings || {};
    if (offline) {
      els.aiKeyStatus.textContent = 'No key is used in offline mode.';
    } else if (settings.hasApiKey) {
      els.aiKeyStatus.textContent = settings.keyStorage === 'encrypted'
        ? 'Stored securely with OS encryption. Leave the key field blank to keep it.'
        : 'Kept for this session only (OS encryption unavailable; it is not written to disk).';
    } else {
      els.aiKeyStatus.textContent = 'No key stored.';
    }
  },

  aiFormDirty() {
    const settings = state.aiSettings || {};
    const provider = els.aiProvider.value || 'offline';
    if (provider !== (settings.provider || 'offline')) return true;
    if (els.aiApiKey.value.trim()) return true;
    if (provider === 'offline') return false;
    let base = els.aiBaseUrl.value.trim();
    if (provider === 'ollama' && !base) base = 'http://127.0.0.1:11434';
    base = base.replace(/\/+$/, '');
    return base !== (settings.baseUrl || '') || els.aiModel.value.trim() !== (settings.model || '');
  },

  setAiSettingsStatus(text, kind = '') {
    els.aiSettingsStatus.textContent = text;
    els.aiSettingsStatus.className = `settings-status${kind ? ` status-${kind}` : ''}`;
  },

  async saveAiSettings(options = {}) {
    if (state.aiBusy) return null;
    const provider = els.aiProvider.value || 'offline';
    const payload = {
      provider,
      baseUrl: provider === 'offline' ? '' : els.aiBaseUrl.value.trim(),
      model: provider === 'offline' ? '' : els.aiModel.value.trim(),
    };
    if (options.clearApiKey) payload.clearApiKey = true;
    const apiKey = els.aiApiKey.value.trim();
    if (!options.clearApiKey && apiKey) payload.apiKey = apiKey;

    state.aiBusy = true;
    app.setAiSettingsStatus('Saving settings and restarting the builder engine…');
    try {
      const response = await window.builderAPI.saveAiSettings(payload);
      if (!response || !response.ok) {
        const message = (response && response.error) || 'Could not save AI settings.';
        app.setAiSettingsStatus(message, 'error');
        log(`AI settings not saved: ${message}`, 'error');
        return response;
      }
      state.aiSettings = response.settings;
      app.populateAiForm(response.settings);
      app.refreshAnalysisBadge();
      const hadAnalysis = Boolean(state.analysis || state.analysisKey);
      if (hadAnalysis) {
        // A previous analysis was produced with the old provider settings;
        // drop it so the next Analyze/Generate run uses the updated provider.
        state.analysis = null;
        state.analysisKey = null;
        app.showAnalysisPlaceholder('AI settings changed — click Analyze requirements or Generate project to refresh the analysis.');
      } else {
        app.showAnalysisPlaceholder();
      }
      if (response.warning) {
        app.setAiSettingsStatus(response.warning, 'warn');
        log(response.warning, 'warn');
      } else if (options.clearApiKey) {
        app.setAiSettingsStatus('Stored API key cleared. Builder engine restarted.', 'ok');
        log('Stored API key cleared; builder engine restarted.');
      } else {
        app.setAiSettingsStatus(`${providerBaseStatus(response.settings)} Settings saved; builder engine restarted.`, 'ok');
        const keyNote = response.settings.hasApiKey
          ? ` Key ${response.settings.keyStorage === 'encrypted' ? 'stored encrypted' : 'kept for this session only'}.`
          : '';
        log(`AI provider saved: ${providerDisplayName(response.settings.provider)}.${keyNote}`);
      }
      return response;
    } catch (err) {
      const message = (err && err.message) || String(err);
      app.setAiSettingsStatus(message, 'error');
      log(`AI settings error: ${message}`, 'error');
      return null;
    } finally {
      state.aiBusy = false;
    }
  },

  async clearAiKey() {
    await app.saveAiSettings({ clearApiKey: true });
  },

  async testAiProvider() {
    if (state.aiBusy) return;
    if (app.aiFormDirty()) {
      app.setAiSettingsStatus('Unsaved changes — click Save & apply first, then test.', 'warn');
      return;
    }
    app.setAiSettingsStatus('Testing the saved AI provider…');
    try {
      const result = await window.builderAPI.testAiProvider();
      if (!result) {
        app.setAiSettingsStatus('No response from the builder engine.', 'error');
        return;
      }
      if (result.ok) {
        const message = result.message || 'AI provider responded successfully.';
        const latency = Number.isFinite(result.latencyMs) ? ` (${result.latencyMs} ms)` : '';
        app.setAiSettingsStatus(`${message}${latency}`, 'ok');
        log(`AI provider test passed: ${result.provider || 'configured provider'}${latency}.`, 'success');
      } else {
        const message = result.error || result.message || 'AI provider test failed.';
        app.setAiSettingsStatus(message, 'error');
        log(`AI provider test failed: ${message}`, 'error');
      }
    } catch (err) {
      const message = (err && err.message) || String(err);
      app.setAiSettingsStatus(message, 'error');
      log(`AI provider test failed: ${message}`, 'error');
    }
  },

  /* ------------------------------------------------------------------ */
  /* Build progress UI                                                  */
  /* ------------------------------------------------------------------ */

  showProgress(progress, text) {
    els.progressOverlay.classList.remove('hidden');
    els.progressFill.style.width = `${Math.max(0, Math.min(100, progress))}%`;
    els.progressText.textContent = text;
  },

  hideProgress() {
    els.progressOverlay.classList.add('hidden');
  },

  updateStep(stepName, status) {
    const step = state.buildSteps.find((s) => s.name === stepName);
    if (step) step.status = status;
    app.renderProgressSteps();
  },

  renderProgressSteps() {
    const labels = {
      analyze: 'Analyze requirements',
      scaffold: 'Scaffold project',
      images: 'Generate artwork',
      database: 'Seed database',
      verify: 'Static check + tests',
      repair: 'Repair (if needed)',
    };
    els.progressSteps.innerHTML = state.buildSteps.map((s) => {
      const statusClass = s.status === 'active' ? 'active'
        : s.status === 'done' ? 'done'
        : s.status === 'failed' ? 'failed'
        : 'pending';
      const symbol = s.status === 'done' ? '✓' : s.status === 'active' ? '⟳' : s.status === 'failed' ? '✕' : '○';
      return `
      <div class="progress-step ${statusClass}" title="${labels[s.name] || s.name}">
        ${symbol}
      </div>`;
    }).join('');
  },

  hidePreview() {
    els.previewOverlay.classList.add('hidden');
    els.previewFrame.src = 'about:blank';
    state.previewUrl = null;
  },

  showPreview() {
    els.previewOverlay.classList.remove('hidden');
  },
};

/* ------------------------------------------------------------------ */
/* Start                                                              */
/* ------------------------------------------------------------------ */

document.addEventListener('DOMContentLoaded', () => {
  app.init();
});
