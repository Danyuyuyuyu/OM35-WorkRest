/* Excel export. The server builds the workbook from the posted state; the
   UI only guards freshness, downloads the blob and reports race conditions. */
import { $, PAD, showToast } from '../core/dom.js';
import { state } from '../core/store.js';
import { exportSnapshot } from '../core/api.js';
import { freshAnalysis, isAnalysisFresh, visibleTotals } from '../analysis-state.js';
import { syncExportButton, updateStatus } from '../views/summary.js';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    try { a.remove(); } catch (_) { /* ignore */ }
    URL.revokeObjectURL(url);
  }, 2500);
}

export async function handleExport() {
  if (state.exporting || !state.data) return;
  if (state.analyzing || state.analysisError || !isAnalysisFresh()) {
    const why = state.analysisError
      ? '检查失败，请修正数据或重试后再导出。'
      : '正在检查最新修改，请等待检查完成后再导出。';
    showToast(why, 'error', 3600);
    syncExportButton();
    return;
  }
  const analysis = freshAnalysis();
  const totals = visibleTotals(analysis);
  const { ship, year, month, crew } = state.data;
  const notices = [];
  if (totals.total) notices.push(`内置检查发现 ${totals.total} 项违规，涉及 ${totals.crews} 人。`);
  if (notices.length && !confirm([`${ship.name} · ${year} 年 ${month} 月 · ${crew.length} 人`,
    ...notices, '仍按当前记录导出 Excel 吗？'].join('\n'))) return;
  const versionAtStart = state.editVersion;
  const btn = $('#btn-export');
  state.exporting = true;
  btn.classList.add('is-busy');
  $('#export-label').textContent = '正在生成…';
  updateStatus();
  try {
    const { blob, filenameHeader } = await exportSnapshot(state.data);
    let filename = 'OM35_工时检查_' + state.data.year + '-' + PAD(state.data.month) + '.xlsx';
    if (filenameHeader) {
      try { filename = decodeURIComponent(filenameHeader); } catch (_) { /* keep fallback */ }
    }
    downloadBlob(blob, filename);
    if (state.editVersion === versionAtStart) {
      state.dirty = false;
      state.exportedAt = new Date();
    }
    const currentAnalysis = freshAnalysis();
    const total = currentAnalysis ? currentAnalysis.totalViolations : null;
    let msg = '已导出：' + filename;
    if (total) msg += '（当前仍有 ' + total + ' 项违规，文件按现有数据生成）';
    if (state.editVersion !== versionAtStart) msg += '；导出期间又有修改，请重新导出。';
    showToast(msg, 'ok', 4600);
  } catch (err) {
    let msg = err && err.message ? err.message : '未知错误';
    if (err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(msg)) {
      msg = '无法连接本地导出服务，请确认程序窗口仍在运行。';
    }
    showToast('导出失败：' + msg, 'error', 5600);
  } finally {
    state.exporting = false;
    btn.classList.remove('is-busy');
    $('#export-label').textContent = '导出 Excel';
    updateStatus();
  }
}
