import type {
  UniversalEventContext,
  UniversalEventSubgroup,
  ZwiftEventInfo,
} from '../types.js';
import { parseZwiftUtcIso } from './eventTime.js';

export type UniversalEventFormat = UniversalEventContext['inferredFormat'];

export interface EventClassificationResult {
  format: UniversalEventFormat;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  evidence: string;
  uncertaintyReason: string | null;
}

const PEN_STRENGTH_RANK: Record<string, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 4,
};

/**
 * Returns true only when subgroup delays follow a handicap/pursuit order
 * (a slower category pen starts strictly earlier than a faster category pen).
 * Forward-staggered category races (A at 0s, B at +60s, ...) return false.
 */
function hasReverseHandicapPenOrder(subgroups: ZwiftEventInfo['subgroups']): boolean {
  const ranked = (subgroups ?? [])
    .map((s) => {
      const normalized = (s.subgroupLabel ?? '').replace(/^PEN\s+/i, '').trim().toUpperCase();
      const rank = PEN_STRENGTH_RANK[normalized];
      const delay = typeof s.delaySeconds === 'number' && s.delaySeconds >= 0 ? s.delaySeconds : null;
      return rank !== undefined && delay !== null ? { rank, delay } : null;
    })
    .filter((entry): entry is { rank: number; delay: number } => entry !== null);

  for (let i = 0; i < ranked.length; i++) {
    for (let j = i + 1; j < ranked.length; j++) {
      const a = ranked[i];
      const b = ranked[j];
      if (a.rank < b.rank && a.delay > b.delay) return true;
      if (b.rank < a.rank && b.delay > a.delay) return true;
    }
  }
  return false;
}

/**
 * Classifies a Zwift event from explicit event metadata and subgroup structure.
 * Never infers race format from nearby rider counts or group sizes.
 */
export function classifyZwiftEvent(ev: ZwiftEventInfo): EventClassificationResult {
  const rawType = (ev.eventType ?? '').trim().toUpperCase();
  const text = `${ev.name ?? ''} ${ev.description ?? ''}`.toLowerCase();
  const subgroups = ev.subgroups ?? [];

  const distinctNonZeroDelays = new Set(
    subgroups
      .map((s) => (typeof s.delaySeconds === 'number' && s.delaySeconds > 0 ? s.delaySeconds : null))
      .filter((d): d is number => d !== null)
  );
  const hasStaggeredStarts = distinctNonZeroDelays.size >= 2 || (distinctNonZeroDelays.size >= 1 && subgroups.length >= 2);
  const hasHandicapStagger = hasStaggeredStarts && hasReverseHandicapPenOrder(subgroups);

  if (rawType === 'TEAM_TIME_TRIAL' || /\bttt\b|team time trial|wtrl\s*ttt/.test(text)) {
    return {
      format: 'ttt',
      confidence: rawType === 'TEAM_TIME_TRIAL' || /\bttt\b|team time trial/.test(text) ? 'HIGH' : 'MEDIUM',
      evidence: rawType === 'TEAM_TIME_TRIAL' ? 'eventType=TEAM_TIME_TRIAL' : 'TTT keywords in event title/description',
      uncertaintyReason: null,
    };
  }

  if (rawType === 'TIME_TRIAL' || /\bitt\b|individual time trial/.test(text)) {
    return {
      format: 'itt',
      confidence: rawType === 'TIME_TRIAL' ? 'HIGH' : 'MEDIUM',
      evidence: rawType === 'TIME_TRIAL' ? 'eventType=TIME_TRIAL' : 'ITT keywords in event title/description',
      uncertaintyReason: null,
    };
  }

  const hasNameSignal = /\bchase\b|handicap|pursuit/.test(text);
  if (hasNameSignal || hasHandicapStagger) {
    return {
      format: 'chase',
      confidence: hasNameSignal && hasStaggeredStarts ? 'HIGH' : 'MEDIUM',
      evidence:
        hasNameSignal && hasStaggeredStarts
          ? 'Chase keywords + staggered subgroup start delays'
          : hasHandicapStagger
            ? 'Reverse-staggered handicap pen start delays'
            : 'Chase keywords in event title/description',
      uncertaintyReason: hasNameSignal && hasStaggeredStarts ? null : 'Only one chase signal present',
    };
  }

  if (/\belimination\b|devil takes/.test(text)) {
    return {
      format: 'elimination',
      confidence: 'MEDIUM',
      evidence: 'Elimination keywords in event title/description',
      uncertaintyReason: 'Zwift API does not expose structured elimination rules',
    };
  }

  if (/\bpoints\b|\bfts\b|\bfal\b/.test(text)) {
    return {
      format: 'points_sprint',
      confidence: 'MEDIUM',
      evidence: 'Points/FTS/FAL keywords in event title/description',
      uncertaintyReason: 'Zwift API does not expose intermediate sprint point tables',
    };
  }

  if (/\bhill\s*climb\b|\bkom\b|alpe du zwift|ven-top/.test(text)) {
    return {
      format: 'hill_climb',
      confidence: 'MEDIUM',
      evidence: 'Hill climb keywords in event title/description',
      uncertaintyReason: null,
    };
  }

  if (rawType === 'LADDER' || /\bclub\s*ladder\b|\bladder\s*race\b|\bladder\s*series\b|\bladder\b/.test(text)) {
    const hasSpecificPhrase = /\bclub\s*ladder\b|\bladder\s*race\b|\bladder\s*series\b/.test(text);
    const hasRaceType = rawType === 'RACE' || rawType === 'LADDER';
    if (rawType === 'LADDER') {
      return {
        format: 'ladder',
        confidence: 'HIGH',
        evidence: 'eventType=LADDER',
        uncertaintyReason: null,
      };
    }
    if (hasSpecificPhrase && hasRaceType) {
      return {
        format: 'ladder',
        confidence: 'MEDIUM',
        evidence: 'Ladder competition keywords + eventType=RACE',
        uncertaintyReason: 'Zwift event API does not include official ladder standings',
      };
    }
    if (hasRaceType || hasSpecificPhrase) {
      return {
        format: 'ladder',
        confidence: 'LOW',
        evidence: hasSpecificPhrase
          ? 'Ladder phrase in title/description without RACE eventType'
          : 'Generic ladder keyword in event title/description',
        uncertaintyReason: 'Ladder keyword alone without supporting race structure or standings',
      };
    }
    return {
      format: 'ladder',
      confidence: 'LOW',
      evidence: 'Generic ladder keyword in title/description',
      uncertaintyReason: 'Ladder keyword alone without supporting race structure or standings',
    };
  }

  if (rawType === 'RACE' || /\bcrit\b|\bcriterium\b|\bscratch\b/.test(text)) {
    const hasCritKeyword = /\bcrit\b|\bcriterium\b|\bscratch\b/.test(text);
    return {
      format: 'scratch_crit',
      confidence: rawType === 'RACE' && hasCritKeyword ? 'HIGH' : 'MEDIUM',
      evidence: rawType === 'RACE' ? 'eventType=RACE' : 'Scratch/Crit keywords in title/description',
      uncertaintyReason: hasCritKeyword ? null : 'Generic RACE type without format-specific keywords',
    };
  }

  if (rawType === 'GROUP_RIDE' || rawType === 'GROUP_WORKOUT' || /\bgroup ride\b|\bsocial\b|\bfondo\b/.test(text)) {
    return {
      format: 'group_ride',
      confidence: rawType === 'GROUP_RIDE' ? 'HIGH' : 'MEDIUM',
      evidence: rawType ? `eventType=${rawType}` : 'Group/social keywords in title/description',
      uncertaintyReason: null,
    };
  }

  return {
    format: 'group_ride',
    confidence: 'LOW',
    evidence: rawType ? `Unrecognized eventType=${rawType}` : 'No explicit event format metadata',
    uncertaintyReason: 'Insufficient explicit format metadata in Zwift event record',
  };
}

export function buildUniversalEventContext(
  ev: ZwiftEventInfo,
  selectedPen: string | null = null,
  routeName: string | null = null,
  entrantsImportedCount = 0
): UniversalEventContext {
  const classification = classifyZwiftEvent(ev);
  const scheduledStartIso = parseZwiftUtcIso(ev.eventStart);
  const baseMs = scheduledStartIso ? Date.parse(scheduledStartIso) : NaN;

  const subgroups: UniversalEventSubgroup[] = (ev.subgroups ?? []).map((sg) => {
    const startIso = parseZwiftUtcIso(sg.eventSubgroupStart);
    const sgMs = startIso ? Date.parse(startIso) : NaN;
    const delayFromEventSec =
      !Number.isNaN(sgMs) && !Number.isNaN(baseMs)
        ? Math.max(0, Math.round((sgMs - baseMs) / 1000))
        : typeof sg.delaySeconds === 'number' && sg.delaySeconds >= 0
          ? sg.delaySeconds
          : null;
    const distanceKm =
      typeof sg.distanceInMeters === 'number' && sg.distanceInMeters > 500
        ? Number((sg.distanceInMeters / 1000).toFixed(2))
        : null;
    return {
      subgroupId: sg.id,
      pen: sg.subgroupLabel.replace(/^PEN\s+/i, '').trim().toUpperCase(),
      name: sg.name || ev.name,
      startIso,
      delayFromEventSec,
      routeId: typeof sg.routeId === 'number' && sg.routeId > 0 ? sg.routeId : null,
      distanceKm,
      laps: typeof sg.laps === 'number' && sg.laps > 0 ? sg.laps : null,
      entrantCount: typeof sg.totalEntrantCount === 'number' ? sg.totalEntrantCount : null,
    };
  });

  const cleanSel = selectedPen ? selectedPen.replace(/^PEN\s+/i, '').trim().toUpperCase() : null;
  const matchedSg = cleanSel ? subgroups.find((s) => s.pen === cleanSel) ?? subgroups[0] : subgroups[0];

  const hasSubgroupStartTimes = subgroups.some((s) => s.startIso !== null);
  const distanceKm = matchedSg?.distanceKm ?? null;
  const hasDistance = distanceKm !== null;
  const hasEntrants =
    entrantsImportedCount > 0 || subgroups.some((s) => s.entrantCount !== null && s.entrantCount > 0);

  return {
    eventId: ev.id,
    name: ev.name || `Event #${ev.id}`,
    rawEventType: ev.eventType ?? null,
    inferredFormat: classification.format,
    formatConfidence: classification.confidence,
    classificationEvidence: classification.evidence,
    uncertaintyReason: classification.uncertaintyReason,
    scheduledStartIso,
    selectedPen: cleanSel,
    routeId: matchedSg?.routeId ?? null,
    routeName: routeName ?? null,
    distanceKm,
    laps: matchedSg?.laps ?? null,
    subgroups,
    entrantsImportedCount,
    dataAvailability: {
      hasSubgroupStartTimes,
      hasDistance,
      hasEntrants,
      hasTeamStructure: false,
    },
  };
}
