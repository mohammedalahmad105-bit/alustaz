// الجسر الوحيد بين الواجهة ونافذة سطح المكتب: التحديثات فقط
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  status: () => ipcRenderer.invoke('update:status'), check: () => ipcRenderer.invoke('update:check'), restart: () => ipcRenderer.invoke('update:restart'),
  onReady: f => ipcRenderer.on('update:ready', (_, v) => f(v)),
});
