(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TttVoiceManager = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PRIORITY = {
    NORMAL: 1,
    HIGH: 2,
    CRITICAL: 3,
  };

  const DEFAULT_VOICE_CONFIG = {
    voiceEnabled: false,
    voiceName: '',
    voiceRate: 1.1,
    voiceVolume: 0.9,
    voiceCooldownSec: 12,
    voiceCategories: {
      pull: true,
      rotation: true,
      gap: true,
      dropped: true,
      tactical: true,
      event: true,
    },
  };

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeVoiceConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const cats = src.voiceCategories && typeof src.voiceCategories === 'object' ? src.voiceCategories : {};
    return {
      voiceEnabled: typeof src.voiceEnabled === 'boolean' ? src.voiceEnabled : DEFAULT_VOICE_CONFIG.voiceEnabled,
      voiceName: typeof src.voiceName === 'string' ? src.voiceName.slice(0, 80) : '',
      voiceRate: Number.isFinite(Number(src.voiceRate))
        ? Number(clamp(Number(src.voiceRate), 0.7, 1.6).toFixed(2))
        : DEFAULT_VOICE_CONFIG.voiceRate,
      voiceVolume: Number.isFinite(Number(src.voiceVolume))
        ? Number(clamp(Number(src.voiceVolume), 0, 1).toFixed(2))
        : DEFAULT_VOICE_CONFIG.voiceVolume,
      voiceCooldownSec: Number.isFinite(Number(src.voiceCooldownSec))
        ? clamp(Math.round(Number(src.voiceCooldownSec)), 5, 60)
        : DEFAULT_VOICE_CONFIG.voiceCooldownSec,
      voiceCategories: {
        pull: typeof cats.pull === 'boolean' ? cats.pull : true,
        rotation: typeof cats.rotation === 'boolean' ? cats.rotation : true,
        gap: typeof cats.gap === 'boolean' ? cats.gap : true,
        dropped: typeof cats.dropped === 'boolean' ? cats.dropped : true,
        tactical: typeof cats.tactical === 'boolean' ? cats.tactical : true,
        event: typeof cats.event === 'boolean' ? cats.event : true,
      },
    };
  }

  function createBrowserSpeechAdapter() {
    if (
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      return {
        supported: false,
        getVoices: () => [],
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
          }));
        } catch {
          return [];
        }
      },
      speak: (text, opts, onDone) => {
        try {
          const u = new SpeechSynthesisUtterance(text);
          u.rate = opts.rate;
          u.volume = opts.volume;
          if (opts.voiceName) {
            const match = (window.speechSynthesis.getVoices() || []).find((v) => v.name === opts.voiceName);
            if (match) u.voice = match;
          }
          u.onend = () => onDone && onDone();
          u.onerror = () => onDone && onDone();
          window.speechSynthesis.speak(u);
          return true;
        } catch {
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

  function createVoiceManager(adapter) {
    const speech = adapter || createBrowserSpeechAdapter();
    const lastCategoryAt = new Map();
    let lastText = '';
    let lastTextAt = 0;
    let speaking = false;
    let queue = [];
    let prevFront = null;
    let prevDropped = new Set();
    let prevEventId = null;

    function processQueue(config) {
      if (speaking || queue.length === 0) return;
      if (!speech.supported || !config.voiceEnabled) {
        queue = [];
        return;
      }
      queue.sort((a, b) => b.priority - a.priority || a.ts - b.ts);
      const next = queue.shift();
      if (!next) return;
      speaking = true;
      const ok = speech.speak(
        next.text,
        {
          rate: config.voiceRate,
          volume: config.voiceVolume,
          voiceName: config.voiceName,
        },
        () => {
          speaking = false;
          processQueue(config);
        }
      );
      if (!ok) {
        speaking = false;
      }
    }

    function enqueue(item, rawConfig, nowMs) {
      const cfg = sanitizeVoiceConfig(rawConfig);
      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      if (!speech.supported || !cfg.voiceEnabled) return false;
      if (!cfg.voiceCategories[item.category]) return false;

      const cooldownMs = cfg.voiceCooldownSec * 1000;
      const dupWindowMs = Math.max(6000, cooldownMs);
      if (item.text === lastText && now - lastTextAt < dupWindowMs) return false;

      const lastCat = lastCategoryAt.get(item.category);
      const effectiveCooldown = item.priority >= PRIORITY.CRITICAL ? Math.min(3000, cooldownMs) : cooldownMs;
      if (lastCat !== undefined && now - lastCat < effectiveCooldown) return false;

      lastText = item.text;
      lastTextAt = now;
      lastCategoryAt.set(item.category, now);

      if (item.priority >= PRIORITY.CRITICAL) {
        // Cancel outdated routine speech and replace queue with critical alert
        queue = queue.filter((q) => q.priority >= PRIORITY.CRITICAL);
        if (speaking) {
          speech.cancel();
          speaking = false;
        }
      } else {
        // Drop stale items of same category before queuing
        queue = queue.filter((q) => q.category !== item.category);
        if (queue.length >= 3) {
          queue.shift();
        }
      }

      queue.push({ ...item, ts: now });
      processQueue(cfg);
      return true;
    }

    function evaluateAndAnnounce(snapshot, eventCtx, rawConfig, nowMs) {
      const cfg = sanitizeVoiceConfig(rawConfig);
      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      if (!cfg.voiceEnabled || !speech.supported) return [];
      if (!snapshot || snapshot.staleTelemetry || snapshot.overview.overallStatus === 'WAITING') {
        return [];
      }

      const announced = [];
      const trySay = (category, text, priority) => {
        if (enqueue({ category, text, priority }, cfg, now)) {
          announced.push({ category, text, priority });
        }
      };

      // 1. Dropped riders (CRITICAL)
      const currentDropped = new Set(
        snapshot.leaderboard.filter((r) => r.status === 'dropped').map((r) => r.name)
      );
      for (const name of currentDropped) {
        if (!prevDropped.has(name)) {
          trySay('dropped', name.split(' ')[0] + ' dropped from pack', PRIORITY.CRITICAL);
        }
      }
      prevDropped = currentDropped;

      // 2. Tactical recommendations (HIGH / CRITICAL)
      const tacCode = snapshot.tactical.code;
      if (tacCode === 'REGROUP') {
        trySay('tactical', 'Regroup, ease front pace', PRIORITY.CRITICAL);
      } else if (tacCode === 'EASE_PACE') {
        trySay('tactical', 'Pace too hot, ease effort', PRIORITY.HIGH);
      } else if (tacCode === 'CLOSE_GAP') {
        trySay('gap', 'Gap opening, close smoothly', PRIORITY.HIGH);
      }

      // 3. Rotation & Pull start/finish
      const frontName = snapshot.paceline.frontRiderName;
      if (frontName && prevFront && frontName !== prevFront) {
        trySay('pull', frontName.split(' ')[0] + ' on the front', PRIORITY.NORMAL);
      }
      if (frontName) prevFront = frontName;

      if (tacCode === 'ROTATE_NOW') {
        const nextName = snapshot.paceline.nextRiderName
          ? snapshot.paceline.nextRiderName.split(' ')[0] + ' up'
          : 'next rider up';
        trySay('rotation', 'Rotate now, ' + nextName, PRIORITY.HIGH);
      } else if (tacCode === 'PREPARE_ROTATE' && snapshot.paceline.pullRemainingSec <= 5) {
        trySay('rotation', '5 seconds to rotate', PRIORITY.NORMAL);
      }

      // 4. Event status changes
      if (eventCtx && eventCtx.permissionGranted) {
        if (eventCtx.eventId && eventCtx.eventId !== prevEventId) {
          prevEventId = eventCtx.eventId;
          if (eventCtx.isTtt) {
            trySay('event', 'Team Time Trial event active: ' + eventCtx.eventName, PRIORITY.NORMAL);
          }
        } else if (!eventCtx.eventId && prevEventId !== null) {
          prevEventId = null;
          trySay('event', 'Event cleared', PRIORITY.NORMAL);
        }
      }

      return announced;
    }

    function silence() {
      queue = [];
      speaking = false;
      speech.cancel();
    }

    function getState() {
      return {
        supported: speech.supported,
        speaking,
        queueLength: queue.length,
        voices: speech.getVoices(),
      };
    }

    return {
      enqueue,
      evaluateAndAnnounce,
      silence,
      getState,
    };
  }

  return {
    PRIORITY,
    DEFAULT_VOICE_CONFIG,
    sanitizeVoiceConfig,
    createBrowserSpeechAdapter,
    createVoiceManager,
  };
});
