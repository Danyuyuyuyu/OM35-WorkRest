import { tr } from '../core/i18n.js';
/* Global summary pill, save-state indicator and export button state. */
import { $, timeHM, timeHMS, updateValue } from '../core/dom.js';
import { state } from '../core/store.js';
import { displayAnalysis, visibleTotals, isAnalysisFresh } from '../analysis-state.js';
import { rulesLabel } from '../rulebook.js';

export function renderSummary() {
  const pill = $('#summary-pill');
  if (!pill) return;
  const analysis = displayAnalysis();
  const { total, crews } = visibleTotals(analysis);
  let text = '—';
  let cls = 'is-pending';
  if (state.analysisError) {
    cls = 'is-error';
    text = tr('检查失败', 'Check failed');
  } else if (analysis) {
    cls = total ? 'is-bad' : 'is-ok';
    text = total
      ? tr(total + ' 项违规 · 涉及 ' + crews + ' 人', total + (total === 1 ? ' finding' : ' findings') + ' · ' + crews + ' crew')
      : tr('未检出违规（0 项）', 'No findings');
  }
  pill.className = 'summary-pill ' + cls;
  pill.setAttribute('aria-busy', String(state.analyzing));
  pill.setAttribute('aria-label', tr('全船复核，', 'Review all crew, ') + text);
  if (!pill.firstChild) pill.innerHTML = '<span class="dot"></span><span class="summary-long"></span><span class="summary-short" aria-hidden="true"><b></b><span></span></span>';
  updateValue($('.summary-long', pill), text);
  updateValue($('.summary-short b', pill), analysis ? tr(total + ' 项', total + (total === 1 ? ' finding' : ' findings')) : text);
  updateValue($('.summary-short span', pill), analysis ? tr(crews + ' 人', crews + ' crew') : '');
  pill.title = tr('仅按内置规则 ' + rulesLabel() + ' 自动检查，不构成正式合规认定', `Automated ${rulesLabel()} screening only. Not a formal compliance decision.`);
  renderCheckTime();
}

export function renderCheckTime() {
  const timeEl = $('#analysis-time');
  const busy = state.analyzing && state.showProgress;
  timeEl.classList.toggle('is-busy', busy);
  timeEl.classList.toggle('is-error', !!state.analysisError);
  const text = busy ? tr('正在检查…', 'Checking…')
    : state.analysisError ? tr('检查失败', 'Check failed')
    : state.lastAnalyzeAt ? tr('最近检查 ', 'Last check ') + timeHMS(state.lastAnalyzeAt) : '—';
  if (timeEl.textContent !== text) timeEl.textContent = text;
}
export function syncExportButton() {
  const btn = $('#btn-export');
  if (!btn) return;
  let reason = '';
  if (state.exporting) reason = tr('正在生成 Excel…', 'Generating Excel…');
  else if (!state.data) reason = tr('正在载入数据…', 'Loading data…');
  else if (state.analysisError) reason = tr('检查失败，请修正数据或重试后再导出', 'Check failed. Correct the data or retry before exporting.');
  else if (state.analyzing || !isAnalysisFresh()) reason = tr('正在检查最新修改，完成前不能导出', 'Please wait for the latest checks before exporting.');
  btn.disabled = !!reason;
  btn.classList.toggle('waiting-check', state.analyzing && !state.exporting);
  btn.title = reason || tr('按原模板格式导出 Excel（当前检查已完成；检查结果仅在界面提示）', 'Export the original Excel template. Findings appear only in OM 35.');
}
export function updateStatus() {
  const box = $('#save-state');
  if (!box) return;
  const textEl = box.querySelector('.save-text');
  box.classList.remove('is-dirty', 'is-ok', 'is-busy', 'is-error');
  let cls = '';
  let text = tr('示例数据 · 尚未导出', 'Sample · Not exported');
  if (state.exporting) { cls = 'is-busy'; text = tr('正在生成 Excel…', 'Generating Excel…'); }
  else if (state.dirty) { cls = 'is-dirty'; text = tr('本次尚未导出', 'Not exported'); }
  else if (state.exportedAt) { cls = 'is-ok'; text = tr('已导出 · ', 'Exported · ') + timeHM(state.exportedAt); }
  if (cls) box.classList.add(cls);
  if (textEl) textEl.textContent = text;
  box.title = text;
  syncExportButton();
}
