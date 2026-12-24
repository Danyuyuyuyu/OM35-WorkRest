/* The only place that talks HTTP. UI code deals in plain results/errors. */
export async function errorMessage(res) {
  let text = '';
  try { text = await res.text(); } catch (_) { /* ignore */ }
  if (text) {
    try {
      const data = JSON.parse(text);
      if (data && data.error) return data.error;
    } catch (_) { /* not json */ }
    return text.slice(0, 400);
  }
  return 'HTTP ' + res.status;
}

export async function loadBootstrap() {
  const res = await fetch('/api/bootstrap', { cache: 'no-store' });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

/* Always resolves to { ok, analysis, error } so the controller can keep the
   old result hidden while showing a clear failure message. */
export async function analyzeSnapshot(snapshot) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (new URLSearchParams(location.search).get('demo') !== '1') headers['X-OM35-Draft'] = '1';
    const res = await fetch('/api/analyze', {
      method: 'POST', headers,
      body: JSON.stringify(snapshot)
    });
    let payload = null;
    try { payload = await res.json(); } catch (_) { payload = null; }
    if (!res.ok || !payload || !payload.ok) {
      return {
        ok: false,
        analysis: null,
        error: (payload && payload.error) ? payload.error : ('检查服务返回错误（HTTP ' + res.status + '）')
      };
    }
    return { ok: true, analysis: payload.analysis, error: null };
  } catch (err) {
    return { ok: false, analysis: null, error: '无法连接本地检查服务，请确认程序窗口仍在运行。' };
  }
}

export async function exportSnapshot(snapshot) {
  const res = await fetch('/api/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(snapshot)
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return { blob: await res.blob(), filenameHeader: res.headers.get('X-Export-Filename') };
}

export async function requestDraft(payload) {
  const body = JSON.stringify(payload);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch('/api/draft', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OM35-Draft': '1' },
      body, signal: controller.signal, keepalive: body.length < 20000
    });
    if (!response.ok) throw new Error(await errorMessage(response));
    return (await response.json()).draft;
  } finally {
    clearTimeout(timer);
  }
}
