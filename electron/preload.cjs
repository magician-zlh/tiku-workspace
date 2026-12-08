const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tikuDesktop', {
  checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'),
  getVersion: () => ipcRenderer.invoke('app:version'),
});
