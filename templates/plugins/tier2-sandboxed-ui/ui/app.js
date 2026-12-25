let sessionId = null;

function renderTelemetry(telemetry) {
  const watching = telemetry && telemetry.watching ? telemetry.watching : {};
  const powerEl = document.getElementById('power');
  const hrEl = document.getElementById('hr');
  if (powerEl) {
    powerEl.textContent = typeof watching.power === 'number' ? `${Math.round(watching.power)} W` : '-- W';
  }
  if (hrEl) {
    hrEl.textContent = typeof watching.heartrate === 'number' ? `${Math.round(watching.heartrate)} bpm` : '-- bpm';
  }
}

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'fs-host:hello') {
    sessionId = msg.sessionId;
    window.parent.postMessage({ type: 'fs-plugin:ready', sessionId }, '*');
    return;
  }

  if (msg.type === 'fs-host:init') {
    const titleEl = document.getElementById('title');
    const statusEl = document.getElementById('status');
    if (titleEl && msg.settings && typeof msg.settings.title === 'string') {
      titleEl.textContent = msg.settings.title;
    }
    if (statusEl) {
      statusEl.textContent = 'Connected to sandbox bridge';
    }
    window.parent.postMessage(
      {
        type: 'fs-plugin:request',
        sessionId,
        requestId: 'init-tel',
        capability: 'telemetry:get',
        payload: {},
      },
      '*'
    );
    window.parent.postMessage(
      {
        type: 'fs-plugin:request',
        sessionId,
        requestId: 'init-storage-get',
        capability: 'storage:get',
        payload: { key: 'visitCount' },
      },
      '*'
    );
    return;
  }

  if (msg.type === 'fs-host:telemetry') {
    renderTelemetry(msg.telemetry);
    return;
  }

  if (msg.type === 'fs-host:response') {
    if (msg.requestId === 'init-tel' && msg.ok) {
      renderTelemetry(msg.result);
      return;
    }
    if (msg.requestId === 'init-storage-get') {
      const nextCount = msg.ok && typeof msg.result === 'number' ? msg.result + 1 : 1;
      const statusEl = document.getElementById('status');
      if (statusEl) {
        statusEl.textContent = `Connected (sessions: ${nextCount})`;
      }
      window.parent.postMessage(
        {
          type: 'fs-plugin:request',
          sessionId,
          requestId: 'init-storage-set',
          capability: 'storage:set',
          payload: { key: 'visitCount', value: nextCount },
        },
        '*'
      );
      return;
    }
    return;
  }

  if (msg.type === 'fs-host:teardown') {
    sessionId = null;
    const statusEl = document.getElementById('status');
    if (statusEl) statusEl.textContent = 'Session torn down';
  }
});
