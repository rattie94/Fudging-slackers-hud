(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.UraVoiceCoach = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PRIORITY_RANK = {
    CRITICAL: 3,
    HIGH: 2,
    MEDIUM: 1,
    LOW: 0,
  };

  function createBrowserSpeechAdapter() {
    if (
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      return {
        supported: false,
        getVoices: () => [],
        onVoicesChanged: () => () => {},
        speak: () => false,
        cancel: () => {},
      };
    }
    return {
      supported: true,
      getVoices: () => {
        try {
          return (window.speechSynthesis.getVoices() || []).map((v) => ({
            name: v.name,
            lang: v.lang,
            default: Boolean(v.default),
          }));
        } catch {
          return [];
        }
      },
      onVoicesChanged: (cb) => {
        if (typeof window.speechSynthesis.addEventListener !== 'function') {
          return () => {};
        }
        const handler = () => cb();
        window.speechSynthesis.addEventListener('voiceschanged', handler);
        return () => {
          try {
            window.speechSynthesis.removeEventListener('voiceschanged', handler);
          } catch {
            // ignore
          }
        };
      },
      speak: (text, opts, handlers) => {
        try {
          const submitUtterance = () => {
            try {
              if (window.speechSynthesis.paused) {
                window.speechSynthesis.resume();
              }
              const u = new SpeechSynthesisUtterance(text);
              u.rate = opts.rate ?? 1.05;
              u.volume = opts.volume ?? 0.9;
              if (opts.voiceName) {
                const match = (window.speechSynthesis.getVoices() || []).find(
                  (v) => v.name === opts.voiceName
                );
                if (match) u.voice = match;
              }
              u.onstart = () => handlers?.onStart?.();
              u.onend = () => handlers?.onEnd?.();
              u.onerror = (ev) => handlers?.onError?.(ev?.error || 'speech_error');
              window.speechSynthesis.speak(u);
            } catch (err) {
              handlers?.onError?.(err instanceof Error ? err.message : 'speech_exception');
            }
          };

          if (opts.onDemand && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
            // Clear genuinely stuck/active speech and wait for Chromium cancel IPC to settle before speaking
            window.speechSynthesis.cancel();
            setTimeout(submitUtterance, 75);
            return true;
          }

          submitUtterance();
          return true;
        } catch (err) {
          handlers?.onError?.(err instanceof Error ? err.message : 'speech_exception');
          return false;
        }
      },
      cancel: () => {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      },
    };
  }

  function createVoiceCoach(deps) {
    const speech = (deps && deps.speech) || createBrowserSpeechAdapter();
    const audioBridge = (deps && deps.audioBridge) || null;
    const nowFn = (deps && deps.nowFn) || (() => Date.now());

    let queue = [];
    let activeItem = null;
    let speaking = false;
    let seq = 0;
    const lastSpokenByCategory = new Map();
    const lastSpokenByDedupKey = new Map();
    const activeDuckedIds = new Set();
    const inFlightDuckIds = new Set();
    const cancelledDuckIds = new Set();
    const statusListeners = new Set();
    let audioCapabilities = null;
    let speechStatus = speech.supported ? 'Ready' : 'Unavailable';
    let lastSpeechError = null;

    function emitStatus(status, errMsg) {
      speechStatus = status;
      lastSpeechError = errMsg || null;
      for (const cb of statusListeners) {
        try {
          cb({ status: speechStatus, error: lastSpeechError });
        } catch {
          // ignore listener errors
        }
      }
    }

    function setAudioCapabilities(caps) {
      audioCapabilities = caps || null;
    }

    function shouldAllowPriority(priority, frequencyMode) {
      if (frequencyMode === 'CRITICAL_ONLY') return priority === 'CRITICAL';
      if (frequencyMode === 'IMPORTANT_ONLY') {
        return priority === 'CRITICAL' || priority === 'HIGH' || priority === 'MEDIUM';
      }
      return true;
    }

    function effectiveMusicMode(musicCfg) {
      if (!musicCfg || !musicCfg.integrationEnabled || musicCfg.emergencyOverride || musicCfg.muted) {
        return 'MIX_WITHOUT_DUCKING';
      }
      if (audioCapabilities && audioCapabilities.wasapiSupported === false) {
        return 'MIX_WITHOUT_DUCKING';
      }
      return musicCfg.mode || 'AUTOMATIC_DUCKING';
    }

    async function restoreForAnnouncement(announcementId, settings) {
      if (!audioBridge || typeof audioBridge.restore !== 'function') return;
      if (!activeDuckedIds.has(announcementId)) return;
      activeDuckedIds.delete(announcementId);
      try {
        await audioBridge.restore({
          announcementId,
          fadeUpMs: settings?.music?.fadeUpMs ?? 450,
        });
      } catch {
        // ignore restore errors on teardown
      }
    }

    async function duckForAnnouncement(item, settings) {
      if (!audioBridge || typeof audioBridge.duck !== 'function') return;
      const musicCfg = settings?.music;
      const mode = effectiveMusicMode(musicCfg);
      if (mode === 'MIX_WITHOUT_DUCKING' || mode === 'MUSIC_CONTINUES') {
        if (item.priority !== 'CRITICAL' || !musicCfg?.integrationEnabled || musicCfg?.emergencyOverride) {
          return;
        }
      }
      const duckPct =
        item.priority === 'CRITICAL'
          ? musicCfg?.criticalDuckPct ?? 75
          : musicCfg?.normalDuckPct ?? 55;
      inFlightDuckIds.add(item.id);
      activeDuckedIds.add(item.id);
      try {
        await audioBridge.duck({
          announcementId: item.id,
          priority: item.priority === 'CRITICAL' ? 'critical' : 'normal',
          mode,
          duckAmountPct: duckPct,
          fadeDownMs: musicCfg?.fadeDownMs ?? 250,
          fadeUpMs: musicCfg?.fadeUpMs ?? 450,
        });
      } catch {
        activeDuckedIds.delete(item.id);
      } finally {
        inFlightDuckIds.delete(item.id);
        if (cancelledDuckIds.has(item.id)) {
          cancelledDuckIds.delete(item.id);
          await restoreForAnnouncement(item.id, settings);
        }
      }
    }

    async function finishActiveAndNext(itemId, settings, statusAfter, errorReason) {
      if (!activeItem || activeItem.id !== itemId) return;
      const prev = activeItem;
      activeItem = null;
      speaking = false;
      emitStatus(statusAfter, errorReason);

      if (inFlightDuckIds.has(prev.id)) {
        cancelledDuckIds.add(prev.id);
      }
      await restoreForAnnouncement(prev.id, prev.settings || settings);

      if (queue.length > 0) {
        pumpQueue();
      }
    }

    function pumpQueue() {
      if (speaking || queue.length === 0) return;
      queue.sort((a, b) => (PRIORITY_RANK[b.priority] ?? 0) - (PRIORITY_RANK[a.priority] ?? 0));
      const next = queue.shift();
      if (!next) return;
      if (!speech.supported) {
        emitStatus('Speech error', 'speechSynthesis unavailable');
        return;
      }

      activeItem = next;
      speaking = true;
      emitStatus('Speaking', null);

      // Start ducking concurrently so speechSynthesis.speak() runs inside the user-gesture turn
      void duckForAnnouncement(next, next.settings);

      const started = speech.speak(
        next.text,
        {
          voiceName: next.settings?.voice?.voiceName || '',
          rate: next.settings?.voice?.rate ?? 1.05,
          volume: next.settings?.voice?.volume ?? 0.9,
          onDemand: Boolean(next.onDemand),
        },
        {
          onStart: () => {
            if (activeItem?.id === next.id) {
              emitStatus('Speaking', null);
            }
          },
          onEnd: () => {
            void finishActiveAndNext(next.id, next.settings, 'Speech complete', null);
          },
          onError: (errReason) => {
            void finishActiveAndNext(
              next.id,
              next.settings,
              'Speech error',
              errReason || 'speech_error'
            );
          },
        }
      );

      if (!started) {
        void finishActiveAndNext(
          next.id,
          next.settings,
          'Speech error',
          lastSpeechError || 'speech_speak_failed'
        );
      }
    }

    function enqueue(params) {
      const {
        text,
        category = 'tacticalRecs',
        priority = 'MEDIUM',
        dedupKey = null,
        onDemand = false,
        isTelemetryStale = false,
        settings,
      } = params;

      if (!text || typeof text !== 'string' || !text.trim()) return { queued: false, reason: 'empty' };
      const voiceCfg = settings?.voice;
      if (!onDemand && (!voiceCfg?.enabled || !voiceCfg?.liveCommentary)) {
        return { queued: false, reason: 'disabled' };
      }
      if (voiceCfg?.muted) {
        return { queued: false, reason: 'muted' };
      }
      if (!speech.supported) {
        emitStatus('Speech error', 'speechSynthesis unsupported');
        return { queued: false, reason: 'unsupported' };
      }
      if (!onDemand && voiceCfg?.suppressStaleTelemetry && isTelemetryStale) {
        return { queued: false, reason: 'stale_telemetry' };
      }
      if (!onDemand && voiceCfg?.categories && voiceCfg.categories[category] === false) {
        return { queued: false, reason: 'category_disabled' };
      }
      if (!onDemand && !shouldAllowPriority(priority, voiceCfg?.frequencyMode || 'IMPORTANT_ONLY')) {
        return { queued: false, reason: 'frequency_filtered' };
      }

      const now = nowFn();
      const cooldownMs = ((voiceCfg?.cooldownsSec && voiceCfg.cooldownsSec[category]) || 20) * 1000;

      if (!onDemand) {
        const lastCat = lastSpokenByCategory.get(category) ?? -Infinity;
        if (now - lastCat < cooldownMs) {
          return { queued: false, reason: 'category_cooldown' };
        }
        if (dedupKey) {
          const lastDedup = lastSpokenByDedupKey.get(dedupKey) ?? -Infinity;
          if (now - lastDedup < Math.max(cooldownMs, 25000)) {
            return { queued: false, reason: 'duplicate_suppressed' };
          }
        }
      }

      seq += 1;
      const item = {
        id: `ura-ann-${seq}`,
        text: text.trim(),
        category,
        priority,
        onDemand,
        settings,
      };

      if (!onDemand) {
        lastSpokenByCategory.set(category, now);
        if (dedupKey) lastSpokenByDedupKey.set(dedupKey, now);
      }

      // Critical interruption of lower-priority active speech
      if (
        speaking &&
        activeItem &&
        priority === 'CRITICAL' &&
        voiceCfg?.criticalInterruption !== false &&
        (PRIORITY_RANK[activeItem.priority] ?? 0) < PRIORITY_RANK.CRITICAL
      ) {
        const interrupted = activeItem;
        activeItem = null;
        speaking = false;
        speech.cancel();
        if (inFlightDuckIds.has(interrupted.id)) {
          cancelledDuckIds.add(interrupted.id);
        }
        void restoreForAnnouncement(interrupted.id, interrupted.settings);
      }

      if (queue.length >= 6) {
        queue.pop();
      }
      queue.push(item);
      pumpQueue();
      return { queued: true, id: item.id };
    }

    async function stopCurrent(settings) {
      queue = [];
      const prev = activeItem;
      activeItem = null;
      speaking = false;
      speech.cancel();
      emitStatus(speech.supported ? 'Ready' : 'Unavailable', null);
      if (prev) {
        if (inFlightDuckIds.has(prev.id)) {
          cancelledDuckIds.add(prev.id);
        }
        await restoreForAnnouncement(prev.id, prev.settings || settings);
      }
      for (const id of inFlightDuckIds) {
        cancelledDuckIds.add(id);
      }
      if (activeDuckedIds.size > 0 && audioBridge && typeof audioBridge.restore === 'function') {
        activeDuckedIds.clear();
        try {
          await audioBridge.restore({ force: true, fadeUpMs: settings?.music?.fadeUpMs ?? 300 });
        } catch {
          // ignore
        }
      }
    }

    async function teardown(settings) {
      await stopCurrent(settings);
      lastSpokenByCategory.clear();
      lastSpokenByDedupKey.clear();
    }

    function buildRaceBriefing(snapshot) {
      if (!snapshot || !snapshot.eventId) {
        return 'No active Zwift event detected.';
      }
      const pen = snapshot.pen ? `Pen ${snapshot.pen}` : 'unknown pen';
      const fmt = (snapshot.raceFormat || 'unknown').replace(/_/g, ' ');
      const parts = [`${fmt} race active in ${pen}.`];
      if (snapshot.breakawayIntelligence?.state && snapshot.breakawayIntelligence.state !== 'NO_ATTACK') {
        parts.push(`Breakaway status: ${snapshot.breakawayIntelligence.state.replace(/_/g, ' ').toLowerCase()}.`);
      }
      const topThreat = snapshot.threatIntelligence?.assessments?.find((a) => a.score !== null);
      if (topThreat) {
        parts.push(`Top threat: ${topThreat.displayName} at ${topThreat.score} out of 100.`);
      }
      return parts.join(' ');
    }

    function buildPenBriefing(snapshot) {
      if (!snapshot || !snapshot.penIntelligence) return 'Pen data is unavailable.';
      const p = snapshot.penIntelligence;
      const counts = p.countsByStatus || {};
      const statusText = `${counts.TRACKED || 0} tracked, ${counts.VISIBLE || 0} visible, ${counts.UNAVAILABLE || 0} unavailable.`;
      const trunc = p.truncated ? ' Entrant list is partial.' : '';
      return `Pen ${p.pen || 'unknown'}: ${p.totalKnownEntrants} known entrants. ${statusText}${trunc}`;
    }

    function buildRiderBriefing(rider, threat) {
      if (!rider) return 'Rider not found.';
      if (rider.availabilityStatus === 'UNAVAILABLE' || rider.isStale) {
        return `${rider.displayName} is currently unavailable outside live telemetry range.`;
      }
      const pwr = rider.observedPowerW !== null ? `${rider.observedPowerW} watts` : 'power unavailable';
      const wkg = rider.observedWkg !== null ? `${rider.observedWkg.toFixed(1)} watts per kilo` : '';
      const th = threat && threat.score !== null ? `Threat score ${threat.score} (${threat.band}).` : '';
      return `${rider.displayName}: ${pwr}${wkg ? ', ' + wkg : ''}. ${th}`.trim();
    }

    function evaluateIntelligence(snapshot, settings) {
      if (!snapshot) return [];
      const isStale = Boolean(snapshot.health?.isTelemetryStale);
      const emitted = [];

      const brk = snapshot.breakawayIntelligence;
      if (brk && brk.state === 'ATTACK_DETECTED') {
        const res = enqueue({
          text: brk.supportingObservations?.[0] || 'Attack detected off the front.',
          category: 'riderAttacks',
          priority: 'CRITICAL',
          dedupKey: `brk:attack:${brk.detectedAttackers?.map((r) => r.athleteId).join(',')}`,
          isTelemetryStale: isStale,
          settings,
        });
        if (res.queued) emitted.push(res.id);
      } else if (brk && brk.state === 'BREAKAWAY_FORMING') {
        const res = enqueue({
          text: `Breakaway forming, gap ${brk.gapSec ?? 0} seconds.`,
          category: 'breakawayForming',
          priority: 'HIGH',
          dedupKey: 'brk:forming',
          isTelemetryStale: isStale,
          settings,
        });
        if (res.queued) emitted.push(res.id);
      } else if (brk && brk.state === 'BREAKAWAY_ESTABLISHED') {
        const res = enqueue({
          text: `Breakaway established at ${brk.gapSec ?? 0} seconds.`,
          category: 'breakawayEstablished',
          priority: 'HIGH',
          dedupKey: 'brk:established',
          isTelemetryStale: isStale,
          settings,
        });
        if (res.queued) emitted.push(res.id);
      } else if (brk && brk.state === 'CHASE_FORMING') {
        const res = enqueue({
          text: `Chase group closing, gap ${brk.gapSec ?? 0} seconds.`,
          category: 'chaseDeveloping',
          priority: 'HIGH',
          dedupKey: 'brk:chase',
          isTelemetryStale: isStale,
          settings,
        });
        if (res.queued) emitted.push(res.id);
      } else if (brk && (brk.state === 'BREAKAWAY_CAUGHT' || brk.state === 'CHASE_CAUGHT')) {
        const res = enqueue({
          text: 'Breakaway caught by the pack.',
          category: 'breakawayCaught',
          priority: 'MEDIUM',
          dedupKey: 'brk:caught',
          isTelemetryStale: isStale,
          settings,
        });
        if (res.queued) emitted.push(res.id);
      }

      const transitions = snapshot.threatIntelligence?.bandTransitions || [];
      for (const tr of transitions) {
        if (tr.newBand === 'CRITICAL' || tr.newBand === 'HIGH') {
          const isCrit = tr.newBand === 'CRITICAL';
          const res = enqueue({
            text: `${tr.newBand.toLowerCase()} threat: ${tr.displayName}, score ${tr.score}.`,
            category: isCrit ? 'criticalThreat' : 'highThreat',
            priority: isCrit ? 'CRITICAL' : 'HIGH',
            dedupKey: `threat:${tr.athleteId}:${tr.newBand}`,
            isTelemetryStale: isStale,
            settings,
          });
          if (res.queued) emitted.push(res.id);
        }
      }

      const recs = snapshot.tacticalRecommendations?.recommendations || [];
      if (recs.length > 0) {
        const top = recs[0];
        const cat =
          top.category === 'PREPARE_SPRINT'
            ? 'sprintKom'
            : top.category === 'DEFEND_LADDER_POSITION' || top.category === 'ATTACK_DIRECT_RIVAL'
              ? 'ladderPosition'
              : 'tacticalRecs';
        const res = enqueue({
          text: top.title,
          category: cat,
          priority: top.priority || 'MEDIUM',
          dedupKey: `rec:${top.category}:${top.title}`,
          isTelemetryStale: isStale,
          settings,
        });
        if (res.queued) emitted.push(res.id);
      }

      return emitted;
    }

    return {
      isSupported: () => Boolean(speech.supported),
      getVoices: () => speech.getVoices(),
      onVoicesChanged: (cb) =>
        typeof speech.onVoicesChanged === 'function' ? speech.onVoicesChanged(cb) : () => {},
      getSpeechStatus: () => ({ status: speechStatus, error: lastSpeechError }),
      onStatusChange: (cb) => {
        statusListeners.add(cb);
        return () => statusListeners.delete(cb);
      },
      isSpeaking: () => speaking,
      getQueueLength: () => queue.length,
      getActiveDuckedCount: () => activeDuckedIds.size,
      setAudioCapabilities,
      enqueue,
      stopCurrent,
      teardown,
      evaluateIntelligence,
      buildRaceBriefing,
      buildPenBriefing,
      buildRiderBriefing,
    };
  }

  return {
    PRIORITY_RANK,
    createVoiceCoach,
  };
});
