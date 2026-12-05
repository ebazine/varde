// Narrow, typed bridge between the UI and the main process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ss', {
  call: async (method, args) => {
    const r = await ipcRenderer.invoke('api', method, args);
    if (!r.ok) {
      const e = new Error(r.error);
      e.code = r.code;
      throw e;
    }
    return r.data;
  },
  on: (channel, cb) => {
    if (!['progress', 'toast', 'changed', 'update'].includes(channel)) return () => {};
    const h = (_e, d) => cb(d);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
});
