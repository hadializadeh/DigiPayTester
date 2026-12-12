const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dp', {
  http: (r) => ipcRenderer.invoke('http', r),
  setCallback: (u) => ipcRenderer.send('cb', u),
  copy: (t) => ipcRenderer.send('copy', t),
  version: () => ipcRenderer.invoke('ver'),
  hasToken: () => ipcRenderer.invoke('tok:has'),
  setToken: (t) => ipcRenderer.invoke('tok:set', t),
  checkUpdate: () => ipcRenderer.invoke('upd:check'),
  onUpdate: (f) => ipcRenderer.on('upd', (_, d) => f(d)),
  onCallback: (f) => ipcRenderer.on('callback', (_, d) => f(d)),
});
