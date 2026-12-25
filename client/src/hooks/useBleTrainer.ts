import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../utils/apiClient';

const CYCLING_POWER_SERVICE = 0x1818;
const CYCLING_POWER_MEASUREMENT = 0x2a63;
const FTMS_SERVICE = 0x1826;
const FTMS_INDOOR_BIKE_DATA = 0x2ad2;

const WAHOO_GEAR_SERVICE = 'a026ee0d-0a7d-4ab3-97fa-f1500f9feb8b';
const WAHOO_GEAR_CHAR = 'a026e03a-0a7d-4ab3-97fa-f1500f9feb8b';
const WAHOO_TILT_SERVICE = 'a026ee0b-0a7d-4ab3-97fa-f1500f9feb8b';
const WAHOO_TILT_CHAR = 'a026e037-0a7d-4ab3-97fa-f1500f9feb8b';

export interface KickrGearingConfig {
  frontChainrings: number[];
  rearCassette: number[];
}

export const DEFAULT_KICKR_GEARING: KickrGearingConfig = {
  frontChainrings: new Array(30, 39, 50),
  rearCassette: new Array(36, 32, 28, 25, 22, 19, 17, 15, 14, 13, 12, 11, 10),
};

const GEARING_STORAGE_KEY = 'fs-kickr-gearing-v1';
const AUTO_CONNECT_KEY = 'fs-kickr-autoconnect-v1';

export function loadKickrGearing(): KickrGearingConfig {
  try {
    const raw = localStorage.getItem(GEARING_STORAGE_KEY);
    if (!raw) return DEFAULT_KICKR_GEARING;
    const parsed = JSON.parse(raw) as Partial<KickrGearingConfig>;
    return {
      frontChainrings: Array.isArray(parsed.frontChainrings) && parsed.frontChainrings.length > 0
        ? parsed.frontChainrings
        : DEFAULT_KICKR_GEARING.frontChainrings,
      rearCassette: Array.isArray(parsed.rearCassette) && parsed.rearCassette.length > 0
        ? parsed.rearCassette
        : DEFAULT_KICKR_GEARING.rearCassette,
    };
  } catch {
    return DEFAULT_KICKR_GEARING;
  }
}

export function saveKickrGearing(cfg: KickrGearingConfig): void {
  try {
    localStorage.setItem(GEARING_STORAGE_KEY, JSON.stringify(cfg));
    window.dispatchEvent(new Event('fs-kickr-gearing-updated'));
  } catch {}
}

export interface BleGearState {
  frontIndex: number | null;
  rearIndex: number | null;
  frontTotal: number | null;
  rearTotal: number | null;
  frontTeeth: number | null;
  rearTeeth: number | null;
  gearRatio: number | null;
  tiltPct: number | null;
}

interface BleTrainerState {
  supported: boolean;
  connected: boolean;
  deviceName: string | null;
  powerW: number | null;
  speedKmh: number | null;
  gear: BleGearState;
  autoConnect: boolean;
  error: string | null;
}

const EMPTY_GEAR: BleGearState = {
  frontIndex: null,
  rearIndex: null,
  frontTotal: null,
  rearTotal: null,
  frontTeeth: null,
  rearTeeth: null,
  gearRatio: null,
  tiltPct: null,
};

export function useBleTrainer(apiBase: string) {
  const [state, setState] = useState<BleTrainerState>({
    supported: typeof navigator !== 'undefined' && 'bluetooth' in navigator,
    connected: false,
    deviceName: null,
    powerW: null,
    speedKmh: null,
    gear: EMPTY_GEAR,
    autoConnect: typeof localStorage !== 'undefined' && localStorage.getItem(AUTO_CONNECT_KEY) === '1',
    error: null,
  });
  const deviceRef = useRef<{ gatt?: { disconnect: () => void } } | null>(null);
  const connectingRef = useRef(false);

  const pushIngest = useCallback(
    async (powerW?: number, speedKmh?: number) => {
      try {
        await apiFetch(`${apiBase}/api/zwift/ingest`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chaser: {
              ...(powerW !== undefined ? { power: powerW } : {}),
              ...(speedKmh !== undefined ? { speed: speedKmh } : {}),
            },
          }),
        });
      } catch {}
    },
    [apiBase]
  );
  const connect = useCallback(async () => {
    if (connectingRef.current) return;
    const nav = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: unknown) => Promise<{
          name?: string;
          gatt?: {
            connect: () => Promise<{
              getPrimaryService: (uuid: number | string) => Promise<{
                getCharacteristic: (uuid: number | string) => Promise<{
                  startNotifications: () => Promise<void>;
                  addEventListener: (evt: string, cb: (e: { target: { value?: DataView } }) => void) => void;
                }>;
              }>;
            }>;
            disconnect: () => void;
          };
          addEventListener: (evt: string, cb: () => void) => void;
        }>;
      };
    };

    if (!nav.bluetooth) {
      setState((s) => ({ ...s, error: 'Web Bluetooth not supported' }));
      return;
    }

    connectingRef.current = true;
    try {
      const device = await nav.bluetooth.requestDevice({
        filters: [{ namePrefix: 'KICKR BIKE' }],
        optionalServices: [CYCLING_POWER_SERVICE, FTMS_SERVICE, WAHOO_GEAR_SERVICE, WAHOO_TILT_SERVICE],
      });
      deviceRef.current = device;

      device.addEventListener('gattserverdisconnected', () => {
        setState((s) => ({ ...s, connected: false, deviceName: null, gear: EMPTY_GEAR }));
      });

      const server = await device.gatt?.connect();
      if (!server) throw new Error('Unable to connect to GATT server');

      let attached = false;

      try {
        const gearSvc = await server.getPrimaryService(WAHOO_GEAR_SERVICE);
        const gearChar = await gearSvc.getCharacteristic(WAHOO_GEAR_CHAR);
        await gearChar.startNotifications();
        gearChar.addEventListener('characteristicvaluechanged', (evt) => {
          const dv = evt.target.value;
          if (!dv || dv.byteLength < 4) return;
          const offset = dv.byteLength >= 6 ? 2 : 0;
          const frontIndex = dv.getUint8(offset) + 1;
          const rearIndex = dv.getUint8(offset + 1) + 1;
          const frontTotal = dv.getUint8(offset + 2);
          const rearTotal = dv.getUint8(offset + 3);
          const cfg = loadKickrGearing();
          const frontTeeth = frontIndex >= 1 && frontIndex <= cfg.frontChainrings.length ? cfg.frontChainrings[frontIndex - 1] : null;
          const rearTeeth = rearIndex >= 1 && rearIndex <= cfg.rearCassette.length ? cfg.rearCassette[rearIndex - 1] : null;
          const gearRatio = frontTeeth && rearTeeth ? Number((frontTeeth / rearTeeth).toFixed(2)) : null;

          setState((s) => {
            const nextGear: BleGearState = { frontIndex, rearIndex, frontTotal, rearTotal, frontTeeth, rearTeeth, gearRatio, tiltPct: s.gear.tiltPct };
            try { localStorage.setItem('fs-live-kickr-gear', JSON.stringify(nextGear)); window.dispatchEvent(new Event('fs-kickr-gear-changed')); } catch {}
            return { ...s, gear: nextGear, error: null };
          });
        });
        attached = true;
      } catch {}

      try {
        const tiltSvc = await server.getPrimaryService(WAHOO_TILT_SERVICE);
        const tiltChar = await tiltSvc.getCharacteristic(WAHOO_TILT_CHAR);
        await tiltChar.startNotifications();
        tiltChar.addEventListener('characteristicvaluechanged', (evt) => {
          const dv = evt.target.value;
          if (!dv || dv.byteLength < 4) return;
          if (dv.getUint8(0) !== 0xfd || dv.getUint8(1) !== 0x34) return;
          const rawGrade = dv.getInt16(2, true);
          const tiltPct = Math.abs(rawGrade) <= 20 ? 0.0 : Number((rawGrade / 100).toFixed(1));
          setState((s) => {
            const nextGear: BleGearState = { ...s.gear, tiltPct };
            try { localStorage.setItem('fs-live-kickr-gear', JSON.stringify(nextGear)); window.dispatchEvent(new Event('fs-kickr-gear-changed')); } catch {}
            return { ...s, gear: nextGear };
          });
        });
        attached = true;
      } catch {}

      try {
        const ftms = await server.getPrimaryService(FTMS_SERVICE);
        const char = await ftms.getCharacteristic(FTMS_INDOOR_BIKE_DATA);
        await char.startNotifications();
        char.addEventListener('characteristicvaluechanged', (evt) => {
          const dv = evt.target.value;
          if (!dv || dv.byteLength < 4) return;
          const flags = dv.getUint16(0, true);
          let idx = 2;
          let speedKmh: number | undefined;
          let powerW: number | undefined;
          if ((flags & 0x01) === 0 && dv.byteLength >= idx + 2) { speedKmh = Number((dv.getUint16(idx, true) * 0.01).toFixed(1)); idx += 2; }
          if (flags & 0x02) idx += 2;
          if (flags & 0x04) idx += 2;
          if (flags & 0x08) idx += 2;
          if (flags & 0x10) idx += 3;
          if (flags & 0x20) idx += 2;
          if ((flags & 0x40) && dv.byteLength >= idx + 2) { powerW = dv.getInt16(idx, true); }
          setState((s) => ({ ...s, powerW: powerW ?? s.powerW, speedKmh: speedKmh ?? s.speedKmh }));
          void pushIngest(powerW, speedKmh);
        });
        attached = true;
      } catch {}

      setState((s) => ({ ...s, supported: true, connected: attached, deviceName: device.name || 'KICKR BIKE', error: null }));
    } catch (err) {
      setState((s) => ({ ...s, error: err instanceof Error ? err.message : 'Bluetooth pairing failed' }));
    } finally {
      connectingRef.current = false;
    }
  }, [pushIngest]);

  const setAutoConnect = useCallback((enabled: boolean) => {
    try { localStorage.setItem(AUTO_CONNECT_KEY, enabled ? '1' : '0'); } catch {}
    setState((s) => ({ ...s, autoConnect: enabled }));
  }, []);

  useEffect(() => {
    if (!state.autoConnect || state.connected || !state.supported) return;
    const timer = window.setTimeout(() => { void connect(); }, 1500);
    return () => window.clearTimeout(timer);
  }, [state.autoConnect, state.connected, state.supported, connect]);

  const disconnect = useCallback(() => {
    deviceRef.current?.gatt?.disconnect();
    setState((s) => ({ ...s, connected: false, deviceName: null, gear: EMPTY_GEAR }));
  }, []);

  return { ...state, connect, disconnect, setAutoConnect };
}