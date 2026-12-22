// Exposes a small, explicit API to the web app as `window.desktop` (typed in src/services/desktop.ts).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  writeBackup: (json) => ipcRenderer.invoke('backup:write', json),
  openBackupsFolder: () => ipcRenderer.invoke('backup:open-folder'),
  getAutoStart: () => ipcRenderer.invoke('autostart:get'),
  setAutoStart: (enabled) => ipcRenderer.invoke('autostart:set', !!enabled),
  showWindow: () => ipcRenderer.send('window:show'),
  google: {
    status: () => ipcRenderer.invoke('google:status'),
    setClient: (clientId, clientSecret) => ipcRenderer.invoke('google:set-client', clientId, clientSecret),
    signIn: () => ipcRenderer.invoke('google:sign-in'),
    cancelSignIn: () => ipcRenderer.invoke('google:cancel-sign-in'),
    signOut: () => ipcRenderer.invoke('google:sign-out'),
    request: (req) => ipcRenderer.invoke('google:request', req),
  },
  onQuickAdd: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('quick-add', handler);
    return () => ipcRenderer.removeListener('quick-add', handler);
  },
});
