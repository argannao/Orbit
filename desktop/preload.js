// Pont minimal et sûr entre l'appli Electron et l'interface : version + mises à jour, rien d'autre
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('orbitApp', {
  version: ipcRenderer.sendSync('app:version'),
  onUpdate: cb => { ipcRenderer.on('update', (_e, data) => cb(data)); ipcRenderer.send('update:ready'); },
  installUpdate: () => ipcRenderer.send('update:install'),
  checkUpdate: () => ipcRenderer.send('update:check'),
});
