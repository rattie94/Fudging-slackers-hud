const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronOverlay', {
  isElectron: true,
  setAlwaysOnTop: (enabled: boolean) => ipcRenderer.invoke('overlay:setAlwaysOnTop', enabled),
  setOpacity: (opacity: number) => ipcRenderer.invoke('overlay:setOpacity', opacity),
  setCompact: (compact: boolean) => ipcRenderer.invoke('overlay:setCompact', compact),
  setClickThrough: (locked: boolean) => ipcRenderer.invoke('overlay:setClickThrough', locked),
  togglePanel: (panel: string, openSettings?: boolean) =>
    ipcRenderer.invoke('overlay:togglePanel', panel, openSettings),
  setHidePanels: (hidden: boolean) => ipcRenderer.invoke('overlay:setHidePanels', hidden),
  resizeSelf: (width: number | null, height: number) =>
    ipcRenderer.invoke('overlay:resizeSelf', width, height),
  minimizeApp: () => ipcRenderer.send('overlay:minimize'),
  onClickThroughChanged: (cb: (locked: boolean) => void) => {
    const handler = (_evt: unknown, locked: boolean) => cb(locked);
    ipcRenderer.on('overlay:clickThroughChanged', handler);
    return () => ipcRenderer.removeListener('overlay:clickThroughChanged', handler);
  },
  onPanelClosed: (cb: (panel: string) => void) => {
    const handler = (_evt: unknown, panel: string) => cb(panel);
    ipcRenderer.on('overlay:panelClosed', handler);
    return () => ipcRenderer.removeListener('overlay:panelClosed', handler);
  },
  closeApp: () => ipcRenderer.send('overlay:close'),
});
