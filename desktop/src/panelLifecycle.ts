export interface PanelWindowLike {
  isDestroyed: () => boolean;
  isMinimized: () => boolean;
  isAlwaysOnTop: () => boolean;
  setAlwaysOnTop: (flag: boolean, level?: 'normal' | 'floating' | 'torn-off-menu' | 'modal-panel' | 'main-menu' | 'status' | 'pop-up-menu' | 'screen-saver') => void;
  restore: () => void;
  show: () => void;
  moveTop?: () => void;
  focus: () => void;
  close: () => void;
}

export type DockPanelActionResult = 'opened' | 'restored' | 'focused' | 'closed';

/**
 * Activates an already-open panel window for a Dock Panels selection:
 * restores it if minimized, preserves/re-asserts always-on-top, and brings it to front.
 * Never closes an existing window.
 */
export function activateExistingPanelWindow(win: PanelWindowLike): 'restored' | 'focused' {
  const wasMinimized = win.isMinimized();
  if (wasMinimized) {
    win.restore();
  }
  const keepAlwaysOnTop = win.isAlwaysOnTop();
  if (keepAlwaysOnTop) {
    win.setAlwaysOnTop(true, 'screen-saver');
  }
  win.show();
  win.moveTop?.();
  win.focus();
  return wasMinimized ? 'restored' : 'focused';
}
