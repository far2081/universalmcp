/**
 * Universal MCP Builder — Desktop Shell (Electron Main Process)
 *
 * Integrates the headless builder through its MCP stdio server. All 20
 * original builder_* tools plus the requirements-analysis and AI-provider
 * test tools remain available and are exposed to the renderer via Electron
 * IPC.
 *
 * Isolation rule: this file and the desktop/ directory never import or
 * modify src/, bin/, mcp/, templates/, test/, or examples/ directly.
 * Communication happens exclusively through the MCP server child process
 * over stdio (JSON-RPC 2.0).
 */

import { app, BrowserWindow, ipcMain, shell, dialog, safeStorage } from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SMOKE_MODE = process.env.BUILDER_DESKTOP_SMOKE === '1';
const SMOKE_BUILD = process.env.BUILDER_DESKTOP_SMOKE_BUILD === '1';
const SMOKE_TARGET = process.env.BUILDER_DESKTOP_SMOKE_TARGET || 'smoke-store';
const SMOKE_OUT = process.env.BUILDER_DESKTOP_SMOKE_OUT || '';

const CORE_TOOL_NAMES = [
  'builder_plan_project', 'builder_build_project', 'builder_scaffold_project',
  'builder_generate_images', 'builder_setup_database', 'builder_verify_project',
  'builder_run_static_check', 'builder_run_tests', 'builder_fix_errors',
  'builder_list_files', 'builder_read_file', 'builder_write_file', 'builder_edit_file',
  'builder_install_dependencies', 'builder_run_command', 'builder_delete_path',
  'builder_check_approval', 'builder_start_preview', 'builder_stop_preview',
  'builder_project_status',
];
const AI_TOOL_NAMES = ['builder_analyze_project', 'builder_test_ai_provider'];
const AI_PROVIDERS = ['offline', 'ollama', 'openai-compatible'];
const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
const DEFAULT_AI_TIMEOUT_MS = 45000;

let workspaceRoot = null;
let nodeExecutable = null;
let mainWindow = null;
let mcpProcess = null;
let mcpReady = false;
let mcpInitPromise = null;
let pendingRequests = new Map();
let nextId = 1;
let mcpStderrBuffer = '';
let mcpStdoutBuffer = '';

/* AI provider settings live only in the main process. The API key is kept in
   memory for the MCP child environment and encrypted at rest with Electron
   safeStorage (OS keychain/DPAPI) when available; it is never sent to the
   renderer, logged or written into generated projects. */
let aiSettings = null;
let aiKeyStoredEncrypted = false;
let aiEncryptionAvailable = false;

/* Smoke-test diagnostics (only populated when BUILDER_DESKTOP_SMOKE=1). */
const observedConsoleMessages = [];
const loadFailures = [];

/* ------------------------------------------------------------------ */
/* Packaged runtime + builder resource locations                      */
/* ------------------------------------------------------------------ */

/**
 * The builder core (mcp/, src/, templates/, node_modules/) is shipped outside
 * app.asar as an extraResource. In development it lives in the repository root.
 */
function getBuilderRoot() {
  return app.isPackaged ? path.join(process.resourcesPath, 'builder') : REPO_ROOT;
}

function getMcpServerPath() {
  return path.join(getBuilderRoot(), 'mcp', 'server.mjs');
}

/** Bundled Node 22.5+ runtime (required for built-in node:sqlite). */
function getBundledNodePath() {
  const exe = process.platform === 'win32' ? 'node.exe' : 'node';
  return app.isPackaged
    ? path.join(process.resourcesPath, 'runtime', 'node', exe)
    : path.join(__dirname, 'runtime', 'node', exe);
}

function resolveNodeExecutable() {
  const bundled = getBundledNodePath();
  if (app.isPackaged) {
    // Packaged builds never fall back to PATH or a system Node installation.
    if (!fs.existsSync(bundled)) {
      throw new Error(`Bundled Node runtime not found: ${bundled}`);
    }
    return bundled;
  }
  if (process.env.BUILDER_NODE) return process.env.BUILDER_NODE;
  if (fs.existsSync(bundled)) return bundled;
  return process.platform === 'win32' ? 'node.exe' : 'node';
}

function getNodeExecutable() {
  if (!nodeExecutable) nodeExecutable = resolveNodeExecutable();
  return nodeExecutable;
}

/** Writable projects/approvals root. Packaged builds use Documents, not Program Files. */
function getWorkspaceRoot() {
  if (workspaceRoot) return workspaceRoot;
  if (process.env.BUILDER_WORKSPACE) {
    workspaceRoot = path.resolve(process.env.BUILDER_WORKSPACE);
  } else if (app.isPackaged) {
    workspaceRoot = path.join(app.getPath('documents'), 'Universal MCP Builder');
  } else {
    workspaceRoot = REPO_ROOT;
  }
  fs.mkdirSync(workspaceRoot, { recursive: true });
  return workspaceRoot;
}

/* ------------------------------------------------------------------ */
/* AI provider settings (main-process only)                           */
/* ------------------------------------------------------------------ */

function getAiSettingsFilePath() {
  if (process.env.BUILDER_DESKTOP_SETTINGS_FILE) {
    return path.resolve(process.env.BUILDER_DESKTOP_SETTINGS_FILE);
  }
  if (SMOKE_MODE) {
    return path.join(os.tmpdir(), `umcp-ai-settings-${process.pid}.json`);
  }
  return path.join(app.getPath('userData'), 'ai-settings.json');
}

function validateAiBaseUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return { value: '', error: null };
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
  return { value: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}` };
}

function normalizeAiSettingsInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Invalid AI settings payload.' };
  }
  const provider = AI_PROVIDERS.includes(input.provider) ? input.provider : null;
  if (!provider) return { ok: false, error: 'Choose offline, ollama or openai-compatible.' };

  let baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim().slice(0, 300) : '';
  let model = typeof input.model === 'string' ? input.model.trim().slice(0, 120) : '';
  const timeoutRaw = Number(input.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0
    ? Math.max(3000, Math.min(120000, Math.round(timeoutRaw)))
    : DEFAULT_AI_TIMEOUT_MS;

  if (provider === 'offline') {
    baseUrl = '';
    model = '';
  } else {
    if (provider === 'ollama' && !baseUrl) baseUrl = DEFAULT_OLLAMA_URL;
    const url = validateAiBaseUrl(baseUrl);
    if (url.error) return { ok: false, error: url.error };
    if (!url.value) return { ok: false, error: 'Base URL is required for the selected provider.' };
    baseUrl = url.value;
    if (!model) return { ok: false, error: 'Model name is required for the selected provider.' };
  }

  let newApiKey = null;
  if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    newApiKey = input.apiKey.trim().slice(0, 600);
  }
  // Offline mode never uses or keeps a key.
  const clearKey = input.clearApiKey === true || provider === 'offline';

  return { ok: true, settings: { provider, baseUrl, model, timeoutMs }, newApiKey, clearKey };
}

function loadAiSettings() {
  try {
    aiEncryptionAvailable = safeStorage.isEncryptionAvailable();
  } catch {
    aiEncryptionAvailable = false;
  }

  let file = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(getAiSettingsFilePath(), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) file = parsed;
  } catch { /* first run or unreadable file: use safe defaults */ }

  let provider = AI_PROVIDERS.includes(file.provider) ? file.provider : 'offline';
  let baseUrl = typeof file.baseUrl === 'string' ? file.baseUrl : '';
  let model = typeof file.model === 'string' ? file.model : '';
  const timeoutNumber = Number(file.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutNumber) && timeoutNumber > 0
    ? Math.max(3000, Math.min(120000, Math.round(timeoutNumber)))
    : DEFAULT_AI_TIMEOUT_MS;

  const normalized = normalizeAiSettingsInput({ provider, baseUrl, model, timeoutMs });
  if (!normalized.ok) {
    provider = 'offline';
    baseUrl = '';
    model = '';
  } else {
    provider = normalized.settings.provider;
    baseUrl = normalized.settings.baseUrl;
    model = normalized.settings.model;
  }

  let apiKey = '';
  let encrypted = false;
  if (provider !== 'offline' && typeof file.apiKeyEnc === 'string' && file.apiKeyEnc && aiEncryptionAvailable) {
    try {
      apiKey = safeStorage.decryptString(Buffer.from(file.apiKeyEnc, 'base64'));
      encrypted = Boolean(apiKey);
    } catch {
      apiKey = '';
      encrypted = false;
    }
  }
  if (provider === 'offline') apiKey = '';

  aiKeyStoredEncrypted = encrypted;
  aiSettings = { provider, baseUrl, model, timeoutMs: normalized.ok ? normalized.settings.timeoutMs : DEFAULT_AI_TIMEOUT_MS, apiKey };
}

function ensureAiSettingsLoaded() {
  if (!aiSettings) loadAiSettings();
}

function persistAiSettings() {
  const filePath = getAiSettingsFilePath();
  const data = {
    version: 1,
    provider: aiSettings.provider,
    baseUrl: aiSettings.baseUrl,
    model: aiSettings.model,
    timeoutMs: aiSettings.timeoutMs,
  };
  let persistedSecret = false;
  if (aiSettings.apiKey && aiEncryptionAvailable) {
    try {
      data.apiKeyEnc = safeStorage.encryptString(aiSettings.apiKey).toString('base64');
      persistedSecret = true;
    } catch {
      persistedSecret = false;
    }
  }
  // Plaintext API keys are never written to disk; without safeStorage the key
  // remains in memory for the current session only.
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, filePath);
    try { fs.chmodSync(filePath, 0o600); } catch { /* best effort on Windows */ }
  } catch (err) {
    console.error('[desktop] Could not persist AI settings:', err.message);
  }
  return { persistedSecret };
}

/** Safe settings shape for the renderer. Never includes the key or ciphertext. */
function publicAiSettings() {
  ensureAiSettingsLoaded();
  const hasApiKey = Boolean(aiSettings.apiKey);
  return {
    provider: aiSettings.provider,
    baseUrl: aiSettings.baseUrl,
    model: aiSettings.model,
    timeoutMs: aiSettings.timeoutMs,
    hasApiKey,
    apiKeyStored: hasApiKey && aiKeyStoredEncrypted,
    keyStorage: !hasApiKey ? 'none' : aiKeyStoredEncrypted ? 'encrypted' : 'session',
    encryptionAvailable: aiEncryptionAvailable,
  };
}

/** Environment variables for the MCP child only. Overrides inherited values. */
function buildAiEnv() {
  ensureAiSettingsLoaded();
  return {
    BUILDER_AI_PROVIDER: aiSettings.provider,
    BUILDER_AI_BASE_URL: aiSettings.baseUrl || '',
    BUILDER_AI_MODEL: aiSettings.model || '',
    BUILDER_AI_API_KEY: aiSettings.provider === 'offline' ? '' : (aiSettings.apiKey || ''),
    BUILDER_AI_TIMEOUT_MS: String(aiSettings.timeoutMs || DEFAULT_AI_TIMEOUT_MS),
  };
}

/* ------------------------------------------------------------------ */
/* Window management                                                  */
/* ------------------------------------------------------------------ */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Universal MCP Builder',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (SMOKE_MODE) {
    mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
      observedConsoleMessages.push({ level, message, line, sourceId });
    });
    mainWindow.webContents.on('did-fail-load', (event, code, description, url) => {
      loadFailures.push({ code, description, url });
    });
    mainWindow.webContents.once('did-finish-load', () => {
      runSmoke().catch((err) => {
        finishSmoke({ ok: false, error: err.message, failures: [err.message] });
      });
    });
  }

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    if (!SMOKE_MODE) mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  if (SMOKE_MODE && !process.env.BUILDER_DESKTOP_SETTINGS_FILE) {
    try { fs.rmSync(path.join(os.tmpdir(), `umcp-ai-settings-${process.pid}.json`), { force: true }); } catch { /* best effort */ }
  }
  ensureAiSettingsLoaded();
  createWindow();
  startMcpServer();

  // Start the JSON-RPC handshake only after the renderer has loaded so it can
  // receive the mcp-ready / mcp-tools notifications.
  const beginHandshake = () => {
    initializeMcp().catch((err) => {
      console.error('[desktop] MCP init failed:', err.message);
      if (SMOKE_MODE) {
        finishSmoke({ ok: false, error: `MCP init failed: ${err.message}`, failures: [err.message] });
      }
    });
  };
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once('did-finish-load', beginHandshake);
  } else {
    beginHandshake();
  }
});

app.on('window-all-closed', () => {
  stopMcpServer();
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

/* ------------------------------------------------------------------ */
/* MCP server child process (stdio JSON-RPC 2.0)                      */
/* ------------------------------------------------------------------ */

function startMcpServer() {
  if (mcpProcess && !mcpProcess.killed) return;

  try {
    const nodeBin = getNodeExecutable();
    const builderRoot = getBuilderRoot();
    const serverPath = getMcpServerPath();
    const workspace = getWorkspaceRoot();
    if (!fs.existsSync(serverPath)) throw new Error(`Builder MCP server not found: ${serverPath}`);

    const child = spawn(nodeBin, [serverPath], {
      cwd: builderRoot,
      env: {
        ...process.env,
        ...buildAiEnv(),
        BUILDER_WORKSPACE: workspace,
        NO_COLOR: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    mcpProcess = child;
  } catch (err) {
    console.error('[desktop] Failed to start MCP server:', err.message);
    mcpReady = false;
    notifyRenderer('mcp-error', { error: err.message });
    if (SMOKE_MODE) {
      finishSmoke({ ok: false, error: err.message, failures: [err.message] });
    }
    return;
  }

  const child = mcpProcess;
  mcpStdoutBuffer = '';
  child.stdout.on('data', (chunk) => {
    if (mcpProcess !== child) return;
    mcpStdoutBuffer += chunk.toString();
    let newlineIndex;
    while ((newlineIndex = mcpStdoutBuffer.indexOf('\n')) >= 0) {
      const line = mcpStdoutBuffer.slice(0, newlineIndex).trim();
      mcpStdoutBuffer = mcpStdoutBuffer.slice(newlineIndex + 1);
      if (!line) continue;
      try {
        handleMcpMessage(JSON.parse(line));
      } catch {
        // Ignore non-JSON lines from the server log
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    if (mcpProcess !== child) return;
    mcpStderrBuffer = (mcpStderrBuffer + chunk.toString()).slice(-4000);
  });

  child.on('error', (err) => {
    if (mcpProcess !== child) return;
    console.error('[desktop] MCP server spawn error:', err.message);
    mcpReady = false;
    rejectPendingRequests(`MCP server spawn error: ${err.message}`);
    notifyRenderer('mcp-error', { error: err.message });
  });

  child.on('close', (code) => {
    // Ignore close events from a process that was intentionally replaced.
    if (mcpProcess !== child) return;
    console.error(`[desktop] MCP server exited with code ${code}`);
    mcpReady = false;
    mcpProcess = null;
    rejectPendingRequests('MCP server exited');
    notifyRenderer('mcp-closed', { code });
  });
}

function rejectPendingRequests(message) {
  for (const { reject } of pendingRequests.values()) {
    reject(new Error(message));
  }
  pendingRequests.clear();
}

function stopMcpServer() {
  const child = mcpProcess;
  mcpProcess = null;
  mcpReady = false;
  // Detach the in-flight handshake immediately so a restart can start a new
  // handshake without waiting for the old (rejected) promise to settle.
  mcpInitPromise = null;
  if (child && !child.killed) {
    try { child.kill(); } catch { /* ignore */ }
  }
  rejectPendingRequests('MCP server stopped');
}

async function restartMcpServer() {
  stopMcpServer();
  startMcpServer();
  if (!mcpProcess) throw new Error('The builder engine could not be started.');
  await initializeMcp();
  await waitForMcpReady(15000);
}

function handleMcpMessage(msg) {
  if (msg.id != null && pendingRequests.has(msg.id)) {
    const { resolve, reject } = pendingRequests.get(msg.id);
    pendingRequests.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message || 'MCP error'));
    else resolve(msg.result);
    return;
  }
  // Unsolicited notifications from the server
  if (msg.method) {
    notifyRenderer('mcp-notification', msg);
  }
}

function sendMcpRequest(method, params) {
  return new Promise((resolve, reject) => {
    if (!mcpProcess || mcpProcess.killed) {
      reject(new Error('MCP server is not running'));
      return;
    }
    // Allow initialize before mcpReady is set (handshake hasn't completed yet).
    if (!mcpReady && method !== 'initialize') {
      reject(new Error('MCP server is not initialized'));
      return;
    }
    const id = nextId++;
    pendingRequests.set(id, { resolve, reject });
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    try {
      mcpProcess.stdin.write(payload);
    } catch (err) {
      pendingRequests.delete(id);
      reject(err);
    }
  });
}

async function waitForMcpReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (!mcpReady) {
    if (!mcpProcess || mcpProcess.killed) throw new Error('MCP server is not running');
    if (Date.now() > deadline) throw new Error('Timed out waiting for the MCP server to initialize');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/* ------------------------------------------------------------------ */
/* MCP initialization handshake                                       */
/* ------------------------------------------------------------------ */

async function initializeMcp() {
  if (mcpReady) return;
  if (mcpInitPromise) return mcpInitPromise;
  const child = mcpProcess;
  if (!child || child.killed) throw new Error('MCP server is not running');

  const promise = (async () => {
    const result = await sendMcpRequest('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'universal-mcp-desktop', version: '1.0.0' },
    });
    if (mcpProcess !== child) throw new Error('MCP server was replaced during initialization');
    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'
    );
    mcpReady = true;
    notifyRenderer('mcp-ready', { serverInfo: result.serverInfo });

    // Fetch the list of available tools
    try {
      const tools = await sendMcpRequest('tools/list', {});
      if (mcpProcess === child) notifyRenderer('mcp-tools', { tools: tools.tools || [] });
    } catch (err) {
      console.error('[desktop] Failed to list MCP tools:', err.message);
    }
  })();

  mcpInitPromise = promise;
  try {
    await promise;
  } finally {
    if (mcpInitPromise === promise) mcpInitPromise = null;
  }
}

/* ------------------------------------------------------------------ */
/* IPC handlers (renderer → builder)                                  */
/* ------------------------------------------------------------------ */

async function callTool(name, args) {
  await waitForMcpReady();
  const result = await sendMcpRequest('tools/call', { name, arguments: args });
  const text = result?.content?.[0]?.text;
  if (typeof text === 'string') {
    try {
      return JSON.parse(text);
    } catch {
      return { ok: !result.isError, text };
    }
  }
  return result;
}

// List available builder tools
ipcMain.handle('builder:list-tools', async () => {
  await waitForMcpReady();
  const tools = await sendMcpRequest('tools/list', {});
  return tools.tools || [];
});

// Plan a project (builder_plan_project)
ipcMain.handle('builder:plan', async (event, { prompt, archetype, analysis, theme } = {}) =>
  callTool('builder_plan_project', {
    prompt,
    ...(archetype ? { archetype } : {}),
    ...(analysis && typeof analysis === 'object' && !Array.isArray(analysis) ? { analysis } : {}),
    ...(typeof theme === 'string' && theme.trim() ? { theme: theme.trim().slice(0, 80) } : {}),
  })
);

// Analyze requirements and select technology (builder_analyze_project)
ipcMain.handle('builder:analyze', async (event, { prompt, archetype } = {}) =>
  callTool('builder_analyze_project', { prompt, ...(archetype ? { archetype } : {}) })
);

// Test the configured AI provider (builder_test_ai_provider)
ipcMain.handle('builder:test-ai-provider', async () => callTool('builder_test_ai_provider', {}));

// Build a project (builder_build_project)
ipcMain.handle('builder:build', async (event, args = {}) => {
  const toolArgs = { prompt: args.prompt };
  if (args.target) toolArgs.target = args.target;
  if (args.archetype) toolArgs.archetype = args.archetype;
  if (args.analysis && typeof args.analysis === 'object' && !Array.isArray(args.analysis)) {
    toolArgs.analysis = args.analysis;
  }
  if (args.force !== undefined) toolArgs.force = Boolean(args.force);
  if (args.imageSource) toolArgs.imageSource = args.imageSource;
  if (args.verify !== undefined) toolArgs.verify = Boolean(args.verify);
  if (typeof args.adminEmail === 'string' && args.adminEmail.trim()) {
    toolArgs.adminEmail = args.adminEmail.trim().slice(0, 200);
  }
  if (typeof args.theme === 'string' && args.theme.trim()) {
    toolArgs.theme = args.theme.trim().slice(0, 80);
  }
  return callTool('builder_build_project', toolArgs);
});

/* ------------------------------------------------------------------ */
/* AI provider settings IPC (key never crosses to renderer)           */
/* ------------------------------------------------------------------ */

ipcMain.handle('ai:get-settings', async () => {
  ensureAiSettingsLoaded();
  return { ok: true, settings: publicAiSettings() };
});

ipcMain.handle('ai:save-settings', async (event, input = {}) => {
  ensureAiSettingsLoaded();
  const normalized = normalizeAiSettingsInput(input);
  if (!normalized.ok) return { ok: false, error: normalized.error };

  const next = { ...normalized.settings, apiKey: aiSettings.apiKey || '' };
  if (normalized.clearKey) next.apiKey = '';
  if (normalized.newApiKey) next.apiKey = normalized.newApiKey;
  aiSettings = next;

  const persistResult = persistAiSettings();
  aiKeyStoredEncrypted = Boolean(next.apiKey && persistResult.persistedSecret);

  let restartError = null;
  try {
    await restartMcpServer();
  } catch (err) {
    restartError = err.message || 'The builder engine could not restart.';
  }
  return {
    ok: true,
    settings: publicAiSettings(),
    restarted: !restartError,
    ...(restartError ? { warning: `Settings saved, but the builder engine did not restart cleanly: ${restartError}` } : {}),
  };
});

// Verify a project (builder_verify_project)
ipcMain.handle('builder:verify', async (event, { project } = {}) =>
  callTool('builder_verify_project', { project })
);

// Get project status (builder_project_status)
ipcMain.handle('builder:status', async (event, { project } = {}) =>
  callTool('builder_project_status', { project })
);

// List files in a project (builder_list_files)
ipcMain.handle('builder:list-files', async (event, { project, depth } = {}) =>
  callTool('builder_list_files', {
    project,
    ...(Number.isInteger(depth) ? { depth } : {}),
  })
);

// Read a file (builder_read_file)
ipcMain.handle('builder:read-file', async (event, { project, path: relPath } = {}) =>
  callTool('builder_read_file', { project, path: relPath })
);

// Start preview (builder_start_preview)
ipcMain.handle('builder:start-preview', async (event, { project, port } = {}) =>
  callTool('builder_start_preview', {
    project,
    ...(Number.isInteger(port) && port >= 1024 && port <= 65535 ? { port } : {}),
  })
);

// Stop preview (builder_stop_preview)
ipcMain.handle('builder:stop-preview', async (event, { project } = {}) =>
  callTool('builder_stop_preview', project ? { project } : {})
);

// Check approval (builder_check_approval)
ipcMain.handle('builder:check-approval', async (event, { approvalId } = {}) =>
  callTool('builder_check_approval', approvalId ? { approvalId } : {})
);

// Open project folder in Explorer (directories only; relative paths resolve inside the workspace)
ipcMain.handle('desktop:open-folder', async (event, folderPath) => {
  try {
    const target = path.isAbsolute(String(folderPath || ''))
      ? path.resolve(String(folderPath))
      : path.resolve(getWorkspaceRoot(), String(folderPath || ''));
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      return { ok: false, error: 'Folder not found.' };
    }
    const err = await shell.openPath(target);
    return err ? { ok: false, error: err } : { ok: true, path: target };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Open a local preview URL in the system browser (loopback only)
ipcMain.handle('desktop:open-external', async (event, url) => {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
      return { ok: false, error: 'Only local preview URLs can be opened.' };
    }
    await shell.openExternal(parsed.href);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Show save/open dialog
ipcMain.handle('desktop:show-save-dialog', async (event, options) => {
  return await dialog.showSaveDialog(mainWindow, options);
});

ipcMain.handle('desktop:show-open-dialog', async (event, options) => {
  return await dialog.showOpenDialog(mainWindow, options);
});

/* ------------------------------------------------------------------ */
/* Renderer notifications                                             */
/* ------------------------------------------------------------------ */

function notifyRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

/* ------------------------------------------------------------------ */
/* Smoke verification (BUILDER_DESKTOP_SMOKE=1)                       */
/* ------------------------------------------------------------------ */

function writeSmokeResult(result) {
  if (SMOKE_OUT) {
    try {
      fs.writeFileSync(SMOKE_OUT, JSON.stringify(result, null, 2));
    } catch { /* ignore */ }
  }
  console.log(`__SMOKE_RESULT__${JSON.stringify(result)}`);
}

function finishSmoke(result) {
  if (SMOKE_MODE && !process.env.BUILDER_DESKTOP_SETTINGS_FILE) {
    try {
      fs.rmSync(path.join(os.tmpdir(), `umcp-ai-settings-${process.pid}.json`), { force: true });
    } catch { /* best effort */ }
  }
  writeSmokeResult(result);
  app.exit(result.ok ? 0 : 1);
}

function isBadConsoleMessage(entry) {
  const text = String(entry.message || '');
  if (entry.level >= 3) return true;
  return /Content Security Policy|Refused to|Uncaught|SyntaxError|ReferenceError|TypeError|Unable to load preload|preload script/i.test(text);
}

async function waitForRenderer(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let dom = null;
  while (Date.now() < deadline) {
    dom = await mainWindow.webContents.executeJavaScript(`(() => ({
      statusOnline: Boolean(document.getElementById('mcp-status')?.classList.contains('online')),
      statusLabel: document.querySelector('#mcp-status .status-label')?.textContent || '',
      archetypeItems: document.querySelectorAll('#archetype-list .archetype-item').length,
      themeCards: document.querySelectorAll('#theme-gallery .theme-card').length,
      themePreviews: document.querySelectorAll('#theme-gallery .theme-card .tp').length,
      themeFilters: document.querySelectorAll('#theme-filters .theme-filter').length,
      themeSelectedLabel: document.getElementById('theme-selected-label')?.textContent || '',
      builderStat: document.getElementById('stat-builder')?.textContent || '',
    }))()`);
    if (dom.statusOnline && dom.archetypeItems >= 8 && dom.themeCards >= 24) return dom;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return dom;
}

function getRuntimeInfo() {
  const nodePath = getNodeExecutable();
  const bundledDir = app.isPackaged
    ? path.join(process.resourcesPath, 'runtime', 'node')
    : path.join(__dirname, 'runtime', 'node');

  let nodeVersion = '';
  try {
    const versionResult = spawnSync(nodePath, ['--version'], { encoding: 'utf8', timeout: 10000 });
    nodeVersion = String(versionResult.stdout || '').trim();
  } catch { /* reported below as empty/incompatible */ }

  const versionMatch = /^v(\d+)\.(\d+)\./.exec(nodeVersion);
  const compatible = Boolean(
    versionMatch && (
      Number(versionMatch[1]) > 22 ||
      (Number(versionMatch[1]) === 22 && Number(versionMatch[2]) >= 5)
    )
  );

  let sqliteOk = false;
  try {
    const probe = spawnSync(
      nodePath,
      ['-e', "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE t (x INTEGER)'); db.prepare('INSERT INTO t VALUES (?)').run(42); const row = db.prepare('SELECT x FROM t').get(); db.close(); console.log(JSON.stringify({ ok: row.x === 42 }));"],
      { encoding: 'utf8', timeout: 10000 }
    );
    sqliteOk = probe.status === 0 && /"ok":true/.test(probe.stdout || '');
  } catch { /* false */ }

  const resolvedNode = path.resolve(nodePath);
  const resolvedBundledDir = path.resolve(bundledDir);
  const bundled = resolvedNode === resolvedBundledDir || resolvedNode.startsWith(resolvedBundledDir + path.sep);

  return {
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    builderRoot: getBuilderRoot(),
    workspaceRoot: getWorkspaceRoot(),
    nodePath: resolvedNode,
    nodeVersion,
    compatible,
    bundled,
    sqliteOk,
  };
}

async function runSmoke() {
  const failures = [];
  const checks = {};
  const runtime = getRuntimeInfo();

  await waitForMcpReady(20000);
  const dom = await waitForRenderer(8000);

  const ipc = await mainWindow.webContents.executeJavaScript(`(async () => {
    const buildMode = ${JSON.stringify(SMOKE_BUILD)};
    const target = ${JSON.stringify(SMOKE_TARGET)};
    const out = {};
    out.builderAPI = typeof window.builderAPI === 'object' && window.builderAPI !== null;
    out.contextIsolated = typeof window.require === 'undefined' && typeof window.process === 'undefined';
    const tools = await window.builderAPI.listTools();
    out.toolCount = Array.isArray(tools) ? tools.length : -1;
    out.toolNames = Array.isArray(tools) ? tools.map((t) => t.name) : [];
    out.allBuilderTools = out.toolNames.every((n) => typeof n === 'string' && n.startsWith('builder_'));

    const settingsResponse = await window.builderAPI.getAiSettings();
    const before = settingsResponse && settingsResponse.settings ? settingsResponse.settings : {};
    out.aiSettingsBefore = {
      ok: Boolean(settingsResponse && settingsResponse.ok),
      provider: before.provider,
      hasApiKey: Boolean(before.hasApiKey),
      keyStorage: before.keyStorage,
      hasKeyField: Object.prototype.hasOwnProperty.call(before, 'apiKey') || Object.prototype.hasOwnProperty.call(before, 'apiKeyEnc'),
    };
    const aiTest = await window.builderAPI.testAiProvider();
    out.aiTest = { ok: Boolean(aiTest && aiTest.ok), provider: aiTest && aiTest.provider, mode: aiTest && aiTest.mode };
    const analysis = await window.builderAPI.analyzeProject('Build me an online store');
    if (analysis && analysis.ok && analysis.analysis) {
      out.analysis = {
        ok: true,
        mode: analysis.mode,
        providerId: analysis.provider && analysis.provider.id,
        fallback: Boolean(analysis.provider && analysis.provider.fallback),
        archetype: analysis.analysis.archetype,
        brandName: analysis.analysis.brandName,
        requirementsCount: Array.isArray(analysis.analysis.requirements) ? analysis.analysis.requirements.length : 0,
        stackProfile: analysis.analysis.stackProfile,
        source: analysis.analysis.source,
        targetUsersCount: Array.isArray(analysis.analysis.targetUsers) ? analysis.analysis.targetUsers.length : 0,
        pagesCount: Array.isArray(analysis.analysis.pages) ? analysis.analysis.pages.length : 0,
        modulesCount: Array.isArray(analysis.analysis.modules) ? analysis.analysis.modules.length : 0,
        entitiesCount: Array.isArray(analysis.analysis.entities) ? analysis.analysis.entities.length : 0,
        featuresCount: Array.isArray(analysis.analysis.features) ? analysis.analysis.features.length : 0,
        designDirection: Boolean(analysis.analysis.designDirection && analysis.analysis.designDirection.length > 0),
        technologyProfile: analysis.analysis.technology && analysis.analysis.technology.profile,
        technologyRuntime: Boolean(analysis.analysis.technology && analysis.analysis.technology.runtime),
      };
      const plannedWithAnalysis = await window.builderAPI.planProject('Build me an online store', undefined, analysis.analysis);
      out.analysisPlan = {
        ok: Boolean(plannedWithAnalysis && plannedWithAnalysis.ok),
        brandMatches: Boolean(plannedWithAnalysis && plannedWithAnalysis.brand === analysis.analysis.brandName),
        requirementsMatch: Boolean(
          plannedWithAnalysis &&
          Array.isArray(plannedWithAnalysis.requirements) &&
          plannedWithAnalysis.requirements.length === analysis.analysis.requirements.length &&
          plannedWithAnalysis.requirements[0] === analysis.analysis.requirements[0]
        ),
        source: plannedWithAnalysis && plannedWithAnalysis.analysis && plannedWithAnalysis.analysis.source,
      };
    } else {
      out.analysis = { ok: false, error: analysis && analysis.error ? analysis.error : 'no analysis returned' };
      out.analysisPlan = { ok: false };
    }
    const plan = await window.builderAPI.planProject('Build me an online store');
    out.plan = { ok: Boolean(plan && plan.ok), archetype: plan && plan.archetype, projectSlug: plan && plan.projectSlug };

    const themedPlan = await window.builderAPI.planProject('Build me an online store', 'ecommerce', undefined, 'ecommerce-gallery');
    out.themePlan = {
      ok: Boolean(themedPlan && themedPlan.ok),
      archetype: themedPlan && themedPlan.archetype,
      id: themedPlan && themedPlan.theme && themedPlan.theme.id,
      name: themedPlan && themedPlan.theme && themedPlan.theme.name,
      scheme: themedPlan && themedPlan.theme && themedPlan.theme.scheme,
      hero: themedPlan && themedPlan.theme && themedPlan.theme.layout && themedPlan.theme.layout.hero,
      accent: themedPlan && themedPlan.theme && themedPlan.theme.theme && themedPlan.theme.theme.accent,
      defaultThemeId: plan && plan.theme && plan.theme.id,
    };

    if (buildMode) {
      try {
        const build = await window.builderAPI.buildProject({
          prompt: 'Build me an online store',
          target,
          force: false,
          imageSource: 'generated',
          verify: true,
          theme: 'ecommerce-gallery',
          ...(analysis && analysis.ok && analysis.analysis ? { analysis: analysis.analysis } : {}),
        });
        out.build = {
          ok: Boolean(build && build.ok),
          verified: Boolean(build && build.verified),
          relativeDir: build && build.relativeDir,
          dir: build && build.dir,
          fileCount: Array.isArray(build && build.files) ? build.files.length : Number(build && build.fileCount) || 0,
          images: build && build.images ? build.images.count : 0,
          items: build && build.database ? build.database.items : 0,
          tests: build && build.verification && build.verification.tests ? build.verification.tests.summary : null,
          repaired: Boolean(build && build.repaired),
          error: build && build.error ? build.error : undefined,
          analysisSource: build && build.analysis && build.analysis.source,
          analysisRequirements: Array.isArray(build && build.analysis && build.analysis.requirements) ? build.analysis.requirements.length : 0,
          brand: build && build.plan && build.plan.brand,
          themeId: build && build.theme && build.theme.id,
          themeScheme: build && build.theme && build.theme.scheme,
        };
        const status = await window.builderAPI.projectStatus(target);
        out.status = {
          ok: Boolean(status && status.ok),
          name: status && status.name,
          archetype: status && status.archetype,
          hasReport: Boolean(status && status.hasReport),
          lastVerified: Boolean(status && status.lastBuild && status.lastBuild.verified),
          themeId: status && status.theme && status.theme.id,
        };
        const files = await window.builderAPI.listFiles(target, 1);
        out.files = { ok: Boolean(files && files.ok), count: files && files.count };
        const read = await window.builderAPI.readFile(target, 'app.config.json');
        let parsedConfig = null;
        try { parsedConfig = JSON.parse((read && read.content) || '{}'); } catch { parsedConfig = null; }
        const cfgAnalysis = parsedConfig && parsedConfig.analysis ? parsedConfig.analysis : {};
        out.read = {
          ok: Boolean(read && read.ok),
          hasArchetype: Boolean(parsedConfig && parsedConfig.archetype),
          configHasRequirements: Boolean(parsedConfig && Array.isArray(parsedConfig.requirements) && parsedConfig.requirements.length > 0),
          configAnalysisSource: cfgAnalysis.source,
          configStackProfile: parsedConfig && parsedConfig.stack ? parsedConfig.stack.profile : undefined,
          configThemeId: parsedConfig && parsedConfig.themeId,
          configDesignThemeId: parsedConfig && parsedConfig.design && parsedConfig.design.themeId,
          configHasStructuredAnalysis: Boolean(
            Array.isArray(cfgAnalysis.targetUsers) && cfgAnalysis.targetUsers.length > 0 &&
            Array.isArray(cfgAnalysis.pages) && cfgAnalysis.pages.length > 0 &&
            Array.isArray(cfgAnalysis.modules) && cfgAnalysis.modules.length > 0 &&
            Array.isArray(cfgAnalysis.entities) && cfgAnalysis.entities.length > 0 &&
            Array.isArray(cfgAnalysis.features) && cfgAnalysis.features.length > 0 &&
            typeof cfgAnalysis.designDirection === 'string' && cfgAnalysis.designDirection.length > 0 &&
            cfgAnalysis.technology && cfgAnalysis.technology.profile === 'node-sqlite-zero-deps'
          ),
        };
        const themeCssRead = await window.builderAPI.readFile(target, 'public/assets/theme.css');
        const storeRead = await window.builderAPI.readFile(target, 'public/index.html');
        const adminRead = await window.builderAPI.readFile(target, 'public/admin.html');
        out.themeArtifacts = {
          themeCss: Boolean(themeCssRead && themeCssRead.ok && themeCssRead.content && themeCssRead.content.includes('--accent')),
          themeCssHasVars: Boolean(themeCssRead && themeCssRead.content && themeCssRead.content.includes('--display') && themeCssRead.content.includes('--on-accent')),
          storeAttr: Boolean(storeRead && storeRead.ok && /data-theme="ecommerce-gallery"/.test(storeRead.content || '')),
          storeLink: Boolean(storeRead && storeRead.content && storeRead.content.includes('/assets/theme.css')),
          adminAttr: Boolean(adminRead && adminRead.ok && /data-theme="ecommerce-gallery"/.test(adminRead.content || '')),
          adminLink: Boolean(adminRead && adminRead.content && adminRead.content.includes('/assets/theme.css')),
        };
        const started = await window.builderAPI.startPreview(target);
        const stopped = await window.builderAPI.stopPreview();
        out.preview = { started, stopped };
      } catch (err) {
        out.buildError = String(err && err.message || err);
        out.build = out.build || { ok: false, verified: false, fileCount: 0, items: 0 };
        out.status = out.status || { ok: false };
        out.files = out.files || { ok: false };
        out.read = out.read || { ok: false };
        out.preview = out.preview || { started: { ok: false }, stopped: { ok: false } };
      }
    } else {
      const status = await window.builderAPI.projectStatus('examples/online-store');
      out.status = { ok: Boolean(status && status.ok), name: status && status.name, archetype: status && status.archetype };
      const files = await window.builderAPI.listFiles('examples/online-store', 1);
      out.files = { ok: Boolean(files && files.ok), count: files && files.count };
      const started = await window.builderAPI.startPreview('examples/online-store');
      const stopped = await window.builderAPI.stopPreview();
      out.preview = { started, stopped };
    }

    const pickTheme = (id) => document.querySelector('#theme-gallery [data-action="select-theme"][data-theme-id="' + id + '"]');
    const pickFilter = (id) => document.querySelector('#theme-filters [data-action="filter-themes"][data-filter="' + id + '"]');
    pickTheme('school-lab')?.click();
    out.themeSelection = {
      stored: localStorage.getItem('umb:theme:selected'),
      selectedCards: document.querySelectorAll('#theme-gallery .theme-card.is-selected').length,
      selectedId: document.querySelector('#theme-gallery .theme-card.is-selected')?.getAttribute('data-theme-id'),
      label: document.getElementById('theme-selected-label')?.textContent || '',
    };
    pickFilter('crm')?.click();
    out.themeFilter = {
      cards: document.querySelectorAll('#theme-gallery .theme-card').length,
      allCrm: [...document.querySelectorAll('#theme-gallery .theme-card')].every((card) => card.getAttribute('data-archetype') === 'crm'),
      active: document.querySelector('#theme-filters .theme-filter.is-active')?.getAttribute('data-filter'),
    };
    pickFilter('all')?.click();
    pickTheme('ecommerce-atelier')?.click();
    return out;
  })()`, true);

  const toolNames = Array.isArray(ipc.toolNames) ? ipc.toolNames : [];

  checks.preloadLoaded = ipc.builderAPI === true;
  checks.contextIsolated = ipc.contextIsolated === true;
  checks.rendererInitialized = Boolean(
    dom && dom.statusOnline && dom.statusLabel === 'Builder engine online' && dom.archetypeItems === 8
  );
  checks.mcpConnected = mcpReady === true;
  checks.all20ToolsAccessible = CORE_TOOL_NAMES.every((name) => toolNames.includes(name)) && ipc.allBuilderTools === true;
  checks.aiToolsAccessible = AI_TOOL_NAMES.every((name) => toolNames.includes(name));
  checks.ipcPlanWorks = Boolean(ipc.plan && ipc.plan.ok && ipc.plan.archetype === 'ecommerce');
  checks.offlineAnalysisWorks = Boolean(
    ipc.analysis &&
    ipc.analysis.ok &&
    ipc.analysis.mode === 'offline' &&
    ipc.analysis.fallback === false &&
    ipc.analysis.archetype === 'ecommerce' &&
    ipc.analysis.requirementsCount >= 3 &&
    ipc.analysis.stackProfile === 'node-sqlite-zero-deps' &&
    ipc.analysis.targetUsersCount >= 2 &&
    ipc.analysis.pagesCount >= 6 &&
    ipc.analysis.modulesCount >= 5 &&
    ipc.analysis.entitiesCount >= 6 &&
    ipc.analysis.featuresCount >= 5 &&
    ipc.analysis.designDirection === true &&
    ipc.analysis.technologyProfile === 'node-sqlite-zero-deps' &&
    ipc.analysis.technologyRuntime === true
  );
  checks.aiProviderTestWorks = Boolean(ipc.aiTest && ipc.aiTest.ok === true && ipc.aiTest.provider === 'offline');
  checks.aiSettingsPublic = Boolean(
    ipc.aiSettingsBefore &&
    ipc.aiSettingsBefore.ok &&
    ipc.aiSettingsBefore.provider === 'offline' &&
    ipc.aiSettingsBefore.hasApiKey === false &&
    ipc.aiSettingsBefore.hasKeyField === false
  );
  checks.analysisPlanApplied = Boolean(
    ipc.analysisPlan &&
    ipc.analysisPlan.ok &&
    ipc.analysisPlan.brandMatches &&
    ipc.analysisPlan.requirementsMatch &&
    ipc.analysisPlan.source === 'offline'
  );
  checks.themeGalleryRendered = Boolean(
    dom && dom.themeCards === 24 && dom.themePreviews === 24 && dom.themeFilters === 9 &&
    typeof dom.themeSelectedLabel === 'string' && dom.themeSelectedLabel.length > 0
  );
  checks.themePlanWorks = Boolean(
    ipc.themePlan &&
    ipc.themePlan.ok &&
    ipc.themePlan.archetype === 'ecommerce' &&
    ipc.themePlan.id === 'ecommerce-gallery' &&
    ipc.themePlan.name === 'Gallery Mono' &&
    ipc.themePlan.scheme === 'light' &&
    ipc.themePlan.hero === 'overlay' &&
    ipc.themePlan.accent === '#c0263f' &&
    ipc.themePlan.defaultThemeId === 'ecommerce-atelier'
  );
  checks.themeSelectionPersists = Boolean(
    ipc.themeSelection &&
    ipc.themeSelection.stored === 'school-lab' &&
    ipc.themeSelection.selectedCards === 1 &&
    ipc.themeSelection.selectedId === 'school-lab' &&
    ipc.themeSelection.label.includes('Bright Lab')
  );
  checks.themeFilterWorks = Boolean(
    ipc.themeFilter &&
    ipc.themeFilter.cards === 3 &&
    ipc.themeFilter.allCrm === true &&
    ipc.themeFilter.active === 'crm'
  );

  if (SMOKE_BUILD) {
    checks.ipcBuildWorks = Boolean(
      ipc.build &&
      ipc.build.ok &&
      ipc.build.verified &&
      ipc.build.fileCount > 0 &&
      ipc.build.items > 0 &&
      !ipc.buildError
    );
    checks.ipcStatusWorks = Boolean(
      ipc.status && ipc.status.ok && ipc.status.archetype === 'ecommerce' &&
      ipc.status.hasReport && ipc.status.lastVerified
    );
    checks.ipcFilesWorks = Boolean(ipc.files && ipc.files.ok && ipc.files.count > 0);
    checks.ipcReadWorks = Boolean(ipc.read && ipc.read.ok && ipc.read.hasArchetype);
    checks.ipcPreviewWorks = Boolean(
      ipc.preview && ipc.preview.started && ipc.preview.started.ok &&
      ipc.preview.stopped && ipc.preview.stopped.ok &&
      Array.isArray(ipc.preview.stopped.stopped) && ipc.preview.stopped.stopped.length > 0
    );
    checks.ipcAnalysisAppliedToBuild = Boolean(
      ipc.build &&
      ipc.build.analysisSource === 'offline' &&
      ipc.build.analysisRequirements >= 3 &&
      ipc.read &&
      ipc.read.configHasRequirements &&
      ipc.read.configAnalysisSource === 'offline' &&
      ipc.read.configStackProfile === 'node-sqlite-zero-deps' &&
      ipc.read.configHasStructuredAnalysis
    );
    checks.themeBuildApplied = Boolean(
      ipc.build &&
      ipc.build.themeId === 'ecommerce-gallery' &&
      ipc.build.themeScheme === 'light' &&
      ipc.read &&
      ipc.read.configThemeId === 'ecommerce-gallery' &&
      ipc.read.configDesignThemeId === 'ecommerce-gallery' &&
      ipc.themeArtifacts &&
      ipc.themeArtifacts.themeCss &&
      ipc.themeArtifacts.themeCssHasVars &&
      ipc.themeArtifacts.storeAttr &&
      ipc.themeArtifacts.storeLink &&
      ipc.themeArtifacts.adminAttr &&
      ipc.themeArtifacts.adminLink
    );
    checks.themeStatusReported = Boolean(ipc.status && ipc.status.themeId === 'ecommerce-gallery');
  } else {
    checks.ipcStatusWorks = Boolean(ipc.status && ipc.status.ok && ipc.status.archetype === 'ecommerce');
    checks.ipcFilesWorks = Boolean(ipc.files && ipc.files.ok);
    checks.ipcPreviewWorks = Boolean(
      ipc.preview && ipc.preview.started && ipc.preview.started.ok &&
      ipc.preview.stopped && ipc.preview.stopped.ok
    );
  }

  /* Secure API-key handling round trip: save a throwaway key with a local
     Ollama config (no network), confirm the renderer never sees it and it is
     not stored in plaintext, then clear it and restore offline mode. */
  let keyTest = { saveOk: false };
  let cleanup = { savedOk: false };
  const smokeSecret = `umcp-smoke-secret-${crypto.randomBytes(12).toString('hex')}`;
  try {
    keyTest = await mainWindow.webContents.executeJavaScript(`(async () => {
      const secret = ${JSON.stringify(smokeSecret)};
      const saved = await window.builderAPI.saveAiSettings({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:9',
        model: 'smoke-model',
        apiKey: secret,
        timeoutMs: 5000,
      });
      const current = await window.builderAPI.getAiSettings();
      const currentSettings = current && current.settings ? current.settings : {};
      const savedSettings = saved && saved.settings ? saved.settings : {};
      const publicBlob = JSON.stringify(saved) + JSON.stringify(current);
      return {
        saveOk: Boolean(saved && saved.ok),
        restarted: Boolean(saved && saved.restarted !== false),
        provider: currentSettings.provider,
        hasApiKey: Boolean(currentSettings.hasApiKey),
        keyStorage: currentSettings.keyStorage || 'none',
        encryptionAvailable: Boolean(currentSettings.encryptionAvailable),
        publicContainsSecret: publicBlob.includes(secret),
        publicHasKeyField: ['apiKey', 'apiKeyEnc'].some((name) =>
          Object.prototype.hasOwnProperty.call(currentSettings, name) ||
          Object.prototype.hasOwnProperty.call(savedSettings, name)
        ),
      };
    })()`, true);
  } catch (err) {
    keyTest = { saveOk: false, error: String((err && err.message) || err) };
  }

  let settingsFileDuringKey = '';
  try { settingsFileDuringKey = fs.readFileSync(getAiSettingsFilePath(), 'utf8'); } catch { /* checks fail below */ }
  checks.aiKeyPublicHidden = Boolean(
    keyTest.saveOk &&
    keyTest.restarted &&
    keyTest.hasApiKey &&
    keyTest.publicContainsSecret === false &&
    keyTest.publicHasKeyField === false
  );
  checks.aiKeyNotPlaintext = Boolean(
    keyTest.saveOk &&
    !settingsFileDuringKey.includes(smokeSecret) &&
    !/"apiKey"\s*:/.test(settingsFileDuringKey)
  );
  checks.aiKeyStorageSecure = Boolean(
    keyTest.saveOk && (
      keyTest.keyStorage === 'encrypted'
        ? settingsFileDuringKey.includes('apiKeyEnc')
        : keyTest.keyStorage === 'session' && !settingsFileDuringKey.includes('apiKeyEnc')
    )
  );

  try {
    cleanup = await mainWindow.webContents.executeJavaScript(`(async () => {
      const saved = await window.builderAPI.saveAiSettings({
        provider: 'offline',
        baseUrl: '',
        model: '',
        clearApiKey: true,
      });
      const current = await window.builderAPI.getAiSettings();
      const settings = current && current.settings ? current.settings : {};
      const tools = await window.builderAPI.listTools();
      const plan = await window.builderAPI.planProject('Build me an online store');
      return {
        savedOk: Boolean(saved && saved.ok),
        provider: settings.provider,
        hasApiKey: Boolean(settings.hasApiKey),
        keyStorage: settings.keyStorage,
        toolCount: Array.isArray(tools) ? tools.length : -1,
        planOk: Boolean(plan && plan.ok && plan.archetype === 'ecommerce'),
      };
    })()`, true);
  } catch (err) {
    cleanup = { savedOk: false, error: String((err && err.message) || err) };
  }

  let settingsFileAfterCleanup = '';
  try { settingsFileAfterCleanup = fs.readFileSync(getAiSettingsFilePath(), 'utf8'); } catch { /* best effort */ }
  checks.restartMcpWorks = Boolean(
    cleanup.savedOk &&
    cleanup.provider === 'offline' &&
    cleanup.hasApiKey === false &&
    cleanup.toolCount === ipc.toolCount &&
    cleanup.planOk
  );
  checks.aiKeyCleared = Boolean(
    cleanup.savedOk &&
    cleanup.keyStorage === 'none' &&
    !settingsFileAfterCleanup.includes('apiKeyEnc') &&
    !settingsFileAfterCleanup.includes(smokeSecret) &&
    !/"apiKey"\s*:/.test(settingsFileAfterCleanup)
  );
  checks.mcpConnectedAfterRestart = mcpReady === true;

  // Allow any asynchronous console messages (e.g. CSP violations) to arrive.
  await new Promise((resolve) => setTimeout(resolve, 300));

  checks.bundledRuntimeUsed = runtime.bundled === true && runtime.compatible === true;
  checks.nodeSqliteWorks = runtime.sqliteOk === true;
  if (app.isPackaged) {
    checks.noSystemNodeDependency = runtime.isPackaged === true && runtime.bundled === true;
  }
  checks.noConsoleViolations = !observedConsoleMessages.some(isBadConsoleMessage);
  checks.noLoadFailures = loadFailures.length === 0;
  checks.noSecretLeakedToLogs = !observedConsoleMessages.some((entry) => String(entry.message || '').includes(smokeSecret));
  checks.noSecretLeakedToOutput = !JSON.stringify({ keyTest, cleanup, ipc }).includes(smokeSecret);

  for (const [name, passed] of Object.entries(checks)) {
    if (!passed) failures.push(name);
  }

  finishSmoke({
    ok: failures.length === 0,
    checks,
    failures,
    runtime,
    dom,
    ipc,
    keyTest,
    cleanup,
    consoleMessages: observedConsoleMessages,
    loadFailures,
  });
}

/* ------------------------------------------------------------------ */
/* Graceful shutdown                                                  */
/* ------------------------------------------------------------------ */

process.on('SIGINT', () => {
  stopMcpServer();
  app.quit();
});

process.on('SIGTERM', () => {
  stopMcpServer();
  app.quit();
});
