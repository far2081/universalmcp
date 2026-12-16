/**
 * Universal MCP Builder — Desktop Preload Script
 *
 * Context bridge between the Electron main process and the renderer.
 * Exposes a minimal, typed API to the renderer. No Node.js APIs are
 * leaked into the renderer; all builder access goes through IPC.
 */

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('builderAPI', {
  /* ---- MCP / builder tools ---- */
  listTools: () => ipcRenderer.invoke('builder:list-tools'),
  planProject: (prompt, archetype) =>
    ipcRenderer.invoke('builder:plan', { prompt, archetype }),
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

  /* ---- Desktop shell ---- */
  openFolder: (folderPath) => ipcRenderer.invoke('desktop:open-folder', folderPath),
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
