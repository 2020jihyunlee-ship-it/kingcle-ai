// 렌더러 ↔ 메인 브리지 (익스텐션의 acquireVsCodeApi 대체)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kingcle', {
  invoke: (msg) => ipcRenderer.invoke('kingcle', msg),
  on: (cb) => ipcRenderer.on('kingcle-event', (_e, data) => cb(data)),
});
