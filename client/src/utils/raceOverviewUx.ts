export const TOOLBAR_AUTO_HIDE_MS = 3000;

export const INTERACTIVE_DRAG_IGNORE_SELECTOR =
  'button, input, select, textarea, label, a, [role="button"], [data-resize-grip="1"], [data-hud-settings="1"], .no-drag';

/**
 * Determines whether a pointer-down target inside RaceOverviewWindow should be
 * allowed to initiate a window drag (false for buttons, inputs, selects, tabs, resize grip, etc.).
 */
export function canInitiateWindowDragFromTarget(
  target: { closest?: (selector: string) => unknown } | null | undefined,
  button = 0
): boolean {
  if (button !== 0 || !target) return false;
  if (typeof target.closest === 'function') {
    if (target.closest(INTERACTIVE_DRAG_IGNORE_SELECTOR)) {
      return false;
    }
  }
  return true;
}

export interface ToolbarAutoHideOptions {
  hideDelayMs?: number;
  onVisibilityChange: (visible: boolean) => void;
}

/**
 * Pure, timer-backed controller for the Race Overview auto-hiding top toolbar:
 * - Starts visible on open.
 * - Hides after `hideDelayMs` (default 3000 ms) of inactivity when not pinned/interacting.
 * - Resets countdown on interaction; stays visible while interacting (e.g. active control or Settings tab).
 * - Right-click reveals immediately and resets the countdown.
 */
export class ToolbarAutoHideController {
  private visible = true;
  private interacting = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly hideDelayMs: number;
  private readonly onVisibilityChange: (visible: boolean) => void;

  constructor(options: ToolbarAutoHideOptions) {
    this.hideDelayMs = options.hideDelayMs ?? TOOLBAR_AUTO_HIDE_MS;
    this.onVisibilityChange = options.onVisibilityChange;
    this.scheduleHide();
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setInteracting(interacting: boolean): void {
    this.interacting = interacting;
    if (interacting) {
      this.clearTimer();
      this.setVisible(true);
    } else {
      this.scheduleHide();
    }
  }

  public notifyActivity(): void {
    if (!this.visible) return;
    this.scheduleHide();
  }

  public handleRightClick(event?: { preventDefault?: () => void; stopPropagation?: () => void }): void {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    this.setVisible(true);
    this.scheduleHide();
  }

  public show(): void {
    this.setVisible(true);
    this.scheduleHide();
  }

  public destroy(): void {
    this.clearTimer();
  }

  private setVisible(next: boolean): void {
    if (this.visible === next) return;
    this.visible = next;
    this.onVisibilityChange(next);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleHide(): void {
    this.clearTimer();
    if (this.interacting) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.interacting) {
        this.setVisible(false);
      }
    }, this.hideDelayMs);
  }
}
