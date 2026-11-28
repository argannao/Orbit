// Pont minimal et sûr entre l'appli Electron et l'interface : version + mises à jour, rien d'autre
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('orbitApp', {
  version: ipcRenderer.sendSync('app:version'),
  onUpdate: cb => { ipcRenderer.on('update', (_e, data) => cb(data)); ipcRenderer.send('update:ready'); },
  installUpdate: () => ipcRenderer.send('update:install'),
  checkUpdate: () => ipcRenderer.send('update:check'),
  github: {
    status: () => ipcRenderer.invoke('gh:status'),
    login: () => ipcRenderer.invoke('gh:login'),
    cancel: () => ipcRenderer.invoke('gh:cancel'),
    logout: () => ipcRenderer.invoke('gh:logout'),
    lfsStatus: repoUrl => ipcRenderer.invoke('gh:lfsStatus', { repoUrl }),
    enableLfs: repoUrl => ipcRenderer.invoke('gh:enableLfs', { repoUrl }),
    commit: (repoUrl, files, message) => ipcRenderer.invoke('gh:commit', { repoUrl, files, message }),
    onEvent: cb => ipcRenderer.on('gh', (_e, d) => cb(d)),
  },
});
