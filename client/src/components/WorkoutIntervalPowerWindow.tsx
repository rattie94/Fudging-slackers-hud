import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ExternalLink, RefreshCw, Timer, X, Zap } from 'lucide-react';
import type { ChaseTelemetry, ZwiftEventInfo } from '../types';
import { hexToRgba, isObsBroadcastMode, useGlobalHudPrefs, usePanelTheme } from '../utils/panelTheme';
import { speakTacticalCallout } from '../utils/voiceAlerts';
import { apiFetch } from '../utils/apiClient';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { PanelAppearanceBar } from './PanelAppearanceBar';

interface WorkoutIntervalPowerWindowProps {
  telemetry: ChaseTelemetry;
  apiBase: string;
  standaloneWindow?: boolean;
  onClose?: () => void;
}

interface ActiveInterval {
  endsAt: number;
  targetPowerW: number;
  durationMinutes: number;
}

function formatDuration(minutes: number): string {
  const totalSeconds = Math.round(minutes * 60);
  const wholeMinutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  return [
    wholeMinutes > 0 ? `${wholeMinutes} minute${wholeMinutes === 1 ? '' : 's'}` : '',
    remainingSeconds > 0 ? `${remainingSeconds} second${remainingSeconds === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' ');
}

export const WorkoutIntervalPowerWindow: React.FC<WorkoutIntervalPowerWindowProps> = ({
  telemetry,
  apiBase,
  standaloneWindow = false,
  onClose,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('workout', {
    bgColor: '#0f172a',
    bgOpacity: 94,
    borderColor: '#8b5cf6',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });
  const { prefs, updatePrefs } = useGlobalHudPrefs();
  const voiceOn = prefs.voiceCallouts;
  const [targetPower, setTargetPower] = useState(() => localStorage.getItem('fs_workout_target_power') || '200');
  const [duration, setDuration] = useState(() => localStorage.getItem('fs_workout_duration_minutes') || '5');
  const [activeInterval, setActiveInterval] = useState<ActiveInterval | null>(null);
  const [clock, setClock] = useState(Date.now());
  const [events, setEvents] = useState<ZwiftEventInfo[]>([]);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [eventSearch, setEventSearch] = useState('');
  const normalizedApiBase = useMemo(() => apiBase.replace(/\/$/, ''), [apiBase]);
  const showBar = !isObs && (barOpen || settingsOpen);
  const noBg = theme.bgOpacity <= 1;

  useEffect(() => {
    if (!activeInterval) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= activeInterval.endsAt) {
        speakTacticalCallout(
          `Interval complete. ${activeInterval.targetPowerW} watts for ${formatDuration(activeInterval.durationMinutes)}.`
        );
        setActiveInterval(null);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [activeInterval]);

  const targetPowerW = Number(targetPower);
  const durationMinutes = Number(duration);
  const validInterval =
    Number.isFinite(targetPowerW) &&
    targetPowerW >= 1 &&
    targetPowerW <= 2000 &&
    Number.isFinite(durationMinutes) &&
    durationMinutes >= 0.25 &&
    durationMinutes <= 180;
  const remainingSeconds = activeInterval
    ? Math.max(0, Math.ceil((activeInterval.endsAt - clock) / 1000))
    : null;
  const currentPowerW = telemetry.tactical?.normalizedPowerW;
  const routeName = telemetry.route?.routeName || '';
  const isFreeRide = /free ride|detecting route/i.test(routeName);

  const handleLoadEvents = async () => {
    setEventsOpen(true);
    setEventsLoading(true);
    setEventsError(null);
    try {
      const response = await apiFetch(`${normalizedApiBase}/api/zwift/events`);
      const data = (await response.json()) as {
        success?: boolean;
        events?: ZwiftEventInfo[];
        error?: string;
      };
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Connect Zwift in Settings to load events.');
      }
      setEvents(Array.isArray(data.events) ? data.events : []);
    } catch (error) {
      setEventsError(error instanceof Error ? error.message : 'Unable to load Zwift events.');
    } finally {
      setEventsLoading(false);
    }
  };

  const startInterval = () => {
    if (!validInterval || activeInterval) return;
    const interval = {
      endsAt: Date.now() + durationMinutes * 60_000,
      targetPowerW: Math.round(targetPowerW),
      durationMinutes,
    };
    setClock(Date.now());
    setActiveInterval(interval);
    speakTacticalCallout(
      `Interval started. Target ${interval.targetPowerW} watts for ${formatDuration(interval.durationMinutes)}.`
    );
  };

  const filteredEvents = events.filter((event) =>
    event.name.toLowerCase().includes(eventSearch.trim().toLowerCase())
  );

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
        backgroundColor: noBg ? 'rgba(15, 23, 42, 0.02)' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders && !noBg ? `${theme.borderColor}55` : 'transparent',
        boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)',
        color: theme.textColor,
      }}
      className={`group relative flex h-full w-full flex-col overflow-hidden rounded-2xl border ${
        standaloneWindow ? 'min-h-screen' : ''
      }`}
    >
      <HudWindowToolbar
        title="Workout Interval & Power Announcer"
        visible={showBar}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((open) => !open)}
        onClose={onClose}
        standaloneWindow={standaloneWindow}
        borderColor={theme.borderColor}
        accentColor={theme.accentColor}
      />
      <div
        style={{
          borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
          backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 2)),
        }}
        className="flex items-center justify-between border-b px-3 py-2"
      >
        <div
          style={{ color: theme.accentColor }}
          className={`flex items-center gap-2 text-xs font-black uppercase tracking-wide ${
            showBar ? 'hidden' : ''
          }`}
        >
          <Zap className="h-4 w-4 text-[#ff1f8e]" />
          Workout Interval &amp; Power Announcer
        </div>
        <button
          type="button"
          onClick={() => updatePrefs({ voiceCallouts: !voiceOn })}
          className={`cursor-pointer rounded border px-2 py-1 text-xs font-bold uppercase ${
            voiceOn
              ? 'border-[#ff1f8e] bg-[#ff1f8e]/20 text-pink-200'
              : 'border-zinc-600 bg-black/40 text-zinc-400'
          }`}
        >
          Voice: {voiceOn ? 'ON' : 'OFF'}
        </button>
        {onClose && !showBar && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close workout announcer"
            className="ml-2 rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        {settingsOpen && (
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
          />
        )}
        <div className="flex items-center justify-between rounded-lg border border-[#ff1f8e]/35 bg-black/45 px-3 py-2">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">Ride mode</div>
            <div className="text-sm font-bold text-white">
              {isFreeRide ? 'Free Ride' : routeName || 'Waiting for Zwift ride'}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">Current power</div>
            <div className="font-mono-tabular text-sm font-bold text-amber-200">
              {currentPowerW == null ? '--' : `${Math.round(currentPowerW)} W`}
            </div>
          </div>
        </div>

        <section className="rounded-lg border border-zinc-700/70 bg-black/45 p-3">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold text-[#f97316]">
            <Timer className="h-4 w-4" />
            Interval callout
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] font-semibold text-zinc-400">
              Target power (watts)
              <input
                type="number"
                min="1"
                max="2000"
                step="1"
                value={targetPower}
                disabled={activeInterval !== null}
                onChange={(event) => {
                  setTargetPower(event.target.value);
                  localStorage.setItem('fs_workout_target_power', event.target.value);
                }}
                className="mt-1 w-full rounded border border-zinc-700 bg-[#140c1c] px-2 py-1.5 text-sm font-bold text-white"
              />
            </label>
            <label className="text-[10px] font-semibold text-zinc-400">
              Duration (minutes)
              <input
                type="number"
                min="0.25"
                max="180"
                step="0.25"
                value={duration}
                disabled={activeInterval !== null}
                onChange={(event) => {
                  setDuration(event.target.value);
                  localStorage.setItem('fs_workout_duration_minutes', event.target.value);
                }}
                className="mt-1 w-full rounded border border-zinc-700 bg-[#140c1c] px-2 py-1.5 text-sm font-bold text-white"
              />
            </label>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            {activeInterval ? (
              <>
                <div className="font-mono-tabular text-lg font-black text-amber-200">
                  {Math.floor((remainingSeconds ?? 0) / 60)}:
                  {String((remainingSeconds ?? 0) % 60).padStart(2, '0')}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveInterval(null)}
                  className="cursor-pointer rounded border border-zinc-600 px-3 py-1.5 text-xs font-bold text-zinc-200 hover:border-red-400 hover:text-red-200"
                >
                  Stop
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={startInterval}
                disabled={!validInterval}
                className="cursor-pointer rounded border border-[#ff1f8e]/60 bg-[#ff1f8e]/25 px-3 py-1.5 text-xs font-black text-pink-100 hover:bg-[#ff1f8e]/40 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Start interval
              </button>
            )}
            {!validInterval && (
              <span className="text-[10px] text-red-300">Enter 1-2000 W and 0.25-180 minutes.</span>
            )}
          </div>
        </section>

        <section className="rounded-lg border border-[#f97316]/35 bg-black/45 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-[#f97316]">
                <CalendarDays className="h-4 w-4" />
                Zwift events
              </div>
              <div className="mt-1 text-[10px] text-zinc-400">
                Pull upcoming events from your connected Zwift account.
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLoadEvents()}
              disabled={eventsLoading}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#f97316]/50 bg-[#f97316]/15 px-2 py-1 text-[10px] font-bold text-orange-200 hover:bg-[#f97316]/25 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${eventsLoading ? 'animate-spin' : ''}`} />
              {eventsOpen && events.length > 0 ? 'Refresh' : 'Pull events'}
            </button>
          </div>
          {eventsOpen && (
            <div className="mt-2 space-y-2">
              {events.length > 0 && (
                <input
                  type="search"
                  value={eventSearch}
                  onChange={(event) => setEventSearch(event.target.value)}
                  placeholder="Filter events"
                  className="w-full rounded border border-zinc-700 bg-[#140c1c] px-2 py-1 text-xs text-white"
                />
              )}
              {eventsError && <div className="text-xs text-red-300">{eventsError}</div>}
              {eventsLoading && <div className="text-xs text-zinc-400">Loading Zwift events...</div>}
              {!eventsLoading && !eventsError && filteredEvents.length === 0 && (
                <div className="text-xs text-zinc-400">
                  {events.length === 0 ? 'No upcoming events found.' : 'No events match this filter.'}
                </div>
              )}
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {filteredEvents.slice(0, 20).map((event) => {
                  const startsAt = new Date(event.eventStart);
                  const startLabel = Number.isNaN(startsAt.getTime())
                    ? 'Start time unavailable'
                    : startsAt.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
                  return (
                    <a
                      key={event.id}
                      href={`https://www.zwift.com/events/view/${event.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-2 rounded border border-white/10 bg-white/5 px-2 py-1.5 text-xs hover:border-[#ff1f8e]/60"
                    >
                      <span className="min-w-0 truncate font-semibold text-white">{event.name}</span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-zinc-300">
                        {startLabel}
                        <ExternalLink className="h-3 w-3" />
                      </span>
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <div className="text-[10px] text-zinc-500">
          Start Free Ride or a workout in Zwift, then use this timer for spoken interval start and finish
          callouts. Zwift does not currently provide interval targets or duration in this HUD's telemetry.
        </div>
      </div>
      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

export default WorkoutIntervalPowerWindow;
