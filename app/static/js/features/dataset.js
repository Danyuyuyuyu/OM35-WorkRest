/* Monthly drafts are independent. Only a new month inherits the roster. */
import { $, showToast } from '../core/dom.js';
import { state } from '../core/store.js';
import { rememberMarks } from '../core/history.js';
import { daysInMonth } from '../core/date.js';
import { hasAnyMarks } from '../domain/roster.js';
import { commitEdit, scheduleAnalyze } from '../analysis.js';
import { syncMonthSelects } from '../views/header.js';
import { demo, flushDraft, readDraft, useDraft } from './drafts.js';

export async function onMonthChange() {
  const year = Number($('#year').value);
  const month = Number($('#month').value);
  if (year === state.data.year && month === state.data.month) return;
  syncMonthSelects();
  $('#app').inert = true;
  try {
    if (!await flushDraft()) return;
    const draft = await readDraft(year * 100 + month);
    const action = draft ? '打开本机草稿（' + draft.data.ship.name + '）'
      : '沿用当前船舶、名单和排班模板，新月份的空白按休息计算';
    if (!confirm(`切换到 ${year} 年 ${month} 月？\n${action}。` + (demo ? '\n示例窗口不会保存当前修改。' : ''))) return;
    useDraft(draft);
    state.reasonsFilter = 'selected';
    state.rulesFilter = 'all';
    if (draft) {
      state.editVersion++;
      state.dirty = true;
      state.exportedAt = null;
      state.autoPick = false;
      scheduleAnalyze(30, true);
    } else {
      const crew = state.data.crew.map(person => ({ ...person, startDay: 1, startSlot: 0, endSlot: 48, endDay: daysInMonth(year, month), marks: Array(daysInMonth(year, month)).fill("0".repeat(48)), remarks: {}, events: [] }));
      state.data = { ...state.data, year, month, crew };
      commitEdit({ full: true });
    }
    $('#grid-scroll').scrollTo(0, 0);
    showToast(draft ? '已恢复该月草稿。' : '已建立空白月份。', 'ok');
  } catch (error) {
    showToast('切换失败，已保留当前记录。' + error.message, 'error');
  } finally {
    $('#app').inert = false;
  }
}

export function onClearHours() {
  if (!state.data) return;
  if (!hasAnyMarks(state.data)) { showToast('当前没有工时记录可清空。'); return; }
  const ok = window.confirm('将清空所有人员的工时记录，空白计为休息（人员、船舶信息、备注与事件保留），是否继续？');
  if (!ok) return;
  state.data.crew.forEach((c) => {
    if (!hasAnyMarks({ crew: [c] })) return;
    rememberMarks(c);
    c.marks = Array.from({ length: daysInMonth() }, () => '0'.repeat(48));
  });
  commitEdit({ full: true });
  showToast('已清空所有人员的工时记录；备注与事件保留。', 'ok', 3200);
}
