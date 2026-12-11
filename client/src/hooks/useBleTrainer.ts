import { useCallback, useRef, useState } from 'react';

const CYCLING_POWER_SERVICE = 0x1818;
const CYCLING_POWER_MEASUREMENT = 0x2a63;
const FTMS_SERVICE = 0x1826;
const FTMS_INDOOR_BIKE_DATA = 0x2ad2;

interface BleTrainerState {
  supported: boolean;
  connected: boolean;
  deviceName: string | null;
  powerW: number | null;
  speedKmh: number | null;
  error: string | null;
}

export function useBleTrainer(apiBase: string) {
  const [state, setState] = useState<BleTrainerState>({
    supported: typeof navigator !== 'undefined' && 'bluetooth' in navigator,
    connected: false,
    deviceName: null,
    powerW: null,
    speedKmh: null,
    error: null,
  });
  const deviceRef = useRef<{ gatt?: { disconnect: () => void } } | null>(null);

  const pushIngest = useCallback(
    async (powerW?: number, speedKmh?: number) => {
      try {
        await fetch(`${apiBase}/api/zwift/ingest`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chaser: {
              ...(powerW !== undefined ? { power: powerW } : {}),
              ...(speedKmh !== undefined ? { speed: speedKmh } : {}),
            },
          }),
        });
      } catch {
        // Ignore transient ingest errors
      }
    },
    [apiBase]
  );

  const connect = useCallback(async () => {
    const nav = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: unknown) => Promise<{
          name?: string;
          gatt?: {
            connect: () => Promise<{
              getPrimaryService: (uuid: number) => Promise<{
                getCharacteristic: (uuid: number) => Promise<{
                  startNotifications: () => Promise<void>;
                  addEventListener: (
                    evt: string,
                    cb: (e: { target: { value?: DataView } }) => void
                  ) => void;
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
      setState((s) => ({
        ...s,
        error: 'Web Bluetooth is not supported in this browser.',
      }));
      return;
    }

    try {
      const device = await nav.bluetooth.requestDevice({
        filters: [
          { services: [CYCLING_POWER_SERVICE] },
          { services: [FTMS_SERVICE] },
        ],
        optionalServices: [CYCLING_POWER_SERVICE, FTMS_SERVICE],
      });
      deviceRef.current = device;

      device.addEventListener('gattserverdisconnected', () => {
        setState((s) => ({
          ...s,
          connected: false,
          deviceName: null,
        }));
      });

      const server = await device.gatt?.connect();
      if (!server) throw new Error('Unable to connect to GATT server');

      let attached = false;

      // Try FTMS Indoor Bike Data (provides speed + power on smart trainers)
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

          // Bit 0 = More Data (0 means Instantaneous Speed IS present!)
          if ((flags & 0x01) === 0 && dv.byteLength >= idx + 2) {
            speedKmh = Number((dv.getUint16(idx, true) * 0.01).toFixed(1));
            idx += 2;
          }
          if (flags & 0x02) idx += 2; // avg speed
          if (flags & 0x04) idx += 2; // inst cadence
          if (flags & 0x08) idx += 2; // avg cadence
          if (flags & 0x10) idx += 3; // total distance
          if (flags & 0x20) idx += 2; // resistance level
          if ((flags & 0x40) && dv.byteLength >= idx + 2) {
            powerW = dv.getInt16(idx, true);
          }

          setState((s) => ({
            ...s,
            powerW: powerW ?? s.powerW,
            speedKmh: speedKmh ?? s.speedKmh,
          }));
          void pushIngest(powerW, speedKmh);
        });
        attached = true;
      } catch {
        // Trainer may only expose Cycling Power service
      }

      // Fallback / supplement: Cycling Power Measurement (0x2A63)
      if (!attached) {
        const cps = await server.getPrimaryService(CYCLING_POWER_SERVICE);
        const char = await cps.getCharacteristic(CYCLING_POWER_MEASUREMENT);
        await char.startNotifications();
        char.addEventListener('characteristicvaluechanged', (evt) => {
          const dv = evt.target.value;
          if (!dv || dv.byteLength < 4) return;
          const powerW = dv.getInt16(2, true);
          setState((s) => ({ ...s, powerW }));
          void pushIngest(powerW, undefined);
        });
        attached = true;
      }

      setState({
        supported: true,
        connected: attached,
        deviceName: device.name || 'BLE Trainer',
        powerW: null,
        speedKmh: null,
        error: null,
      });
    } catch (err) {
      setState((s) => ({
        ...s,
        error: err instanceof Error ? err.message : 'Bluetooth pairing failed',
      }));
    }
  }, [pushIngest]);

  const disconnect = useCallback(() => {
    deviceRef.current?.gatt?.disconnect();
    setState((s) => ({
      ...s,
      connected: false,
      deviceName: null,
    }));
  }, []);

  return { ...state, connect, disconnect };
}
