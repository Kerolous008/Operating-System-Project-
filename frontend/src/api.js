const API_BASE = import.meta.env.VITE_API_BASE || '';

async function requestJson(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data;
}

export function getHealth() {
  return requestJson('/health');
}

export function getStatus() {
  return requestJson('/status');
}

export function getEngines() {
  return requestJson('/api/engines');
}

export function runEngine(payload) {
  return requestJson('/api/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function runBenchmark(payload) {
  return requestJson('/api/benchmark', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getWebSocketUrl() {
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || 'localhost';
  const port = import.meta.env.VITE_API_PORT || '8080';
  return `${proto}//${host}:${port}?role=operator&id=robo360way-gui`;
}
