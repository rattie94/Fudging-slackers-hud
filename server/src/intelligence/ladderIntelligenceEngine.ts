import type {
  LadderStandingsContext,
  LadderStandingsEntry,
  LadderStandingsInput,
  LadderTacticalAdvice,
  PenIntelligenceSnapshot,
} from './types.js';

export function parseLadderStandingsJson(rawJson: string): {
  ok: boolean;
  data?: LadderStandingsInput;
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Ladder JSON must be an object.' };
    }
    const competitionName = typeof parsed.competitionName === 'string' ? parsed.competitionName.trim() : '';
    const division = typeof parsed.division === 'string' ? parsed.division.trim() : '';
    const season = typeof parsed.season === 'string' ? parsed.season.trim() : '';
    const round = Number(parsed.round);
    if (!competitionName || !division || !season || !Number.isInteger(round) || round < 1) {
      return { ok: false, error: 'Missing or invalid competitionName, division, season, or round.' };
    }
    if (!Array.isArray(parsed.entries) || parsed.entries.length === 0) {
      return { ok: false, error: 'Ladder standings must include at least one entry.' };
    }

    const entries: LadderStandingsEntry[] = [];
    for (const item of parsed.entries) {
      if (!item || typeof item !== 'object') {
        return { ok: false, error: 'Invalid entry object in ladder standings.' };
      }
      const row = item as Record<string, unknown>;
      const rank = Number(row.rank);
      const points = Number(row.points);
      const wins = Number(row.wins ?? 0);
      const losses = Number(row.losses ?? 0);
      const competitorId = typeof row.competitorId === 'string' ? row.competitorId.trim() : '';
      const competitorName = typeof row.competitorName === 'string' ? row.competitorName.trim() : '';
      if (
        !Number.isInteger(rank) ||
        rank < 1 ||
        !Number.isFinite(points) ||
        !Number.isInteger(wins) ||
        wins < 0 ||
        !Number.isInteger(losses) ||
        losses < 0 ||
        !competitorId ||
        !competitorName
      ) {
        return { ok: false, error: 'Invalid rank, points, wins/losses, or competitor identity in entry.' };
      }
      entries.push({
        rank,
        competitorId,
        competitorName,
        athleteId:
          typeof row.athleteId === 'number' && Number.isInteger(row.athleteId) && row.athleteId > 0
            ? row.athleteId
            : null,
        points,
        wins,
        losses,
        isUserOrTeam: Boolean(row.isUserOrTeam),
        isDirectRival: Boolean(row.isDirectRival),
      });
    }

    entries.sort((a, b) => a.rank - b.rank);
    const source = parsed.source === 'USER_PROVIDED' ? 'USER_PROVIDED' : 'IMPORTED';
    const promotionCutoffRank =
      typeof parsed.promotionCutoffRank === 'number' && Number.isInteger(parsed.promotionCutoffRank)
        ? parsed.promotionCutoffRank
        : null;
    const relegationCutoffRank =
      typeof parsed.relegationCutoffRank === 'number' && Number.isInteger(parsed.relegationCutoffRank)
        ? parsed.relegationCutoffRank
        : null;

    return {
      ok: true,
      data: {
        competitionName,
        division,
        season,
        round,
        source,
        promotionCutoffRank,
        relegationCutoffRank,
        entries,
        directRivalIds: Array.isArray(parsed.directRivalIds)
          ? parsed.directRivalIds.filter((x): x is string => typeof x === 'string')
          : undefined,
        previousResults: Array.isArray(parsed.previousResults) ? (parsed.previousResults as LadderStandingsInput['previousResults']) : undefined,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON' };
  }
}

export function parseLadderStandingsCsv(
  rawCsv: string,
  meta: {
    competitionName: string;
    division: string;
    season: string;
    round: number;
    source?: 'IMPORTED' | 'USER_PROVIDED';
    promotionCutoffRank?: number | null;
    relegationCutoffRank?: number | null;
  }
): { ok: boolean; data?: LadderStandingsInput; error?: string } {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) {
    return { ok: false, error: 'CSV must contain a header row and at least one data row.' };
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const required = ['rank', 'competitorid', 'competitorname', 'points'];
  for (const req of required) {
    if (!headers.includes(req)) {
      return { ok: false, error: `Missing required CSV column: ${req}` };
    }
  }

  const idx = (name: string) => headers.indexOf(name);
  const entries: LadderStandingsEntry[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(',').map((c) => c.trim());
    if (cols.length < required.length) {
      return { ok: false, error: `Malformed CSV row at line ${i + 1}` };
    }
    const rank = Number(cols[idx('rank')]);
    const competitorId = cols[idx('competitorid')] ?? '';
    const competitorName = cols[idx('competitorname')] ?? '';
    const points = Number(cols[idx('points')]);
    const wins = idx('wins') >= 0 ? Number(cols[idx('wins')] || 0) : 0;
    const losses = idx('losses') >= 0 ? Number(cols[idx('losses')] || 0) : 0;
    const athleteIdRaw = idx('athleteid') >= 0 ? Number(cols[idx('athleteid')]) : NaN;
    const isUserOrTeam = idx('isuserorteam') >= 0 ? cols[idx('isuserorteam')].toLowerCase() === 'true' : false;
    const isDirectRival = idx('isdirectrival') >= 0 ? cols[idx('isdirectrival')].toLowerCase() === 'true' : false;

    if (!Number.isInteger(rank) || rank < 1 || !competitorId || !competitorName || !Number.isFinite(points)) {
      return { ok: false, error: `Invalid numeric or identity field at CSV line ${i + 1}` };
    }

    entries.push({
      rank,
      competitorId,
      competitorName,
      athleteId: Number.isInteger(athleteIdRaw) && athleteIdRaw > 0 ? athleteIdRaw : null,
      points,
      wins: Number.isInteger(wins) && wins >= 0 ? wins : 0,
      losses: Number.isInteger(losses) && losses >= 0 ? losses : 0,
      isUserOrTeam,
      isDirectRival,
    });
  }

  entries.sort((a, b) => a.rank - b.rank);
  return {
    ok: true,
    data: {
      competitionName: meta.competitionName,
      division: meta.division,
      season: meta.season,
      round: meta.round,
      source: meta.source ?? 'IMPORTED',
      promotionCutoffRank: meta.promotionCutoffRank ?? null,
      relegationCutoffRank: meta.relegationCutoffRank ?? null,
      entries,
    },
  };
}

export class LadderIntelligenceEngine {
  private standings: LadderStandingsInput | null = null;

  public setStandings(input: LadderStandingsInput | null): void {
    this.standings = input;
  }

  public getStandings(): LadderStandingsInput | null {
    return this.standings;
  }

  public reset(): void {
    this.standings = null;
  }

  public evaluate(params: {
    nowMs: number;
    penSnapshot: PenIntelligenceSnapshot;
  }): LadderStandingsContext {
    const { nowMs, penSnapshot } = params;

    if (!this.standings || this.standings.entries.length === 0) {
      return {
        timestampMs: nowMs,
        available: false,
        standingsSource: 'UNAVAILABLE',
        projectionSource: 'UNAVAILABLE',
        competitionName: null,
        division: null,
        season: null,
        round: null,
        currentRank: null,
        currentPoints: null,
        wins: null,
        losses: null,
        promotionCutoffRank: null,
        relegationCutoffRank: null,
        pointsToPromotion: null,
        pointsAboveRelegation: null,
        previousResults: [],
        directRivals: [],
        adjacentCompetitors: [],
        projectedRankDelta: null,
        projectedPointsDelta: null,
        projectionBasis: null,
        tacticalContexts: [],
        warnings: [
          'Official ladder standings are unavailable; live rider counts in the pen do not represent ladder rankings.',
        ],
      };
    }

    const st = this.standings;
    const entries = [...st.entries].sort((a, b) => a.rank - b.rank);
    const userEntry = entries.find((e) => e.isUserOrTeam) ?? null;
    const rivalIdSet = new Set(st.directRivalIds ?? []);

    const directRivalEntries = entries.filter(
      (e) => !e.isUserOrTeam && (e.isDirectRival || rivalIdSet.has(e.competitorId))
    );

    const penRiderMap = new Map(penSnapshot.riders.map((r) => [r.athleteId, r]));
    const directRivals = directRivalEntries.map((r) => {
      const live = r.athleteId ? penRiderMap.get(r.athleteId) : undefined;
      return {
        ...r,
        liveStatus: live ? live.availabilityStatus : ('NOT_IN_PEN' as const),
        liveGapSec: live ? live.gapSec : null,
      };
    });

    const adjacentCompetitors = userEntry
      ? entries.filter((e) => !e.isUserOrTeam && Math.abs(e.rank - userEntry.rank) <= 1)
      : entries.slice(0, 3);

    const promoEntry =
      st.promotionCutoffRank !== null
        ? entries.find((e) => e.rank === st.promotionCutoffRank) ?? null
        : null;
    const relegEntry =
      st.relegationCutoffRank !== null
        ? entries.find((e) => e.rank === st.relegationCutoffRank) ?? null
        : null;

    const pointsToPromotion =
      userEntry && promoEntry ? Math.max(0, promoEntry.points - userEntry.points) : null;
    const pointsAboveRelegation =
      userEntry && relegEntry ? userEntry.points - relegEntry.points : null;

    // Calculated live projection (clearly separated from official standings)
    const watched = penSnapshot.riders.find((r) => r.isWatching) ?? null;
    let projectedRankDelta: number | null = null;
    let projectedPointsDelta: number | null = null;
    let projectionBasis: string | null = null;
    let projectionSource: 'CALCULATED' | 'UNAVAILABLE' = 'UNAVAILABLE';

    if (watched && !watched.isStale && directRivals.some((d) => d.liveGapSec !== null)) {
      const liveRivals = directRivals.filter((d) => d.liveGapSec !== null);
      const aheadCount = liveRivals.filter((d) => (d.liveGapSec ?? 0) < -2).length;
      const behindCount = liveRivals.filter((d) => (d.liveGapSec ?? 0) > 2).length;
      projectedPointsDelta = (behindCount - aheadCount) * 3;
      projectedRankDelta = behindCount > aheadCount ? 1 : aheadCount > behindCount ? -1 : 0;
      projectionSource = 'CALCULATED';
      projectionBasis = 'Calculated live projection based on current gaps to tracked direct rivals (not official results).';
    }

    const tacticalContexts: LadderTacticalAdvice[] = [];
    for (const rival of directRivals) {
      if (rival.liveGapSec !== null && rival.liveGapSec < -3 && rival.liveGapSec >= -15) {
        tacticalContexts.push({
          context: 'FOLLOW_RIVAL',
          title: `Follow direct rival ${rival.competitorName}`,
          evidence: [
            `Direct rival (#${rival.rank}, ${rival.points} pts) is ${Math.abs(rival.liveGapSec)}s ahead on course.`,
          ],
          confidence: 'HIGH',
          targetCompetitorId: rival.competitorId,
          targetAthleteId: rival.athleteId ?? null,
        });
      } else if (rival.liveGapSec !== null && rival.liveGapSec > 0 && rival.liveGapSec <= 5) {
        tacticalContexts.push({
          context: 'DEFEND_POSITION',
          title: `Defend ladder position against ${rival.competitorName}`,
          evidence: [
            `Direct rival (#${rival.rank}) is within ${rival.liveGapSec}s behind.`,
          ],
          confidence: 'HIGH',
          targetCompetitorId: rival.competitorId,
          targetAthleteId: rival.athleteId ?? null,
        });
      }
    }

    if (userEntry && pointsToPromotion !== null && pointsToPromotion > 0 && pointsToPromotion <= 5) {
      tacticalContexts.push({
        context: 'MOVE_UP',
        title: 'Promotion cutoff within reach',
        evidence: [`${pointsToPromotion} pts behind promotion rank #${st.promotionCutoffRank}.`],
        confidence: 'MEDIUM',
        targetCompetitorId: promoEntry?.competitorId ?? null,
        targetAthleteId: promoEntry?.athleteId ?? null,
      });
    } else if (userEntry && pointsAboveRelegation !== null && pointsAboveRelegation <= 5) {
      tacticalContexts.push({
        context: 'DEFEND_POSITION',
        title: 'Protect margin above relegation zone',
        evidence: [`Only ${pointsAboveRelegation} pts above relegation rank #${st.relegationCutoffRank}.`],
        confidence: 'MEDIUM',
        targetCompetitorId: relegEntry?.competitorId ?? null,
        targetAthleteId: relegEntry?.athleteId ?? null,
      });
    } else if (tacticalContexts.length === 0 && userEntry) {
      tacticalContexts.push({
        context: 'HOLD_POSITION',
        title: `Hold rank #${userEntry.rank} in ${st.division}`,
        evidence: [`Currently ${userEntry.points} pts (${userEntry.wins}W-${userEntry.losses}L).`],
        confidence: 'MEDIUM',
        targetCompetitorId: null,
        targetAthleteId: null,
      });
    }

    return {
      timestampMs: nowMs,
      available: true,
      standingsSource: st.source,
      projectionSource,
      competitionName: st.competitionName,
      division: st.division,
      season: st.season,
      round: st.round,
      currentRank: userEntry?.rank ?? null,
      currentPoints: userEntry?.points ?? null,
      wins: userEntry?.wins ?? null,
      losses: userEntry?.losses ?? null,
      promotionCutoffRank: st.promotionCutoffRank,
      relegationCutoffRank: st.relegationCutoffRank,
      pointsToPromotion,
      pointsAboveRelegation,
      previousResults: st.previousResults ?? [],
      directRivals,
      adjacentCompetitors,
      projectedRankDelta,
      projectedPointsDelta,
      projectionBasis,
      tacticalContexts,
      warnings: [],
    };
  }
}
