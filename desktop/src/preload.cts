const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronOverlay', {
  isElectron: true,
  setAlwaysOnTop: (enabled: boolean) => ipcRenderer.invoke('overlay:setAlwaysOnTop', enabled),
  setOpacity: (opacity: number) => ipcRenderer.invoke('overlay:setOpacity', opacity),
  setCompact: (compact: boolean) => ipcRenderer.invoke('overlay:setCompact', compact),
  setClickThrough: (locked: boolean) => ipcRenderer.invoke('overlay:setClickThrough', locked),
  onClickThroughChanged: (cb: (locked: boolean) => void) => {
    const handler = (_evt: unknown, locked: boolean) => cb(locked);
    ipcRenderer.on('overlay:clickThroughChanged', handler);
    return () => ipcRenderer.removeListener('overlay:clickThroughChanged', handler);
  },
  closeApp: () => ipcRenderer.send('overlay:close'),
});
