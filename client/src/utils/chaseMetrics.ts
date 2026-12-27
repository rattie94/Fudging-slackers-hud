import type { ChaseTelemetry } from '../types';

function formatMinSec(totalSeconds: number): string {
  const abs = Math.abs(Math.round(totalSeconds));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function formatMinSecSigned(totalSeconds: number): string {
  const rounded = Math.round(totalSeconds);
  if (rounded === 0) return '0m 00s';
  const formatted = formatMinSec(rounded);
  return rounded > 0 ? `+${formatted}` : `-${formatted}`;
}

export interface CatchPowerTarget {
  watts: number;
  wkg: string | null;
  deltaW: number | null;
  reqSpeedKmh: number;
  adviceLabel: string;
  onPace: boolean;
  catchMarginKm: number;
  catchLabel: string;
}

export interface ChaseTimingView {
  gapDisplay: string;
  chaseTimerTitle: 'CHASER ROLLOUT' | 'CHASE TIMER';
  chaseTimerDisplay: string;
  raceTimerDisplay: string;
  netDeltaSec: number;
  netTimeDisplay: string;
  isCaught: boolean;
  powerTarget: CatchPowerTarget;
}

export function formatPenLeaderHeading(
  telemetry: ChaseTelemetry,
  penLabel: string,
  fallbackHeading: string
): string {
  const cleanPen = penLabel.replace(/^PEN\s+/i, '').trim().toUpperCase();
  if (!cleanPen) return fallbackHeading;
  const pl = (telemetry.penLeaders ?? []).find((p) => p.pen === cleanPen);
  if (!pl) return fallbackHeading;
  if (pl.status === 'Unavailable') {
    return `${pl.pen} GROUP — UNAVAILABLE`;
  }
  if (pl.riderId === null) {
    return fallbackHeading;
  }
  const shortName = pl.riderName.trim().split(/\s+/)[0].toUpperCase().slice(0, 14);
  return shortName ? `${pl.pen} GROUP — ${shortName}` : fallbackHeading;
}

export function computeCatchPowerTarget(telemetry: ChaseTelemetry): CatchPowerTarget {
  const { config, derived, watching } = telemetry;
  const catchMarginKm = Math.max(0, config.catchMarginKm ?? 1);
  const targetDist = Math.max(0.5, config.courseKm - catchMarginKm);
  const catchLabel =
    catchMarginKm <= 0
      ? 'CATCH @ FINISH'
      : `CATCH @ -${Number.isInteger(catchMarginKm) ? catchMarginKm : catchMarginKm.toFixed(1)}KM`;
  const reqCloseSpk = Math.max(0, config.gapSec) / targetDist;
  const tgtSpeed = Math.max(20, derived.targetSpeedKmh || 35);
  const reqSpeedKmh = 3600 / Math.max(25, 3600 / tgtSpeed - reqCloseSpk);
  const curSpeed = config.speedKmh > 5 ? config.speedKmh : watching.state.speed;
  const curPower = config.powerW > 0 ? config.powerW : watching.state.power;
  const wKg = watching.weightKg ?? config.riderWeightKg ?? 75;

  const watts =
    curSpeed > 8 && curPower > 20
      ? Math.round(curPower * Math.pow(reqSpeedKmh / curSpeed, 2.7))
      : derived.powerNeededW ?? Math.round(215 * Math.pow(reqSpeedKmh / 38, 2.7));
  const wkg = wKg > 0 ? (watts / wKg).toFixed(2) : null;
  const deltaW = curPower > 0 ? watts - Math.round(curPower) : null;
  const onPace = deltaW !== null && deltaW <= 5;
  const adviceLabel =
    deltaW !== null
      ? deltaW <= 0
        ? `ON PACE (-${Math.abs(deltaW)}W)`
        : `PUSH +${deltaW}W`
      : `${reqSpeedKmh.toFixed(1)} KM/H`;

  return {
    watts,
    wkg,
    deltaW,
    reqSpeedKmh,
    adviceLabel,
    onPace,
    catchMarginKm,
    catchLabel,
  };
}

export function computeChaseTimingView(telemetry: ChaseTelemetry): ChaseTimingView {
  const { config, derived, matchup } = telemetry;
  const isCaught = derived.gapStatus === 'CAUGHT';

  const gapDisplay =
    derived.racePhase === 'PRE_TARGET'
      ? formatMinSecSigned(matchup.deficitSec)
      : formatMinSecSigned(config.gapSec);

  const chaseTimerTitle: 'CHASER ROLLOUT' | 'CHASE TIMER' =
    derived.racePhase === 'TARGET_OUT_CHASER_WAITING' || derived.racePhase === 'PRE_TARGET'
      ? 'CHASER ROLLOUT'
      : 'CHASE TIMER';

  const chaseTimerDisplay =
    derived.racePhase === 'PRE_TARGET' && derived.chaserCountdownSec !== null
      ? `-${formatMinSec(derived.chaserCountdownSec)}`
      : derived.racePhase === 'TARGET_OUT_CHASER_WAITING' && derived.chaserCountdownSec !== null
        ? formatMinSec(derived.chaserCountdownSec)
        : formatMinSec(derived.chaserElapsedSec ?? config.elapsedSec);

  const raceTimerDisplay =
    derived.racePhase === 'PRE_TARGET' && derived.targetCountdownSec !== null
      ? `-${formatMinSec(derived.targetCountdownSec)}`
      : formatMinSec(config.elapsedSec);

  const netDeltaSec = derived.netTimeSec ?? Math.round(config.gapSec - matchup.deficitSec);
  const netTimeDisplay =
    derived.racePhase === 'PRE_TARGET'
      ? '--'
      : derived.racePhase === 'TARGET_OUT_CHASER_WAITING'
        ? '0m 00s'
        : formatMinSecSigned(netDeltaSec);

  return {
    gapDisplay,
    chaseTimerTitle,
    chaseTimerDisplay,
    raceTimerDisplay,
    netDeltaSec,
    netTimeDisplay,
    isCaught,
    powerTarget: computeCatchPowerTarget(telemetry),
  };
}
