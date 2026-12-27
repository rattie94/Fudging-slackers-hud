(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TttTacticalEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_CONFIG = {
    teamName: 'TTT Squad',
    targetTeamSize: 4,
    rosterMode: 'auto', // 'auto' | 'roster' | 'tag'
    clubTag: '',
    rosterEntries: [], // [{ id: number|null, name: string }]
    targetWkg: 4.0,
    pullTargetSec: 45,
    scoringWheel: 4,
    gradeScale: true,
    alertsEnabled: true,
    alertCooldownSec: 15,
    dropGapSec: 3.5,
    riskGapSec: 1.5,
    excessWkgDelta: 0.4,
    customOrder: [],
    sitInKeys: [],
    riderPullSec: {},
    selectedPen: null,
  };

  function finiteOrNull(v) {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  function clamp(num, min, max) {
    return Math.max(min, Math.min(max, num));
  }

  function wheelLabel(pos, full) {
    const m100 = pos % 100;
    const suf =
      m100 >= 11 && m100 <= 13
        ? 'TH'
        : pos % 10 === 1
          ? 'ST'
          : pos % 10 === 2
            ? 'ND'
            : pos % 10 === 3
              ? 'RD'
              : 'TH';
    return full ? pos + suf + ' WHEEL' : pos + suf;
  }

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const teamName =
      typeof src.teamName === 'string' && src.teamName.trim()
        ? src.teamName.trim().slice(0, 48)
        : DEFAULT_CONFIG.teamName;
    const targetTeamSize = Number.isFinite(Number(src.targetTeamSize))
      ? clamp(Math.round(Number(src.targetTeamSize)), 1, 12)
      : DEFAULT_CONFIG.targetTeamSize;
    const rosterMode =
      src.rosterMode === 'auto' || src.rosterMode === 'roster' || src.rosterMode === 'tag'
        ? src.rosterMode
        : DEFAULT_CONFIG.rosterMode;
    const clubTag = typeof src.clubTag === 'string' ? src.clubTag.trim().slice(0, 24) : '';
    const rosterEntries = Array.isArray(src.rosterEntries)
      ? src.rosterEntries
          .map((e) => {
            if (typeof e === 'string') {
              const trimmed = e.trim();
              if (!trimmed) return null;
              const num = Number(trimmed);
              return Number.isInteger(num) && num > 0
                ? { id: num, name: 'Rider #' + num }
                : { id: null, name: trimmed };
            }
            if (e && typeof e === 'object') {
              const id = Number.isInteger(Number(e.id)) && Number(e.id) > 0 ? Number(e.id) : null;
              const name = typeof e.name === 'string' ? e.name.trim() : '';
              if (!id && !name) return null;
              return { id, name: name || 'Rider #' + id };
            }
            return null;
          })
          .filter(Boolean)
          .slice(0, 20)
      : [];
    const targetWkg = Number.isFinite(Number(src.targetWkg))
      ? Number(clamp(Number(src.targetWkg), 1.0, 8.0).toFixed(2))
      : DEFAULT_CONFIG.targetWkg;
    const pullTargetSec = Number.isFinite(Number(src.pullTargetSec))
      ? clamp(Math.round(Number(src.pullTargetSec)), 10, 300)
      : DEFAULT_CONFIG.pullTargetSec;
    const scoringWheel = Number.isFinite(Number(src.scoringWheel))
      ? clamp(Math.round(Number(src.scoringWheel)), 1, targetTeamSize)
      : Math.min(4, targetTeamSize);
    const gradeScale = typeof src.gradeScale === 'boolean' ? src.gradeScale : DEFAULT_CONFIG.gradeScale;
    const alertsEnabled = typeof src.alertsEnabled === 'boolean' ? src.alertsEnabled : DEFAULT_CONFIG.alertsEnabled;
    const alertCooldownSec = Number.isFinite(Number(src.alertCooldownSec))
      ? clamp(Math.round(Number(src.alertCooldownSec)), 5, 120)
      : DEFAULT_CONFIG.alertCooldownSec;
    const dropGapSec = Number.isFinite(Number(src.dropGapSec))
      ? Number(clamp(Number(src.dropGapSec), 1.5, 20).toFixed(1))
      : DEFAULT_CONFIG.dropGapSec;
    const riskGapSec = Number.isFinite(Number(src.riskGapSec))
      ? Number(clamp(Number(src.riskGapSec), 0.5, dropGapSec).toFixed(1))
      : DEFAULT_CONFIG.riskGapSec;
    const excessWkgDelta = Number.isFinite(Number(src.excessWkgDelta))
      ? Number(clamp(Number(src.excessWkgDelta), 0.1, 2.0).toFixed(2))
      : DEFAULT_CONFIG.excessWkgDelta;
    const cleanStrings = (arr) =>
      Array.isArray(arr)
        ? arr.filter((x) => typeof x === 'string' && x.trim().length > 0).slice(0, 32)
        : [];
    const riderPullSec = {};
    if (src.riderPullSec && typeof src.riderPullSec === 'object') {
      for (const [k, v] of Object.entries(src.riderPullSec)) {
        if (typeof k === 'string' && k.trim() && Number.isFinite(Number(v))) {
          riderPullSec[k] = clamp(Math.round(Number(v)), 10, 300);
        }
      }
    }

    const selectedPen =
      typeof src.selectedPen === 'string' && src.selectedPen.trim()
        ? src.selectedPen.replace(/^PEN\s+/i, '').trim().toUpperCase().slice(0, 8)
        : null;

    return {
      teamName,
      targetTeamSize,
      rosterMode,
      clubTag,
      rosterEntries,
      targetWkg,
      pullTargetSec,
      scoringWheel,
      gradeScale,
      alertsEnabled,
      alertCooldownSec,
      dropGapSec,
      riskGapSec,
      excessWkgDelta,
      customOrder: cleanStrings(src.customOrder),
      sitInKeys: cleanStrings(src.sitInKeys),
      riderPullSec,
      selectedPen,
    };
  }

  function createRuntimeTracker() {
    return {
      gapHistory: new Map(), // key -> [{ ts, gapSec }]
      frontKey: null,
      pullStartedAt: null,
      rotationCount: 0,
      lastPull: null, // { name, sec }
      lastAlertAt: new Map(), // alertKey -> ts
    };
  }

  function computeGapTrend(history, nowTs, currentGapSec) {
    if (currentGapSec === null) return 'UNKNOWN';
    if (!Array.isArray(history) || history.length < 2) return 'STABLE';
    const windowSamples = history.filter((s) => nowTs - s.ts <= 15000);
    if (windowSamples.length < 2) return 'STABLE';
    const oldest = windowSamples[0].gapSec;
    const delta = currentGapSec - oldest;
    if (delta >= 0.35) return 'OPENING';
    if (delta <= -0.35) return 'CLOSING';
    return 'STABLE';
  }

  function normalizeRiderKey(id, name) {
    if (typeof id === 'number' && Number.isInteger(id) && id > 0) return 'id:' + id;
    return 'name:' + String(name || 'unknown').trim().toLowerCase();
  }

  function evaluateDashboard(telemetry, rawConfig, tracker, nowMs) {
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const cfg = sanitizeConfig(rawConfig);
    const stateTracker = tracker || createRuntimeTracker();
    const tel = telemetry && typeof telemetry === 'object' ? telemetry : {};
    const telTs = finiteOrNull(tel.timestamp);
    const staleTelemetry = telTs !== null ? now - telTs > 15000 : false;

    const watching = tel.watching && typeof tel.watching === 'object' ? tel.watching : null;
    const watchingId = watching && Number.isInteger(watching.id) ? watching.id : 0;
    const watchingName =
      watching && typeof watching.fullName === 'string' && watching.fullName.trim()
        ? watching.fullName.trim()
        : watchingId > 0
          ? 'Rider #' + watchingId
          : 'Unknown Rider';
    const wState = watching && watching.state && typeof watching.state === 'object' ? watching.state : {};
    const watchingPower = finiteOrNull(wState.power);
    const watchingWeight = finiteOrNull(watching && watching.weightKg);
    const watchingWkg =
      watchingPower !== null && watchingWeight !== null && watchingWeight > 0
        ? Number((watchingPower / watchingWeight).toFixed(2))
        : null;
    const watchingSpeed = finiteOrNull(wState.speed);
    const watchingDraft = finiteOrNull(wState.draft);
    const watchingGrade = finiteOrNull(wState.grade) ?? 0;

    // Collect candidates from nearby + watching without fabricating missing values
    const candidates = new Map();
    const upsert = (entry) => {
      const existing = candidates.get(entry.key);
      if (!existing) {
        candidates.set(entry.key, entry);
        return;
      }
      candidates.set(entry.key, {
        ...existing,
        id: existing.id || entry.id,
        name: existing.name.startsWith('Unknown') ? entry.name : existing.name,
        powerW: existing.powerW ?? entry.powerW,
        wkg: existing.wkg ?? entry.wkg,
        speedKmh: existing.speedKmh ?? entry.speedKmh,
        gapSec: existing.gapSec ?? entry.gapSec,
        isWatching: existing.isWatching || entry.isWatching,
        membership:
          existing.membership === 'confirmed' || entry.membership === 'confirmed'
            ? 'confirmed'
            : existing.membership,
      });
    };

    const nearby = Array.isArray(tel.nearby) ? tel.nearby : [];
    for (const n of nearby) {
      if (!n || typeof n !== 'object') continue;
      const id = Number.isInteger(n.athleteId) ? n.athleteId : 0;
      const name =
        typeof n.fullName === 'string' && n.fullName.trim()
          ? n.fullName.trim()
          : id > 0
            ? 'Unknown Rider #' + id
            : 'Unknown Rider';
      const key = normalizeRiderKey(id, name);
      const isWatching = Boolean(n.isWatching) || (watchingId > 0 && id === watchingId);
      upsert({
        key,
        id,
        name,
        powerW: finiteOrNull(n.powerW),
        wkg: finiteOrNull(n.wkg),
        speedKmh: finiteOrNull(n.speedKmh),
        gapSec: finiteOrNull(n.gapSec),
        isWatching,
        membership: 'inferred',
      });
    }

    if (watching) {
      const wKey = normalizeRiderKey(watchingId, watchingName);
      upsert({
        key: wKey,
        id: watchingId,
        name: watchingName,
        powerW: watchingPower,
        wkg: watchingWkg,
        speedKmh: watchingSpeed,
        gapSec: 0,
        isWatching: true,
        membership: 'confirmed',
      });
    }

    // Match according to universal team mode
    const rosterIds = new Set(cfg.rosterEntries.map((r) => r.id).filter((x) => x !== null));
    const rosterNames = new Set(cfg.rosterEntries.map((r) => r.name.toLowerCase()));
    const tagLower = cfg.clubTag.toLowerCase();

    const matched = [];
    for (const c of candidates.values()) {
      if (c.isWatching) {
        matched.push({ ...c, membership: 'confirmed' });
        continue;
      }
      if (cfg.rosterMode === 'roster') {
        const idMatch = c.id > 0 && rosterIds.has(c.id);
        const nameMatch = rosterNames.has(c.name.toLowerCase());
        if (idMatch || nameMatch) {
          matched.push({ ...c, membership: 'confirmed' });
        }
      } else if (cfg.rosterMode === 'tag') {
        if (!tagLower || c.name.toLowerCase().includes(tagLower)) {
          matched.push({ ...c, membership: tagLower ? 'confirmed' : 'inferred' });
        }
      } else {
        // auto-pack mode: only riders within 12s gap window, explicitly marked inferred
        if (c.gapSec !== null && Math.abs(c.gapSec) <= 12) {
          matched.push({ ...c, membership: 'inferred' });
        }
      }
    }

    // Compute relative gaps from pack front (most negative/ahead gapSec is front)
    const validGaps = matched.map((m) => m.gapSec).filter((g) => g !== null);
    const minGap = validGaps.length > 0 ? Math.min(...validGaps) : 0;

    const orderRank = new Map(cfg.customOrder.map((k, i) => [k, i]));
    const sorted = [...matched]
      .sort((a, b) => {
        const ra = orderRank.get(a.key);
        const rb = orderRank.get(b.key);
        if (ra !== undefined || rb !== undefined) {
          return (ra ?? 999) - (rb ?? 999);
        }
        const ga = a.gapSec !== null ? a.gapSec - minGap : 999;
        const gb = b.gapSec !== null ? b.gapSec - minGap : 999;
        if (ga !== gb) return ga - gb;
        return a.name.localeCompare(b.name);
      })
      .slice(0, Math.max(cfg.targetTeamSize, 8));

    const sitSet = new Set(cfg.sitInKeys);
    const frontCandidate = sorted.find((r) => !sitSet.has(r.key)) || sorted[0] || null;
    const frontKey = frontCandidate ? frontCandidate.key : null;

    if (frontKey && stateTracker.frontKey !== frontKey) {
      if (stateTracker.frontKey && stateTracker.pullStartedAt !== null) {
        const prevRider = sorted.find((r) => r.key === stateTracker.frontKey);
        const elapsed = Math.max(1, Math.round((now - stateTracker.pullStartedAt) / 1000));
        stateTracker.lastPull = {
          name: prevRider ? prevRider.name : stateTracker.frontKey,
          sec: elapsed,
        };
        stateTracker.rotationCount += 1;
      }
      stateTracker.frontKey = frontKey;
      stateTracker.pullStartedAt = now;
    } else if (!frontKey) {
      stateTracker.frontKey = null;
      stateTracker.pullStartedAt = null;
    }

    const scoringIndex = sorted.length > 1 ? Math.min(sorted.length - 1, cfg.scoringWheel - 1) : 0;

    const leaderboard = sorted.map((r, idx) => {
      const relGapSec = r.gapSec !== null ? Number(Math.max(0, r.gapSec - minGap).toFixed(1)) : null;
      // Estimate distance gap only if speedKmh is available (explicitly marked estimated)
      const estGapM =
        relGapSec !== null && r.speedKmh !== null && r.speedKmh > 0
          ? Math.round((relGapSec * r.speedKmh) / 3.6)
          : null;

      // Update gap history
      const hist = stateTracker.gapHistory.get(r.key) || [];
      if (relGapSec !== null) {
        hist.push({ ts: now, gapSec: relGapSec });
        while (hist.length > 30 || (hist.length > 0 && now - hist[0].ts > 20000)) {
          hist.shift();
        }
        stateTracker.gapHistory.set(r.key, hist);
      }
      const gapTrend = computeGapTrend(hist, now, relGapSec);

      const isSittingIn = sitSet.has(r.key);
      const isFront = frontKey === r.key;
      const isAhead = r.gapSec !== null && r.gapSec < -0.5;
      const isDropped = relGapSec !== null && relGapSec >= cfg.dropGapSec;
      const isAtRisk = !isDropped && relGapSec !== null && relGapSec >= cfg.riskGapSec;

      let status = 'together';
      if (staleTelemetry || (r.powerW === null && r.wkg === null && relGapSec === null)) {
        status = 'unknown';
      } else if (isFront && !isSittingIn) {
        status = 'pulling';
      } else if (isDropped) {
        status = 'dropped';
      } else if (isAtRisk) {
        status = 'at_risk';
      } else if (isSittingIn) {
        status = 'recovering';
      } else if (isAhead) {
        status = 'ahead';
      }

      return {
        key: r.key,
        id: r.id,
        name: r.name,
        position: idx + 1,
        powerW: r.powerW,
        wkg: r.wkg,
        speedKmh: r.speedKmh,
        gapSec: relGapSec,
        estGapM,
        gapTrend,
        status,
        membership: r.membership,
        isWatching: r.isWatching,
        isSittingIn,
        isScoringWheel: sorted.length > 1 && idx === scoringIndex,
        pullTargetSec: cfg.riderPullSec[r.key] ?? cfg.pullTargetSec,
      };
    });

    const validSpeeds = leaderboard.map((r) => r.speedKmh).filter((v) => v !== null && v > 0);
    const validPowers = leaderboard.map((r) => r.powerW).filter((v) => v !== null && v > 0);
    const validWkgs = leaderboard.map((r) => r.wkg).filter((v) => v !== null && v > 0);

    const teamSpeedKmh =
      validSpeeds.length > 0
        ? Number((validSpeeds.reduce((a, b) => a + b, 0) / validSpeeds.length).toFixed(1))
        : null;
    const teamAvgPowerW =
      validPowers.length > 0
        ? Math.round(validPowers.reduce((a, b) => a + b, 0) / validPowers.length)
        : null;
    const teamAvgWkg =
      validWkgs.length > 0
        ? Number((validWkgs.reduce((a, b) => a + b, 0) / validWkgs.length).toFixed(2))
        : null;

    const togetherCount = leaderboard.filter((r) => r.status !== 'dropped' && r.status !== 'unknown').length;
    const droppedCount = leaderboard.filter((r) => r.status === 'dropped').length;
    const atRiskCount = leaderboard.filter((r) => r.status === 'at_risk').length;
    const confirmedCount = leaderboard.filter((r) => r.membership === 'confirmed').length;

    let overallStatus = 'COHESIVE';
    if (leaderboard.length === 0 || staleTelemetry) overallStatus = 'WAITING';
    else if (leaderboard.length === 1) overallStatus = 'SOLO';
    else if (droppedCount > 0) overallStatus = 'SPLITTING';
    else if (atRiskCount > 0) overallStatus = 'AT_RISK';

    const frontRow = leaderboard.find((r) => r.status === 'pulling') || leaderboard[0] || null;
    const nextRow =
      leaderboard.find((r) => r.key !== (frontRow && frontRow.key) && !r.isSittingIn && r.status !== 'dropped') ||
      leaderboard[1] ||
      null;
    const pullTargetSec = frontRow ? frontRow.pullTargetSec : cfg.pullTargetSec;
    const pullElapsedSec =
      stateTracker.pullStartedAt !== null ? Math.max(0, Math.round((now - stateTracker.pullStartedAt) / 1000)) : 0;
    const pullRemainingSec = Math.max(0, pullTargetSec - pullElapsedSec);
    const pullProgressPct = clamp(Math.round((pullElapsedSec / Math.max(1, pullTargetSec)) * 100), 0, 100);

    const ridersWithGap = leaderboard.filter((r) => r.gapSec !== null);
    const cohesionPct =
      leaderboard.length <= 1
        ? null
        : ridersWithGap.length > 0
          ? Math.round(
              (ridersWithGap.filter((r) => r.gapSec < cfg.riskGapSec).length / ridersWithGap.length) * 100,
            )
          : null;
    const powerSpreadWkg =
      validWkgs.length >= 2
        ? Number((Math.max(...validWkgs) - Math.min(...validWkgs)).toFixed(2))
        : null;
    const scoringRow = leaderboard.length > 1 ? leaderboard[scoringIndex] || null : null;

    // Tactical recommendation + confidence
    const effectiveTargetWkg = cfg.gradeScale
      ? Number((cfg.targetWkg + clamp(watchingGrade * 0.12, -0.4, 1.2)).toFixed(2))
      : cfg.targetWkg;
    const frontWkg = frontRow ? frontRow.wkg : watchingWkg;
    const isHot = frontWkg !== null && frontWkg - effectiveTargetWkg > cfg.excessWkgDelta;
    const isRotateDue = leaderboard.length >= 2 && pullElapsedSec >= pullTargetSec;
    const isPreRotate = leaderboard.length >= 2 && pullRemainingSec > 0 && pullRemainingSec <= 5;

    let code = 'HOLD_PACE';
    let headline = 'HOLD STEADY PACE';
    let reason = 'Team within target envelope (' + effectiveTargetWkg.toFixed(1) + ' W/kg).';
    let action = 'Maintain smooth rotation and steady draft.';
    let confidence =
      leaderboard.length >= 2 && validWkgs.length >= 2 && !staleTelemetry
        ? 'HIGH'
        : leaderboard.length >= 1 && watchingPower !== null && !staleTelemetry
          ? 'MEDIUM'
          : 'LOW';

    if (staleTelemetry || (leaderboard.length === 0 && watchingPower === null)) {
      code = 'GATHER_DATA';
      headline = staleTelemetry ? 'STALE TELEMETRY' : 'AWAITING TELEMETRY';
      reason = staleTelemetry
        ? 'No fresh telemetry received in the last 15s.'
        : 'Waiting for live rider telemetry from host.';
      action = 'Verify Zwift connection; estimates paused.';
      confidence = 'LOW';
    } else if (droppedCount > 0 || (scoringRow && scoringRow.status === 'dropped')) {
      code = 'REGROUP';
      headline = 'REGROUP — EASE FRONT PACE';
      reason = droppedCount + ' rider(s) dropped (>= ' + cfg.dropGapSec + 's gap).';
      action = 'Front rider ease -0.3 W/kg until scoring wheel reconnects.';
      confidence = ridersWithGap.length > 0 ? 'HIGH' : 'MEDIUM';
    } else if (atRiskCount > 0) {
      code = 'CLOSE_GAP';
      headline = 'CLOSE GAP — STABILIZE LINE';
      reason = atRiskCount + ' rider(s) at risk (>= ' + cfg.riskGapSec + 's gap).';
      action = 'Ease -0.2 W/kg on front; trailing riders close smoothly.';
      confidence = 'HIGH';
    } else if (isHot) {
      code = 'EASE_PACE';
      headline = 'TOO HOT (+' + (frontWkg - effectiveTargetWkg).toFixed(1) + ' W/KG)';
      reason = 'Front effort exceeds grade-adjusted target ' + effectiveTargetWkg.toFixed(1) + ' W/kg.';
      action = 'Ease -' + (frontWkg - effectiveTargetWkg).toFixed(1) + ' W/kg to protect squad energy.';
      confidence = 'HIGH';
    } else if (isRotateDue) {
      code = 'ROTATE_NOW';
      headline = 'ROTATE NOW';
      reason = 'Pull reached ' + pullElapsedSec + 's / ' + pullTargetSec + 's.';
      action = nextRow
        ? (frontRow ? frontRow.name : 'Front') + ' peel off; ' + nextRow.name + ' smooth takeover.'
        : 'Peel off smoothly.';
      confidence = 'HIGH';
    } else if (isPreRotate) {
      code = 'PREPARE_ROTATE';
      headline = 'ROTATE IN ' + pullRemainingSec + 's';
      reason = 'Approaching ' + pullTargetSec + 's pull limit.';
      action = nextRow ? nextRow.name + ' prepare smooth takeover.' : 'Prepare rotation.';
      confidence = 'HIGH';
    } else if (leaderboard.length === 1) {
      code = 'SOLO_PACE';
      headline = 'SOLO / AUTO PACING';
      reason = 'Only watched rider detected in current filter.';
      action = 'Hold ' + effectiveTargetWkg.toFixed(1) + ' W/kg (' + pullTargetSec + 's intervals).';
      confidence = 'LOW';
    }

    // Throttled alerts
    const pendingAlerts = [];
    if (cfg.alertsEnabled && !staleTelemetry) {
      const maybeEmit = (alertKey, title, detail, severity) => {
        const last = stateTracker.lastAlertAt.get(alertKey);
        if (last !== undefined && now - last < cfg.alertCooldownSec * 1000) return;
        stateTracker.lastAlertAt.set(alertKey, now);
        pendingAlerts.push({ title, detail, severity });
      };

      if (droppedCount > 0) {
        const names = leaderboard.filter((r) => r.status === 'dropped').map((r) => r.name).join(', ');
        maybeEmit('dropped', 'TTT Rider Dropping', names + ' dropped from pack', 'danger');
      } else if (atRiskCount > 0 && leaderboard.length >= 2) {
        maybeEmit('separation', 'TTT Team Separation', atRiskCount + ' rider(s) losing draft contact', 'warn');
      }
      if (isRotateDue) {
        maybeEmit('rotate', 'TTT Rotate Now', 'Pull timer reached ' + pullTargetSec + 's', 'info');
      }
      if (isHot) {
        maybeEmit('pace', 'TTT Excessive Pace', 'Front pace +' + (frontWkg - effectiveTargetWkg).toFixed(1) + ' W/kg over target', 'warn');
      }
    }

    return {
      staleTelemetry,
      overview: {
        teamName: cfg.teamName,
        rosterMode: cfg.rosterMode,
        activeRiderCount: leaderboard.length,
        togetherRiderCount: togetherCount,
        confirmedCount,
        targetTeamSize: cfg.targetTeamSize,
        teamSpeedKmh,
        teamAvgPowerW,
        teamAvgWkg,
        overallStatus,
      },
      paceline: {
        frontRiderName: frontRow ? frontRow.name : null,
        nextRiderName: nextRow ? nextRow.name : null,
        nextWheelLabel: wheelLabel(nextRow ? nextRow.position : 2, true),
        pullElapsedSec,
        pullTargetSec,
        pullRemainingSec,
        pullProgressPct,
        cohesionPct,
        powerSpreadWkg,
        scoringWheelLabel: wheelLabel(cfg.scoringWheel, false),
        scoringRow,
        lastPull: stateTracker.lastPull,
        rotationCount: stateTracker.rotationCount,
      },
      tactical: {
        code,
        headline,
        reason,
        action,
        confidence,
        effectiveTargetWkg,
        watchingDraft,
      },
      leaderboard,
      pendingAlerts,
    };
  }

  function formatOsloTime(utcIso) {
    if (typeof utcIso !== 'string' || !utcIso.trim()) return null;
    const ms = Date.parse(utcIso);
    if (Number.isNaN(ms)) return null;
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Oslo',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).formatToParts(new Date(ms));
      const get = (t) => {
        const found = parts.find((p) => p.type === t);
        return found ? found.value : '00';
      };
      const hh = get('hour') === '24' ? '00' : get('hour');
      return hh + ':' + get('minute') + ':' + get('second');
    } catch {
      return null;
    }
  }

  function evaluateEventContext(telemetry, rawConfig) {
    const cfg = sanitizeConfig(rawConfig);
    const tel = telemetry && typeof telemetry === 'object' ? telemetry : null;
    const hasEventField = Boolean(tel && Object.prototype.hasOwnProperty.call(tel, 'event'));

    if (!hasEventField) {
      return {
        permissionGranted: false,
        state: 'permission_unavailable',
        eventName: null,
        inferredFormat: null,
        confidence: null,
        isTtt: false,
        warning: 'Event context unavailable (grant telemetry:event permission in Plugin Manager).',
        subgroups: [],
        activePen: cfg.selectedPen,
        penSelectionMode: cfg.selectedPen ? 'manual' : 'none',
        penStartTimeOslo: null,
        entrantCount: null,
      };
    }

    const ev = tel.event;
    if (!ev || typeof ev !== 'object') {
      return {
        permissionGranted: true,
        state: 'no_event',
        eventName: null,
        inferredFormat: null,
        confidence: null,
        isTtt: false,
        warning: null,
        subgroups: [],
        activePen: cfg.selectedPen,
        penSelectionMode: cfg.selectedPen ? 'manual' : 'none',
        penStartTimeOslo: null,
        entrantCount: null,
      };
    }

    const format = typeof ev.inferredFormat === 'string' ? ev.inferredFormat : 'group_ride';
    const confidence = typeof ev.formatConfidence === 'string' ? ev.formatConfidence : 'LOW';
    const isUncertain = confidence === 'LOW';
    const isTtt = format === 'ttt' && !isUncertain;

    let warning = null;
    if (isUncertain) {
      warning = ev.uncertaintyReason || 'Uncertain event classification (LOW confidence); TTT assumptions disabled.';
    } else if (format !== 'ttt') {
      warning = 'Selected event is ' + format.toUpperCase() + ', not TTT.';
    }

    const subgroups = Array.isArray(ev.subgroups)
      ? ev.subgroups.map((sg) => ({
          subgroupId: sg.subgroupId,
          pen: sg.pen,
          name: sg.name,
          startIso: sg.startIso || null,
          startTimeOslo: formatOsloTime(sg.startIso),
          entrantCount: typeof sg.entrantCount === 'number' ? sg.entrantCount : null,
        }))
      : [];

    // Preserve manual pen selection; do not auto-select pen if data is ambiguous (LOW confidence)
    let activePen = cfg.selectedPen;
    let penSelectionMode = cfg.selectedPen ? 'manual' : 'none';
    if (!activePen && isTtt && typeof ev.selectedPen === 'string' && ev.selectedPen.trim()) {
      activePen = ev.selectedPen.trim().toUpperCase();
      penSelectionMode = 'event';
    }

    const matchedSg = activePen ? subgroups.find((s) => s.pen === activePen) || null : null;
    const penStartTimeOslo = matchedSg
      ? matchedSg.startTimeOslo
      : isTtt && !activePen
        ? formatOsloTime(ev.scheduledStartIso)
        : null;
    const entrantCount = matchedSg ? matchedSg.entrantCount : null;

    return {
      permissionGranted: true,
      state: isTtt ? 'ttt' : isUncertain ? 'uncertain' : 'non_ttt',
      eventId: ev.eventId,
      eventName: ev.name || 'Event #' + ev.eventId,
      inferredFormat: format,
      confidence,
      isTtt,
      warning,
      subgroups,
      activePen,
      penSelectionMode,
      penStartTimeOslo,
      entrantCount,
    };
  }

  return {
    DEFAULT_CONFIG,
    sanitizeConfig,
    createRuntimeTracker,
    evaluateDashboard,
    evaluateEventContext,
    wheelLabel,
  };
});
