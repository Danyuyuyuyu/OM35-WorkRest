/* Dataset-level actions: month switch, reload sample and clear all marks. */
import { $, PAD, deepClone, showToast } from '../core/dom.js';
import { state, boot } from '../core/store.js';
import { daysInMonth } from '../core/date.js';
import { hasAnyMarks, hasAnyRemarks } from '../domain/roster.js';
import { defaultPage1 } from '../domain/page1.js';
import { markEdited, scheduleAnalyze } from '../analysis.js';
import { renderAll } from '../views/refresh.js';
import { syncMonthSelects } from '../views/header.js';
import { populateRuleFilter } from '../rulebook.js';

export function onMonthChange() {
  if (!state.data) return;
  const newYear = Number($('#year').value);
  const newMonth = Number($('#month').value);
  if (newYear === state.data.year && newMonth === state.data.month) return;
  const marks = hasAnyMarks(state.data);
  const hasRemarks = hasAnyRemarks(state.data);
  if (marks || hasRemarks) {
    const ok = window.confirm(`切换至 ${newYear} 年 ${newMonth} 月将清空所有人员的 V/X 记录${hasRemarks ? '，并删除备注中超出新月天数的条目' : ''}（人员、船舶信息与仍在新月天数内的备注保留）。\n\n是否继续？`);
    if (!ok) { syncMonthSelects(); return; }
  }
  const dim = new Date(Date.UTC(newYear, newMonth, 0)).getUTCDate();
  state.data.year = newYear;
  state.data.month = newMonth;
  state.data.crew.forEach((c) => {
    c.marks = Array.from({ length: dim }, () => '0'.repeat(48));
    const kept = {};
    Object.keys(c.remarks || {}).forEach((k) => {
      const day = Number(k);
      if (day >= 1 && day <= dim) kept[String(day)] = c.remarks[k];
    });
    c.remarks = kept;
  });
  markEdited();
  if (state.selected >= state.data.crew.length) state.selected = 0;
  renderAll();
  scheduleAnalyze(30);
  showToast(`已切换至 ${newYear} 年 ${newMonth} 月（${dim} 天）${marks ? '，所有 V/X 已清空' : ''}。`, 'ok', 3600);
}
export function onLoadSample() {
  if (!state.data) return;
  const ok = window.confirm('载入示例将覆盖当前所有内容（船舶信息、人员、V/X 与备注），无法撤销。是否继续？');
  if (!ok) return;
  state.data = deepClone(boot.sample);
  state.data.page1 = defaultPage1(boot && boot.page1);
  state.selected = 0;
  state.brush = 'V';
  state.reasonsFilter = 'selected';
  state.rulesFilter = 'all';
  syncMonthSelects();
  populateRuleFilter();
  markEdited({ dirty: false });
  state.autoPick = true;
  renderAll();
  scheduleAnalyze(30);
  showToast('已载入示例数据：' + state.data.ship.name + ' / ' + state.data.year + '-' + PAD(state.data.month) + '。', 'ok', 3200);
}
export function onClearHours() {
  if (!state.data) return;
  if (!hasAnyMarks(state.data)) { showToast('当前没有 V/X 记录可清空。'); return; }
  const ok = window.confirm('将清空所有人员的 V/X 记录（人员、船舶信息与备注保留），是否继续？');
  if (!ok) return;
  state.data.crew.forEach((c) => { c.marks = Array.from({ length: daysInMonth() }, () => '0'.repeat(48)); });
  markEdited();
  renderAll();
  scheduleAnalyze(30);
  showToast('已清空所有人员的 V/X 记录；备注保留。', 'ok', 3200);
}
