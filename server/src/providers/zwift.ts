import type { ChaseEngine } from '../chase/engine.js';
import type {
  SauceAthlete,
  SauceGroup,
  SauceNearbyRider,
  ZwiftEventInfo,
  ZwiftEventSubgroup,
} from '../types.js';
import { decodePlayerState } from './zwiftProto.js';

const ZWIFT_AUTH_URL =
  'https://secure.zwift.com/auth/realms/zwift/protocol/openid-connect/token';
const ZWIFT_HOST = 'https://us-or-rly101.zwift.com';
const ZWIFT_API_BASE = `${ZWIFT_HOST}/api`;

const WORLD_NAMES: Record<number, string> = {
  1: 'Watopia',
  2: 'Richmond',
  3: 'London',
  4: 'New York',
  5: 'Innsbruck',
  6: 'Bologna',
  7: 'Yorkshire',
  8: 'Crit City',
  9: 'Makuri Islands',
  10: 'France',
  11: 'Paris',
  13: 'Scotland',
};

interface ZwiftTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

export interface ZwiftLoginRequest {
  username: string;
  password: string;
  monitorUsername?: string;
  monitorPassword?: string;
}

export class ZwiftApiProvider {
  private mainTokens: ZwiftTokens | null = null;
  private monitorTokens: ZwiftTokens | null = null;
  private profile: { id: number; firstName: string; lastName: string; weightInGrams?: number; ftp?: number; worldId?: number } | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private activeEvent: ZwiftEventInfo | null = null;
  private chaserSubgroupId: number | null = null;
  private targetSubgroupId: number | null = null;
  private lastRiderSample: { distance: number; ts: number } | null = null;
  private watchMode: 'auto' | 'self' | number = 'auto';
  private activeWatchedId: number | null = null;
  private activeWatchedName: string | null = null;
  private profileCache = new Map<
    number,
    { id: number; firstName: string; lastName: string; fullName: string; weightKg: number | null; ftp: number | null }
  >();

  constructor(private engine: ChaseEngine, private onBroadcast: () => void) {}

  private async authenticate(username: string, password: string): Promise<ZwiftTokens> {
    const body = new URLSearchParams({
      username,
      password,
      grant_type: 'password',
      client_id: 'Zwift_Mobile_Link',
    });

    const res = await fetch(ZWIFT_AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Zwift auth failed (${res.status}): ${text.slice(0, 180) || res.statusText}`);
    }

    const data = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
    };
  }

  private async refreshAccessToken(tokens: ZwiftTokens): Promise<ZwiftTokens> {
    if (!tokens.refreshToken) {
      throw new Error('Zwift session expired and no refresh token is available');
    }
    const body = new URLSearchParams({
      refresh_token: tokens.refreshToken,
      grant_type: 'refresh_token',
      client_id: 'Zwift_Mobile_Link',
    });

    const res = await fetch(ZWIFT_AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(`Zwift token refresh failed (${res.status})`);
    }
    const data = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? tokens.refreshToken,
      expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
    };
  }

  private async getValidToken(preferMonitor = false): Promise<string> {
    let tokens = preferMonitor && this.monitorTokens ? this.monitorTokens : this.mainTokens;
    if (!tokens) {
      throw new Error('Not logged in to Zwift');
    }
    if (Date.now() >= tokens.expiresAt) {
      tokens = await this.refreshAccessToken(tokens);
      if (preferMonitor && this.monitorTokens) {
        this.monitorTokens = tokens;
      } else {
        this.mainTokens = tokens;
      }
    }
    return tokens.accessToken;
  }

  private async zwiftFetch<T>(path: string, preferMonitor = false): Promise<T> {
    const token = await this.getValidToken(preferMonitor);
    const res = await fetch(`${ZWIFT_API_BASE}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': 'Zwift/1.0 (SauceLocalAPI)',
      },
    });
    if (!res.ok) {
      throw new Error(`Zwift API ${path} returned ${res.status}`);
    }
    return (await res.json()) as T;
  }

  public async connect(req: ZwiftLoginRequest) {
    this.stopPolling();
    this.mainTokens = await this.authenticate(req.username, req.password);

    if (req.monitorUsername && req.monitorPassword) {
      this.monitorTokens = await this.authenticate(req.monitorUsername, req.monitorPassword);
    } else {
      this.monitorTokens = null;
    }

    const me = await this.zwiftFetch<{
      id: number;
      firstName: string;
      lastName: string;
      weightInGrams?: number;
      ftp?: number;
      worldId?: number;
      riding?: boolean;
    }>('/profiles/me');

    this.profile = me;

    const weightKg = me.weightInGrams ? Number((me.weightInGrams / 1000).toFixed(1)) : null;
    if (weightKg) {
      this.engine.updateConfig({ riderWeightKg: weightKg });
    }

    this.engine.setStatus({
      source: 'zwift',
      connected: true,
      message: `Connected to Zwift as ${me.firstName} ${me.lastName}`,
      lastUpdateTs: Date.now(),
      zwiftUser: {
        id: me.id,
        name: `${me.firstName} ${me.lastName}`.trim(),
        activeEventId: this.activeEvent?.id,
        activeEventName: this.activeEvent?.name,
      },
    });

    this.startPolling();
    this.onBroadcast();
    return {
      profile: me,
      hasMonitorAccount: Boolean(this.monitorTokens),
    };
  }

  public disconnect() {
    this.stopPolling();
    this.mainTokens = null;
    this.monitorTokens = null;
    this.profile = null;
    this.activeEvent = null;
    this.engine.setStatus({
      source: 'simulator',
      connected: true,
      message: 'Live race simulator active',
      zwiftUser: null,
      lastUpdateTs: Date.now(),
    });
    this.onBroadcast();
  }

  public async listEvents(): Promise<ZwiftEventInfo[]> {
    const url = `${ZWIFT_API_BASE}/public/events/upcoming`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'Zwift/1.0 (StandaloneChaseAPI)',
    };
    if (this.mainTokens) {
      try {
        const token = await this.getValidToken(false);
        headers.Authorization = `Bearer ${token}`;
      } catch {
        // Public endpoint works even without auth
      }
    }

    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(`Zwift events API returned ${res.status}`);
    }

    const raw = (await res.json()) as Array<{
      id: number;
      name: string;
      description?: string;
      eventStart: string;
      eventType?: string;
      sport?: string;
      eventSubgroups?: Array<{
        id: number;
        subgroupLabel: string;
        name: string;
        routeId: number;
        distanceInMeters?: number;
        laps?: number;
        eventSubgroupStart: string;
        totalEntrantCount?: number;
      }>;
    }>;

    const nowMinus30m = Date.now() - 30 * 60 * 1000;

    return raw
      .filter((ev) => !ev.sport || ev.sport === 'CYCLING')
      .filter((ev) => new Date(ev.eventStart).getTime() >= nowMinus30m)
      .slice(0, 60)
      .map((ev) => {
        const baseStart = new Date(ev.eventStart).getTime();
        const subgroups: ZwiftEventSubgroup[] = (ev.eventSubgroups ?? []).map((sg) => {
          const sgStart = new Date(sg.eventSubgroupStart || ev.eventStart).getTime();
          return {
            id: sg.id,
            subgroupLabel: sg.subgroupLabel,
            name: sg.name,
            routeId: sg.routeId,
            distanceInMeters: sg.distanceInMeters ?? 0,
            laps: sg.laps ?? 1,
            eventSubgroupStart: sg.eventSubgroupStart || ev.eventStart,
            delaySeconds: Math.max(0, Math.round((sgStart - baseStart) / 1000)),
            totalEntrantCount: sg.totalEntrantCount,
          };
        });
        return {
          id: ev.id,
          name: ev.name,
          description: ev.description,
          eventStart: ev.eventStart,
          eventType: ev.eventType,
          sport: ev.sport,
          subgroups,
        };
      });
  }

  public isAuthenticated(): boolean {
    return Boolean(this.mainTokens);
  }

  public async lookupProfile(zwiftId: number) {
    return this.zwiftFetch<{
      id: number;
      firstName: string;
      lastName: string;
      weightInGrams?: number;
      riding?: boolean;
      worldId?: number;
    }>(`/profiles/${zwiftId}`, Boolean(this.monitorTokens));
  }

  public async importEventEntrants(eventId?: number) {
    const targetEventId = eventId ?? this.activeEvent?.id;
    if (!targetEventId) {
      throw new Error('No Zwift event selected');
    }
    const ev = await this.zwiftFetch<{
      eventSubgroups?: Array<{
        id: number;
        subgroupLabel: string;
      }>;
    }>(`/events/${targetEventId}`);

    const imported: Array<{ id: number; name: string; pen: string }> = [];
    for (const sg of ev.eventSubgroups ?? []) {
      const entrants = await this.zwiftFetch<
        Array<{
          id: number;
          firstName?: string;
          lastName?: string;
          weightInGrams?: number;
        }>
      >(`/events/subgroups/entrants/${sg.id}?limit=30`).catch(() => []);

      for (const e of entrants) {
        const name = `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() || `ZWIFT #${e.id}`;
        const weightKg = e.weightInGrams ? Number((e.weightInGrams / 1000).toFixed(1)) : null;
        this.engine.addRosterRider({
          id: e.id,
          name: name.toUpperCase(),
          pen: sg.subgroupLabel,
          weightKg,
          status: 'Ready',
        });
        imported.push({ id: e.id, name, pen: sg.subgroupLabel });
      }
    }
    this.onBroadcast();
    return imported;
  }

  public async selectEvent(
    eventId: number,
    chaserPenLabel = 'C',
    targetPenLabel = 'D'
  ): Promise<ZwiftEventInfo> {
    const events = await this.listEvents();
    const found = events.find((e) => e.id === eventId);
    if (!found) {
      throw new Error(`Event ${eventId} not found in upcoming/active Zwift events`);
    }
    this.activeEvent = found;

    const clean = (s: string) => s.replace(/^PEN\s+/i, '').trim().toUpperCase();
    const chaserSg = found.subgroups.find((s) => clean(s.subgroupLabel) === clean(chaserPenLabel));
    const targetSg = found.subgroups.find((s) => clean(s.subgroupLabel) === clean(targetPenLabel));

    this.chaserSubgroupId = chaserSg?.id ?? null;
    this.targetSubgroupId = targetSg?.id ?? null;

    const delaySec =
      chaserSg && targetSg ? Math.abs(chaserSg.delaySeconds - targetSg.delaySeconds) : 540;
    const distanceKm =
      (chaserSg?.distanceInMeters || targetSg?.distanceInMeters || 40000) / 1000;

    const startDate = chaserSg?.eventSubgroupStart
      ? new Date(chaserSg.eventSubgroupStart)
      : null;
    const penStartTime =
      startDate && !Number.isNaN(startDate.getTime())
        ? `${String(startDate.getHours()).padStart(2, '0')}:${String(startDate.getMinutes()).padStart(2, '0')}`
        : '';

    const targetStartIso =
      targetSg?.eventSubgroupStart || found.eventStart || null;
    const chaserStartIso =
      chaserSg?.eventSubgroupStart ||
      (targetStartIso
        ? new Date(new Date(targetStartIso).getTime() + delaySec * 1000).toISOString()
        : null);

    const routeId = chaserSg?.routeId || targetSg?.routeId;
    if (routeId) {
      this.engine.applyZwiftRoute({ id: routeId });
    } else {
      this.engine.setRouteMeta({ routeName: found.name });
    }
    this.engine.updateMatchup({ deficitSec: delaySec });
    this.engine.updateConfig({
      chaserPen: `PEN ${clean(chaserPenLabel)}`,
      targetPen: `PEN ${clean(targetPenLabel)}`,
      startDelayMin: Number((delaySec / 60).toFixed(1)),
      gapSec: delaySec,
      initialGapSec: Math.max(60, delaySec),
      courseKm: Number(distanceKm.toFixed(2)),
      courseTotalKm: Number(distanceKm.toFixed(2)),
      penStartTime,
      autoStartEnabled: Boolean(targetStartIso || chaserStartIso),
      targetStartIso,
      chaserStartIso,
    });

    if (this.profile) {
      this.engine.setStatus({
        zwiftUser: {
          id: this.profile.id,
          name: `${this.profile.firstName} ${this.profile.lastName}`.trim(),
          activeEventId: found.id,
          activeEventName: found.name,
        },
      });
    }

    this.onBroadcast();
    return found;
  }

  public getWatchState() {
    return {
      watchMode: this.watchMode,
      activeRiderId: this.activeWatchedId ?? this.profile?.id ?? null,
      activeRiderName:
        this.activeWatchedName ??
        (this.profile ? `${this.profile.firstName} ${this.profile.lastName}`.trim() : null),
    };
  }

  public async setWatchTarget(target: 'auto' | 'self' | number) {
    this.watchMode = target;
    await this.pollOnce();
    return this.getWatchState();
  }

  private async getCachedProfile(riderId: number) {
    const existing = this.profileCache.get(riderId);
    if (existing) return existing;
    try {
      const p = await this.lookupProfile(riderId);
      const fullName = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || `Rider #${riderId}`;
      const record = {
        id: p.id,
        firstName: p.firstName ?? '',
        lastName: p.lastName ?? '',
        fullName,
        weightKg: p.weightInGrams ? Number((p.weightInGrams / 1000).toFixed(1)) : null,
        ftp: null as number | null,
      };
      this.profileCache.set(riderId, record);
      return record;
    } catch {
      return {
        id: riderId,
        firstName: `Rider`,
        lastName: `#${riderId}`,
        fullName: `Rider #${riderId}`,
        weightKg: null,
        ftp: null,
      };
    }
  }

  /**
   * Allows pushing live telemetry directly from a local Zwift UDP/protobuf packet
   * sniffer or Companion relay into the Sauce-compatible engine.
   */
  public ingestTelemetryFrame(frame: {
    athlete?: {
      id?: number;
      firstName?: string;
      lastName?: string;
      fullName?: string;
      weightKg?: number | null;
    };
    chaser?: Partial<SauceAthlete['state']> & { pen?: string };
    groups?: SauceGroup[];
    gapSec?: number;
    closingSecPerKm?: number;
    courseRemainingKm?: number;
    courseTotalKm?: number;
  }) {
    const current = this.engine.getTelemetry();
    const nextWatching: SauceAthlete = {
      ...current.watching,
      ...(frame.athlete?.id !== undefined ? { id: frame.athlete.id } : {}),
      ...(frame.athlete?.firstName !== undefined ? { firstName: frame.athlete.firstName } : {}),
      ...(frame.athlete?.lastName !== undefined ? { lastName: frame.athlete.lastName } : {}),
      ...(frame.athlete?.fullName !== undefined ? { fullName: frame.athlete.fullName } : {}),
      ...(frame.athlete?.weightKg !== undefined ? { weightKg: frame.athlete.weightKg } : {}),
      pen: frame.chaser?.pen ?? current.watching.pen,
      state: {
        ...current.watching.state,
        ...frame.chaser,
      },
    };
    this.engine.setWatching(nextWatching);

    if (frame.groups && frame.groups.length > 0) {
      this.engine.setGroups(frame.groups);
    }

    const patch: Record<string, number> = {};
    if (frame.chaser?.speed !== undefined) patch.speedKmh = frame.chaser.speed;
    if (frame.chaser?.power !== undefined) patch.powerW = frame.chaser.power;
    if (frame.chaser?.elapsedSec !== undefined && !current.config.autoStartEnabled) {
      patch.elapsedSec = frame.chaser.elapsedSec;
    }
    if (frame.athlete?.weightKg !== undefined && frame.athlete.weightKg !== null) {
      patch.riderWeightKg = frame.athlete.weightKg;
    }
    if (frame.gapSec !== undefined) patch.gapSec = frame.gapSec;
    if (frame.closingSecPerKm !== undefined) patch.closingSecPerKm = frame.closingSecPerKm;
    if (frame.courseTotalKm !== undefined) patch.courseTotalKm = frame.courseTotalKm;
    if (frame.courseRemainingKm !== undefined) patch.courseKm = frame.courseRemainingKm;

    if (Object.keys(patch).length > 0) {
      this.engine.updateConfig(patch);
    }
    this.engine.setStatus({ lastUpdateTs: Date.now() });
    this.onBroadcast();
  }

  private pollCount = 0;

  private startPolling() {
    this.stopPolling();
    void this.pollOnce();
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, 1500);
  }

  private stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async fetchRelayPlayerState(worldId: number, playerId: number) {
    const token = await this.getValidToken(Boolean(this.monitorTokens));
    const res = await fetch(`${ZWIFT_HOST}/relay/worlds/${worldId}/players/${playerId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: '*/*',
        'User-Agent': 'Zwift/115 CFNetwork/758.0.2 Darwin/15.0.0',
      },
    });
    if (!res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0) return null;
    return decodePlayerState(new Uint8Array(arrayBuf));
  }

  private async pollWorldFriendsAndRoster(worldId: number, selfId: number, selfDistKm: number) {
    try {
      const token = await this.getValidToken(false);
      const res = await fetch(`${ZWIFT_HOST}/relay/worlds/${worldId}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'User-Agent': 'Zwift/115 CFNetwork/758.0.2 Darwin/15.0.0',
        },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          name?: string;
          friendsInWorld?: Array<{
            playerId: number;
            firstName?: string;
            lastName?: string;
            mapId?: number;
            totalDistanceInMeters?: number;
            rideDurationInSeconds?: number;
            ftp?: number;
          }>;
        };
        if (data.name) {
          this.engine.setRouteMeta({ worldName: data.name.replace(/^Public\s+/i, '') });
        }

        const tel = this.engine.getTelemetry();
        const sameWorldFriends = (data.friendsInWorld ?? [])
          .filter((f) => !f.mapId || f.mapId === worldId)
          .slice(0, 12);

        if (sameWorldFriends.length > 0) {
          const nearby: SauceNearbyRider[] = sameWorldFriends.map((f, idx) => ({
            athleteId: f.playerId,
            fullName: `${f.firstName ?? ''} ${f.lastName ?? ''}`.trim() || `Rider #${f.playerId}`,
            pen: '—',
            gapSec: (idx - Math.floor(sameWorldFriends.length / 2)) * 3,
            speedKmh: 0,
            powerW: 0,
            wkg: null,
            heartrate: null,
            distanceKm: Number(((f.totalDistanceInMeters ?? 0) / 1000).toFixed(2)),
            isWatching: f.playerId === selfId,
          }));

          if (!nearby.some((n) => n.isWatching)) {
            nearby.unshift({
              athleteId: selfId,
              fullName: tel.watching.fullName,
              pen: tel.config.chaserPen.replace(/^PEN\s+/i, ''),
              gapSec: 0,
              speedKmh: tel.watching.state.speed,
              powerW: tel.watching.state.power,
              wkg:
                tel.config.riderWeightKg && tel.config.riderWeightKg > 0
                  ? Number((tel.watching.state.power / tel.config.riderWeightKg).toFixed(1))
                  : null,
              heartrate: tel.watching.state.heartrate || null,
              distanceKm: selfDistKm,
              isWatching: true,
            });
          }
          this.engine.setNearby(nearby);
        }
      }
    } catch {
      // ignore non-critical world friend refresh errors
    }

    // Poll live PlayerState for up to 6 roster riders
    const roster = this.engine.getRoster().slice(0, 6);
    await Promise.all(
      roster.map(async (rider) => {
        const st = await this.fetchRelayPlayerState(worldId, rider.id).catch(() => null);
        if (!st || (st.id === undefined && st.distance === undefined && st.timeSec === undefined)) {
          return;
        }
        const powerW = st.power ?? 0;
        const speedKmh = st.speedKmh ?? 0;
        const weight = rider.weightKg || 75;
        this.engine.updateRosterRider(rider.id, {
          status: 'Riding',
          powerW,
          speedKmh,
          wkg: Number((powerW / weight).toFixed(2)),
          distanceM: st.distance ?? rider.distanceM,
        });
      })
    );
  }

  private async pollOnce() {
    if (!this.mainTokens || !this.profile) return;
    try {
      const me = await this.zwiftFetch<{
        id: number;
        worldId?: number;
        riding?: boolean;
        currentActivityId?: number;
        totalDistance?: number;
        eventSubgroupId?: number;
      }>(`/profiles/${this.profile.id}`, Boolean(this.monitorTokens));

      const now = Date.now();
      let gotLiveRelay = false;

      const worldId = me.worldId || 1;
      const selfPlayer =
        me.riding && me.worldId
          ? await this.fetchRelayPlayerState(me.worldId, me.id).catch(() => null)
          : null;

      let targetRiderId = me.id;
      if (typeof this.watchMode === 'number') {
        targetRiderId = this.watchMode;
      } else if (
        this.watchMode === 'auto' &&
        selfPlayer?.watchingRiderId &&
        selfPlayer.watchingRiderId > 0 &&
        selfPlayer.watchingRiderId !== me.id
      ) {
        targetRiderId = selfPlayer.watchingRiderId;
      }

      const isWatchingOther = targetRiderId !== me.id;
      let activePlayer = selfPlayer;
      let activeWorldId = worldId;
      let athleteMeta = {
        id: me.id,
        firstName: this.profile.firstName,
        lastName: this.profile.lastName,
        fullName: `${this.profile.firstName} ${this.profile.lastName}`.trim(),
        weightKg: this.profile.weightInGrams
          ? Number((this.profile.weightInGrams / 1000).toFixed(1))
          : null,
      };

      if (isWatchingOther) {
        const watchedProf = await this.getCachedProfile(targetRiderId);
        // Check watched rider's profile world if main rider isn't riding
        const profDetails = !me.riding
          ? await this.lookupProfile(targetRiderId).catch(() => null)
          : null;
        if (profDetails?.worldId) {
          activeWorldId = profDetails.worldId;
        }
        const watchedPlayer = await this.fetchRelayPlayerState(activeWorldId, targetRiderId).catch(
          () => null
        );
        if (
          watchedPlayer &&
          (watchedPlayer.id !== undefined ||
            watchedPlayer.distance !== undefined ||
            watchedPlayer.timeSec !== undefined ||
            watchedPlayer.power !== undefined ||
            watchedPlayer.speedKmh !== undefined)
        ) {
          activePlayer = watchedPlayer;
          athleteMeta = {
            id: watchedProf.id,
            firstName: watchedProf.firstName,
            lastName: watchedProf.lastName,
            fullName: watchedProf.fullName,
            weightKg: watchedProf.weightKg,
          };
        }
      }

      this.activeWatchedId = athleteMeta.id;
      this.activeWatchedName = athleteMeta.fullName;

      if (
        activePlayer &&
        (activePlayer.id !== undefined ||
          activePlayer.distance !== undefined ||
          activePlayer.timeSec !== undefined ||
          activePlayer.power !== undefined ||
          activePlayer.speedKmh !== undefined)
      ) {
        gotLiveRelay = true;
        const loopMeta = this.engine.getRouteLoopMeta();
        const rawRiddenKm =
          activePlayer.distance !== undefined ? Number((activePlayer.distance / 1000).toFixed(2)) : 0;

        let totalKm = this.engine.getConfig().courseTotalKm;
        let effectiveRiddenKm = rawRiddenKm;
        let nextTotalKm: number | undefined;

        if (loopMeta.lap && loopMeta.lapKm > 0 && !this.engine.getStatus().zwiftUser?.activeEventId) {
          if (rawRiddenKm > loopMeta.firstLapKm) {
            const wrapped = (rawRiddenKm - loopMeta.leadInKm) % loopMeta.lapKm;
            effectiveRiddenKm = Number(wrapped.toFixed(2));
            totalKm = loopMeta.lapKm;
            nextTotalKm = loopMeta.lapKm;
          } else {
            totalKm = loopMeta.firstLapKm;
            nextTotalKm = loopMeta.firstLapKm;
          }
        }

        const remainingKm =
          totalKm > 0 ? Number(Math.max(0, totalKm - effectiveRiddenKm).toFixed(2)) : 0;

        const powerW = activePlayer.power ?? 0;
        const speedKmh = activePlayer.speedKmh ?? 0;
        const heartrate = activePlayer.heartrate ?? 0;
        const cadence = activePlayer.cadenceRpm ?? 0;

        if (activePlayer.climbing !== undefined || WORLD_NAMES[activeWorldId]) {
          this.engine.setRouteMeta({
            ...(activePlayer.climbing !== undefined ? { climbingM: activePlayer.climbing } : {}),
            ...(WORLD_NAMES[activeWorldId] ? { worldName: WORLD_NAMES[activeWorldId] } : {}),
          });
        }
        if (activePlayer.altitudeM !== undefined) {
          this.engine.recordLiveElevation(rawRiddenKm, activePlayer.altitudeM, athleteMeta.id);
        }

        this.ingestTelemetryFrame({
          athlete: athleteMeta,
          chaser: {
            speed: speedKmh,
            power: powerW,
            heartrate,
            cadence,
            distanceKm: rawRiddenKm,
            elapsedSec: activePlayer.timeSec ?? 0,
            eventSubgroupId: activePlayer.groupId ?? me.eventSubgroupId,
          },
          ...(nextTotalKm !== undefined ? { courseTotalKm: nextTotalKm } : {}),
          courseRemainingKm: remainingKm,
        });

        const worldLabel = WORLD_NAMES[activeWorldId] || `World ${activeWorldId}`;
        this.engine.setStatus({
          lastUpdateTs: now,
          message: isWatchingOther
            ? `Watching ${athleteMeta.fullName} · ${powerW}W · ${speedKmh} km/h`
            : `Zwift Live · ${worldLabel} (${powerW}W · ${speedKmh} km/h)`,
        });

        if (this.pollCount % 3 === 0) {
          void this.pollWorldFriendsAndRoster(activeWorldId, athleteMeta.id, rawRiddenKm);
        }
        this.pollCount++;
      }

      if (!gotLiveRelay && me.totalDistance !== undefined && this.lastRiderSample) {
        const dtSec = (now - this.lastRiderSample.ts) / 1000;
        const ddM = me.totalDistance - this.lastRiderSample.distance;
        if (dtSec > 0 && ddM > 0) {
          const estSpeedKmh = Number(((ddM / dtSec) * 3.6).toFixed(1));
          this.engine.updateConfig({ speedKmh: estSpeedKmh });
        }
      }

      if (me.totalDistance !== undefined) {
        this.lastRiderSample = { distance: me.totalDistance, ts: now };
      }

      if (!gotLiveRelay) {
        this.engine.setStatus({
          lastUpdateTs: now,
          message: me.riding
            ? `Zwift Live · World ${me.worldId ?? 1} (syncing telemetry)`
            : `Zwift Connected (${this.profile.firstName}) — start riding in Zwift to stream live data`,
        });
      }
      this.onBroadcast();
    } catch (err) {
      this.engine.setStatus({
        message: `Zwift sync warning: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
    }
  }
}
