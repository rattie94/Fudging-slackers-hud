const PAIR_TOKEN_STORAGE_KEY = 'fshud-pair-token-v1';
const OBS_TOKEN_STORAGE_KEY = 'fshud-obs-token-v1';

export function stripSensitiveParamsFromUrl(href: string, keysToStrip: string[]): string | null {
  try {
    const u = new URL(href);
    let changed = false;
    for (const k of keysToStrip) {
      if (u.searchParams.has(k)) {
        u.searchParams.delete(k);
        changed = true;
      }
    }
    if (!changed) return null;
    const qs = u.searchParams.toString();
    return `${u.pathname}${qs ? `?${qs}` : ''}${u.hash || ''}`;
  } catch {
    return null;
  }
}

export function getSavedPairToken(): string {
  try {
    const q = new URLSearchParams(window.location.search);
    const fromQuery = q.get('token') || q.get('pairToken');
    if (fromQuery && fromQuery.trim()) {
      const clean = fromQuery.trim();
      localStorage.setItem(PAIR_TOKEN_STORAGE_KEY, clean);
      const stripped = stripSensitiveParamsFromUrl(window.location.href, ['token', 'pairToken']);
      if (stripped && window.history?.replaceState) {
        window.history.replaceState(null, '', stripped);
      }
      return clean;
    }
    return (localStorage.getItem(PAIR_TOKEN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setSavedPairToken(token: string) {
  try {
    const clean = token.trim();
    if (clean) {
      localStorage.setItem(PAIR_TOKEN_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(PAIR_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function getSavedObsToken(): string {
  try {
    const q = new URLSearchParams(window.location.search);
    const fromQuery = q.get('obsToken');
    if (fromQuery && fromQuery.trim()) {
      const clean = fromQuery.trim();
      sessionStorage.setItem(OBS_TOKEN_STORAGE_KEY, clean);
      const stripped = stripSensitiveParamsFromUrl(window.location.href, ['obsToken']);
      if (stripped && window.history?.replaceState) {
        window.history.replaceState(null, '', stripped);
      }
      return clean;
    }
    return (sessionStorage.getItem(OBS_TOKEN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function getElectronBridge():
  | {
      getWsTicket?: () => Promise<string | null>;
      apiRequest?: (
        method: string,
        apiPath: string,
        body?: unknown
      ) => Promise<{ ok: boolean; status: number; data: unknown }>;
    }
  | undefined {
  return (window as unknown as { electronOverlay?: ReturnType<typeof getElectronBridge> })
    .electronOverlay;
}

export function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const pair = getSavedPairToken();
  if (pair) {
    headers.Authorization = `Bearer ${pair}`;
    return headers;
  }
  const obs = getSavedObsToken();
  if (obs) {
    headers['X-FS-Obs-Token'] = obs;
  }
  return headers;
}

/**
 * Drop-in fetch wrapper that routes local Electron API calls through the
 * main-process capability bridge (so renderer JS never sees hostToken), and
 * attaches Pair/OBS tokens for remote browser, Android, and OBS clients.
 */
export async function apiFetch(urlOrPath: string, init?: RequestInit): Promise<Response> {
  const bridge = getElectronBridge();
  const originPrefix = `${window.location.origin}/api/`;
  const localApiPath = urlOrPath.startsWith('/api/')
    ? urlOrPath
    : urlOrPath.startsWith(originPrefix)
      ? urlOrPath.slice(window.location.origin.length)
      : null;
  if (localApiPath && bridge?.apiRequest) {
    let parsedBody: unknown = undefined;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    } else if (init?.body !== undefined) {
      parsedBody = init.body;
    }
    const res = await bridge.apiRequest(init?.method || 'GET', localApiPath, parsedBody);
    return new Response(res.data !== undefined && res.data !== null ? JSON.stringify(res.data) : null, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const mergedHeaders = new Headers(init?.headers);
  const auth = getAuthHeaders();
  for (const [k, v] of Object.entries(auth)) {
    if (!mergedHeaders.has(k)) mergedHeaders.set(k, v);
  }
  return fetch(urlOrPath, {
    ...init,
    headers: mergedHeaders,
  });
}

export async function buildAuthenticatedWsUrl(apiBase: string): Promise<string> {
  let baseUrl: string;
  if ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL) {
    baseUrl = (import.meta as { env: Record<string, string> }).env.VITE_WS_URL;
  } else if (apiBase) {
    const wsBase = apiBase.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    baseUrl = `${wsBase}/api/ws/events`;
  } else {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    baseUrl = `${proto}//${window.location.host}/api/ws/events`;
  }

  const bridge = getElectronBridge();
  if (!apiBase && bridge?.getWsTicket) {
    const ticket = await bridge.getWsTicket();
    if (ticket) {
      const sep = baseUrl.includes('?') ? '&' : '?';
      return `${baseUrl}${sep}wsTicket=${encodeURIComponent(ticket)}`;
    }
  }

  // Remote browser, Android, and OBS obtain a single-use wsTicket via authenticated HTTP.
  // Never place reusable pair or OBS tokens in WebSocket upgrade URLs.
  const httpBase = apiBase ? apiBase.replace(/\/+$/, '') : '';
  try {
    const ticketRes = await apiFetch(`${httpBase}/api/ws/ticket`, { method: 'POST' });
    if (ticketRes.ok) {
      const json = (await ticketRes.json()) as { wsTicket?: string };
      if (json.wsTicket) {
        const sep = baseUrl.includes('?') ? '&' : '?';
        return `${baseUrl}${sep}wsTicket=${encodeURIComponent(json.wsTicket)}`;
      }
    }
  } catch {
    // Let WebSocket connection attempt fail cleanly and trigger reconnect
  }

  return baseUrl;
}
