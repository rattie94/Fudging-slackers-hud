(function () {
  'use strict';

  const Engine = window.TttTacticalEngine;
  const Voice = window.TttVoiceManager;
  const DirectConnect = window.TttDirectConnect;
  let sessionId = null;
  let config = Engine.sanitizeConfig(Engine.DEFAULT_CONFIG);
  let voiceConfig = Voice.sanitizeVoiceConfig(Voice.DEFAULT_VOICE_CONFIG);
  const voiceMgr = Voice.createVoiceManager();
  let tracker = Engine.createRuntimeTracker();
  let squadState = DirectConnect.createDirectConnectState();
  let lastTelemetry = null;
  let cfgOpen = false;
  let dcExpanded = true;
  let dcPollTimer = null;
  let dcLocalError = '';
  let dcCopyTimer = null;

  const $ = (id) => document.getElementById(id);

  function postBridge(capability, requestId, payload) {
    if (!sessionId) return;
    window.parent.postMessage(
      {
        type: 'fs-plugin:request',
        sessionId,
        requestId,
        capability,
        payload: payload || {},
      },
      '*'
    );
  }

  function saveConfig(next, nextVoice) {
    config = Engine.sanitizeConfig(next);
    if (nextVoice) {
      voiceConfig = Voice.sanitizeVoiceConfig(nextVoice);
    }
    syncConfigInputs();
    postBridge('storage:set', 'save-cfg', {
      key: 'tttConfig',
      value: { ...config, voice: voiceConfig },
    });
    render();
  }

  function syncConfigInputs() {
    if ($('cfgTeamName')) $('cfgTeamName').value = config.teamName;
    if ($('cfgTeamSize')) $('cfgTeamSize').value = String(config.targetTeamSize);
    if ($('cfgMode')) $('cfgMode').value = config.rosterMode;
    if ($('cfgScoring')) $('cfgScoring').value = String(config.scoringWheel);
    if ($('cfgWkg')) $('cfgWkg').value = String(config.targetWkg);
    if ($('cfgCooldown')) $('cfgCooldown').value = String(config.alertCooldownSec);
    if ($('cfgTag')) $('cfgTag').value = config.clubTag;
    if ($('cfgRoster')) {
      $('cfgRoster').value = config.rosterEntries
        .map((e) => (e.id ? String(e.id) : e.name))
        .join(', ');
    }
    if ($('cfgTagWrap')) $('cfgTagWrap').classList.toggle('hidden', config.rosterMode !== 'tag');
    if ($('cfgRosterWrap')) $('cfgRosterWrap').classList.toggle('hidden', config.rosterMode !== 'roster');
    if ($('cfgAlertsBtn')) {
      $('cfgAlertsBtn').textContent = config.alertsEnabled ? 'Alerts: ON' : 'Alerts: OFF';
      $('cfgAlertsBtn').classList.toggle('btn-active', config.alertsEnabled);
    }
    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.classList.toggle('btn-active', Number(btn.getAttribute('data-sec')) === config.pullTargetSec);
    });
    const vState = voiceMgr.getState();
    if ($('voiceQuickBtn')) {
      $('voiceQuickBtn').textContent = !vState.supported
        ? 'Voice N/A'
        : voiceConfig.voiceEnabled
          ? 'Voice: ON'
          : 'Voice: OFF';
      $('voiceQuickBtn').classList.toggle('btn-active', vState.supported && voiceConfig.voiceEnabled);
    }
    if ($('silenceBtn')) {
      $('silenceBtn').classList.toggle('hidden', !vState.supported || !voiceConfig.voiceEnabled);
    }
    if ($('cfgVoiceName')) {
      const sel = $('cfgVoiceName');
      const curVal = voiceConfig.voiceName;
      sel.innerHTML = '<option value="">System Default</option>';
      for (const v of vState.voices) {
        const opt = document.createElement('option');
        opt.value = v.name;
        opt.textContent = v.name + (v.lang ? ' (' + v.lang + ')' : '');
        sel.appendChild(opt);
      }
      sel.value = curVal;
    }
    if ($('cfgVoiceCooldown')) $('cfgVoiceCooldown').value = String(voiceConfig.voiceCooldownSec);
    if ($('cfgVoiceRate')) $('cfgVoiceRate').value = String(voiceConfig.voiceRate);
    if ($('cfgVoiceVolume')) $('cfgVoiceVolume').value = String(Math.round(voiceConfig.voiceVolume * 100));
    document.querySelectorAll('.vcat-btn').forEach((btn) => {
      const cat = btn.getAttribute('data-cat');
      btn.classList.toggle('btn-active', Boolean(voiceConfig.voiceCategories[cat]));
    });
  }

  function badgeClass(status) {
    if (status === 'COHESIVE') return 'badge badge-cohesive';
    if (status === 'AT_RISK') return 'badge badge-risk';
    if (status === 'SPLITTING') return 'badge badge-split';
    if (status === 'SOLO') return 'badge badge-solo';
    return 'badge badge-wait';
  }

  function tacticalToneClass(code) {
    if (code === 'REGROUP' || code === 'EASE_PACE') return 'card tactical-card tone-danger';
    if (code === 'CLOSE_GAP' || code === 'ROTATE_NOW' || code === 'PREPARE_ROTATE') return 'card tactical-card tone-warn';
    if (code === 'GATHER_DATA') return 'card tactical-card tone-muted';
    return 'card tactical-card tone-info';
  }

  function render() {
    const snap = Engine.evaluateDashboard(lastTelemetry, config, tracker, Date.now());
    const evCtx = Engine.evaluateEventContext(lastTelemetry, config);
    const { overview, paceline, tactical, leaderboard, pendingAlerts } = snap;

    // Compact Event Context bar
    const evTitle = $('evTitle');
    const evMeta = $('evMeta');
    const evBadge = $('evBadge');
    const evPenSelect = $('evPenSelect');
    const evWarn = $('evWarn');
    if (evTitle && evMeta && evBadge && evPenSelect && evWarn) {
      if (evCtx.state === 'permission_unavailable') {
        evTitle.textContent = 'Event Context Unavailable';
        evMeta.textContent = 'telemetry:event permission not granted';
        evBadge.className = 'badge badge-wait';
        evBadge.textContent = 'NO PERM';
        evPenSelect.classList.add('hidden');
        evWarn.textContent = evCtx.warning || '';
        evWarn.classList.toggle('hidden', !evCtx.warning);
      } else if (evCtx.state === 'no_event') {
        evTitle.textContent = 'No Active Zwift Event';
        evMeta.textContent = evCtx.activePen ? 'Manual Pen: ' + evCtx.activePen : 'Select an event in Race Overview';
        evBadge.className = 'badge badge-wait';
        evBadge.textContent = 'NO EVENT';
        evPenSelect.classList.add('hidden');
        evWarn.classList.add('hidden');
      } else {
        evTitle.textContent = evCtx.eventName;
        const startStr = evCtx.penStartTimeOslo ? evCtx.penStartTimeOslo + ' Oslo' : 'Start unavailable';
        const entStr = evCtx.entrantCount !== null ? evCtx.entrantCount + ' event entrants' : 'Entrants unavailable';
        const penStr = evCtx.activePen ? 'Pen ' + evCtx.activePen + ' (' + evCtx.penSelectionMode + ')' : 'No pen selected';
        evMeta.textContent = penStr + ' · ' + startStr + ' · ' + entStr;
        evBadge.className = evCtx.isTtt ? 'badge badge-cohesive' : evCtx.state === 'uncertain' ? 'badge badge-risk' : 'badge badge-solo';
        evBadge.textContent = String(evCtx.inferredFormat).toUpperCase() + ' · ' + evCtx.confidence;

        if (evCtx.subgroups.length > 0) {
          evPenSelect.classList.remove('hidden');
          evPenSelect.innerHTML = '';
          const autoOpt = document.createElement('option');
          autoOpt.value = '';
          autoOpt.textContent = 'Pen: Auto';
          evPenSelect.appendChild(autoOpt);
          for (const sg of evCtx.subgroups) {
            const opt = document.createElement('option');
            opt.value = sg.pen;
            opt.textContent = 'Pen ' + sg.pen + (sg.startTimeOslo ? ' (' + sg.startTimeOslo.slice(0, 5) + ')' : '');
            evPenSelect.appendChild(opt);
          }
          evPenSelect.value = config.selectedPen || '';
        } else {
          evPenSelect.classList.add('hidden');
        }

        evWarn.textContent = evCtx.warning || '';
        evWarn.classList.toggle('hidden', !evCtx.warning);
      }
    }

    $('teamName').textContent = overview.teamName;
    $('teamMeta').textContent =
      overview.rosterMode.toUpperCase() +
      ' MODE · SCORING ' +
      paceline.scoringWheelLabel +
      (overview.rosterMode === 'auto' ? ' (INFERRED)' : '');
    const ob = $('overallBadge');
    ob.className = badgeClass(overview.overallStatus);
    ob.textContent = overview.overallStatus;

    $('kpiRiders').textContent = overview.togetherRiderCount + '/' + overview.targetTeamSize;
    $('kpiSpeed').textContent = overview.teamSpeedKmh !== null ? overview.teamSpeedKmh.toFixed(1) + ' kph' : '--';
    $('kpiPower').textContent = overview.teamAvgPowerW !== null ? overview.teamAvgPowerW + ' W' : '--';
    $('kpiWkg').textContent = overview.teamAvgWkg !== null ? overview.teamAvgWkg.toFixed(2) : '--';

    $('tacticalCard').className = tacticalToneClass(tactical.code);
    $('tacHeadline').textContent = tactical.headline;
    $('tacConf').textContent = tactical.confidence + ' CONF';
    $('tacReason').textContent = tactical.reason;
    $('tacAction').textContent = 'Action: ' + tactical.action;
    $('tacTarget').textContent = 'Tgt ' + tactical.effectiveTargetWkg.toFixed(1) + ' W/kg';

    $('pullTimer').textContent =
      'Pull #' + (paceline.rotationCount + 1) + ' · ' + paceline.pullElapsedSec + 's / ' + paceline.pullTargetSec + 's';
    $('pullBar').style.width = paceline.pullProgressPct + '%';
    $('metaCohesion').textContent = paceline.cohesionPct !== null ? paceline.cohesionPct + '%' : '--';
    $('metaSpread').textContent = paceline.powerSpreadWkg !== null ? paceline.powerSpreadWkg.toFixed(2) : '--';
    $('metaNext').textContent = paceline.nextRiderName ? paceline.nextRiderName.split(' ')[0] : '--';

    $('lbTitle').textContent = 'Rider Leaderboard (' + leaderboard.length + ')';
    const listEl = $('riderList');
    listEl.innerHTML = '';

    if (leaderboard.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sub-meta';
      empty.textContent = 'No riders matched in current mode.';
      listEl.appendChild(empty);
    } else {
      for (const r of leaderboard) {
        const row = document.createElement('div');
        row.className =
          'rider-row' +
          (r.status === 'pulling' ? ' is-pulling' : r.status === 'dropped' ? ' is-dropped' : '');

        const left = document.createElement('div');
        left.className = 'rider-left';

        const pos = document.createElement('div');
        pos.className = 'rider-pos tabular';
        pos.textContent = '#' + r.position;

        const info = document.createElement('div');
        info.style.minWidth = '0';

        const nameEl = document.createElement('div');
        nameEl.className = 'rider-name';
        nameEl.textContent = r.name;

        const tags = document.createElement('div');
        tags.className = 'rider-tags';

        const st = document.createElement('span');
        st.className = 'tag-pill st-' + r.status;
        st.textContent = r.status.replace('_', ' ');
        tags.appendChild(st);

        if (r.isScoringWheel) {
          const sc = document.createElement('span');
          sc.className = 'tag-pill st-score';
          sc.textContent = 'SCORE';
          tags.appendChild(sc);
        }
        if (r.membership === 'inferred') {
          const inf = document.createElement('span');
          inf.className = 'tag-pill st-inferred';
          inf.textContent = 'INFERRED';
          tags.appendChild(inf);
        }

        info.appendChild(nameEl);
        info.appendChild(tags);
        left.appendChild(pos);
        left.appendChild(info);

        const right = document.createElement('div');
        right.className = 'rider-right';

        const sitBtn = document.createElement('button');
        sitBtn.type = 'button';
        sitBtn.className = 'btn' + (r.isSittingIn ? ' btn-active' : '');
        sitBtn.textContent = r.isSittingIn ? 'SIT' : 'IN';
        sitBtn.addEventListener('click', () => {
          const exists = config.sitInKeys.includes(r.key);
          const sitInKeys = exists
            ? config.sitInKeys.filter((k) => k !== r.key)
            : config.sitInKeys.concat(r.key);
          saveConfig({ ...config, sitInKeys });
        });

        const metrics = document.createElement('div');
        metrics.className = 'rider-metrics tabular';

        const pwr = document.createElement('div');
        pwr.className = 'rider-power';
        pwr.textContent =
          (r.wkg !== null ? r.wkg.toFixed(1) + ' w/kg' : '--') +
          (r.powerW !== null ? ' · ' + r.powerW + 'W' : '');

        const gap = document.createElement('div');
        gap.className =
          'rider-gap' +
          (r.gapTrend === 'OPENING' ? ' trend-open' : r.gapTrend === 'CLOSING' ? ' trend-close' : '');
        const gapStr = r.gapSec !== null ? (r.gapSec === 0 ? '0.0s' : '+' + r.gapSec.toFixed(1) + 's') : '--';
        const estStr = r.estGapM !== null ? ' (~' + r.estGapM + 'm)' : '';
        gap.textContent = gapStr + estStr + ' · ' + r.gapTrend;

        metrics.appendChild(pwr);
        metrics.appendChild(gap);
        right.appendChild(sitBtn);
        right.appendChild(metrics);

        row.appendChild(left);
        row.appendChild(right);
        listEl.appendChild(row);
      }
    }

    for (let i = 0; i < pendingAlerts.length; i += 1) {
      postBridge('alert:emit', 'alert-' + Date.now() + '-' + i, pendingAlerts[i]);
    }
    voiceMgr.evaluateAndAnnounce(snap, evCtx, voiceConfig, Date.now());
    renderDirectConnect();
  }

  let refreshAutoEnabled = true;
  let refreshIntervalMs = 2000;
  let lastTttUpdatedMs = null;

  function updateTttRefreshBadge() {
    const el = $('tttRefreshStatus');
    if (!el) return;
    if (!lastTttUpdatedMs) {
      el.textContent = '--:--:--';
      return;
    }
    const clock = new Date(lastTttUpdatedMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const age = Date.now() - lastTttUpdatedMs;
    const state = !refreshAutoEnabled || refreshIntervalMs <= 0 ? 'MANUAL' : age > Math.max(12000, refreshIntervalMs * 2.5) ? 'STALE' : 'LIVE';
    el.textContent = `${state} ${clock}`;
  }

  function startSquadPolling() {
    stopSquadPolling();
    const autoBtn = $('tttAutoRefreshBtn');
    const intSel = $('tttRefreshInterval');
    if (autoBtn) autoBtn.textContent = refreshAutoEnabled && refreshIntervalMs > 0 ? 'Auto: ON' : 'Auto: OFF';
    if (intSel) intSel.value = refreshAutoEnabled && refreshIntervalMs > 0 ? String(refreshIntervalMs) : '0';
    if (!sessionId || squadState.permissionDenied) return;
    postBridge('squad:get', 'dc-get', {});
    if (!refreshAutoEnabled || refreshIntervalMs <= 0) return;
    dcPollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (sessionId && !squadState.permissionDenied) {
        postBridge('squad:get', 'dc-get', {});
      }
      updateTttRefreshBadge();
    }, refreshIntervalMs);
  }

  function stopSquadPolling() {
    if (dcPollTimer) {
      clearInterval(dcPollTimer);
      dcPollTimer = null;
    }
  }

  function renderDirectConnect() {
    const dcBadge = $('dcBadge');
    const dcMeta = $('dcMeta');
    const dcRoomBadge = $('dcRoomBadge');
    const dcCopyBtn = $('dcCopyBtn');
    const dcNotice = $('dcNotice');
    const dcError = $('dcError');
    const dcPanel = $('dcPanel');
    const dcControls = document.querySelector('.dc-controls');
    const dcRoomInput = $('dcRoomInput');
    const dcGenBtn = $('dcGenBtn');
    const dcRoleSelect = $('dcRoleSelect');
    const dcJoinBtn = $('dcJoinBtn');
    const dcLeaveBtn = $('dcLeaveBtn');
    const dcCalloutRow = $('dcCalloutRow');
    const dcPeersWrap = $('dcPeersWrap');
    const dcPeerList = $('dcPeerList');
    const dcPeersTitle = $('dcPeersTitle');
    const dcFeedWrap = $('dcFeedWrap');
    const dcCalloutFeed = $('dcCalloutFeed');
    if (!dcBadge || !dcMeta || !dcPanel) return;

    if (squadState.permissionDenied) {
      dcBadge.className = 'badge badge-wait';
      dcBadge.textContent = 'NO PERM';
      dcMeta.textContent = 'squad:sync permission not granted';
      if (dcRoomBadge) dcRoomBadge.classList.add('hidden');
      if (dcCopyBtn) dcCopyBtn.classList.add('hidden');
      if (dcNotice) {
        dcNotice.textContent = squadState.permissionReason || 'Grant squad:sync in Settings Hub -> Plugins to use Direct Connect.';
        dcNotice.classList.remove('hidden');
      }
      if (dcError) dcError.classList.add('hidden');
      dcPanel.classList.add('hidden');
      return;
    }

    dcPanel.classList.toggle('hidden', !dcExpanded);

    if (squadState.hostOwnedActive) {
      dcBadge.className = 'badge badge-solo';
      dcBadge.textContent = 'HOST ROOM';
    } else if (squadState.connected) {
      dcBadge.className = 'badge badge-cohesive';
      dcBadge.textContent = 'LIVE';
    } else if (squadState.connecting) {
      dcBadge.className = 'badge badge-risk';
      dcBadge.textContent = 'JOINING';
    } else {
      dcBadge.className = 'badge badge-wait';
      dcBadge.textContent = 'OFFLINE';
    }

    const latPart = squadState.latencyMs !== null ? ' · ' + squadState.latencyMs + 'ms' : '';
    const statusWord = squadState.connected
      ? 'Connected (' + squadState.role + ')'
      : squadState.connecting
        ? 'Connecting'
        : 'Disconnected';
    dcMeta.textContent = statusWord + ' · ' + squadState.peerCount + (squadState.peerCount === 1 ? ' peer' : ' peers') + latPart;

    const showRoom = Boolean(squadState.roomCode && (squadState.connected || squadState.connecting));
    if (dcRoomBadge) {
      dcRoomBadge.textContent = squadState.roomCode || '---';
      dcRoomBadge.classList.toggle('hidden', !showRoom);
    }
    if (dcCopyBtn) {
      dcCopyBtn.classList.toggle('hidden', !showRoom);
    }

    if (dcNotice) {
      if (squadState.hostOwnedActive) {
        dcNotice.textContent = 'Host Settings Hub room active (read-only). Leave from Settings Hub to switch rooms.';
        dcNotice.classList.remove('hidden');
      } else {
        dcNotice.classList.add('hidden');
      }
    }

    const errText = dcLocalError || squadState.lastError || '';
    if (dcError) {
      dcError.textContent = errText;
      dcError.classList.toggle('hidden', !errText);
    }

    const lockControls = Boolean(squadState.hostOwnedActive);
    if (dcRoomInput) dcRoomInput.disabled = lockControls;
    if (dcGenBtn) dcGenBtn.disabled = lockControls;
    if (dcRoleSelect) {
      dcRoleSelect.disabled = lockControls;
      if (document.activeElement !== dcRoleSelect) {
        dcRoleSelect.value = DirectConnect.sanitizeRole(squadState.role);
      }
    }
    if (dcJoinBtn) dcJoinBtn.disabled = lockControls;
    const canLeave = Boolean(squadState.ownedByPlugin && (squadState.connected || squadState.connecting));
    if (dcLeaveBtn) dcLeaveBtn.classList.toggle('hidden', !canLeave);
    if (dcControls) dcControls.classList.toggle('has-leave', canLeave);

    if (dcCalloutRow) {
      dcCalloutRow.classList.toggle('hidden', !squadState.connected || squadState.hostOwnedActive);
    }

    if (dcPeersWrap && dcPeerList && dcPeersTitle) {
      dcPeersWrap.classList.toggle('hidden', !squadState.connected);
      dcPeersTitle.textContent = 'Connected Riders (' + squadState.members.length + ')';
      dcPeerList.innerHTML = '';
      if (squadState.connected && squadState.members.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sub-meta';
        empty.textContent = 'Waiting for peer telemetry...';
        dcPeerList.appendChild(empty);
      } else {
        for (const m of squadState.members) {
          const row = document.createElement('div');
          row.className = 'dc-peer-row';

          const left = document.createElement('div');
          left.className = 'dc-peer-left';

          const nameEl = document.createElement('span');
          nameEl.className = 'dc-peer-name';
          nameEl.textContent = m.name;

          const rolePill = document.createElement('span');
          rolePill.className = 'tag-pill dc-role-' + m.role;
          rolePill.textContent = m.role.toUpperCase();

          const livePill = document.createElement('span');
          livePill.className = 'tag-pill ' + (m.isStale ? 'st-dropped' : 'st-together');
          livePill.textContent = m.isStale ? 'STALE' : 'LIVE';

          left.appendChild(nameEl);
          left.appendChild(rolePill);
          left.appendChild(livePill);

          const metrics = document.createElement('div');
          metrics.className = 'dc-peer-metrics tabular';
          const pwrStr = m.powerW !== null ? m.powerW + 'W' : '--';
          const wkgStr = m.wkg !== null ? m.wkg.toFixed(1) + ' W/kg' : '--';
          const wpStr = m.wPrimePct !== null ? " · W' " + m.wPrimePct + '%' : '';
          const gapStr = m.gapSec !== null ? ' · Peer gap ' + (m.gapSec >= 0 ? '+' : '') + m.gapSec + 's' : '';
          metrics.textContent = pwrStr + ' · ' + wkgStr + wpStr + gapStr;

          row.appendChild(left);
          row.appendChild(metrics);
          dcPeerList.appendChild(row);
        }
      }
    }

    if (dcFeedWrap && dcCalloutFeed) {
      dcFeedWrap.classList.toggle('hidden', squadState.calloutFeed.length === 0);
      dcCalloutFeed.innerHTML = '';
      for (const item of squadState.calloutFeed) {
        const row = document.createElement('div');
        row.className = 'dc-feed-item';
        const who = document.createElement('span');
        who.className = 'dc-feed-who';
        who.textContent = item.memberName;
        const txt = document.createElement('span');
        txt.className = 'dc-feed-txt';
        txt.textContent = item.text;
        row.appendChild(who);
        row.appendChild(txt);
        dcCalloutFeed.appendChild(row);
      }
    }
  }

  function bindUi() {
    $('toggleCfgBtn').addEventListener('click', () => {
      cfgOpen = !cfgOpen;
      $('cfgPanel').classList.toggle('hidden', !cfgOpen);
    });
    $('cfgTeamName').addEventListener('change', (ev) => saveConfig({ ...config, teamName: ev.target.value }));
    $('cfgTeamSize').addEventListener('change', (ev) => saveConfig({ ...config, targetTeamSize: Number(ev.target.value) }));
    $('cfgMode').addEventListener('change', (ev) => saveConfig({ ...config, rosterMode: ev.target.value }));
    $('cfgScoring').addEventListener('change', (ev) => saveConfig({ ...config, scoringWheel: Number(ev.target.value) }));
    $('cfgWkg').addEventListener('change', (ev) => saveConfig({ ...config, targetWkg: Number(ev.target.value) }));
    $('cfgCooldown').addEventListener('change', (ev) => saveConfig({ ...config, alertCooldownSec: Number(ev.target.value) }));
    $('cfgTag').addEventListener('change', (ev) => saveConfig({ ...config, clubTag: ev.target.value }));
    $('cfgRoster').addEventListener('change', (ev) => {
      const rosterEntries = String(ev.target.value || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      saveConfig({ ...config, rosterEntries });
    });
    $('cfgAlertsBtn').addEventListener('click', () => {
      saveConfig({ ...config, alertsEnabled: !config.alertsEnabled });
    });
    if ($('evPenSelect')) {
      $('evPenSelect').addEventListener('change', (ev) => {
        const val = String(ev.target.value || '').trim();
        saveConfig({ ...config, selectedPen: val || null });
      });
    }
    if ($('voiceQuickBtn')) {
      $('voiceQuickBtn').addEventListener('click', () => {
        const nextEnabled = !voiceConfig.voiceEnabled;
        if (!nextEnabled) voiceMgr.silence();
        saveConfig(config, { ...voiceConfig, voiceEnabled: nextEnabled });
      });
    }
    if ($('silenceBtn')) {
      $('silenceBtn').addEventListener('click', () => voiceMgr.silence());
    }
    if ($('cfgVoiceName')) {
      $('cfgVoiceName').addEventListener('change', (ev) => {
        saveConfig(config, { ...voiceConfig, voiceName: ev.target.value });
      });
    }
    if ($('cfgVoiceCooldown')) {
      $('cfgVoiceCooldown').addEventListener('change', (ev) => {
        saveConfig(config, { ...voiceConfig, voiceCooldownSec: Number(ev.target.value) });
      });
    }
    if ($('cfgVoiceRate')) {
      $('cfgVoiceRate').addEventListener('change', (ev) => {
        saveConfig(config, { ...voiceConfig, voiceRate: Number(ev.target.value) });
      });
    }
    if ($('cfgVoiceVolume')) {
      $('cfgVoiceVolume').addEventListener('change', (ev) => {
        saveConfig(config, { ...voiceConfig, voiceVolume: Number(ev.target.value) / 100 });
      });
    }
    document.querySelectorAll('.vcat-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cat = btn.getAttribute('data-cat');
        saveConfig(config, {
          ...voiceConfig,
          voiceCategories: {
            ...voiceConfig.voiceCategories,
            [cat]: !voiceConfig.voiceCategories[cat],
          },
        });
      });
    });
    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        saveConfig({ ...config, pullTargetSec: Number(btn.getAttribute('data-sec')) });
      });
    });
    $('rotateBtn').addEventListener('click', () => {
      const snap = Engine.evaluateDashboard(lastTelemetry, config, tracker, Date.now());
      if (snap.leaderboard.length < 2) return;
      const keys = snap.leaderboard.map((r) => r.key);
      const front = keys.shift();
      keys.push(front);
      saveConfig({ ...config, customOrder: keys });
    });

    if ($('dcToggleBtn')) {
      $('dcToggleBtn').addEventListener('click', () => {
        dcExpanded = !dcExpanded;
        renderDirectConnect();
      });
    }
    if ($('dcCopyBtn')) {
      $('dcCopyBtn').addEventListener('click', () => {
        if (!squadState.roomCode) return;
        const text = squadState.roomCode;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text).catch(() => {});
        }
        $('dcCopyBtn').textContent = 'Copied';
        if (dcCopyTimer) clearTimeout(dcCopyTimer);
        dcCopyTimer = setTimeout(() => {
          if ($('dcCopyBtn')) $('dcCopyBtn').textContent = 'Copy';
        }, 1400);
      });
    }
    if ($('dcGenBtn')) {
      $('dcGenBtn').addEventListener('click', () => {
        dcLocalError = '';
        postBridge('squad:generateCode', 'dc-gen', {});
      });
    }
    if ($('dcRoleSelect')) {
      $('dcRoleSelect').addEventListener('change', (ev) => {
        squadState = { ...squadState, role: DirectConnect.sanitizeRole(ev.target.value) };
      });
    }
    if ($('dcJoinBtn')) {
      $('dcJoinBtn').addEventListener('click', () => {
        const clean = DirectConnect.sanitizeRoomCode($('dcRoomInput') ? $('dcRoomInput').value : '');
        if ($('dcRoomInput')) $('dcRoomInput').value = clean;
        if (!DirectConnect.isValidRoomCode(clean)) {
          dcLocalError = 'Enter a valid room code (3-24 chars: A-Z, 0-9, -, _).';
          renderDirectConnect();
          return;
        }
        dcLocalError = '';
        const role = DirectConnect.sanitizeRole($('dcRoleSelect') ? $('dcRoleSelect').value : squadState.role);
        postBridge('squad:join', 'dc-join', { roomCode: clean, role });
      });
    }
    if ($('dcLeaveBtn')) {
      $('dcLeaveBtn').addEventListener('click', () => {
        dcLocalError = '';
        postBridge('squad:leave', 'dc-leave', {});
      });
    }
    const sendCallout = (rawText) => {
      const check = DirectConnect.canPublishCallout(squadState, rawText, Date.now());
      if (!check.ok) {
        dcLocalError = check.reason;
        renderDirectConnect();
        return;
      }
      dcLocalError = '';
      squadState = DirectConnect.markCalloutPublished(squadState, check.cleanText, Date.now());
      postBridge('squad:callout', 'dc-callout', { callout: check.cleanText });
    };
    if ($('dcSendCalloutBtn')) {
      $('dcSendCalloutBtn').addEventListener('click', () => {
        const input = $('dcCalloutInput');
        const raw = input ? input.value : '';
        sendCallout(raw);
        if (input && !dcLocalError) input.value = '';
      });
    }
    if ($('dcCalloutInput')) {
      $('dcCalloutInput').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const raw = ev.target.value || '';
          sendCallout(raw);
          if (!dcLocalError) ev.target.value = '';
        }
      });
    }
    if ($('dcSyncBtn')) {
      $('dcSyncBtn').addEventListener('click', () => {
        sendCallout(DirectConnect.buildTttSyncPayload(config));
      });
    }
  }

  bindUi();
  syncConfigInputs();
  render();

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'fs-host:hello') {
      sessionId = msg.sessionId;
      window.parent.postMessage({ type: 'fs-plugin:ready', sessionId }, '*');
      return;
    }

    if (msg.type === 'fs-host:init') {
      if (msg.settings && typeof msg.settings === 'object') {
        config = Engine.sanitizeConfig({
          ...config,
          teamName: msg.settings.defaultTeamName ?? config.teamName,
          targetTeamSize: msg.settings.defaultTargetTeamSize ?? config.targetTeamSize,
          targetWkg: msg.settings.defaultTargetWkg ?? config.targetWkg,
          pullTargetSec: msg.settings.defaultPullSec ?? config.pullTargetSec,
          alertsEnabled: msg.settings.alertsEnabled ?? config.alertsEnabled,
          alertCooldownSec: msg.settings.alertCooldownSec ?? config.alertCooldownSec,
        });
        syncConfigInputs();
      }
      $('statusFoot').textContent = 'Connected to Host Capability Broker';
      postBridge('storage:get', 'init-cfg', { key: 'tttConfig' });
      postBridge('telemetry:get', 'init-tel', {});
      startSquadPolling();
      return;
    }

    if (msg.type === 'fs-host:telemetry') {
      lastTelemetry = msg.telemetry;
      lastTttUpdatedMs = Date.now();
      updateTttRefreshBadge();
      render();
      return;
    }

    if (msg.type === 'fs-host:response') {
      if (msg.requestId === 'init-tel' && msg.ok) {
        lastTelemetry = msg.result;
        lastTttUpdatedMs = Date.now();
        updateTttRefreshBadge();
        render();
      } else if (msg.requestId === 'init-cfg' && msg.ok && msg.result && typeof msg.result === 'object') {
        config = Engine.sanitizeConfig({ ...config, ...msg.result });
        if (msg.result.voice && typeof msg.result.voice === 'object') {
          voiceConfig = Voice.sanitizeVoiceConfig({ ...voiceConfig, ...msg.result.voice });
        }
        syncConfigInputs();
        render();
      } else if (msg.requestId === 'dc-get' || msg.requestId === 'dc-join' || msg.requestId === 'dc-leave') {
        if (msg.ok && msg.result) {
          squadState = DirectConnect.applySquadSnapshot(squadState, msg.result, Date.now());
          if (msg.requestId === 'dc-join' && squadState.roomCode && $('dcRoomInput')) {
            $('dcRoomInput').value = squadState.roomCode;
          }
          dcLocalError = '';
        } else if (!msg.ok) {
          squadState = DirectConnect.applySquadError(squadState, msg.error);
          if (squadState.permissionDenied) {
            stopSquadPolling();
          }
        }
        renderDirectConnect();
      } else if (msg.requestId === 'dc-gen') {
        if (msg.ok && typeof msg.result === 'string' && $('dcRoomInput')) {
          $('dcRoomInput').value = DirectConnect.sanitizeRoomCode(msg.result);
          dcLocalError = '';
        } else if (!msg.ok) {
          squadState = DirectConnect.applySquadError(squadState, msg.error);
        }
        renderDirectConnect();
      } else if (msg.requestId === 'dc-callout') {
        if (!msg.ok) {
          squadState = DirectConnect.applySquadError(squadState, msg.error);
          renderDirectConnect();
        } else {
          postBridge('squad:get', 'dc-get', {});
        }
      }
      return;
    }

    if (msg.type === 'fs-host:teardown') {
      sessionId = null;
      stopSquadPolling();
      squadState = DirectConnect.resetForTeardown(squadState);
      voiceMgr.silence();
      renderDirectConnect();
      $('statusFoot').textContent = 'Session torn down';
    }
  });

  $('tttRefreshNowBtn')?.addEventListener('click', () => {
    if (!sessionId) return;
    postBridge('telemetry:get', 'init-tel', {});
    if (!squadState.permissionDenied) postBridge('squad:get', 'dc-get', {});
  });
  $('tttAutoRefreshBtn')?.addEventListener('click', () => {
    refreshAutoEnabled = !refreshAutoEnabled;
    startSquadPolling();
  });
  $('tttRefreshInterval')?.addEventListener('change', (e) => {
    const val = Number(e.target.value);
    refreshAutoEnabled = val > 0;
    if (val > 0) refreshIntervalMs = val;
    startSquadPolling();
  });
})();
