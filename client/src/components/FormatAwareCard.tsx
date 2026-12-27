import React from 'react';
import { AlertCircle, Flag, Gauge, Mountain, Timer, Trophy, Users } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import type { ActiveFormatViewMode, FormatResolution } from '../utils/formatCards';
import { formatMinSec } from '../utils/format';

interface FormatAwareCardProps {
  resolution: FormatResolution;
  telemetry: ChaseTelemetry;
}

function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
  const totalSec = ms / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, '0');
  return mins > 0 ? `${mins}:${secs}` : `${secs}s`;
}

function cardTitle(mode: ActiveFormatViewMode): string {
  switch (mode) {
    case 'ttt':
      return 'TTT Paceline & Team Overview';
    case 'itt':
      return 'ITT Individual Pacing';
    case 'scratch_crit':
      return 'Scratch / Criterium Proximity';
    case 'points_sprint':
      return 'Points & Sprint Segments';
    case 'elimination':
      return 'Elimination Pack Status';
    case 'hill_climb':
      return 'Hill Climb Performance';
    case 'ladder':
      return 'Ladder Competition';
    case 'group_ride':
      return 'Group / Social Ride Pack';
    case 'uncertain':
      return 'General Event Telemetry (Uncertain Format)';
    default:
      return 'Chase Intelligence';
  }
}

export const FormatAwareCard: React.FC<FormatAwareCardProps> = ({ resolution, telemetry }) => {
  const { viewMode } = resolution;
  if (viewMode === 'chase') return null;

  const watching = telemetry.watching;
  const weightKg = watching.weightKg && watching.weightKg > 0 ? watching.weightKg : null;
  const wkg = weightKg ? (watching.state.power / weightKg).toFixed(2) : null;
  const activeEffort = telemetry.route?.activeEfforts?.[0] ?? null;
  const lastSeg = telemetry.route?.lastCompletedSegment ?? null;
  const nearby = telemetry.nearby ?? [];
  const peloton = telemetry.peloton;

  return (
    <div
      data-testid={`format-card-${viewMode}`}
      className="rounded-lg border border-white/10 bg-[#181a21] p-2.5 space-y-2 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white">
          {viewMode === 'hill_climb' ? (
            <Mountain className="h-3.5 w-3.5 text-[#ff1f8e]" />
          ) : viewMode === 'points_sprint' ? (
            <Trophy className="h-3.5 w-3.5 text-[#f97316]" />
          ) : viewMode === 'itt' ? (
            <Timer className="h-3.5 w-3.5 text-[#ff1f8e]" />
          ) : viewMode === 'ttt' || viewMode === 'group_ride' ? (
            <Users className="h-3.5 w-3.5 text-[#ff1f8e]" />
          ) : viewMode === 'uncertain' ? (
            <AlertCircle className="h-3.5 w-3.5 text-amber-300" />
          ) : (
            <Flag className="h-3.5 w-3.5 text-[#f97316]" />
          )}
          {cardTitle(viewMode)}
        </span>
        <span className="text-[9.5px] font-semibold uppercase text-zinc-400">
          {resolution.source === 'manual' ? 'MANUAL MODE' : `${resolution.confidence ?? 'AUTO'} CONF`}
        </span>
      </div>

      {viewMode === 'uncertain' && (
        <div className="space-y-1.5">
          <div className="rounded border border-amber-400/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
            {resolution.uncertaintyReason}
          </div>
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[11px]">
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Power</div>
              <div className="font-bold text-white">{Math.round(watching.state.power)} W</div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Speed</div>
              <div className="font-bold text-white">{watching.state.speed.toFixed(1)} km/h</div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Nearby</div>
              <div className="font-bold text-white">{nearby.length} riders</div>
            </div>
          </div>
        </div>
      )}

      {viewMode === 'ttt' && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[11px]">
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Front Rider</div>
              <div className="font-bold text-white truncate">
                {telemetry.ttt?.frontRiderName || 'Unavailable'}
              </div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Pull Timer</div>
              <div className="font-bold text-[#f97316]">
                {telemetry.ttt
                  ? `${telemetry.ttt.pullElapsedSec}s / ${telemetry.ttt.pullTargetSec}s`
                  : 'Inactive'}
              </div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Blob Spread</div>
              <div className="font-bold text-white">
                {telemetry.ttt ? `${telemetry.ttt.blobSpreadM} m` : 'Unavailable'}
              </div>
            </div>
          </div>
          <div className="text-[10px] text-zinc-400">
            Team affiliation is not supplied by Zwift API; configure rosters in the TTT Tactical Assistant plugin.
          </div>
        </div>
      )}

      {viewMode === 'itt' && (
        <div className="grid grid-cols-4 gap-1.5 font-mono-tabular text-[11px]">
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Elapsed</div>
            <div className="font-bold text-white">{formatMinSec(watching.state.elapsedSec)}</div>
          </div>
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Power / Wkg</div>
            <div className="font-bold text-[#ff1f8e]">
              {Math.round(watching.state.power)}W {wkg ? `(${wkg})` : ''}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Avg / NP</div>
            <div className="font-bold text-white">
              {telemetry.tactical?.avgPowerW ?? '—'} / {telemetry.tactical?.normalizedPowerW ?? '—'}W
            </div>
          </div>
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Speed</div>
            <div className="font-bold text-white">{watching.state.speed.toFixed(1)} km/h</div>
          </div>
        </div>
      )}

      {viewMode === 'scratch_crit' && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[11px]">
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Ahead (Nearby)</div>
              <div className="font-bold text-white">{peloton?.aheadCount ?? '—'}</div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Behind (Nearby)</div>
              <div className="font-bold text-white">{peloton?.behindCount ?? '—'}</div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Remaining</div>
              <div className="font-bold text-[#f97316]">
                {telemetry.route?.remainingKm !== undefined
                  ? `${telemetry.route.remainingKm.toFixed(1)} km`
                  : 'Unavailable'}
              </div>
            </div>
          </div>
          <div className="text-[10px] text-zinc-400">
            Live nearby proximity only — official race standings are unavailable from Zwift telemetry.
          </div>
        </div>
      )}

      {viewMode === 'points_sprint' && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[11px]">
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Active Segment</div>
              <div className="font-bold text-white truncate">
                {activeEffort ? activeEffort.name : telemetry.route?.nextSprint?.name || 'None'}
              </div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Effort / PB</div>
              <div className="font-bold text-[#ff1f8e]">
                {activeEffort
                  ? formatMs(activeEffort.elapsedMs)
                  : lastSeg
                    ? `${lastSeg.name}: ${formatMs(lastSeg.elapsedMs)}`
                    : 'Unavailable'}
              </div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Live Ghost</div>
              <div className="font-bold text-white">
                {activeEffort?.ghost?.deltaMs !== null && activeEffort?.ghost?.deltaMs !== undefined
                  ? `${activeEffort.ghost.deltaMs > 0 ? '+' : ''}${(activeEffort.ghost.deltaMs / 1000).toFixed(1)}s`
                  : 'Unavailable'}
              </div>
            </div>
          </div>
          <div className="text-[10px] text-zinc-400">
            Official FTS/FAL points and standings are unavailable from Zwift telemetry.
          </div>
        </div>
      )}

      {viewMode === 'elimination' && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[11px]">
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Nearby Pack</div>
              <div className="font-bold text-white">{nearby.length} riders</div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Behind Watch</div>
              <div className="font-bold text-white">{peloton?.behindCount ?? '—'}</div>
            </div>
            <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
              <div className="text-[9px] uppercase text-zinc-400">Speed</div>
              <div className="font-bold text-[#f97316]">{watching.state.speed.toFixed(1)} km/h</div>
            </div>
          </div>
          <div className="text-[10px] text-zinc-400">
            Official elimination status is unavailable; riders leaving nearby range are not marked eliminated.
          </div>
        </div>
      )}

      {viewMode === 'hill_climb' && (
        <div className="grid grid-cols-4 gap-1.5 font-mono-tabular text-[11px]">
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Grade</div>
            <div className="font-bold text-[#f97316]">
              {(telemetry.route?.gradePct ?? watching.state.grade).toFixed(1)}%
            </div>
          </div>
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">W/kg</div>
            <div className="font-bold text-[#ff1f8e]">{wkg ?? '—'}</div>
          </div>
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Climbing</div>
            <div className="font-bold text-white">
              {telemetry.route?.climbingM !== undefined ? `${telemetry.route.climbingM} m` : '—'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Climb Seg</div>
            <div className="font-bold text-white truncate">
              {activeEffort ? formatMs(activeEffort.elapsedMs) : telemetry.route?.nextClimb?.name || '—'}
            </div>
          </div>
        </div>
      )}

      {viewMode === 'group_ride' && (
        <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[11px]">
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Pack Nearby</div>
            <div className="font-bold text-white">{nearby.length} riders</div>
          </div>
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Pack Avg W/kg</div>
            <div className="font-bold text-[#ff1f8e]">
              {telemetry.tactical?.packAvgWkg ? telemetry.tactical.packAvgWkg.toFixed(2) : 'Unavailable'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-black/25 px-2 py-1">
            <div className="text-[9px] uppercase text-zinc-400">Pace</div>
            <div className="font-bold text-white inline-flex items-center gap-1">
              <Gauge className="h-3 w-3 text-[#f97316]" />
              {watching.state.speed.toFixed(1)} km/h
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
