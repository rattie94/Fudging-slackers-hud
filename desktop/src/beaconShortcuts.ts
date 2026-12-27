export interface BeaconShortcutEntry {
  id: string;
  shortcut: string;
}

export interface BeaconShortcutResult {
  id: string;
  shortcut: string;
  accelerator: string | null;
  displayLabel: string;
  registered: boolean;
  reason?: string;
}

export interface GlobalShortcutBackend {
  register: (accelerator: string, callback: () => void) => boolean;
  unregister: (accelerator: string) => void;
}

const ZWIFT_RESERVED_BARE_KEYS = new Set([
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10',
  'SPACE', 'TAB', 'ESCAPE', 'ESC', 'ENTER', 'RETURN',
  'UP', 'DOWN', 'LEFT', 'RIGHT',
]);

const SAFE_STANDALONE_FKEYS = new Set(['F11', 'F12']);

const VALID_KEY_TOKEN_RE = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/;

export function normalizeBeaconAccelerator(rawShortcut: string):
  | { ok: true; accelerator: string; displayLabel: string }
  | { ok: false; reason: string } {
  const trimmed = String(rawShortcut || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'Empty shortcut' };
  }

  // Single alphanumeric key (e.g. "G" or "5") -> promote to Ctrl+Alt+<Key>
  // so it never conflicts with Zwift single-key controls or normal typing.
  if (/^[a-z0-9]$/i.test(trimmed)) {
    const key = trimmed.toUpperCase();
    return {
      ok: true,
      accelerator: `CommandOrControl+Alt+${key}`,
      displayLabel: `Ctrl+Alt+${key}`,
    };
  }

  const parts = trimmed
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return { ok: false, reason: 'Invalid shortcut' };
  }

  const mods = new Set<'CommandOrControl' | 'Alt' | 'Shift'>();
  let keyToken: string | null = null;

  for (let i = 0; i < parts.length; i++) {
    const upper = parts[i].toUpperCase();
    if (i < parts.length - 1) {
      if (upper === 'CTRL' || upper === 'CONTROL' || upper === 'CMDORCTRL' || upper === 'COMMANDORCONTROL') {
        mods.add('CommandOrControl');
      } else if (upper === 'ALT' || upper === 'OPTION') {
        mods.add('Alt');
      } else if (upper === 'SHIFT') {
        mods.add('Shift');
      } else {
        return { ok: false, reason: `Unsupported modifier "${parts[i]}"` };
      }
    } else {
      keyToken = upper;
    }
  }

  if (!keyToken) {
    return { ok: false, reason: 'Missing key' };
  }

  if (mods.size === 0) {
    if (ZWIFT_RESERVED_BARE_KEYS.has(keyToken)) {
      return { ok: false, reason: `Bare key "${keyToken}" conflicts with Zwift controls` };
    }
    if (!SAFE_STANDALONE_FKEYS.has(keyToken)) {
      return { ok: false, reason: 'Single-key shortcuts require a modifier (use Ctrl+Alt+Key or F11/F12)' };
    }
  }

  if (!VALID_KEY_TOKEN_RE.test(keyToken)) {
    return { ok: false, reason: `Unsupported key "${keyToken}"` };
  }

  if (mods.has('Alt') && !mods.has('CommandOrControl') && !mods.has('Shift') && keyToken === 'F4') {
    return { ok: false, reason: 'Alt+F4 is reserved by Windows' };
  }

  if (mods.has('CommandOrControl') && mods.has('Shift') && !mods.has('Alt') && keyToken === 'L') {
    return { ok: false, reason: 'Ctrl+Shift+L is reserved for HUD Click-Through Lock' };
  }

  const orderedMods: string[] = [];
  const displayMods: string[] = [];
  if (mods.has('CommandOrControl')) {
    orderedMods.push('CommandOrControl');
    displayMods.push('Ctrl');
  }
  if (mods.has('Alt')) {
    orderedMods.push('Alt');
    displayMods.push('Alt');
  }
  if (mods.has('Shift')) {
    orderedMods.push('Shift');
    displayMods.push('Shift');
  }

  return {
    ok: true,
    accelerator: [...orderedMods, keyToken].join('+'),
    displayLabel: [...displayMods, keyToken].join('+'),
  };
}

export class BeaconShortcutManager {
  private readonly backend: GlobalShortcutBackend;
  private readonly registered = new Map<string, string>();

  constructor(backend: GlobalShortcutBackend) {
    this.backend = backend;
  }

  public getRegisteredAccelerators(): string[] {
    return Array.from(this.registered.keys());
  }

  public unregisterAll(): void {
    for (const acc of this.registered.keys()) {
      try {
        this.backend.unregister(acc);
      } catch {
        // ignore cleanup errors
      }
    }
    this.registered.clear();
  }

  public sync(
    entries: BeaconShortcutEntry[],
    onTrigger: (commandId: string) => void
  ): BeaconShortcutResult[] {
    this.unregisterAll();
    const results: BeaconShortcutResult[] = [];
    const seenAccelerators = new Set<string>();

    for (const entry of entries) {
      const raw = String(entry.shortcut || '').trim();
      if (!raw) {
        results.push({
          id: entry.id,
          shortcut: '',
          accelerator: null,
          displayLabel: '',
          registered: false,
          reason: 'No shortcut configured',
        });
        continue;
      }

      const norm = normalizeBeaconAccelerator(raw);
      if (!norm.ok) {
        results.push({
          id: entry.id,
          shortcut: raw,
          accelerator: null,
          displayLabel: raw,
          registered: false,
          reason: norm.reason,
        });
        continue;
      }

      if (seenAccelerators.has(norm.accelerator)) {
        results.push({
          id: entry.id,
          shortcut: raw,
          accelerator: norm.accelerator,
          displayLabel: norm.displayLabel,
          registered: false,
          reason: `Duplicate shortcut (${norm.displayLabel})`,
        });
        continue;
      }

      seenAccelerators.add(norm.accelerator);
      let ok = false;
      try {
        ok = this.backend.register(norm.accelerator, () => onTrigger(entry.id));
      } catch {
        ok = false;
      }

      if (!ok) {
        results.push({
          id: entry.id,
          shortcut: raw,
          accelerator: norm.accelerator,
          displayLabel: norm.displayLabel,
          registered: false,
          reason: `${norm.displayLabel} is already in use by another application`,
        });
        continue;
      }

      this.registered.set(norm.accelerator, entry.id);
      results.push({
        id: entry.id,
        shortcut: raw,
        accelerator: norm.accelerator,
        displayLabel: norm.displayLabel,
        registered: true,
      });
    }

    return results;
  }
}
