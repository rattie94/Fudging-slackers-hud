import { useEffect, useState } from 'react';
import { ALL_THEME_PANEL_KEYS } from '../../../shared/panelRegistry.ts';

export { ALL_THEME_PANEL_KEYS };

export type HudFontSize = 'small' | 'normal' | 'large' | 'xlarge';

export const HUD_FONT_SCALE: Record<HudFontSize, number> = {
  small: 0.9,
  normal: 1,
  large: 1.12,
  xlarge: 1.24,
};

export function resolveFontScale(
  globalFontSize: HudFontSize | undefined,
  windowOverride?: HudFontSize | 'inherit'
): number {
  const effective =
    windowOverride && windowOverride !== 'inherit'
      ? windowOverride
      : globalFontSize ?? 'normal';
  return HUD_FONT_SCALE[effective] ?? 1;
}

export interface PanelTheme {
  bgColor: string;
  bgOpacity: number; // 0..100 (0 = true see-through, no background fill)
  borderColor: string;
  accentColor: string;
  textColor: string;
  showBorders: boolean;
  autoHideHeader: boolean;
  showTopBar?: boolean;
  windowOpacity: number; // 0.35..1 (CSS opacity, keeps Windows alpha intact)
  fontSize?: HudFontSize | 'inherit';
}

export interface GlobalHudPrefs {
  units: 'metric' | 'imperial';
  fontSize: HudFontSize;
  powerZones: 'coggan7' | 'polarized5';
  sweetSpot: 'disabled' | 'enabled';
  autoResetEvents: boolean;
  autoLapEnabled: boolean;
  autoLapIntervalKm: number;
  colorDeficiency: boolean;
  voiceCallouts: boolean;
  attackAlerts: boolean;
  autoZoomSegments: boolean;
}

export interface ThemePreset {
  id: string;
  name: string;
  bgColor: string;
  borderColor: string;
  accentColor: string;
  textColor: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'fs-charcoal',
    name: 'FS Charcoal (Club)',
    bgColor: '#0e1015',
    borderColor: '#ff1f8e',
    accentColor: '#f97316',
    textColor: '#f4f4f5',
  },
  {
    id: 'fs-neon',
    name: 'FS Signature',
    bgColor: '#120616',
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
  },
  {
    id: 'fs-electric',
    name: 'FS Electric',
    bgColor: '#160726',
    borderColor: '#d946ef',
    accentColor: '#22d3ee',
    textColor: '#ffffff',
  },
  {
    id: 'fs-gold',
    name: 'FS Gold Rush',
    bgColor: '#180914',
    borderColor: '#f5b700',
    accentColor: '#ff1f8e',
    textColor: '#fffbeb',
  },
  {
    id: 'ultra-violet',
    name: 'FS Violet',
    bgColor: '#140920',
    borderColor: '#a855f7',
    accentColor: '#f5b700',
    textColor: '#faf5ff',
  },
  {
    id: 'cyan-ice',
    name: 'Cyan Ice',
    bgColor: '#07131c',
    borderColor: '#22d3ee',
    accentColor: '#38bdf8',
    textColor: '#f0f9ff',
  },
  {
    id: 'stealth',
    name: 'Stealth',
    bgColor: '#0d0e12',
    borderColor: '#e4e4e7',
    accentColor: '#f5b700',
    textColor: '#ffffff',
  },
];

export const DEFAULT_PANEL_THEME: PanelTheme = {
  bgColor: '#120616',
  bgOpacity: 0,
  borderColor: '#ff1f8e',
  accentColor: '#f5b700',
  textColor: '#ffffff',
  showBorders: true,
  autoHideHeader: true,
  windowOpacity: 1,
  fontSize: 'inherit',
};

export const DEFAULT_GLOBAL_PREFS: GlobalHudPrefs = {
  units: 'metric',
  fontSize: 'normal',
  powerZones: 'coggan7',
  sweetSpot: 'disabled',
  autoResetEvents: true,
  autoLapEnabled: false,
  autoLapIntervalKm: 5,
  colorDeficiency: false,
  voiceCallouts: false,
  attackAlerts: true,
  autoZoomSegments: true,
};

export function isObsBroadcastMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('obs') === '1';
  } catch {
    return false;
  }
}

const GLOBAL_PREFS_KEY = 'fshud-global-prefs-v1';

export function hexToRgba(hex: string, alphaPct: number): string {
  const clean = (hex || '#120718').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  const a = Math.max(0, Math.min(100, alphaPct)) / 100;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function getReadableTextShadow(bgOpacity: number): string | undefined {
  return bgOpacity < 40
    ? '0 2px 8px rgba(0,0,0,0.98), 0 0 3px rgba(0,0,0,0.98)'
    : undefined;
}

export function broadcastThemeSync(): void {
  try {
    window.dispatchEvent(new CustomEvent('fs-theme-updated'));
  } catch {
    // ignore
  }
  try {
    void window.electronOverlay?.broadcastThemeUpdated?.();
  } catch {
    // ignore
  }
}

export function applyThemeToAllPanels(patch: Partial<PanelTheme>, includeDock = false): void {
  for (const key of ALL_THEME_PANEL_KEYS) {
    if (!includeDock && key === 'maindock') continue;
    const storageKey = `fs-panel-theme-v1-${key}`;
    try {
      const raw = localStorage.getItem(storageKey);
      const current = raw
        ? { ...DEFAULT_PANEL_THEME, ...(JSON.parse(raw) as Partial<PanelTheme>) }
        : { ...DEFAULT_PANEL_THEME };
      localStorage.setItem(storageKey, JSON.stringify({ ...current, ...patch }));
    } catch {
      // ignore
    }
  }
  broadcastThemeSync();
}

export function resetAllPanelThemes(): void {
  for (const key of ALL_THEME_PANEL_KEYS) {
    try {
      localStorage.removeItem(`fs-panel-theme-v1-${key}`);
    } catch {
      // ignore
    }
  }
  broadcastThemeSync();
}

export function readGlobalHudPrefs(): GlobalHudPrefs {
  try {
    const raw = localStorage.getItem(GLOBAL_PREFS_KEY);
    if (!raw) return DEFAULT_GLOBAL_PREFS;
    return { ...DEFAULT_GLOBAL_PREFS, ...(JSON.parse(raw) as Partial<GlobalHudPrefs>) };
  } catch {
    return DEFAULT_GLOBAL_PREFS;
  }
}

export function saveGlobalHudPrefs(patch: Partial<GlobalHudPrefs>): GlobalHudPrefs {
  const next = { ...readGlobalHudPrefs(), ...patch };
  try {
    localStorage.setItem(GLOBAL_PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  if (patch.voiceCallouts !== undefined) {
    const isPluginWindow =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('panel')?.startsWith('plugin:');
    if (!next.voiceCallouts && !isPluginWindow) {
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
    }
    try {
      void window.electronOverlay?.setAudioMuted?.(!next.voiceCallouts);
    } catch {
      // ignore
    }
  }
  broadcastThemeSync();
  return next;
}

export function shouldCancelSpeechOnLegacySync(
  voiceCallouts: boolean,
  panelParam: string | null | undefined
): boolean {
  void voiceCallouts;
  void panelParam;
  // Never cancel shared Chromium speechSynthesis on background theme/mute syncs;
  // legacy voice callers check readGlobalHudPrefs().voiceCallouts before speaking.
  return false;
}

export function useGlobalHudPrefs(): {
  prefs: GlobalHudPrefs;
  updatePrefs: (patch: Partial<GlobalHudPrefs>) => void;
  resetPrefs: () => void;
} {
  const [prefs, setPrefs] = useState<GlobalHudPrefs>(() => readGlobalHudPrefs());

  useEffect(() => {
    const initial = readGlobalHudPrefs();
    try {
      void window.electronOverlay?.setAudioMuted?.(!initial.voiceCallouts);
    } catch {
      // ignore
    }
    const sync = () => {
      const latest = readGlobalHudPrefs();
      setPrefs(latest);
    };
    const offElectron = window.electronOverlay?.onThemeUpdated?.(sync);
    const offAudio = window.electronOverlay?.onAudioMutedChanged?.(() => {
      sync();
    });
    window.addEventListener('fs-theme-updated', sync);
    window.addEventListener('storage', sync);
    return () => {
      offElectron?.();
      offAudio?.();
      window.removeEventListener('fs-theme-updated', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const updatePrefs = (patch: Partial<GlobalHudPrefs>) => {
    setPrefs(saveGlobalHudPrefs(patch));
  };

  const resetPrefs = () => {
    setPrefs(saveGlobalHudPrefs(DEFAULT_GLOBAL_PREFS));
  };

  return { prefs, updatePrefs, resetPrefs };
}

export function fontZoomStyle(fontScale: number): { zoom: number } | undefined {
  return fontScale === 1 ? undefined : { zoom: fontScale };
}

export function usePanelTheme(
  panelKey: string,
  overrides?: Partial<PanelTheme>
): {
  theme: PanelTheme;
  updateTheme: (patch: Partial<PanelTheme>) => void;
  resetTheme: () => void;
  fontScale: number;
} {
  const storageKey = `fs-panel-theme-v1-${panelKey}`;
  const defaultsJson = JSON.stringify({ ...DEFAULT_PANEL_THEME, ...overrides });

  const readStored = (): PanelTheme => {
    const base = JSON.parse(defaultsJson) as PanelTheme;
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return base;
      return { ...base, ...(JSON.parse(raw) as Partial<PanelTheme>) };
    } catch {
      return base;
    }
  };

  const [theme, setTheme] = useState<PanelTheme>(() => readStored());
  const [globalFontSize, setGlobalFontSize] = useState<HudFontSize>(
    () => readGlobalHudPrefs().fontSize
  );

  useEffect(() => {
    const sync = () => {
      setTheme(readStored());
      setGlobalFontSize(readGlobalHudPrefs().fontSize);
    };
    const offElectron = window.electronOverlay?.onThemeUpdated?.(sync);
    window.addEventListener('fs-theme-updated', sync);
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === storageKey || e.key === GLOBAL_PREFS_KEY) sync();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      offElectron?.();
      window.removeEventListener('fs-theme-updated', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [storageKey, defaultsJson]);

  const updateTheme = (patch: Partial<PanelTheme>) => {
    setTheme((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const resetTheme = () => {
    const base = JSON.parse(defaultsJson) as PanelTheme;
    setTheme(base);
    try {
      localStorage.setItem(storageKey, JSON.stringify(base));
    } catch {
      // ignore
    }
  };

  const fontScale = resolveFontScale(globalFontSize, theme.fontSize);
  return { theme, updateTheme, resetTheme, fontScale };
}
