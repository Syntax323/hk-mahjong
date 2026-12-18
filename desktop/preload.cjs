const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  hostServer: (port) => ipcRenderer.invoke('host-server', port),
  stopServer: () => ipcRenderer.invoke('stop-server'),
  version: '',
});
