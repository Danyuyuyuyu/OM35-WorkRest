/* Global summary pill, save-state indicator and export button state. */
import { $, esc, timeHM, timeHMS } from '../core/dom.js';
import { state } from '../core/store.js';
import { freshAnalysis, visibleTotals, isAnalysisFresh } from '../analysis-state.js';
import { rulesLabel } from '../rulebook.js';

export function renderSummary() {
  const pill = $('#summary-pill');
  if (!pill) return;
  const analysis = freshAnalysis();
  let cls = 'is-pending';
  let text = '正在检查…';
  if (state.analysisError) {
    cls = 'is-error';
    text = '检查失败';
  } else if (!analysis) {
    cls = 'is-pending';
    text = '正在检查…';
  } else {
    const totals = visibleTotals(analysis);
    if (totals.total > 0) {
      cls = 'is-bad';
      text = totals.total + ' 项违规 · 涉及 ' + totals.crews + ' 人';
    } else {
      cls = 'is-ok';
      text = '未检出违规（0 项）';
    }
  }
  pill.className = 'summary-pill ' + cls;
  pill.innerHTML = '<span class="dot"></span><span>' + esc(text) + '</span>';
  pill.title = '仅按内置规则 ' + rulesLabel() + ' 自动检查，不构成正式合规认定';

  const timeEl = $('#analysis-time');
  if (timeEl) {
    if (state.analyzing) timeEl.textContent = '正在检查…';
    else if (state.analysisError) timeEl.textContent = '检查失败';
    else if (analysis && state.lastAnalyzeAt) timeEl.textContent = '最近检查 ' + timeHMS(state.lastAnalyzeAt);
    else timeEl.textContent = '—';
  }
}
export function syncExportButton() {
  const btn = $('#btn-export');
  if (!btn) return;
  let reason = '';
  if (state.exporting) reason = '正在生成 Excel…';
  else if (!state.data) reason = '正在载入数据…';
  else if (state.analysisError) reason = '检查失败，请修正数据或重试后再导出';
  else if (state.analyzing || !isAnalysisFresh()) reason = '正在检查最新修改，完成前不能导出';
  btn.disabled = !!reason;
  btn.title = reason || '按原模板格式导出 Excel（当前检查已完成；检查结果仅在界面提示）';
}
export function updateStatus() {
  const box = $('#save-state');
  if (!box) return;
  const textEl = box.querySelector('.save-text');
  box.classList.remove('is-dirty', 'is-ok', 'is-busy', 'is-error');
  let cls = '';
  let text = '示例数据 · 尚未导出';
  if (state.exporting) { cls = 'is-busy'; text = '正在生成 Excel…'; }
  else if (state.analyzing) { cls = 'is-busy'; text = '检查中…'; }
  else if (state.analysisError) { cls = 'is-error'; text = '检查失败 · 请修改后重试'; }
  else if (state.dirty) { cls = 'is-dirty'; text = '本地编辑中 · 尚未导出'; }
  else if (state.exportedAt) { cls = 'is-ok'; text = '已导出 · ' + timeHM(state.exportedAt); }
  if (cls) box.classList.add(cls);
  if (textEl) textEl.textContent = text;
  box.title = text;
  syncExportButton();
}
