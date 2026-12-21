/* Per-day remarks modal. Remarks are exported but never participate in checks. */
import { $, $$, esc, PAD, showToast } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { daysInMonth, weekdayOf } from '../core/date.js';
import { touch, scheduleAnalyze } from '../analysis.js';

export function openRemarksModal() {
  if (!state.data) return;
  const c = crew();
  if (!c) return;
  $('#remarks-title').textContent = c.name + ' · 备注';
  $('#remarks-eyebrow').textContent = 'REMARK · ' + String(c.sheet || '').trim();
  const dim = daysInMonth();
  const rows = [];
  for (let d = 1; d <= dim; d += 1) {
    const remark = (c.remarks && c.remarks[String(d)]) || '';
    rows.push(`<label class="remark-row">
        <span>${PAD(d)} ${weekdayOf(d)}</span>
        <input type="text" data-day="${d}" maxlength="500" value="${esc(remark)}" placeholder="航行 / 作业 / 港口备注（可选）" autocomplete="off">
      </label>`);
  }
  $('#remarks-list').innerHTML = rows.join('');
  const dlg = $('#remarks-dialog');
  if (!dlg.open) dlg.showModal();
  window.setTimeout(() => { const first = $('#remarks-list input'); if (first) first.focus(); }, 40);
}
export function submitRemarks(e) {
  e.preventDefault();
  const c = crew();
  if (!c) return;
  const map = {};
  $$('#remarks-list input[data-day]').forEach((inp) => {
    const val = inp.value.trim();
    if (val) map[String(inp.dataset.day)] = val;
  });
  c.remarks = map;
  touch();
  scheduleAnalyze();
  $('#remarks-dialog').close();
  showToast('备注已保存；导出 Excel 时会写入 Remark 栏。', 'ok', 3000);
}
export function clearRemarkInputs() {
  $$('#remarks-list input[data-day]').forEach((inp) => { inp.value = ''; });
  showToast('已清空输入；点击「保存备注」后生效。', '', 3000);
}
