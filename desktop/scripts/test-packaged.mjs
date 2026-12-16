#!/usr/bin/env node
/**
 * Packaged-app verification harness.
 *
 * Launches an actual packaged Windows EXE with a restricted PATH that contains
 * no Node.js executable and with BUILDER_NODE unset, then verifies:
 *   - bundled Node runtime is used
 *   - node:sqlite works
 *   - MCP connects and all 22 builder tools are accessible (the original 20
 *     plus the Phase 2A analysis/provider-test tools)
 *   - IPC works (plan/status/files/read/preview)
 *   - offline requirements analysis applies to planning and the built project
 *   - AI settings keep API keys out of the renderer and plaintext disk files
 *   - a project is generated and verified end-to-end
 *   - preview starts and stops
 *
 * Usage:
 *   node scripts/test-packaged.mjs                 # tests win-unpacked + portable artifacts
 *   node scripts/test-packaged.mjs --exe <path>    # tests one specific EXE
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(DESKTOP_DIR, 'dist');

function buildCleanEnv(extra) {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const cleanPath = [
    path.join(systemRoot, 'System32'),
    systemRoot,
    path.join(systemRoot, 'System32', 'Wbem'),
  ].join(';');

  const env = {};
  const skip = /^(PATH|BUILDER_NODE|BUILDER_WORKSPACE|BUILDER_AI_.*|BUILDER_DESKTOP_SMOKE.*|BUILDER_DESKTOP_SETTINGS_FILE|NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE)$/i;
  for (const [key, value] of Object.entries(process.env)) {
    if (skip.test(key)) continue;
    env[key] = value;
  }
  env.Path = cleanPath;
  env.BUILDER_WORKSPACE = extra.workspaceDir;
  env.BUILDER_AI_PROVIDER = 'offline';
  env.BUILDER_DESKTOP_SMOKE = '1';
  env.BUILDER_DESKTOP_SMOKE_BUILD = '1';
  env.BUILDER_DESKTOP_SMOKE_TARGET = 'smoke-store';
  env.BUILDER_DESKTOP_SMOKE_OUT = extra.outFile;
  return env;
}

function runProcess(exePath, args, env, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child;
    try {
      child = spawn(exePath, args, {
        cwd: path.dirname(exePath),
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      resolve({ error: err.message, code: null, signal: null, stdout, stderr, timedOut: false });
      return;
    }
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish({ code: null, signal: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout = (stdout + chunk.toString()).slice(-8000); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-8000); });
    child.on('error', (err) => finish({ error: err.message, code: null, signal: null, stdout, stderr, timedOut: false }));
    child.on('close', (code, signal) => finish({ code, signal, stdout, stderr, timedOut: false }));
  });
}

async function waitForFile(filePath, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return existsSync(filePath);
}

async function testExe(exePath, label) {
  if (!existsSync(exePath)) {
    return { label, exePath, ok: false, error: `EXE not found: ${exePath}` };
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'umcp-packaged-test-'));
  const outFile = path.join(tmpDir, 'smoke-result.json');
  const workspaceDir = path.join(tmpDir, 'workspace');
  const env = buildCleanEnv({ workspaceDir, outFile });

  // Prove the child environment has no Node on PATH before launching the EXE.
  const nodeProbe = spawnSync('node.exe', ['--version'], { env, encoding: 'utf8', timeout: 5000, windowsHide: true });
  const nodeUnavailable = Boolean(nodeProbe.error && nodeProbe.error.code === 'ENOENT') ||
    (nodeProbe.status !== 0 && !String(nodeProbe.stdout || '').trim());
  const whereProbe = spawnSync('where.exe', ['node'], { env, encoding: 'utf8', timeout: 5000, windowsHide: true });
  const whereUnavailable = whereProbe.status !== 0;

  const startedAt = Date.now();
  const proc = await runProcess(exePath, [], env, 180000);
  if (!existsSync(outFile)) await waitForFile(outFile, 3000);

  let result = null;
  if (existsSync(outFile)) {
    try { result = JSON.parse(readFileSync(outFile, 'utf8')); } catch { /* reported below */ }
  }

  const checks = {};
  const failures = [];
  const check = (name, passed) => {
    checks[name] = Boolean(passed);
    if (!passed) failures.push(name);
  };

  check('systemNodeUnavailable', nodeUnavailable && whereUnavailable);
  check('processExitedZero', proc.code === 0 && !proc.timedOut);
  check('smokeResultProduced', Boolean(result));
  check('smokeOverallOk', Boolean(result && result.ok));
  check('packagedMode', Boolean(result && result.runtime && result.runtime.isPackaged === true));

  if (result && result.runtime) {
    const rt = result.runtime;
    const versionMatch = /^v(\d+)\.(\d+)\./.exec(String(rt.nodeVersion || ''));
    check('bundledRuntimeUsed', rt.bundled === true);
    check('bundledNodeVersion', Boolean(versionMatch && (
      Number(versionMatch[1]) > 22 || (Number(versionMatch[1]) === 22 && Number(versionMatch[2]) >= 5)
    )));
    check('bundledNodeSqlite', rt.sqliteOk === true);
    check('runtimePathInsideResources', /[\\/]resources[\\/]runtime[\\/]node[\\/]node\.exe$/i.test(String(rt.nodePath || '')));
    check('runtimeNotProgramFilesNode', !/^C:[\\/]Program Files[\\/]nodejs[\\/]/i.test(String(rt.nodePath || '')));
  } else {
    check('bundledRuntimeUsed', false);
    check('bundledNodeVersion', false);
    check('bundledNodeSqlite', false);
    check('runtimePathInsideResources', false);
    check('runtimeNotProgramFilesNode', false);
  }

  if (result && result.checks) {
    for (const key of [
      'preloadLoaded', 'contextIsolated', 'rendererInitialized', 'mcpConnected',
      'all20ToolsAccessible', 'aiToolsAccessible', 'ipcPlanWorks', 'offlineAnalysisWorks',
      'aiProviderTestWorks', 'aiSettingsPublic', 'analysisPlanApplied',
      'ipcBuildWorks', 'ipcStatusWorks', 'ipcFilesWorks', 'ipcReadWorks',
      'ipcPreviewWorks', 'ipcAnalysisAppliedToBuild', 'aiKeyPublicHidden',
      'aiKeyNotPlaintext', 'aiKeyStorageSecure', 'restartMcpWorks', 'aiKeyCleared',
      'mcpConnectedAfterRestart', 'noSecretLeakedToLogs', 'noSecretLeakedToOutput',
      'noConsoleViolations', 'noLoadFailures', 'noSystemNodeDependency',
      'bundledRuntimeUsed', 'nodeSqliteWorks',
    ]) {
      check(`smoke:${key}`, result.checks[key] === true);
    }
  }

  const ORIGINAL_TOOL_NAMES = [
    'builder_plan_project', 'builder_build_project', 'builder_scaffold_project',
    'builder_generate_images', 'builder_setup_database', 'builder_verify_project',
    'builder_run_static_check', 'builder_run_tests', 'builder_fix_errors',
    'builder_list_files', 'builder_read_file', 'builder_write_file', 'builder_edit_file',
    'builder_install_dependencies', 'builder_run_command', 'builder_delete_path',
    'builder_check_approval', 'builder_start_preview', 'builder_stop_preview',
    'builder_project_status',
  ];
  const PHASE_2A_TOOL_NAMES = ['builder_analyze_project', 'builder_test_ai_provider'];

  if (result && result.ipc) {
    const names = Array.isArray(result.ipc.toolNames) ? result.ipc.toolNames : [];
    check('toolCount22', result.ipc.toolCount === 22 && names.length === 22);
    check('original20ToolsPresent', ORIGINAL_TOOL_NAMES.every((name) => names.includes(name)));
    check('phase2aToolsPresent', PHASE_2A_TOOL_NAMES.every((name) => names.includes(name)));
    check('allBuilderPrefixed', names.length === 22 && names.every((n) => /^builder_/.test(n)));
    const a = result.ipc.analysis || {};
    check('offlineAnalysisInIpc', Boolean(
      a.mode === 'offline' && a.source === 'offline' && a.stackProfile === 'node-sqlite-zero-deps' &&
      a.targetUsersCount >= 2 && a.pagesCount >= 6 && a.modulesCount >= 5 &&
      a.entitiesCount >= 6 && a.featuresCount >= 5 && a.designDirection === true &&
      a.technologyProfile === 'node-sqlite-zero-deps' && a.technologyRuntime === true
    ));
    check('analysisSettingsOfflineInitial', Boolean(result.ipc.aiSettingsBefore && result.ipc.aiSettingsBefore.provider === 'offline' && result.ipc.aiSettingsBefore.hasApiKey === false));
    check('projectBuiltVerified', Boolean(result.ipc.build && result.ipc.build.verified && result.ipc.build.fileCount > 0 && result.ipc.build.items > 0));
    check('buildAppliedAnalysis', Boolean(result.ipc.build && result.ipc.build.analysisSource === 'offline' && result.ipc.build.analysisRequirements >= 3));
    check('themeBuildApplied', Boolean(result.ipc.build && result.ipc.build.themeId === 'ecommerce-gallery' && result.ipc.build.themeScheme === 'light'));
    check('themeArtifactsCss', Boolean(result.ipc.themeArtifacts && result.ipc.themeArtifacts.themeCss && result.ipc.themeArtifacts.themeCssHasVars));
    check('themeArtifactsStorefront', Boolean(result.ipc.themeArtifacts && result.ipc.themeArtifacts.storeAttr && result.ipc.themeArtifacts.storeLink));
    check('themeArtifactsAdmin', Boolean(result.ipc.themeArtifacts && result.ipc.themeArtifacts.adminAttr && result.ipc.themeArtifacts.adminLink));
    check('themeStatusReported', Boolean(result.ipc.status && result.ipc.status.themeId === 'ecommerce-gallery'));
    check('previewStartedAndStopped', Boolean(result.ipc.preview && result.ipc.preview.started && result.ipc.preview.started.ok && result.ipc.preview.stopped && result.ipc.preview.stopped.ok));
  } else {
    check('toolCount22', false);
    check('original20ToolsPresent', false);
    check('phase2aToolsPresent', false);
    check('allBuilderPrefixed', false);
    check('offlineAnalysisInIpc', false);
    check('analysisSettingsOfflineInitial', false);
    check('projectBuiltVerified', false);
    check('buildAppliedAnalysis', false);
    check('previewStartedAndStopped', false);
  }

  // Verify generated project persisted in the writable workspace (outside resources).
  const projectDir = path.join(workspaceDir, 'smoke-store');
  check('generatedProjectPersisted', existsSync(path.join(projectDir, 'server.mjs')) &&
    existsSync(path.join(projectDir, 'app.config.json')) &&
    existsSync(path.join(projectDir, 'data', 'store.db')) &&
    existsSync(path.join(projectDir, 'BUILD_REPORT.md')));

  let persistedConfig = null;
  try {
    persistedConfig = JSON.parse(readFileSync(path.join(projectDir, 'app.config.json'), 'utf8'));
  } catch { persistedConfig = null; }
  const persistedReport = existsSync(path.join(projectDir, 'BUILD_REPORT.md'))
    ? readFileSync(path.join(projectDir, 'BUILD_REPORT.md'), 'utf8')
    : '';
  const persistedAnalysis = (persistedConfig && persistedConfig.analysis) || {};
  check('generatedConfigHasAnalysis', Boolean(
    persistedConfig &&
    Array.isArray(persistedConfig.requirements) && persistedConfig.requirements.length >= 3 &&
    persistedAnalysis.source === 'offline' && persistedAnalysis.provider === 'offline' &&
    Array.isArray(persistedAnalysis.targetUsers) && persistedAnalysis.targetUsers.length >= 2 &&
    Array.isArray(persistedAnalysis.pages) && persistedAnalysis.pages.length >= 6 &&
    Array.isArray(persistedAnalysis.modules) && persistedAnalysis.modules.length >= 5 &&
    Array.isArray(persistedAnalysis.entities) && persistedAnalysis.entities.length >= 6 &&
    Array.isArray(persistedAnalysis.features) && persistedAnalysis.features.length >= 5 &&
    typeof persistedAnalysis.designDirection === 'string' && persistedAnalysis.designDirection.length > 0 &&
    persistedAnalysis.technology && persistedAnalysis.technology.profile === 'node-sqlite-zero-deps' &&
    persistedConfig.stack && persistedConfig.stack.profile === 'node-sqlite-zero-deps' &&
    !Object.prototype.hasOwnProperty.call(persistedConfig, 'apiKey') &&
    !Object.prototype.hasOwnProperty.call(persistedAnalysis, 'apiKey')
  ));
  check('generatedReportHasAnalysis', /## Requirements analysis/.test(persistedReport) &&
    /### Technology selection/.test(persistedReport) &&
    /node-sqlite-zero-deps/.test(persistedReport));

  const summary = {
    label,
    exePath,
    ok: failures.length === 0,
    durationMs: Date.now() - startedAt,
    failures,
    checks,
    systemNodeCheck: {
      nodeProbe: { status: nodeProbe.status, error: nodeProbe.error ? nodeProbe.error.code : null, stdout: String(nodeProbe.stdout || '').trim() },
      whereNode: { status: whereProbe.status, stdout: String(whereProbe.stdout || '').trim() },
    },
    process: { code: proc.code, signal: proc.signal, timedOut: proc.timedOut, error: proc.error || null, stderr: proc.stderr.slice(-2000) },
    runtime: result ? result.runtime : null,
    build: result && result.ipc ? result.ipc.build : null,
    preview: result && result.ipc ? result.ipc.preview : null,
    consoleMessages: result ? result.consoleMessages : null,
  };

  rmSync(tmpDir, { recursive: true, force: true });
  return summary;
}

function defaultTargets() {
  const targets = [];
  const unpacked = path.join(DIST_DIR, 'win-unpacked', 'Universal MCP Builder.exe');
  if (existsSync(unpacked)) targets.push({ exePath: unpacked, label: 'win-unpacked' });
  if (existsSync(DIST_DIR)) {
    for (const name of readdirSync(DIST_DIR)) {
      if (/Portable.*\.exe$/i.test(name)) {
        targets.push({ exePath: path.join(DIST_DIR, name), label: `portable:${name}` });
      }
    }
  }
  return targets;
}

const args = process.argv.slice(2);
const exeIndex = args.indexOf('--exe');
let targets;
if (exeIndex >= 0 && args[exeIndex + 1]) {
  const exePath = path.resolve(args[exeIndex + 1]);
  targets = [{ exePath, label: path.basename(exePath) }];
} else {
  targets = defaultTargets();
}

if (!targets.length) {
  console.error('No packaged EXE found. Run "npm run dist" first.');
  process.exit(1);
}

let allOk = true;
for (const target of targets) {
  console.log(`\n=== Testing ${target.label}: ${target.exePath} ===`);
  const summary = await testExe(target.exePath, target.label);
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.ok) allOk = false;
}

process.exit(allOk ? 0 : 1);
