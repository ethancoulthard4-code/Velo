const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('velo', {
  newTab: url => ipcRenderer.invoke('tab:new', url),
  newIncognito: () => ipcRenderer.invoke('tab:newIncognito'),
  exportData: () => ipcRenderer.invoke('sync:export'),
  importData: () => ipcRenderer.invoke('sync:import'),
  loadExtension: () => ipcRenderer.invoke('ext:loadUnpacked'),
  toggleExtension: d => ipcRenderer.invoke('ext:toggle', d),
  removeExtension: d => ipcRenderer.invoke('ext:remove', d),
  activate: id => ipcRenderer.invoke('tab:activate', id),
  closeTab: id => ipcRenderer.invoke('tab:close', id),
  go: input => ipcRenderer.invoke('nav:go', input),
  back: () => ipcRenderer.invoke('nav:back'),
  forward: () => ipcRenderer.invoke('nav:forward'),
  reload: () => ipcRenderer.invoke('nav:reload'),
  stop: () => ipcRenderer.invoke('nav:stop'),
  home: () => ipcRenderer.invoke('nav:home'),
  toggleBookmark: () => ipcRenderer.invoke('bookmark:toggle'),
  removeBookmark: url => ipcRenderer.invoke('bookmark:remove', url),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  onState: cb => ipcRenderer.on('state', (_e, s) => cb(s))
});
