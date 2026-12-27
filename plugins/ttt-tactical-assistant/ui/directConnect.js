(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TttDirectConnect = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_ROOM_CODE_LEN = 24;
  const MIN_ROOM_CODE_LEN = 3;
  const MAX_CALLOUT_LEN = 60;
  const CALLOUT_RATE_LIMIT_MS = 1200;
  const CALLOUT_DEDUPE_MS = 5000;
  const PEER_STALE_MS = 16000;
  const MAX_CALLOUT_FEED = 6;
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function sanitizeText(raw, maxLen) {
    if (typeof raw !== 'string') return '';
    return raw
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function sanitizeRoomCode(raw) {
    if (typeof raw !== 'string') return '';
    return raw
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, MAX_ROOM_CODE_LEN);
  }

  function isValidRoomCode(code) {
    const clean = sanitizeRoomCode(code);
    return clean.length >= MIN_ROOM_CODE_LEN && clean.length <= MAX_ROOM_CODE_LEN && /^[A-Z0-9_-]+$/.test(clean);
  }

  function sanitizeRole(role) {
    if (role === 'chaser') return 'chaser';
    return 'target';
  }

  function sanitizeCalloutText(raw) {
    return sanitizeText(raw, MAX_CALLOUT_LEN);
  }

  function hasForbiddenKeys(value) {
    if (!value || typeof value !== 'object') return false;
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) return true;
      if (hasForbiddenKeys(value[key])) return true;
    }
    return false;
  }

  function parseTttSyncCallout(callout) {
    if (typeof callout !== 'string' || !callout.startsWith('TTT_SYNC:')) return null;
    const rawJson = callout.slice(9).trim();
    if (!rawJson || rawJson.length > MAX_CALLOUT_LEN) return null;
    try {
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenKeys(parsed)) {
        return null;
      }
      const pull = Number.isFinite(Number(parsed.pull)) ? Math.round(Number(parsed.pull)) : null;
      const tgt = Number.isFinite(Number(parsed.tgt)) ? Number(Number(parsed.tgt).toFixed(1)) : null;
      const scw = Number.isFinite(Number(parsed.scw)) ? Math.round(Number(parsed.scw)) : null;
      const orderCount = Array.isArray(parsed.order) ? parsed.order.length : null;
      const parts = [];
      if (pull !== null && pull >= 10 && pull <= 300) parts.push('Pull ' + pull + 's');
      if (tgt !== null && tgt >= 1 && tgt <= 8) parts.push(tgt.toFixed(1) + ' W/kg');
      if (scw !== null && scw >= 1 && scw <= 12) parts.push('Score #' + scw);
      if (orderCount !== null && orderCount > 0) parts.push(orderCount + ' riders');
      return {
        isSync: true,
        pull: pull !== null && pull >= 10 && pull <= 300 ? pull : null,
        tgt: tgt !== null && tgt >= 1 && tgt <= 8 ? tgt : null,
        scw: scw !== null && scw >= 1 && scw <= 12 ? scw : null,
        orderCount,
        summaryText: parts.length > 0 ? 'Sync: ' + parts.join(' · ') : 'Sync update received',
      };
    } catch {
      return null;
    }
  }

  function buildTttSyncPayload(config) {
    const src = config && typeof config === 'object' ? config : {};
    const pull = Number.isFinite(Number(src.pullTargetSec)) ? Math.round(Number(src.pullTargetSec)) : 45;
    const tgt = Number.isFinite(Number(src.targetWkg)) ? Number(Number(src.targetWkg).toFixed(1)) : 4.0;
    const scw = Number.isFinite(Number(src.scoringWheel)) ? Math.round(Number(src.scoringWheel)) : 4;
    const payload = 'TTT_SYNC:' + JSON.stringify({ pull, tgt, scw });
    return payload.slice(0, MAX_CALLOUT_LEN);
  }

  function createDirectConnectState() {
    return {
      permissionDenied: false,
      permissionReason: '',
      connected: false,
      connecting: false,
      roomCode: null,
      role: 'target',
      peerCount: 0,
      targetConnected: false,
      chaserConnected: false,
      chaseSyncActive: false,
      latencyMs: null,
      lastError: null,
      ownedByPlugin: false,
      hostOwnedActive: false,
      members: [],
      peerLastSeen: {},
      seenCallouts: {},
      calloutFeed: [],
      lastPublishedAt: 0,
      lastPublishedText: '',
    };
  }

  function normalizeMember(raw, nowMs, prevSeenMap) {
    if (!raw || typeof raw !== 'object') return null;
    const id = sanitizeText(String(raw.id || ''), 64) || sanitizeText(String(raw.name || ''), 40) || 'rider';
    const name = sanitizeText(String(raw.name || ''), 40) || 'Rider';
    const role = raw.role === 'target' || raw.role === 'chaser' || raw.role === 'observer' ? raw.role : 'squad';
    const powerW = Number.isFinite(Number(raw.powerW)) ? Math.max(0, Math.round(Number(raw.powerW))) : null;
    const wkg = Number.isFinite(Number(raw.wkg)) ? Number(Number(raw.wkg).toFixed(2)) : null;
    const wPrimePct = Number.isFinite(Number(raw.wPrimePct)) ? Math.max(0, Math.min(100, Math.round(Number(raw.wPrimePct)))) : null;
    const speedKmh = typeof raw.speedKmh === 'number' && Number.isFinite(raw.speedKmh) ? Number(raw.speedKmh.toFixed(1)) : null;
    const distanceKm = typeof raw.distanceKm === 'number' && Number.isFinite(raw.distanceKm) ? Number(raw.distanceKm.toFixed(2)) : null;
    const gapSec = Number.isFinite(Number(raw.gapSec)) ? Math.round(Number(raw.gapSec)) : null;
    const callout = raw.callout ? sanitizeText(String(raw.callout), MAX_CALLOUT_LEN) : null;
    const syncInfo = callout ? parseTttSyncCallout(callout) : null;

    const lastSeenAt = prevSeenMap && prevSeenMap[id] ? nowMs : nowMs;
    const ageSec = Math.max(0, Math.round((nowMs - lastSeenAt) / 1000));
    const isStale = nowMs - lastSeenAt > PEER_STALE_MS;

    return {
      id,
      name,
      role,
      powerW,
      wkg,
      wPrimePct,
      speedKmh,
      distanceKm,
      gapSec,
      callout,
      syncInfo,
      isStale,
      ageSec,
    };
  }

  function applySquadSnapshot(prevState, rawSnapshot, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const state = prevState || createDirectConnectState();
    if (!rawSnapshot || typeof rawSnapshot !== 'object') {
      return state;
    }

    const connected = Boolean(rawSnapshot.connected);
    const connecting = Boolean(rawSnapshot.connecting);
    const roomCode = rawSnapshot.roomCode ? sanitizeRoomCode(String(rawSnapshot.roomCode)) || null : null;
    const ownedByPlugin = Boolean(rawSnapshot.ownedByPlugin);
    const hostOwnedActive = Boolean((connected || connecting) && !ownedByPlugin && roomCode);
    const lastError = rawSnapshot.lastError ? sanitizeText(String(rawSnapshot.lastError), 120) : null;

    // When disconnected, clear stale peers immediately so disconnected riders do not remain listed as live.
    const nextPeerLastSeen = {};
    const members = [];
    const nextSeenCallouts = { ...state.seenCallouts };
    let nextCalloutFeed = state.calloutFeed.slice();

    if (connected && Array.isArray(rawSnapshot.members)) {
      for (const rawMember of rawSnapshot.members) {
        const m = normalizeMember(rawMember, now, state.peerLastSeen);
        if (!m) continue;
        nextPeerLastSeen[m.id] = now;
        members.push(m);

        if (m.callout) {
          const dedupeKey = m.id + '::' + m.callout;
          const prevSeenTs = nextSeenCallouts[dedupeKey] || 0;
          if (now - prevSeenTs > CALLOUT_DEDUPE_MS) {
            nextSeenCallouts[dedupeKey] = now;
            nextCalloutFeed.unshift({
              id: dedupeKey + '::' + now,
              memberId: m.id,
              memberName: m.name,
              role: m.role,
              text: m.syncInfo ? m.syncInfo.summaryText : m.callout,
              rawCallout: m.callout,
              isSync: Boolean(m.syncInfo),
              receivedAt: now,
            });
          }
        }
      }
      if (nextCalloutFeed.length > MAX_CALLOUT_FEED) {
        nextCalloutFeed = nextCalloutFeed.slice(0, MAX_CALLOUT_FEED);
      }
    } else if (!connected && !connecting) {
      nextCalloutFeed = [];
    }

    // Prune old dedupe entries
    for (const key of Object.keys(nextSeenCallouts)) {
      if (now - nextSeenCallouts[key] > 60000) {
        delete nextSeenCallouts[key];
      }
    }

    return {
      ...state,
      permissionDenied: false,
      permissionReason: '',
      connected,
      connecting,
      roomCode,
      role: rawSnapshot.role === 'target' || rawSnapshot.role === 'chaser' || rawSnapshot.role === 'observer'
        ? rawSnapshot.role
        : state.role,
      peerCount: connected ? Math.max(members.length, Number(rawSnapshot.peerCount) || 0) : 0,
      targetConnected: connected && Boolean(rawSnapshot.targetConnected),
      chaserConnected: connected && Boolean(rawSnapshot.chaserConnected),
      chaseSyncActive: connected && Boolean(rawSnapshot.chaseSyncActive),
      latencyMs: typeof rawSnapshot.latencyMs === 'number' && Number.isFinite(rawSnapshot.latencyMs)
        ? Math.round(rawSnapshot.latencyMs)
        : null,
      lastError,
      ownedByPlugin,
      hostOwnedActive,
      members,
      peerLastSeen: nextPeerLastSeen,
      seenCallouts: nextSeenCallouts,
      calloutFeed: nextCalloutFeed,
    };
  }

  function applySquadError(prevState, errorMessage) {
    const state = prevState || createDirectConnectState();
    const msg = sanitizeText(String(errorMessage || 'Direct Connect request failed'), 140);
    const isPerm = /permission denied|missing "squad:sync"|unauthorized|forbidden/i.test(msg);
    if (isPerm) {
      return {
        ...state,
        permissionDenied: true,
        permissionReason: 'Direct Connect requires the squad:sync permission. Grant it in Settings Hub -> Plugins.',
        connected: false,
        connecting: false,
        ownedByPlugin: false,
        hostOwnedActive: false,
        members: [],
        peerCount: 0,
        lastError: msg,
      };
    }
    return {
      ...state,
      lastError: msg,
    };
  }

  function canPublishCallout(state, text, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const cleanText = sanitizeCalloutText(text);
    if (!cleanText) {
      return { ok: false, reason: 'Enter a callout message first.', cleanText: '' };
    }
    if (!state || !state.connected) {
      return { ok: false, reason: 'Connect to a Direct Connect room first.', cleanText };
    }
    if (now - (state.lastPublishedAt || 0) < CALLOUT_RATE_LIMIT_MS) {
      return { ok: false, reason: 'Rate limited — wait a moment before sending another callout.', cleanText };
    }
    if (state.lastPublishedText === cleanText && now - (state.lastPublishedAt || 0) < CALLOUT_DEDUPE_MS) {
      return { ok: false, reason: 'Duplicate callout suppressed.', cleanText };
    }
    return { ok: true, reason: '', cleanText };
  }

  function markCalloutPublished(state, cleanText, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    return {
      ...(state || createDirectConnectState()),
      lastPublishedAt: now,
      lastPublishedText: cleanText,
    };
  }

  function resetForTeardown(state) {
    return {
      ...createDirectConnectState(),
      role: state && state.role ? sanitizeRole(state.role) : 'target',
    };
  }

  return {
    MAX_ROOM_CODE_LEN,
    MIN_ROOM_CODE_LEN,
    MAX_CALLOUT_LEN,
    CALLOUT_RATE_LIMIT_MS,
    CALLOUT_DEDUPE_MS,
    PEER_STALE_MS,
    sanitizeRoomCode,
    isValidRoomCode,
    sanitizeRole,
    sanitizeCalloutText,
    parseTttSyncCallout,
    buildTttSyncPayload,
    createDirectConnectState,
    applySquadSnapshot,
    applySquadError,
    canPublishCallout,
    markCalloutPublished,
    resetForTeardown,
  };
});
