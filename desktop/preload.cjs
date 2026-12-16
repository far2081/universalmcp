/**
 * Universal MCP Builder — Desktop Preload Script (CommonJS)
 *
 * Context bridge between the Electron main process and the renderer.
 * Exposes a minimal, typed API to the renderer. No Node.js APIs are
 * leaked into the renderer; all builder access goes through IPC.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('builderAPI', {
  /* ---- MCP / builder tools ---- */
  listTools: () => ipcRenderer.invoke('builder:list-tools'),
  planProject: (prompt, archetype, analysis, theme) =>
    ipcRenderer.invoke('builder:plan', { prompt, archetype, analysis, theme }),
  analyzeProject: (prompt, archetype) =>
    ipcRenderer.invoke('builder:analyze', { prompt, archetype }),
  testAiProvider: () => ipcRenderer.invoke('builder:test-ai-provider'),
  buildProject: (args) => ipcRenderer.invoke('builder:build', args),
  verifyProject: (project) => ipcRenderer.invoke('builder:verify', { project }),
  projectStatus: (project) => ipcRenderer.invoke('builder:status', { project }),
  listFiles: (project, depth) =>
    ipcRenderer.invoke('builder:list-files', { project, depth }),
  readFile: (project, relPath) =>
    ipcRenderer.invoke('builder:read-file', { project, path: relPath }),
  startPreview: (project, port) =>
    ipcRenderer.invoke('builder:start-preview', { project, port }),
  stopPreview: (project) =>
    ipcRenderer.invoke('builder:stop-preview', { project }),
  checkApproval: (approvalId) =>
    ipcRenderer.invoke('builder:check-approval', { approvalId }),

  /* ---- AI settings (main-process only; API keys never cross this bridge) ---- */
  getAiSettings: () => ipcRenderer.invoke('ai:get-settings'),
  saveAiSettings: (settings) => ipcRenderer.invoke('ai:save-settings', settings),

  /* ---- Desktop shell ---- */
  openFolder: (folderPath) => ipcRenderer.invoke('desktop:open-folder', folderPath),
  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),
  showSaveDialog: (options) => ipcRenderer.invoke('desktop:show-save-dialog', options),
  showOpenDialog: (options) => ipcRenderer.invoke('desktop:show-open-dialog', options),

  /* ---- Event subscriptions ---- */
  onMcpReady: (handler) => {
    const subscription = (event, payload) => handler(payload);
    ipcRenderer.on('mcp-ready', subscription);
    return () => ipcRenderer.off('mcp-ready', subscription);
  },
  onMcpTools: (handler) => {
    const subscription = (event, payload) => handler(payload);
    ipcRenderer.on('mcp-tools', subscription);
    return () => ipcRenderer.off('mcp-tools', subscription);
  },
  onMcpError: (handler) => {
    const subscription = (event, payload) => handler(payload);
    ipcRenderer.on('mcp-error', subscription);
    return () => ipcRenderer.off('mcp-error', subscription);
  },
  onMcpClosed: (handler) => {
    const subscription = (event, payload) => handler(payload);
    ipcRenderer.on('mcp-closed', subscription);
    return () => ipcRenderer.off('mcp-closed', subscription);
  },
});
