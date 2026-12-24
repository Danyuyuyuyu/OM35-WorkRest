import { tr, monthName } from '../core/i18n.js';
/* A read-only projection of the current selection. The grid owns the selection,
   including unions and partial service days. Never infer off-board rest. */
import { $, PAD, fmtH } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { inService, slotLabel, weekdayOf } from '../core/date.js';

export function renderSelection(keys, ranges, work, overtime) {
  const person = crew();
  const days = new Set();
  for (const k of keys) days.add(Math.floor(k / 48));
  const day = days.values().next().value ?? person.startDay;
  const singleDay = days.size <= 1;
  const rect = ranges.length === 1 && ranges[0];
  const row = person.marks[day - 1];
  const strip = $('#range-strip');
  let date = tr('在工时表中框选时段', 'Select a time range on the grid');
  let time = tr('尚未选择', 'No selection');
  if (keys.size) {
    date = singleDay ? tr(state.data.month + ' 月 ' + PAD(day) + ' 日 · ', monthName(state.data.month)+' '+PAD(day)+' · ') + weekdayOf(day)
      : rect ? tr(rect.top + '–' + rect.bottom + ' 日','Days '+rect.top+'–'+rect.bottom) : days.size + tr(' 个日期', ' days');
    if (rect) {
      // Headers select the whole day, but only the visible service slots count.
      const first = singleDay && day === person.startDay ? Math.max(rect.left,person.startSlot) : rect.left;
      const stop = singleDay && day === person.endDay ? Math.min(rect.right + 1,person.endSlot) : rect.right + 1;
      time = slotLabel(first) + ' – ' + slotLabel(stop);
    } else time = ranges.length + tr(' 个区域', ' areas');
  }
  $('#range-date').textContent = date;
  $('#range-time').textContent = time;
  $('#range-duration').textContent = keys.size ? keys.size / 2 + ' h' : '';
  $('#range-count').textContent = keys.size + tr(' 格',keys.size === 1 ? ' cell' : ' cells');
  const hint = $('#range-hint');
  hint.hidden = singleDay && keys.size > 0;
  hint.textContent = !keys.size ? tr('拖动选格，按 V、X 或 B 填写。右键打开更多操作。', 'Drag to select cells. Press V, X or B to fill. Right-click for more actions.')
    : tr('仅统计在船时段，重叠区域只计一次。', 'Only time on board counts. Overlaps count once.');
  strip.hidden = !keys.size || !singleDay;
  $('.scale-labels').hidden = strip.hidden;
  if (!strip.hidden) {
    while (strip.childElementCount < 48) strip.append(document.createElement('i'));
    for (let s = 0; s < 48; s++) {
      const key = day * 48 + s;
      let cls = inService(person,day,s) ? row[s] : 'off';
      if (keys.has(key)) {
        cls += ' inside';
        if (!s || !keys.has(key - 1)) cls += ' start';
        if (s === 47 || !keys.has(key + 1)) cls += ' end';
      }
      if (strip.children[s].className !== cls) strip.children[s].className = cls;
    }
  }
  const totals = $('#day-stats');
  const note = $('#day-note');
  $('.entry-totals').hidden = !keys.size;
  if (!keys.size) return;
  $('#day-label').textContent = singleDay ? tr('当日统计', 'Day totals') : tr('选区合计', 'Selection totals');
  let total = keys.size;
  if (singleDay) {
    const active = row.slice(day === person.startDay ? person.startSlot : 0, day === person.endDay ? person.endSlot : 48);
    total = active.length;
    work = (active.match(/[VX]/g) || []).length;
    overtime = (active.match(/X/g) || []).length;
  }
  const html = [work, overtime, total - work].map((n,i) =>
    '<span>' + [tr('总工时', 'Work'),tr('其中加班', 'Of which OT'),tr('休息', 'Rest')][i] + '<b>' + fmtH(n / 2) + '</b></span>').join('');
  if (totals.innerHTML !== html) totals.innerHTML = html;
  note.hidden = !singleDay;
  if (singleDay) {
    const remark = person.remarks?.[day] || tr('暂无备注', 'No notes');
    note.title = note.textContent = remark;
  }
}
