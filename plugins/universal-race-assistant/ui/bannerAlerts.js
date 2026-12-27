(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.UraBannerAlerts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PRIORITY_RANK = {
    CRITICAL: 3,
    HIGH: 2,
    MEDIUM: 1,
    LOW: 0,
  };

  function createBannerAlertEmitter(opts) {
    const nowFn = (opts && opts.nowFn) || (() => Date.now());
    const minIntervalMs = (opts && opts.minIntervalMs) || 3200;
    const dedupCooldownMs = (opts && opts.dedupCooldownMs) || 25000;
    const lastByKey = new Map();
    let lastEmitAt = -Infinity;

    function buildCandidates(snapshot) {
      if (!snapshot || !snapshot.eventId) return [];
      if (snapshot.health && snapshot.health.isTelemetryStale) return [];

      const candidates = [];
      const brk = snapshot.breakawayIntelligence;
      if (brk && brk.state === 'ATTACK_DETECTED') {
        const attacker = brk.detectedAttackers && brk.detectedAttackers[0];
        candidates.push({
          title: 'ATTACK DETECTED',
          detail: brk.supportingObservations?.[0] || 'Rider accelerating off the front.',
          severity: 'danger',
          priority: 'CRITICAL',
          category: 'riderAttacks',
          riderName: attacker?.displayName || undefined,
          confidence: typeof brk.confidence === 'number' ? brk.confidence : undefined,
          ttlMs: 10000,
          dedupKey: `ura:brk:attack:${(brk.detectedAttackers || []).map((r) => r.athleteId).join(',')}`,
        });
      } else if (brk && brk.state === 'BREAKAWAY_FORMING') {
        candidates.push({
          title: 'BREAKAWAY FORMING',
          detail: `Gap ${brk.gapSec ?? 0}s off the pack.`,
          severity: 'warn',
          priority: 'HIGH',
          category: 'breakawayForming',
          riderName: brk.detectedAttackers?.[0]?.displayName || undefined,
          confidence: typeof brk.confidence === 'number' ? brk.confidence : undefined,
          ttlMs: 9000,
          dedupKey: 'ura:brk:forming',
        });
      } else if (brk && brk.state === 'BREAKAWAY_ESTABLISHED') {
        candidates.push({
          title: 'BREAKAWAY ESTABLISHED',
          detail: `Gap held at ${brk.gapSec ?? 0}s.`,
          severity: 'warn',
          priority: 'HIGH',
          category: 'breakawayEstablished',
          riderName: brk.detectedAttackers?.[0]?.displayName || undefined,
          confidence: typeof brk.confidence === 'number' ? brk.confidence : undefined,
          ttlMs: 9000,
          dedupKey: 'ura:brk:established',
        });
      } else if (brk && brk.state === 'CHASE_FORMING') {
        const catchImminent = typeof brk.gapSec === 'number' && brk.gapSec <= 5;
        candidates.push({
          title: catchImminent ? 'CATCH IMMINENT' : 'CHASE FORMING',
          detail: `Gap ${brk.gapSec ?? 0}s.`,
          severity: catchImminent ? 'danger' : 'warn',
          priority: catchImminent ? 'CRITICAL' : 'HIGH',
          category: 'chaseDeveloping',
          confidence: typeof brk.confidence === 'number' ? brk.confidence : undefined,
          ttlMs: 9000,
          dedupKey: catchImminent ? 'ura:brk:catch-imminent' : 'ura:brk:chase',
        });
      } else if (brk && (brk.state === 'BREAKAWAY_CAUGHT' || brk.state === 'CHASE_CAUGHT')) {
        candidates.push({
          title: 'BREAKAWAY CAUGHT',
          detail: 'Pack has reeled in the move.',
          severity: 'info',
          priority: 'MEDIUM',
          category: 'breakawayCaught',
          confidence: typeof brk.confidence === 'number' ? brk.confidence : undefined,
          ttlMs: 7000,
          dedupKey: 'ura:brk:caught',
        });
      }

      const transitions = snapshot.threatIntelligence?.bandTransitions || [];
      for (const tr of transitions) {
        if ((tr.newBand === 'CRITICAL' || tr.newBand === 'HIGH') && tr.score !== null && tr.score !== undefined) {
          const isCrit = tr.newBand === 'CRITICAL';
          candidates.push({
            title: isCrit ? 'CRITICAL THREAT' : 'HIGH THREAT',
            detail: `Threat score ${tr.score}/100.`,
            severity: isCrit ? 'danger' : 'warn',
            priority: isCrit ? 'CRITICAL' : 'HIGH',
            category: isCrit ? 'criticalThreat' : 'highThreat',
            riderName: tr.displayName || undefined,
            confidence: typeof tr.confidence === 'number' ? tr.confidence : undefined,
            ttlMs: isCrit ? 10000 : 8500,
            dedupKey: `ura:threat:${tr.athleteId}:${tr.newBand}`,
          });
        }
      }

      const fades = snapshot.performanceFading?.assessments || [];
      for (const fd of fades) {
        if (fd.label === 'PERFORMANCE_FADING' || fd.label === 'POSSIBLE_PERFORMANCE_FADING') {
          const isConfirmed = fd.label === 'PERFORMANCE_FADING';
          candidates.push({
            title: isConfirmed ? 'PERFORMANCE FADING' : 'POSSIBLE FADE',
            detail: fd.summary || 'Sustained output drop detected.',
            severity: isConfirmed ? 'warn' : 'info',
            priority: isConfirmed ? 'HIGH' : 'MEDIUM',
            category: 'performanceFading',
            riderName: fd.displayName || undefined,
            confidence: typeof fd.confidence === 'number' ? fd.confidence : undefined,
            ttlMs: 8500,
            dedupKey: `ura:fade:${fd.athleteId}:${fd.label}`,
          });
        }
      }

      const recs = snapshot.tacticalRecommendations?.recommendations || [];
      for (const rec of recs) {
        const isLadder =
          rec.category === 'DEFEND_LADDER_POSITION' || rec.category === 'ATTACK_DIRECT_RIVAL';
        const prio = rec.priority || 'MEDIUM';
        if (prio !== 'CRITICAL' && prio !== 'HIGH' && !isLadder) continue;
        candidates.push({
          title: isLadder ? 'LADDER RIVAL ALERT' : 'TACTICAL CALL',
          detail: rec.title,
          severity: prio === 'CRITICAL' ? 'danger' : 'warn',
          priority: prio,
          category: isLadder ? 'ladderPosition' : 'tacticalRecs',
          confidence: typeof rec.confidence === 'number' ? rec.confidence : undefined,
          ttlMs: 8500,
          dedupKey: `ura:rec:${rec.category}:${rec.title}`,
        });
      }

      return candidates.sort(
        (a, b) => (PRIORITY_RANK[b.priority] ?? 0) - (PRIORITY_RANK[a.priority] ?? 0)
      );
    }

    function pickNextAlert(snapshot, settings) {
      if (settings && settings.intelligence && settings.intelligence.enabled === false) {
        return null;
      }
      const now = nowFn();
      if (now - lastEmitAt < minIntervalMs) {
        return null;
      }
      const candidates = buildCandidates(snapshot);
      for (const c of candidates) {
        const prev = lastByKey.get(c.dedupKey) ?? -Infinity;
        if (now - prev >= dedupCooldownMs) {
          lastByKey.set(c.dedupKey, now);
          lastEmitAt = now;
          return c;
        }
      }
      return null;
    }

    function reset() {
      lastByKey.clear();
      lastEmitAt = -Infinity;
    }

    return {
      buildCandidates,
      pickNextAlert,
      reset,
    };
  }

  return {
    PRIORITY_RANK,
    createBannerAlertEmitter,
  };
});
