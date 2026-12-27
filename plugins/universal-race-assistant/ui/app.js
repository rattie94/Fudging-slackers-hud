(function () {
  'use strict';

  const SettingsApi = window.UraSettings;
  const VoiceApi = window.UraVoiceCoach;

  let sessionId = null;
  let settings = SettingsApi.sanitizeSettings(SettingsApi.DEFAULT_SETTINGS);
  let lastIntel = null;
  let lastAudioCaps = null;
  let selectedRiderId = null;
  let pollTimer = null;
  let reqSeq = 0;
  const pendingRequests = new Map();

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function callBridge(capability, payload) {
    return new Promise((resolve, reject) => {
      const activeSessionId = sessionId;
      if (!activeSessionId) {
        reject(new Error('Sandbox session not ready'));
        return;
      }
      reqSeq += 1;
      const requestId = `ura-${reqSeq}`;
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        reject(new Error(`Bridge timeout: ${capability} (${requestId})`));
      }, 5500);
      pendingRequests.set(requestId, { resolve, reject, timer, sessionId: activeSessionId });
      window.parent.postMessage(
        {
          type: 'fs-plugin:request',
          sessionId: activeSessionId,
          requestId,
          capability,
          payload: payload || {},
        },
        '*'
      );
    });
  }

  const audioBridge = {
    getCapabilities: () => callBridge('audio:getCapabilities', {}),
    duck: (input) => callBridge('audio:duck', input),
    restore: (input) => callBridge('audio:restore', input),
    mediaPlayPause: (input) => callBridge('audio:mediaPlayPause', input),
  };

  const voiceCoach = VoiceApi.createVoiceCoach({ audioBridge });
  const bannerAlerts = window.UraBannerAlerts?.createBannerAlertEmitter?.() || null;

  voiceCoach.onVoicesChanged(() => {
    if (settings.display.activeTab === 'voice') renderVoiceMusicTab();
  });
  voiceCoach.onStatusChange(() => {
    const stEl = $('vSpeechStatus');
    if (stEl) {
      const s = voiceCoach.getSpeechStatus();
      stEl.textContent = s.error ? `${s.status}: ${s.error}` : s.status;
    }
    syncQuickBar();
  });

  function persistSettings(next) {
    settings = SettingsApi.sanitizeSettings(next);
    void callBridge('storage:set', { key: 'uraSettings', value: settings }).catch(() => {});
    syncQuickBar();
  }

  function followPrimaryRider(athleteId) {
    const id = Number(athleteId);
    if (!Number.isInteger(id) || id <= 0) return;
    const wl = Array.from(new Set([...(settings.intelligence.watchlistIds || []), id]));
    persistSettings({
      ...settings,
      intelligence: { ...settings.intelligence, followedRiderId: id, watchlistIds: wl },
    });
    void pollIntelligence();
  }

  function unfollowPrimaryRider() {
    persistSettings({
      ...settings,
      intelligence: { ...settings.intelligence, followedRiderId: null },
    });
    void pollIntelligence();
  }

  function toggleWatchlistRider(athleteId) {
    const id = Number(athleteId);
    if (!Number.isInteger(id) || id <= 0) return;
    const current = settings.intelligence.watchlistIds || [];
    const exists = current.includes(id);
    const nextWl = exists ? current.filter((x) => x !== id) : [...current, id];
    const nextPrimary =
      exists && settings.intelligence.followedRiderId === id ? null : settings.intelligence.followedRiderId;
    persistSettings({
      ...settings,
      intelligence: { ...settings.intelligence, followedRiderId: nextPrimary, watchlistIds: nextWl },
    });
    void pollIntelligence();
  }

  function syncQuickBar() {
    const vBtn = $('quickVoiceMuteBtn');
    const stopBtn = $('quickStopSpeechBtn');
    const mBtn = $('quickMusicBtn');
    if (vBtn) {
      if (!settings.voice.enabled) {
        vBtn.textContent = 'Voice: OFF';
      } else if (settings.voice.muted) {
        vBtn.textContent = 'Voice: MUTED';
      } else {
        vBtn.textContent = 'Voice: ON (Mute)';
      }
    }
    if (stopBtn) {
      stopBtn.classList.toggle('hidden', !voiceCoach.isSpeaking());
    }
    if (mBtn) {
      if (settings.music.emergencyOverride) {
        mBtn.textContent = 'Music: OVERRIDE';
      } else if (!settings.music.integrationEnabled || settings.music.muted) {
        mBtn.textContent = 'Music: OFF';
      } else {
        mBtn.textContent = `Music: ${settings.music.mode.replace(/_/g, ' ')}`;
      }
    }
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
    if (settings.display.activeTab !== tabName) {
      persistSettings({
        ...settings,
        display: { ...settings.display, activeTab: tabName },
      });
    }
    renderActiveTab();
  }

  function formatFreshness(ms) {
    if (ms === null || ms === undefined) return 'N/A';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function bandBadge(band) {
    if (band === 'CRITICAL') return '<span class="badge badge-crit">CRITICAL</span>';
    if (band === 'HIGH') return '<span class="badge badge-warn">HIGH</span>';
    if (band === 'MODERATE') return '<span class="badge badge-info">MODERATE</span>';
    if (band === 'LOW') return '<span class="badge badge-ok">LOW</span>';
    return '<span class="badge badge-muted">UNAVAILABLE</span>';
  }

  function renderTopBar() {
    const evEl = $('topEventName');
    const metaEl = $('topEventMeta');
    const badgeEl = $('healthBadge');

    if (!lastIntel) {
      if (evEl) evEl.textContent = 'Universal Race Assistant';
      if (metaEl) metaEl.textContent = 'WAITING FOR HOST INTELLIGENCE';
      if (badgeEl) {
        badgeEl.className = 'badge badge-muted';
        badgeEl.textContent = 'NO DATA';
      }
      return;
    }

    const fmt = (lastIntel.raceFormat || 'unknown').toUpperCase().replace(/_/g, ' ');
    const pen = lastIntel.pen ? `PEN ${lastIntel.pen}` : 'NO PEN';
    if (evEl) evEl.textContent = lastIntel.eventId ? `Event #${lastIntel.eventId} · ${fmt}` : 'Universal Race Assistant';
    if (metaEl) {
      metaEl.textContent = `${pen} · FRESHNESS ${formatFreshness(lastIntel.health?.telemetryFreshnessMs)}`;
    }
    if (badgeEl) {
      if (lastIntel.health?.isTelemetryStale) {
        badgeEl.className = 'badge badge-warn';
        badgeEl.textContent = 'STALE';
      } else if (lastIntel.health?.telemetryConnected) {
        badgeEl.className = 'badge badge-ok';
        badgeEl.textContent = 'LIVE';
      } else {
        badgeEl.className = 'badge badge-muted';
        badgeEl.textContent = 'DISCONNECTED';
      }
    }
  }

  function renderLiveTab() {
    const el = $('tab-live');
    if (!el) return;
    if (!lastIntel || !lastIntel.eventId) {
      el.innerHTML = `
        <div class="card">
          <div class="card-title">No Active Event</div>
          <div class="sub-note">Join or select a Zwift event, or wait for live telemetry. No race progress or rankings are fabricated when idle.</div>
        </div>
      `;
      return;
    }

    const pen = lastIntel.penIntelligence;
    const brk = lastIntel.breakawayIntelligence;
    const threats = (lastIntel.threatIntelligence?.assessments || []).filter((a) => a.score !== null).slice(0, 3);
    const recs = (lastIntel.tacticalRecommendations?.recommendations || []).slice(0, 4);
    const fades = (lastIntel.performanceFading?.assessments || []).filter(
      (a) => a.label === 'POSSIBLE_PERFORMANCE_FADING' || a.label === 'PERFORMANCE_FADING'
    );
    const ladder = lastIntel.ladderStandings;
    const followed = lastIntel.followedRider;

    const followedCardHtml = followed && followed.primaryRiderId
      ? `<div class="card">
          <div class="row-between">
            <div class="card-title">Followed Rider ${followed.rider ? `— ${esc(followed.rider.displayName)} (#${followed.rider.athleteId})` : `#${followed.primaryRiderId}`}</div>
            <div class="btn-row">
              ${followed.rider?.isDirectStreamSource ? '<span class="badge badge-info">DIRECT STREAM</span>' : ''}
              <span class="badge ${followed.rider && !followed.rider.isStale && followed.rider.availabilityStatus !== 'UNAVAILABLE' ? 'badge-ok' : 'badge-warn'}">${esc(followed.rider?.availabilityStatus || 'UNAVAILABLE')}</span>
              <button id="liveUnfollowBtn" type="button" class="btn btn-sm">Unfollow</button>
            </div>
          </div>
          ${
            followed.rider
              ? `<div class="kpi-grid tabular">
                  <div class="kpi"><div class="kpi-label">Power</div><div class="kpi-val">${followed.rider.powerW !== null ? `${followed.rider.powerW}W` : '--'}</div></div>
                  <div class="kpi"><div class="kpi-label">W/kg</div><div class="kpi-val">${followed.rider.wkg !== null ? followed.rider.wkg.toFixed(2) : '--'}</div></div>
                  <div class="kpi"><div class="kpi-label">Speed / HR</div><div class="kpi-val">${followed.rider.speedKmh ?? '--'} / ${followed.rider.heartrate ?? '--'}</div></div>
                  <div class="kpi"><div class="kpi-label">Gap / Group</div><div class="kpi-val">${followed.rider.gapSec !== null ? `${followed.rider.gapSec}s` : '--'} · ${esc(followed.rider.groupLabel || (followed.rider.pen ? `Pen ${followed.rider.pen}` : '-'))}</div></div>
                </div>
                <div class="sub-note" style="margin-top:6px">Freshness: ${formatFreshness(followed.rider.freshnessMs)}${followed.threat && followed.threat.score !== null ? ` · Threat: ${followed.threat.score}/100 (${followed.threat.band})` : ''}${followed.performanceTrend ? ` · Trend: ${followed.performanceTrend.label}` : ''}</div>`
              : ''
          }
          ${followed.limitationReason ? `<div class="sub-note" style="color:var(--yellow)">${esc(followed.limitationReason)}</div>` : ''}
          ${
            followed.watchlistSummaries.length > 1
              ? `<div class="btn-row" style="margin-top:6px">${followed.watchlistSummaries
                  .map(
                    (w) => `<button type="button" class="btn btn-sm live-switch-follow ${w.athleteId === followed.primaryRiderId ? 'btn-primary' : ''}" data-fid="${w.athleteId}">${esc(w.displayName)}</button>`
                  )
                  .join('')}</div>`
              : ''
          }
        </div>`
      : '';

    el.innerHTML = `
      ${followedCardHtml}
      <div class="kpi-grid tabular">
        <div class="kpi">
          <div class="kpi-label">Format</div>
          <div class="kpi-val">${esc((lastIntel.raceFormat || 'unknown').replace(/_/g, ' ').toUpperCase())}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Pen Entrants</div>
          <div class="kpi-val">${pen.countsByStatus.TRACKED + pen.countsByStatus.VISIBLE} live / ${pen.totalKnownEntrants}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Breakaway</div>
          <div class="kpi-val">${esc(brk.state.replace(/_/g, ' '))}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Freshness</div>
          <div class="kpi-val">${esc(formatFreshness(lastIntel.health?.telemetryFreshnessMs))}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">Tactical Recommendations</div>
        ${
          recs.length === 0
            ? '<div class="sub-note">No active tactical alerts right now.</div>'
            : recs
                .map(
                  (r) => `
              <div class="row-between" style="padding:4px 0;border-bottom:1px solid var(--border)">
                <div>
                  <div><strong>${esc(r.title)}</strong></div>
                  <div class="sub-note">${esc(r.explanation)}${r.conflictNotice ? ' · ' + esc(r.conflictNotice) : ''}</div>
                </div>
                <span class="badge ${r.priority === 'CRITICAL' ? 'badge-crit' : r.priority === 'HIGH' ? 'badge-warn' : 'badge-info'}">${esc(r.priority)}</span>
              </div>`
                )
                .join('')
        }
      </div>

      <div class="card">
        <div class="card-title">Top Observed Threats</div>
        ${
          threats.length === 0
            ? '<div class="sub-note">No scored threats available in live range.</div>'
            : threats
                .map(
                  (t) => `
              <div class="row-between" style="padding:4px 0">
                <div><strong>${esc(t.displayName)}</strong> <span class="sub-note">${esc(t.reason)}</span></div>
                <div class="tabular">${bandBadge(t.band)} <strong>${t.score}</strong>/100</div>
              </div>`
                )
                .join('')
        }
      </div>

      ${
        fades.length > 0
          ? `<div class="card"><div class="card-title">Observed Performance Trends</div>${fades
              .map((f) => `<div><strong>${esc(f.displayName)}</strong>: ${esc(f.label)} (${f.observationWindowSec}s window)</div>`)
              .join('')}</div>`
          : ''
      }

      ${
        lastIntel.raceFormat === 'ladder' && ladder
          ? `<div class="card"><div class="card-title">Ladder Context (${esc(ladder.standingsSource)})</div>${
              ladder.available
                ? `<div>Rank #${ladder.currentRank ?? '?'} · ${ladder.currentPoints ?? 0} pts</div>`
                : '<div class="sub-note">Official ladder standings have not been supplied.</div>'
            }</div>`
          : ''
      }
    `;

    $('liveUnfollowBtn')?.addEventListener('click', () => unfollowPrimaryRider());
    el.querySelectorAll('.live-switch-follow').forEach((btn) => {
      btn.addEventListener('click', () => followPrimaryRider(Number(btn.getAttribute('data-fid'))));
    });
  }

  function renderPenTab() {
    const listEl = $('penRidersList');
    const metaEl = $('penListMeta');
    const detailEl = $('penRiderDetail');
    if (!listEl || !metaEl) return;

    if (!lastIntel) {
      metaEl.textContent = 'No pen data yet.';
      listEl.innerHTML = '';
      return;
    }

    const pen = lastIntel.penIntelligence;
    metaEl.textContent = `Status: ${pen.retrievalStatus.toUpperCase()} · Known: ${pen.totalKnownEntrants}${
      pen.expectedEntrantCount !== null ? ` / ${pen.expectedEntrantCount}` : ''
    }${pen.truncated ? ' (TRUNCATED/PARTIAL)' : ''}`;

    const search = ($('penSearchInput')?.value || '').trim().toLowerCase();
    const avail = $('penAvailFilter')?.value || 'ALL';
    const threatF = $('penThreatFilter')?.value || 'ALL';
    const sortBy = $('penSortSelect')?.value || 'threat';

    const threatMap = new Map((lastIntel.threatIntelligence?.assessments || []).map((a) => [a.athleteId, a]));

    let rows = pen.riders.filter((r) => {
      if (search && !r.displayName.toLowerCase().includes(search)) return false;
      if (avail !== 'ALL' && r.availabilityStatus !== avail) return false;
      const th = threatMap.get(r.athleteId);
      if (threatF === 'CRITICAL' && th?.band !== 'CRITICAL') return false;
      if (threatF === 'HIGH' && th?.band !== 'CRITICAL' && th?.band !== 'HIGH') return false;
      if (threatF === 'MODERATE' && (!th || th.band === 'LOW' || th.band === null)) return false;
      return true;
    });

    rows.sort((a, b) => {
      if (sortBy === 'name') return a.displayName.localeCompare(b.displayName);
      if (sortBy === 'power') return (b.observedPowerW ?? -1) - (a.observedPowerW ?? -1);
      if (sortBy === 'wkg') return (b.observedWkg ?? -1) - (a.observedWkg ?? -1);
      const ta = threatMap.get(a.athleteId)?.score ?? -1;
      const tb = threatMap.get(b.athleteId)?.score ?? -1;
      return tb - ta;
    });

    listEl.innerHTML =
      rows.length === 0
        ? '<div class="card sub-note">No riders match the current filters.</div>'
        : rows
            .slice(0, 120)
            .map((r) => {
              const th = threatMap.get(r.athleteId);
              const pwr = r.observedPowerW !== null ? `${r.observedPowerW}W` : '--';
              const wkg = r.observedWkg !== null ? `${r.observedWkg.toFixed(2)} W/kg` : '--';
              const gap = r.gapSec !== null ? `${r.gapSec}s` : '--';
              return `
                <div class="rider-row tabular" data-athlete-id="${r.athleteId}">
                  <div>
                    <strong>${esc(r.displayName)}</strong>
                    <span class="badge badge-muted">${esc(r.availabilityStatus)}</span>
                    <div class="sub-note">Pen ${esc(r.pen || '-')} · Gap ${gap} · ${esc(r.groupLabel || 'No group')}</div>
                  </div>
                  <div style="text-align:right">
                    <div>${pwr} · ${wkg}</div>
                    <div>${th && th.score !== null ? `${bandBadge(th.band)} ${th.score}` : '<span class="sub-note">Unscored</span>'}</div>
                  </div>
                </div>`;
            })
            .join('');

    listEl.querySelectorAll('.rider-row').forEach((row) => {
      row.addEventListener('click', () => {
        selectedRiderId = Number(row.getAttribute('data-athlete-id'));
        renderPenTab();
      });
    });

    if (detailEl) {
      const sel = selectedRiderId ? pen.riders.find((r) => r.athleteId === selectedRiderId) : null;
      if (!sel) {
        detailEl.classList.add('hidden');
      } else {
        const th = threatMap.get(sel.athleteId);
        const isFollowed = settings.intelligence.followedRiderId === sel.athleteId;
        const inWatchlist = (settings.intelligence.watchlistIds || []).includes(sel.athleteId);
        detailEl.classList.remove('hidden');
        detailEl.innerHTML = `
          <div class="row-between">
            <div class="card-title">${esc(sel.displayName)} (#${sel.athleteId})</div>
            <div class="btn-row">
              <button id="riderFollowBtn" type="button" class="btn btn-sm ${isFollowed ? 'btn-primary' : ''}">${isFollowed ? 'Following (Unfollow)' : 'Follow Rider'}</button>
              <button id="riderWatchlistBtn" type="button" class="btn btn-sm">${inWatchlist ? 'Remove Watchlist' : '+ Watchlist'}</button>
              <button id="riderBriefBtn" type="button" class="btn btn-sm">Speak Briefing</button>
            </div>
          </div>
          <div class="sub-note">Status: ${esc(sel.availabilityStatus)} · Weight: ${sel.weightKg !== null ? `${sel.weightKg} kg` : 'Unavailable'} · Freshness: ${formatFreshness(sel.freshnessMs)}</div>
          <div class="sub-note">Observed Peak 5s: ${sel.observedPeak5sPowerW ?? '--'} W · Sustained: ${sel.observedSustainedPowerW ?? '--'} W · Samples: ${sel.sampleCount}</div>
          ${th ? `<div class="sub-note">Threat: ${th.score ?? 'N/A'} (${esc(th.confidence)}) — ${esc(th.reason)}</div>` : ''}
        `;
        $('riderFollowBtn')?.addEventListener('click', () => {
          if (isFollowed) unfollowPrimaryRider();
          else followPrimaryRider(sel.athleteId);
        });
        $('riderWatchlistBtn')?.addEventListener('click', () => toggleWatchlistRider(sel.athleteId));
        $('riderBriefBtn')?.addEventListener('click', () => {
          const text = voiceCoach.buildRiderBriefing(sel, th);
          voiceCoach.enqueue({ text, category: 'penBriefing', priority: 'HIGH', onDemand: true, settings });
          syncQuickBar();
        });
      }
    }
  }

  function renderThreatsTab() {
    const el = $('threatsBody');
    if (!el) return;
    if (!lastIntel) {
      el.innerHTML = '<div class="card sub-note">Waiting for telemetry to score live riders.</div>';
      return;
    }

    const filter = $('threatBandFilter')?.value || 'ALL';
    const sort = $('threatSortSelect')?.value || 'score';
    const penMap = new Map(lastIntel.penIntelligence.riders.map((r) => [r.athleteId, r]));

    let list = (lastIntel.threatIntelligence?.assessments || []).filter((a) => {
      if (filter !== 'ALL' && a.band !== filter) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sort === 'name') return a.displayName.localeCompare(b.displayName);
      if (sort === 'wkg') {
        return (penMap.get(b.athleteId)?.observedWkg ?? -1) - (penMap.get(a.athleteId)?.observedWkg ?? -1);
      }
      return (b.score ?? -1) - (a.score ?? -1);
    });

    el.innerHTML =
      list.length === 0
        ? '<div class="card sub-note">No riders match this threat filter.</div>'
        : list
            .slice(0, 60)
            .map((t) => {
              const r = penMap.get(t.athleteId);
              return `
                <div class="card">
                  <div class="row-between">
                    <div><strong>${esc(t.displayName)}</strong> ${bandBadge(t.band)}</div>
                    <div class="tabular"><strong>${t.score !== null ? `${t.score}/100` : 'UNAVAILABLE'}</strong> · ${esc(t.confidence)}</div>
                  </div>
                  <div class="sub-note">${esc(t.reason)}</div>
                  ${r && r.observedPowerW !== null ? `<div class="sub-note tabular">Power: ${r.observedPowerW}W · Peak 5s: ${r.observedPeak5sPowerW ?? '--'}W · Sustained: ${r.observedSustainedPowerW ?? '--'}W · Surges: ${t.surgeCountRecent}</div>` : ''}
                  <div class="sub-note">${esc(t.observedVsProjectedNote)}</div>
                </div>`;
            })
            .join('');
  }

  function renderBreakawaysTab() {
    const el = $('tab-breakaways');
    if (!el) return;
    if (!lastIntel) {
      el.innerHTML = '<div class="card sub-note">No breakaway telemetry available yet.</div>';
      return;
    }
    const b = lastIntel.breakawayIntelligence;
    el.innerHTML = `
      <div class="card">
        <div class="row-between">
          <div class="card-title">Breakaway State</div>
          <span class="badge badge-info">${esc(b.state)}</span>
        </div>
        <div class="kpi-grid tabular">
          <div class="kpi"><div class="kpi-label">Gap</div><div class="kpi-val">${b.gapSec !== null ? `${b.gapSec}s` : '--'}</div></div>
          <div class="kpi"><div class="kpi-label">Trend</div><div class="kpi-val">${b.gapTrendSecPerMin !== null ? `${b.gapTrendSecPerMin > 0 ? '+' : ''}${b.gapTrendSecPerMin} s/m` : '--'}</div></div>
          <div class="kpi"><div class="kpi-label">Duration</div><div class="kpi-val">${b.durationSec}s</div></div>
          <div class="kpi"><div class="kpi-label">Est. Catch</div><div class="kpi-val">${b.estimatedCatchSec !== null ? `${b.estimatedCatchSec}s` : 'N/A'}</div></div>
        </div>
        <div class="sub-note" style="margin-top:6px">Confidence: ${esc(b.confidence)} · ${esc(b.catchEstimateReason || '')}</div>
        <div class="sub-note">${b.supportingObservations.map(esc).join(' · ')}</div>
      </div>
      <div class="card">
        <div class="card-title">Attackers (${b.detectedAttackers.length}) &amp; Breakaway Riders (${b.breakawayRiders.length})</div>
        ${
          b.breakawayRiders.length === 0 && b.detectedAttackers.length === 0
            ? '<div class="sub-note">No active breakaway riders or attackers detected.</div>'
            : [...b.breakawayRiders, ...b.detectedAttackers]
                .slice(0, 12)
                .map((r) => `<div class="sub-note tabular">• ${esc(r.displayName)}: ${r.powerW}W (${r.wkg ?? '--'} W/kg) · Gap ${r.gapSec}s</div>`)
                .join('')
        }
      </div>
    `;
  }

  function renderPerformanceTab() {
    const el = $('tab-performance');
    if (!el) return;
    if (!lastIntel) {
      el.innerHTML = '<div class="card sub-note">Waiting for live telemetry to observe performance trends.</div>';
      return;
    }
    const list = lastIntel.performanceFading?.assessments || [];
    el.innerHTML = `
      <div class="card">
        <div class="card-title">Performance Observation Notice</div>
        <div class="sub-note">Compares recent output against each rider's own observed session baseline (minimum ${lastIntel.performanceFading.minObservationWindowSec}s window). This is performance observation only and not a medical or physiological diagnosis.</div>
      </div>
      ${
        list.length === 0
          ? '<div class="card sub-note">No tracked riders available yet.</div>'
          : list
              .slice(0, 40)
              .map(
                (a) => `
            <div class="card">
              <div class="row-between">
                <strong>${esc(a.displayName)}</strong>
                <span class="badge ${a.label === 'PERFORMANCE_FADING' ? 'badge-crit' : a.label === 'POSSIBLE_PERFORMANCE_FADING' ? 'badge-warn' : 'badge-muted'}">${esc(a.label)}</span>
              </div>
              <div class="sub-note tabular">Window: ${a.observationWindowSec}s / ${a.requiredMinWindowSec}s · Confidence: ${esc(a.confidence)} · Delta: ${a.powerDeltaPct !== null ? `${a.powerDeltaPct}%` : 'N/A'}</div>
              <div class="sub-note">${(a.observedEvidence.length > 0 ? a.observedEvidence : a.limitations).map(esc).join(' ')}</div>
            </div>`
              )
              .join('')
      }
    `;
  }

  function renderLadderTab() {
    const body = $('ladderContextBody');
    if (!body) return;
    const l = lastIntel?.ladderStandings;
    if (!l || !l.available) {
      body.innerHTML = `
        <div class="card">
          <div class="row-between">
            <div class="card-title">Official Ladder Standings</div>
            <span class="badge badge-muted">UNAVAILABLE</span>
          </div>
          <div class="sub-note">Official ladder standings have not been supplied. Live pen rider counts are never treated as official ladder rankings.</div>
        </div>`;
      return;
    }

    body.innerHTML = `
      <div class="card">
        <div class="row-between">
          <div class="card-title">${esc(l.competitionName)} · ${esc(l.division)} (${esc(l.season)} R${l.round})</div>
          <span class="badge badge-info">SOURCE: ${esc(l.standingsSource)}</span>
        </div>
        <div class="kpi-grid tabular">
          <div class="kpi"><div class="kpi-label">Rank</div><div class="kpi-val">#${l.currentRank ?? '--'}</div></div>
          <div class="kpi"><div class="kpi-label">Points</div><div class="kpi-val">${l.currentPoints ?? '--'}</div></div>
          <div class="kpi"><div class="kpi-label">To Promo</div><div class="kpi-val">${l.pointsToPromotion ?? '--'}</div></div>
          <div class="kpi"><div class="kpi-label">Above Releg</div><div class="kpi-val">${l.pointsAboveRelegation ?? '--'}</div></div>
        </div>
        <div class="sub-note" style="margin-top:6px">Projection (${esc(l.projectionSource)}): ${esc(l.projectionBasis || 'Unavailable')}</div>
      </div>
      <div class="card">
        <div class="card-title">Direct Rivals (${l.directRivals.length})</div>
        ${
          l.directRivals.length === 0
            ? '<div class="sub-note">No direct rivals configured.</div>'
            : l.directRivals
                .map((d) => `<div class="sub-note tabular">#${d.rank} ${esc(d.competitorName)} (${d.points} pts) · Live: ${esc(d.liveStatus)} ${d.liveGapSec !== null ? `${d.liveGapSec}s` : ''}</div>`)
                .join('')
        }
      </div>
    `;
  }

  function renderVoiceMusicTab() {
    const el = $('tab-voice');
    if (!el) return;
    const voices = voiceCoach.getVoices();
    const caps = lastAudioCaps;
    const capText = !caps
      ? 'Checking Windows audio capabilities...'
      : caps.wasapiSupported
        ? `WASAPI supported · Eligible sessions: ${caps.eligibleMusicSessions.map((s) => `${s.processName} (${Math.round(s.volume * 100)}%)`).join(', ') || 'None detected'}`
        : `WASAPI unavailable (${caps.reason || caps.platform}); falling back to MIX WITHOUT DUCKING.`;

    el.innerHTML = `
      <div class="card">
        <div class="card-title">Voice Coach Controls</div>
        <div class="form-row">
          <label><input id="vEnabledChk" type="checkbox" ${settings.voice.enabled ? 'checked' : ''} /> Enable Voice Coach</label>
          <label><input id="vLiveChk" type="checkbox" ${settings.voice.liveCommentary ? 'checked' : ''} /> Live Commentary</label>
          <label><input id="vCritIntChk" type="checkbox" ${settings.voice.criticalInterruption ? 'checked' : ''} /> Critical Interruption</label>
          <label><input id="vStaleSupChk" type="checkbox" ${settings.voice.suppressStaleTelemetry ? 'checked' : ''} /> Suppress Stale</label>
        </div>
        <div class="form-row" style="margin-top:8px">
          <select id="vVoiceSelect" class="select">
            <option value="">Default System Voice</option>
            ${voices.map((v) => `<option value="${esc(v.name)}" ${settings.voice.voiceName === v.name ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('')}
          </select>
          <select id="vFreqSelect" class="select">
            ${SettingsApi.VALID_FREQUENCY_MODES.map((m) => `<option value="${m}" ${settings.voice.frequencyMode === m ? 'selected' : ''}>${m.replace(/_/g, ' ')}</option>`).join('')}
          </select>
          <label class="sub-note">Rate <input id="vRateInput" type="number" step="0.05" min="0.7" max="1.6" class="input input-sm" value="${settings.voice.rate}" /></label>
          <label class="sub-note">Vol <input id="vVolInput" type="number" step="0.05" min="0" max="1" class="input input-sm" value="${settings.voice.volume}" /></label>
        </div>
        <div class="btn-row" style="margin-top:8px">
          <button id="vTestBtn" type="button" class="btn btn-primary">Test Voice</button>
          <button id="vRaceBriefBtn" type="button" class="btn">Race Briefing</button>
          <button id="vPenBriefBtn" type="button" class="btn">Pen Briefing</button>
          <button id="vStopBtn" type="button" class="btn btn-danger">Stop Speech</button>
          <span id="vSpeechStatus" class="badge badge-info">${esc(
            voiceCoach.getSpeechStatus().error
              ? `${voiceCoach.getSpeechStatus().status}: ${voiceCoach.getSpeechStatus().error}`
              : voiceCoach.getSpeechStatus().status
          )}</span>
        </div>
        <div class="sub-note" style="margin-top:4px">Web Speech API uses the system default speech output device; separate physical device routing is not supported by Chromium speechSynthesis.</div>
      </div>

      <div class="card">
        <div class="card-title">Windows Music Coexistence</div>
        <div class="sub-note">${esc(capText)}</div>
        ${caps?.sharedBrowserWarning ? `<div class="sub-note" style="color:var(--yellow)">${esc(caps.sharedBrowserWarning)}</div>` : ''}
        <div class="form-row" style="margin-top:8px">
          <label><input id="mEnableChk" type="checkbox" ${settings.music.integrationEnabled ? 'checked' : ''} /> Enable Music Integration</label>
          <label><input id="mOverrideChk" type="checkbox" ${settings.music.emergencyOverride ? 'checked' : ''} /> Emergency Override</label>
          <select id="mModeSelect" class="select">
            ${SettingsApi.VALID_MUSIC_MODES.map((m) => `<option value="${m}" ${settings.music.mode === m ? 'selected' : ''}>${m.replace(/_/g, ' ')}</option>`).join('')}
          </select>
        </div>
        <div class="form-row" style="margin-top:8px">
          <label class="sub-note">Normal Duck % <input id="mNormDuck" type="number" min="0" max="95" class="input input-sm" value="${settings.music.normalDuckPct}" /></label>
          <label class="sub-note">Critical Duck % <input id="mCritDuck" type="number" min="0" max="95" class="input input-sm" value="${settings.music.criticalDuckPct}" /></label>
          <label class="sub-note">Fade Down ms <input id="mFadeDown" type="number" min="0" max="1500" class="input input-sm" value="${settings.music.fadeDownMs}" /></label>
          <label class="sub-note">Fade Up ms <input id="mFadeUp" type="number" min="0" max="2000" class="input input-sm" value="${settings.music.fadeUpMs}" /></label>
        </div>
        <div class="btn-row" style="margin-top:8px">
          <button id="mTestDuckBtn" type="button" class="btn">Test Ducking</button>
          <button id="mRestoreBtn" type="button" class="btn">Restore Music</button>
          <button id="mRefreshCapsBtn" type="button" class="btn">Refresh Audio Sessions</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">Announcement Categories &amp; Cooldowns (sec)</div>
        <div class="check-grid">
          ${SettingsApi.ANNOUNCEMENT_CATEGORIES.map(
            (c) => `
            <div class="check-item">
              <label><input type="checkbox" class="cat-chk" data-cat="${c.key}" ${settings.voice.categories[c.key] ? 'checked' : ''} /> ${esc(c.label)}</label>
              <input type="number" min="3" max="300" class="input input-sm cat-cd" data-cat="${c.key}" value="${settings.voice.cooldownsSec[c.key]}" />
            </div>`
          ).join('')}
        </div>
      </div>
    `;

    const bindVoiceChange = () => {
      const cats = { ...settings.voice.categories };
      const cds = { ...settings.voice.cooldownsSec };
      el.querySelectorAll('.cat-chk').forEach((chk) => {
        cats[chk.dataset.cat] = chk.checked;
      });
      el.querySelectorAll('.cat-cd').forEach((inp) => {
        cds[inp.dataset.cat] = Number(inp.value);
      });
      persistSettings({
        ...settings,
        voice: {
          ...settings.voice,
          enabled: $('vEnabledChk').checked,
          liveCommentary: $('vLiveChk').checked,
          criticalInterruption: $('vCritIntChk').checked,
          suppressStaleTelemetry: $('vStaleSupChk').checked,
          voiceName: $('vVoiceSelect').value,
          frequencyMode: $('vFreqSelect').value,
          rate: Number($('vRateInput').value),
          volume: Number($('vVolInput').value),
          categories: cats,
          cooldownsSec: cds,
        },
        music: {
          ...settings.music,
          integrationEnabled: $('mEnableChk').checked,
          emergencyOverride: $('mOverrideChk').checked,
          mode: $('mModeSelect').value,
          normalDuckPct: Number($('mNormDuck').value),
          criticalDuckPct: Number($('mCritDuck').value),
          fadeDownMs: Number($('mFadeDown').value),
          fadeUpMs: Number($('mFadeUp').value),
        },
      });
    };

    el.querySelectorAll('input, select').forEach((node) => node.addEventListener('change', bindVoiceChange));

    $('vTestBtn')?.addEventListener('click', () => {
      voiceCoach.enqueue({
        text: 'Universal Race Assistant voice check.',
        category: 'raceBriefing',
        priority: 'HIGH',
        onDemand: true,
        settings,
      });
      syncQuickBar();
    });
    $('vRaceBriefBtn')?.addEventListener('click', () => {
      voiceCoach.enqueue({
        text: voiceCoach.buildRaceBriefing(lastIntel),
        category: 'raceBriefing',
        priority: 'HIGH',
        onDemand: true,
        settings,
      });
    });
    $('vPenBriefBtn')?.addEventListener('click', () => {
      voiceCoach.enqueue({
        text: voiceCoach.buildPenBriefing(lastIntel),
        category: 'penBriefing',
        priority: 'HIGH',
        onDemand: true,
        settings,
      });
    });
    $('vStopBtn')?.addEventListener('click', () => {
      void voiceCoach.stopCurrent(settings).then(syncQuickBar);
    });
    $('mTestDuckBtn')?.addEventListener('click', async () => {
      await audioBridge.duck({
        announcementId: 'ura-test-duck',
        priority: 'normal',
        mode: settings.music.mode,
        duckAmountPct: settings.music.normalDuckPct,
        fadeDownMs: settings.music.fadeDownMs,
        fadeUpMs: settings.music.fadeUpMs,
      }).catch(() => {});
      setTimeout(() => {
        void audioBridge.restore({ announcementId: 'ura-test-duck', fadeUpMs: settings.music.fadeUpMs }).catch(() => {});
      }, 1200);
    });
    $('mRestoreBtn')?.addEventListener('click', () => {
      void audioBridge.restore({ force: true, fadeUpMs: settings.music.fadeUpMs }).catch(() => {});
    });
    $('mRefreshCapsBtn')?.addEventListener('click', () => {
      void refreshAudioCapabilities();
    });
  }

  function renderSettingsTab() {
    const el = $('tab-settings');
    if (!el) return;
    el.innerHTML = `
      <div class="card">
        <div class="card-title">Intelligence &amp; Threshold Settings</div>
        <div class="form-row">
          <label><input id="sIntelEnabled" type="checkbox" ${settings.intelligence.enabled ? 'checked' : ''} /> Intelligence Enabled</label>
          <label><input id="sDebugChk" type="checkbox" ${settings.intelligence.debugVisible ? 'checked' : ''} /> Show Diagnostics</label>
        </div>
        <div class="form-row" style="margin-top:8px">
          <label class="sub-note">Moderate Min <input id="sModMin" type="number" class="input input-sm" value="${settings.intelligence.threatModerateMin}" /></label>
          <label class="sub-note">High Min <input id="sHighMin" type="number" class="input input-sm" value="${settings.intelligence.threatHighMin}" /></label>
          <label class="sub-note">Critical Min <input id="sCritMin" type="number" class="input input-sm" value="${settings.intelligence.threatCriticalMin}" /></label>
          <label class="sub-note">Fading Window (s) <input id="sFadeWin" type="number" min="180" max="600" class="input input-sm" value="${settings.intelligence.fadingWindowSec}" /></label>
        </div>
        <div class="btn-row" style="margin-top:10px">
          <button id="sResetDefaultsBtn" type="button" class="btn btn-danger">Reset Plugin Defaults</button>
        </div>
      </div>
      <div class="card">
        <div class="card-title">Followed Rider &amp; Watchlist</div>
        <div class="form-row">
          <input id="sAddWatchId" type="number" min="1" class="input" placeholder="Zwift Athlete ID" />
          <button id="sAddWatchBtn" type="button" class="btn">Add &amp; Follow</button>
        </div>
        <div class="stack" style="margin-top:8px">
          ${
            (settings.intelligence.watchlistIds || []).length === 0
              ? '<div class="sub-note">No riders in watchlist.</div>'
              : (settings.intelligence.watchlistIds || [])
                  .map(
                    (id) => `
                  <div class="row-between">
                    <span class="tabular">Athlete #${id} ${settings.intelligence.followedRiderId === id ? '<span class="badge badge-ok">PRIMARY</span>' : ''}</span>
                    <div class="btn-row">
                      <button type="button" class="btn btn-sm s-set-primary" data-wid="${id}">Set Primary</button>
                      <button type="button" class="btn btn-sm btn-danger s-rem-watch" data-wid="${id}">Remove</button>
                    </div>
                  </div>`
                  )
                  .join('')
          }
        </div>
      </div>
      ${
        settings.intelligence.debugVisible && lastIntel
          ? `<div class="card"><div class="card-title">Diagnostics</div><div class="sub-note tabular">Updated: ${new Date(lastIntel.timestampMs).toISOString()} · Warnings: ${lastIntel.health.warnings.length}</div></div>`
          : ''
      }
    `;

    el.querySelectorAll('input[type="checkbox"], input[type="number"]:not(#sAddWatchId)').forEach((n) =>
      n.addEventListener('change', () => {
        persistSettings({
          ...settings,
          intelligence: {
            ...settings.intelligence,
            enabled: $('sIntelEnabled').checked,
            debugVisible: $('sDebugChk').checked,
            threatModerateMin: Number($('sModMin').value),
            threatHighMin: Number($('sHighMin').value),
            threatCriticalMin: Number($('sCritMin').value),
            fadingWindowSec: Number($('sFadeWin').value),
          },
        });
        renderSettingsTab();
      })
    );

    $('sAddWatchBtn')?.addEventListener('click', () => {
      const id = Number($('sAddWatchId')?.value);
      if (Number.isInteger(id) && id > 0) {
        followPrimaryRider(id);
        renderSettingsTab();
      }
    });
    el.querySelectorAll('.s-set-primary').forEach((b) => {
      b.addEventListener('click', () => {
        followPrimaryRider(Number(b.getAttribute('data-wid')));
        renderSettingsTab();
      });
    });
    el.querySelectorAll('.s-rem-watch').forEach((b) => {
      b.addEventListener('click', () => {
        toggleWatchlistRider(Number(b.getAttribute('data-wid')));
        renderSettingsTab();
      });
    });

    $('sResetDefaultsBtn')?.addEventListener('click', () => {
      persistSettings(SettingsApi.DEFAULT_SETTINGS);
      renderActiveTab();
    });
  }

  function renderActiveTab() {
    renderTopBar();
    const tab = settings.display.activeTab || 'live';
    if (tab === 'live') renderLiveTab();
    else if (tab === 'pen') renderPenTab();
    else if (tab === 'threats') renderThreatsTab();
    else if (tab === 'breakaways') renderBreakawaysTab();
    else if (tab === 'performance') renderPerformanceTab();
    else if (tab === 'ladder') renderLadderTab();
    else if (tab === 'voice') renderVoiceMusicTab();
    else if (tab === 'settings') renderSettingsTab();
  }

  async function refreshAudioCapabilities() {
    try {
      lastAudioCaps = await audioBridge.getCapabilities();
      voiceCoach.setAudioCapabilities(lastAudioCaps);
      if (settings.display.activeTab === 'voice') renderVoiceMusicTab();
    } catch {
      // Permission may be denied; keep UI honest
    }
  }

  let lastIntelSuccessMs = null;

  async function pollIntelligence(force = false) {
    if (!settings.intelligence.enabled || !sessionId) return;
    if (!force && typeof document !== 'undefined' && document.hidden) return;
    try {
      const snap = await callBridge('telemetry:intelligence', {
        followedRiderId: settings.intelligence.followedRiderId,
        watchlistIds: settings.intelligence.watchlistIds,
      });
      lastIntel = snap;
      lastIntelSuccessMs = Date.now();
      const tsEl = $('refreshLastUpdated');
      if (tsEl) tsEl.textContent = new Date(lastIntelSuccessMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      $('permBanner')?.classList.add('hidden');
      const bannerAlert = bannerAlerts?.pickNextAlert(snap, settings);
      if (bannerAlert) {
        void callBridge('alert:emit', bannerAlert).catch(() => {});
      }
      voiceCoach.evaluateIntelligence(snap, settings);
      renderActiveTab();
      syncQuickBar();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch race intelligence';
      const banner = $('permBanner');
      if (banner) {
        banner.textContent = msg;
        banner.classList.remove('hidden');
      }
    }
  }

  async function bootstrap() {
    try {
      const stored = await callBridge('storage:get', { key: 'uraSettings' });
      if (stored) {
        settings = SettingsApi.migrateSettings(stored);
      }
      if (settings.ladder.savedStandings) {
        await callBridge('intelligence:setLadder', { standings: settings.ladder.savedStandings }).catch(() => {});
      }
    } catch {
      // Use defaults
    }
    switchTab(settings.display.activeTab || 'live');
    syncQuickBar();
    await refreshAudioCapabilities();
    await pollIntelligence(true);
    restartPollTimer();
  }

  function restartPollTimer() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    const autoOn = settings.intelligence.autoRefresh !== false;
    const ms = Number(settings.intelligence.pollIntervalMs ?? 1500);
    const autoBtn = $('quickAutoRefreshBtn');
    const intSel = $('quickRefreshInterval');
    if (autoBtn) autoBtn.textContent = autoOn && ms > 0 ? 'Auto: ON' : 'Auto: OFF';
    if (intSel) intSel.value = autoOn && ms > 0 ? String(ms) : '0';
    if (autoOn && ms > 0) {
      pollTimer = setInterval(() => {
        void pollIntelligence(false);
      }, ms);
    }
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && settings.intelligence.autoRefresh !== false && Number(settings.intelligence.pollIntervalMs ?? 1500) > 0) {
        void pollIntelligence(true);
      }
    });
  }

  // Event bindings
  $('quickRefreshNowBtn')?.addEventListener('click', () => {
    void pollIntelligence(true);
  });

  $('quickAutoRefreshBtn')?.addEventListener('click', () => {
    const nextAuto = settings.intelligence.autoRefresh === false;
    persistSettings({
      ...settings,
      intelligence: {
        ...settings.intelligence,
        autoRefresh: nextAuto,
        pollIntervalMs: nextAuto && !settings.intelligence.pollIntervalMs ? 1500 : settings.intelligence.pollIntervalMs,
      },
    });
    restartPollTimer();
  });

  $('quickRefreshInterval')?.addEventListener('change', (e) => {
    const val = Number(e.target.value);
    persistSettings({
      ...settings,
      intelligence: {
        ...settings.intelligence,
        autoRefresh: val > 0,
        pollIntervalMs: val > 0 ? val : settings.intelligence.pollIntervalMs || 1500,
      },
    });
    restartPollTimer();
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('quickVoiceMuteBtn')?.addEventListener('click', () => {
    if (!settings.voice.enabled) {
      persistSettings({ ...settings, voice: { ...settings.voice, enabled: true, muted: false } });
    } else {
      const nextMuted = !settings.voice.muted;
      persistSettings({ ...settings, voice: { ...settings.voice, muted: nextMuted } });
      if (nextMuted) void voiceCoach.stopCurrent(settings);
    }
  });

  $('quickStopSpeechBtn')?.addEventListener('click', () => {
    void voiceCoach.stopCurrent(settings).then(syncQuickBar);
  });

  $('quickMusicBtn')?.addEventListener('click', () => {
    const nextEnabled = !settings.music.integrationEnabled;
    persistSettings({
      ...settings,
      music: { ...settings.music, integrationEnabled: nextEnabled },
    });
    if (!nextEnabled) {
      void audioBridge.restore({ force: true, fadeUpMs: settings.music.fadeUpMs }).catch(() => {});
    }
  });

  ['penSearchInput', 'penAvailFilter', 'penThreatFilter', 'penSortSelect'].forEach((id) => {
    $(id)?.addEventListener('input', renderPenTab);
    $(id)?.addEventListener('change', renderPenTab);
  });

  ['threatBandFilter', 'threatSortSelect'].forEach((id) => {
    $(id)?.addEventListener('change', renderThreatsTab);
  });

  $('ladderImportJsonBtn')?.addEventListener('click', async () => {
    const raw = $('ladderImportText')?.value || '';
    const msgEl = $('ladderImportMsg');
    try {
      const res = await callBridge('intelligence:setLadder', { format: 'json', raw });
      if (res.ok) {
        const parsed = JSON.parse(raw);
        persistSettings({ ...settings, ladder: { savedStandings: parsed } });
        if (msgEl) msgEl.textContent = 'Ladder JSON imported.';
        await pollIntelligence();
      } else if (msgEl) {
        msgEl.textContent = res.error || 'Import failed.';
      }
    } catch (err) {
      if (msgEl) msgEl.textContent = err instanceof Error ? err.message : 'Import failed.';
    }
  });

  $('ladderImportCsvBtn')?.addEventListener('click', async () => {
    const raw = $('ladderImportText')?.value || '';
    const msgEl = $('ladderImportMsg');
    try {
      const res = await callBridge('intelligence:setLadder', {
        format: 'csv',
        raw,
        meta: {
          competitionName: $('ladderCompInput')?.value || 'Club Ladder',
          division: $('ladderDivInput')?.value || 'Division 1',
          season: $('ladderSeasonInput')?.value || 'Current',
          round: Number($('ladderRoundInput')?.value || 1),
          source: 'USER_PROVIDED',
        },
      });
      if (res.ok) {
        if (msgEl) msgEl.textContent = 'Ladder CSV imported.';
        await pollIntelligence();
      } else if (msgEl) {
        msgEl.textContent = res.error || 'CSV import failed.';
      }
    } catch (err) {
      if (msgEl) msgEl.textContent = err instanceof Error ? err.message : 'CSV import failed.';
    }
  });

  $('ladderClearBtn')?.addEventListener('click', async () => {
    await callBridge('intelligence:setLadder', { format: 'clear' }).catch(() => {});
    persistSettings({ ...settings, ladder: { savedStandings: null } });
    if ($('ladderImportMsg')) $('ladderImportMsg').textContent = 'Ladder standings cleared.';
    await pollIntelligence();
  });

  let bootstrapped = false;

  const cleanup = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    for (const [reqId, pending] of pendingRequests.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Session torn down'));
      pendingRequests.delete(reqId);
    }
    void voiceCoach.teardown(settings);
    bannerAlerts?.reset();
    sessionId = null;
    bootstrapped = false;
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'fs-host:hello' && typeof msg.sessionId === 'string' && msg.sessionId.length > 0) {
      sessionId = msg.sessionId;
      bootstrapped = false;
      window.parent.postMessage({ type: 'fs-plugin:ready', sessionId }, '*');
      return;
    }
    if (msg.type === 'fs-host:init' && typeof msg.sessionId === 'string' && msg.sessionId === sessionId) {
      if (!bootstrapped) {
        bootstrapped = true;
        void bootstrap();
      }
      return;
    }
    if (msg.type === 'fs-host:teardown') {
      if (!msg.sessionId || msg.sessionId === sessionId) {
        cleanup();
      }
      return;
    }
    if (msg.type === 'fs-host:response' && typeof msg.requestId === 'string') {
      if (!sessionId || msg.sessionId !== sessionId) return;
      const pending = pendingRequests.get(msg.requestId);
      if (!pending || pending.sessionId !== sessionId) return;
      clearTimeout(pending.timer);
      pendingRequests.delete(msg.requestId);
      if (msg.ok) pending.resolve(msg.result);
      else pending.reject(new Error(msg.error || 'Host bridge error'));
    }
  });

  window.addEventListener('pagehide', cleanup);
  window.addEventListener('beforeunload', cleanup);
})();
