import { tr, english } from './i18n.js';
/* The only place that talks HTTP. UI code deals in plain results/errors. */
// Match server messages exactly. Preserve unknown diagnostics and user text.
const errors = new Map([
  ['只能移除未变化的手动备份，请重新打开列表。','Only unchanged manual backups can be removed. Refresh the list.'],
  ['船舶编号无效。','Invalid vessel ID.'],
  ['请先选择船舶。','Select a vessel first.'],
  ['船舶已存在，请刷新列表。','Vessel already exists. Refresh the list.'],
  ['找不到该船，请重新载入。','Vessel not found. Reload the app.'],
  ['请填写船名。','Enter a vessel name.'],
  ['本机数据已变化，请重新载入。','Local data has changed. Reload the app.'],
  ['请为每个月份选择船舶。','Assign a vessel to each month.'],
  ['请先确认旧月份的船舶归属。','Confirm the vessel for each existing month first.'],
  ['备份文件损坏、格式无效或版本不受支持。','The backup is damaged, invalid or unsupported.'],
  ['备份超过容量上限。','Backup exceeds the size limit.'],
  ['备份已变化，请重新选择文件。','Backup has changed. Select the file again.'],
  ['无法导出备份，请检查本机数据及磁盘空间。','Cannot export. Check local data and disk space.'],
  ['无法导入备份，请检查本机数据及磁盘空间。','Cannot import. Check local data and disk space.'],
  ['数据库正在使用，请稍后重试。', 'Database busy. Try again shortly.'],
  ['没有可备份或恢复的草稿。', 'No drafts to back up or restore.'],
  ['没有可用的草稿。', 'No draft available.'],
  ['本机数据已变化，请重新打开备份列表。', 'Local data changed. Reopen the backup list.'],
  ['找不到该备份。', 'Backup not found.'],
  ['找不到该历史版本。', 'Version not found.'],
  ['数据库仍在使用或存在未完成的事务，请重启程序后重试。', 'Database in use or unfinished transaction. Restart the application and try again.'],
  ['草稿月份无效', 'Invalid draft month.'],
  ['本月记录超过保存容量，请缩短事件说明或备注。', 'Monthly storage limit exceeded. Shorten event details or notes.'],
  ['草稿版本或船员序号无效', 'Invalid draft revision or crew index.'],
  ['其他窗口已更新本月草稿。请先导出本窗口的 Excel 留存，再刷新读取新版本。', 'Another window updated this month. Export this window to Excel before reloading the latest draft.'],
  ['草稿格式版本无效，已停止读写，请检查备份。', 'Invalid draft version. Reading and writing stopped. Check your backup.'],
  ['草稿由较新版程序保存，请升级程序后再打开，原记录未改动。', 'This draft was saved with a newer version. Update OM 35 before opening it. Your records are unchanged.'],
  ['本地草稿读写失败，请检查磁盘空间和账户权限。', 'Draft access failed. Check disk space and account permissions.'],
  ['排班表更新日期必须是有效的 YYYY-MM-DD 日期', 'Enter a valid schedule date in YYYY-MM-DD format.'],
  ['请求数据过大，无法处理', 'Request too large.'],
  ['仅允许本机程序执行此操作', 'Only the local application can perform this action.']
]);
function serviceMessage(text) {
  if (!english) return text;
  if (errors.has(text)) return errors.get(text);
  return text.replace(/^检查时发生内部错误：/, 'Internal check error. ')
    .replace(/^生成 Excel 时发生内部错误：/, 'Excel export error. ')
    .replace(/^读取示例数据失败：/, 'Could not load sample data. ');
}

export async function errorMessage(res) {
  let text = '';
  try { text = await res.text(); } catch (_) { /* ignore */ }
  if (text) {
    try {
      const data = JSON.parse(text);
      if (data && data.error) return serviceMessage(data.error);
    } catch (_) { /* not json */ }
    return text.slice(0, 400);
  }
  return 'HTTP ' + res.status;
}

// Verify the local service identity, even if another application takes the port.
export async function checkHealth() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch('/api/health', {
      cache: 'no-store', redirect: 'error', signal: controller.signal
    });
    if (!res.ok) return false;
    const payload = await res.json();
    return payload?.ok === true && payload.service === 'om35-workrest';
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function loadBootstrap() {
  const res = await fetch('/api/bootstrap', { cache: 'no-store' });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

/* Always resolves to { ok, analysis, error } so the controller can keep the
   old result hidden while showing a clear failure message. */
export async function analyzeSnapshot(snapshot, vesselId, force = false) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (force) headers['X-OM35-Check'] = 'full';
    if (new URLSearchParams(location.search).get('demo') !== '1') headers['X-OM35-Draft'] = '1';
    if (vesselId) headers['X-OM35-Vessel'] = vesselId;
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
        error: (payload && payload.error) ? serviceMessage(payload.error) : tr('检查服务返回错误（HTTP ' + res.status + '）', `Check failed (HTTP ${res.status})`)
      };
    }
    return { ok: true, analysis: payload.analysis, error: null };
  } catch (err) {
    return { ok: false, analysis: null, error: tr('无法连接本地检查服务，请确认程序窗口仍在运行。', 'Cannot reach the local check service. Make sure OM 35 is running.') };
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
  const {vesselId,...request} = payload;
  const headers = { 'Content-Type': 'application/json', 'X-OM35-Draft': '1' };
  if (vesselId) headers['X-OM35-Vessel'] = vesselId;
  const body = JSON.stringify(request);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ['recover', 'backup', 'migrate', 'createVessel'].includes(payload.action) ? 120000 : 12000);
  try {
    const response = await fetch('/api/draft', {
      method: 'POST', headers,
      body, signal: controller.signal, keepalive: body.length < 20000
    });
    if (!response.ok) throw Object.assign(new Error(await errorMessage(response)), { status: response.status });
    return (await response.json()).draft;
  } finally {
    clearTimeout(timer);
  }
}

export async function exportBackup(name) {
  const response = await fetch('/api/transfer', {
    method:'POST', headers:{'Content-Type':'application/json','X-OM35-Draft':'1'}, body:JSON.stringify({name})
  });
  if (!response.ok) throw Error(await errorMessage(response));
  return response.blob();
}

export async function importBackup(file, mode='preview', info=null) {
  const headers = {'Content-Type':'application/octet-stream','X-OM35-Draft':'1','X-OM35-Mode':mode};
  if (info) {
    headers['X-OM35-Token'] = info.token;
    headers['X-OM35-Digest'] = info.digest;
  }
  const response = await fetch('/api/import',{method:'POST',headers,body:file});
  if (!response.ok) throw Error(await errorMessage(response));
  return response.json();
}
