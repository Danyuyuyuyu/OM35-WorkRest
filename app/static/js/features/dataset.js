import { tr, monthName } from '../core/i18n.js';
/* Monthly drafts are independent. Only a new month inherits the roster. */
import { $, showToast } from '../core/dom.js';
import { state } from '../core/store.js';
import { daysInMonth } from '../core/date.js';
import { hasAnyMarks } from '../domain/roster.js';
import { changeMonth, updateRecords } from '../core/actions.js';
import { syncMonthSelects } from '../views/header.js';
import { flushDraft, readDraft, protect } from './drafts.js';

export async function onMonthChange() {
  const year = Number($('#year').value);
  const month = Number($('#month').value);
  if (year === state.data.year && month === state.data.month) return;
  if (!state.data.crew.length) {
    Object.assign(state.data, {year, month});
    return;
  }
  syncMonthSelects();
  $('#app').inert = true;
  try {
    if (!await flushDraft()) return;
    const draft = await readDraft(year * 100 + month);
    const action = draft ? tr('打开本机草稿（' + draft.data.ship.name + '）', `Open local draft (${draft.data.ship.name})`)
      : tr('沿用当前船舶、名单和排班，新月份的空白按休息计算', 'Keep the vessel, crew and schedule. Blank cells count as rest');
    if (!confirm(tr(`切换到 ${year} 年 ${month} 月？\n${action}。`, `Switch to ${monthName(month)} ${year}?\n${action}.`))) return;
    changeMonth(year, month, draft);
    $('#grid-scroll').scrollTo(0, 0);
    showToast(draft ? tr('已恢复该月草稿。', 'Monthly draft restored.') : tr('已建立空白月份。', 'New month created.'), 'ok');
  } catch (error) {
    showToast(tr('切换失败，已保留当前记录。', 'Month unchanged. Current records kept. ') + error.message, 'error');
  } finally {
    $('#app').inert = false;
  }
}

export async function onClearHours() {
  if (!state.data) return;
  if (!hasAnyMarks(state.data)) { showToast(tr('当前没有工时记录可清空。', 'No recorded hours to clear.')); return; }
  const ok = window.confirm(tr('将清空所有人员的工时记录，空白计为休息（人员、船舶信息、备注与事件保留），是否继续？', 'Clear this month’s recorded hours for all crew? Blanks count as rest. Crew, vessel details, remarks and events will be kept.'));
  if (!ok || !await protect('clear')) return;
  const changes = new Map();
  state.data.crew.forEach((c) => {
    if (!hasAnyMarks({ crew: [c] })) return;
    changes.set(c, { marks: Array(daysInMonth()).fill('0'.repeat(48)) });
  });
  if (!updateRecords(changes)) return;
  showToast(tr('已清空所有人员的工时记录；备注与事件保留。', 'All hours cleared. Remarks and events kept.'), 'ok', 3200);
}
