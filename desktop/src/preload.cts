const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronOverlay', {
  isElectron: true,
  setAlwaysOnTop: (enabled: boolean) => ipcRenderer.invoke('overlay:setAlwaysOnTop', enabled),
  setOpacity: (opacity: number) => ipcRenderer.invoke('overlay:setOpacity', opacity),
  setCompact: (compact: boolean) => ipcRenderer.invoke('overlay:setCompact', compact),
  setClickThrough: (locked: boolean) => ipcRenderer.invoke('overlay:setClickThrough', locked),
  togglePanel: (panel: string, openSettings?: boolean) =>
    ipcRenderer.invoke('overlay:togglePanel', panel, openSettings),
  openPanel: (panel: string, openSettings?: boolean) =>
    ipcRenderer.invoke('overlay:openPanel', panel, openSettings),
  closePanel: (panel: string) => ipcRenderer.invoke('overlay:closePanel', panel),
  getOpenPanels: () => ipcRenderer.invoke('overlay:getOpenPanels'),
  setLockPositions: (locked: boolean) => ipcRenderer.invoke('overlay:setLockPositions', locked),
  getLockPositions: () => ipcRenderer.invoke('overlay:getLockPositions'),
  resetPanelBounds: (panel: string) => ipcRenderer.invoke('overlay:resetPanelBounds', panel),
  resetAllBounds: () => ipcRenderer.invoke('overlay:resetAllBounds'),
  getProfiles: () => ipcRenderer.invoke('overlay:getProfiles'),
  saveProfile: (name: string) => ipcRenderer.invoke('overlay:saveProfile', name),
  activateProfile: (id: string) => ipcRenderer.invoke('overlay:activateProfile', id),
  duplicateProfile: (id: string) => ipcRenderer.invoke('overlay:duplicateProfile', id),
  deleteProfile: (id: string) => ipcRenderer.invoke('overlay:deleteProfile', id),
  importProfile: (rawJson: string) => ipcRenderer.invoke('overlay:importProfile', rawJson),
  broadcastThemeUpdated: () => ipcRenderer.invoke('overlay:broadcastThemeUpdated'),
  setAudioMuted: (muted: boolean) => ipcRenderer.invoke('overlay:setAudioMuted', muted),
  restartApp: () => ipcRenderer.invoke('overlay:restartApp'),
  installUpdate: (filePath: string) => ipcRenderer.invoke('overlay:installUpdate', filePath),
  setHidePanels: (hidden: boolean) => ipcRenderer.invoke('overlay:setHidePanels', hidden),
  resizeSelf: (width: number | null, height: number) =>
    ipcRenderer.invoke('overlay:resizeSelf', width, height),
  getSelfBounds: () => ipcRenderer.invoke('overlay:getSelfBounds'),
  setSelfBounds: (bounds: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('overlay:setSelfBounds', bounds),
  moveSelfBy: (dx: number, dy: number) => ipcRenderer.send('overlay:moveSelfBy', dx, dy),
  minimizeApp: () => ipcRenderer.send('overlay:minimize'),
  onClickThroughChanged: (cb: (locked: boolean) => void) => {
    const handler = (_evt: unknown, locked: boolean) => cb(locked);
    ipcRenderer.on('overlay:clickThroughChanged', handler);
    return () => ipcRenderer.removeListener('overlay:clickThroughChanged', handler);
  },
  onLockPositionsChanged: (cb: (locked: boolean) => void) => {
    const handler = (_evt: unknown, locked: boolean) => cb(locked);
    ipcRenderer.on('overlay:lockPositionsChanged', handler);
    return () => ipcRenderer.removeListener('overlay:lockPositionsChanged', handler);
  },
  onThemeUpdated: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('overlay:themeUpdated', handler);
    return () => ipcRenderer.removeListener('overlay:themeUpdated', handler);
  },
  onAudioMutedChanged: (cb: (muted: boolean) => void) => {
    const handler = (_evt: unknown, muted: boolean) => cb(muted);
    ipcRenderer.on('overlay:audioMutedChanged', handler);
    return () => ipcRenderer.removeListener('overlay:audioMutedChanged', handler);
  },
  onPanelOpened: (cb: (panel: string) => void) => {
    const handler = (_evt: unknown, panel: string) => cb(panel);
    ipcRenderer.on('overlay:panelOpened', handler);
    return () => ipcRenderer.removeListener('overlay:panelOpened', handler);
  },
  onPanelClosed: (cb: (panel: string) => void) => {
    const handler = (_evt: unknown, panel: string) => cb(panel);
    ipcRenderer.on('overlay:panelClosed', handler);
    return () => ipcRenderer.removeListener('overlay:panelClosed', handler);
  },
  sendZwiftChat: (text: string, openChatKey = 'm') => ipcRenderer.invoke('overlay:sendZwiftChat', text, openChatKey),
  closeApp: () => ipcRenderer.send('overlay:close'),
});
