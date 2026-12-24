/* 24h x month schedule matrix: header, cells, invalid-row markers. */
import { $, $$, esc, PAD, scrollBehavior } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { daysInMonth, weekdayOf, inService } from '../core/date.js';
import { resultFor, visibleRowRules } from '../analysis-state.js';

function renderGridHead() {
  let html = '<thead><tr><th class="corner" rowspan="2"><span>日期</span><small>DAY</small></th>';
  for (let h = 0; h < 24; h += 1) html += `<th class="hour-head" data-hour="${h}" title="拖动选择一个或多个小时" colspan="2" scope="col">${PAD(h)}</th>`;
  html += `<th class="daily-total" scope="col" rowspan="2" title="当日工时（V 和 X，含加班）">工时</th>
    <th class="daily-overtime" scope="col" rowspan="2" title="当日加班小时数（每格 X 为 0.5 小时）">加班</th>
    <th class="daily-remark" scope="col" rowspan="2" title="单击编辑，回车保存并移到下一日，Esc 取消">备注 <small>Remark</small></th></tr><tr>`;
  for (let h = 0; h < 24; h += 1) {
    html += '<th class="half-head" scope="col" title="按半小时拖选">00</th><th class="half-head" scope="col" title="按半小时拖选">30</th>';
  }
  html += '</tr></thead>';
  return html;
}
function updateHours(tr, marks, day) {
  const c = crew();
  const active = marks.slice(day === c.startDay ? c.startSlot : 0, day === c.endDay ? c.endSlot : 48);
  const work = (active.match(/[VX]/g) || []).length / 2;
  const extra = (active.match(/X/g) || []).length / 2;
  $('.daily-total', tr).textContent = work.toFixed(1);
  const overtime = $('.daily-overtime', tr);
  overtime.textContent = extra.toFixed(1);
  overtime.classList.toggle('has-overtime', extra > 0);
}
function syncDetails(table, c) {
  for (const button of $$('[data-remark-day]', table)) {
    const day = Number(button.dataset.remarkDay);
    const tr = button.closest('tr');
    updateHours(tr, c.marks[day - 1] || '', day);
    const events = (c.events || []).filter(e => e.day === day &&
      inService(c, day, e.startSlot) && inService(c, day, e.endSlot - 1));
    const text = [c.remarks?.[day], ...events.map(e => '事件 · ' + e.detail)].filter(Boolean).join(' / ');
    button.textContent = text;
    button.title = text || '添加 ' + day + ' 日备注';
    button.setAttribute('aria-label', day + ' 日，编辑备注' + (text ? '，' + text : ''));
  }
}
function clock(slot) {
  return PAD(Math.floor(slot / 2)) + ':' + (slot % 2 ? '30' : '00');
}
export function cellAriaLabel(day, slot, ch) {
  const month = (state.data && state.data.month) ? state.data.month + '月' : '';
  const time = PAD(Math.floor(slot / 2)) + ':' + (slot % 2 === 0 ? '00' : '30');
  const mark = ({V:'工作 V', X:'加班 X', '0':'休息'})[ch];
  return month + day + '日 ' + time + ' ' + mark;
}
export function renderGrid() {
  const c = crew();
  const table = $('#schedule-grid');
  if (!c || !table) return;
  guideCell(null);
  const month = [state.data.year, state.data.month, c.startDay, c.endDay, c.startSlot, c.endSlot].join('-');
  if (table.dataset.month === month) {
    syncMarks();
    applyRowHighlights();
    return;
  }
  table.dataset.month = month;
  const dim = daysInMonth();
  table.style.setProperty('--month-days', dim);
  let html = renderGridHead() + '<tbody>';
  for (let day = 1; day <= dim; day += 1) {
    if (day < c.startDay || day > c.endDay) {
      html += `<tr class="day-row inactive" data-day="${day}"><th class="day-head" scope="row">${PAD(day)} ${weekdayOf(day)}</th><td colspan="48">不在记录期</td>
        <td class="daily-total">—</td><td class="daily-overtime">—</td><td class="daily-remark"></td></tr>`;
      continue;
    }
    const row = String((c.marks && c.marks[day - 1]) || '').padEnd(48, '0');
    let cells = '';
    for (let slot = 0; slot < 48; slot += 1) {
      if (!inService(c,day,slot)) {
        cells += '<td class="inactive-slot" title="不在记录期"></td>';
        continue;
      }
      const ch = row[slot] || '0';
      let cls = 'cell ' + (slot % 2 === 0 ? 'slot-even' : 'slot-odd');
      if (ch === 'V') cls += ' v';
      else if (ch === 'X') cls += ' x';
      const tabindex = (day === c.startDay && slot === c.startSlot) ? '0' : '-1';
      const shown = ch === '0' ? '' : ch;
      cells += `<td class="${cls}" data-day="${day}" data-slot="${slot}" tabindex="${tabindex}" aria-label="${esc(cellAriaLabel(day, slot, ch))}">${shown}</td>`;
    }
    html += `<tr class="day-row" data-day="${day}">
        <th class="day-head" scope="row"><button class="day-inner" data-select-day="${day}" title="选中 ${day} 日，拖动可选多天"><span class="dnum">${PAD(day)}</span><span class="dow">${weekdayOf(day)}</span><span class="dflag" aria-hidden="true"></span></button></th>${cells}
        <td class="daily-total"></td><td class="daily-overtime"></td>
        <td class="daily-remark"><button type="button" data-remark-day="${day}"></button></td></tr>`;
  }
  html += '</tbody>';
  table.innerHTML = html;
  syncDetails(table, c);
  applyRowHighlights();
}
export function applyRowHighlights() {
  clearWindow();
  const res = resultFor(state.selected);
  const map = (res && res.rowRules) || ({});
  $$('#schedule-grid tbody tr[data-day]').forEach((tr) => {
    const day = Number(tr.dataset.day);
    const rules = visibleRowRules(map[String(day)] || map[day] || []);
    const bad = rules.length > 0;
    tr.classList.toggle('row-bad', bad);
    const flag = tr.querySelector('.dflag');
    if (flag) {
      flag.textContent = bad ? '!' : '';
      if (bad) flag.title = '违规规则：' + rules.join(' / ') + '（锚点日）';
      else flag.removeAttribute('title');
    }
  });
}
export function gridCellAt(day, slot) {
  const dim = daysInMonth();
  if (!Number.isInteger(day) || !Number.isInteger(slot) || day < 1 || day > dim || slot < 0 || slot > 47) return null;
  if (!inService(crew(),day,slot)) return null;
  return $('#schedule-grid').tBodies[0]?.rows[day - 1]?.cells[slot + 1];
}
function revealGridCell(td) {
  const grid = $('#grid-scroll');
  if (!grid) return;
  const cr = td.getBoundingClientRect();
  const gr = grid.getBoundingClientRect();
  const corner = grid.querySelector('.corner');
  const dayHead = grid.querySelector('.day-head');
  const topInset = corner ? Math.max(0, corner.getBoundingClientRect().bottom - gr.top) : 0;
  const leftInset = dayHead ? Math.max(0, dayHead.getBoundingClientRect().right - gr.left) : 0;
  const right = grid.querySelector('.daily-total').getBoundingClientRect().left;
  const pad = 4;
  if (cr.left < gr.left + leftInset + pad) grid.scrollLeft -= (gr.left + leftInset + pad - cr.left);
  else if (cr.right > right - pad) grid.scrollLeft += (cr.right - (right - pad));
  if (cr.top < gr.top + topInset + pad) grid.scrollTop -= (gr.top + topInset + pad - cr.top);
  else if (cr.bottom > gr.bottom - pad) grid.scrollTop += (cr.bottom - (gr.bottom - pad));
}
export function setGridTabStop(td) {
  const previous = $('#schedule-grid td.cell[tabindex="0"]');
  if (previous && previous !== td) previous.tabIndex = -1;
  td.tabIndex = 0;
}

export function focusGridCell(td, reveal) {
  if (!td) return;
  setGridTabStop(td);
  try { td.focus({ preventScroll: true }); } catch (_) { td.focus(); }
  if (reveal) {
    revealGridCell(td);
    const rect = td.getBoundingClientRect();
    if (rect.bottom > window.innerHeight || rect.top < 0) td.scrollIntoView({ block: 'nearest' });
  }
}

function showMark(td, mark) {
  td.classList.toggle('v', mark === 'V');
  td.classList.toggle('x', mark === 'X');
  td.textContent = mark === '0' ? '' : mark;
  td.setAttribute('aria-label', cellAriaLabel(Number(td.dataset.day), Number(td.dataset.slot), mark));
}

export function syncMarks() {
  const c = crew();
  const table = $('#schedule-grid');
  for (const row of table.tBodies[0].rows) {
    if (row.classList.contains('inactive')) continue;
    const data = c.marks[row.sectionRowIndex] || '';
    for (let slot = 0; slot < 48; slot++) {
      const td = row.cells[slot + 1];
      if (!td.classList.contains('cell')) continue;
      const mark = data[slot] || '0';
      if ((td.textContent || '0') !== mark) showMark(td, mark);
    }
  }
  syncDetails(table, c);
}

let guided = [];
export function guideCell(td) {
  if (td && td === guided[0]) return;
  guided.forEach(el => el.classList.remove('guided'));
  guided = [];
  $('#cursor-info').textContent = '';
  if (!td) return;
  const slot = Number(td.dataset.slot);
  const table = $('#schedule-grid');
  $('#cursor-info').textContent = td.dataset.day + ' 日  ' + clock(slot) + ' – ' + clock(slot + 1);
  guided = [td, td.parentElement, table.tHead.rows[0].cells[1 + Math.floor(slot / 2)], table.tHead.rows[1].cells[slot]];
  for (const row of table.tBodies[0].rows) {
    if (!row.classList.contains('inactive')) guided.push(row.cells[slot + 1]);
  }
  guided.forEach(el => el.classList.add('guided'));
}

// Interpret the server's ship-clock labels without applying the PC's time zone.
// Half-open intervals also handle a window ending at 00:00 next month.
let highlightTimer;
function clearWindow() {
  window.clearTimeout(highlightTimer);
  $$('.window-cell, .row-focus').forEach(el => el.classList.remove('window-cell', 'row-focus'));
}
export function windowRange(day, start, end) {
  const origin = Date.UTC(state.data.year, state.data.month - 1, 1);
  const index = value => (Date.parse(value + 'Z') - origin) / 1800000;
  const first = Math.max(0, index(start)), stop = Math.min(daysInMonth() * 48, index(end));
  const valid = Number.isInteger(first) && Number.isInteger(stop) &&
    Math.floor(first / 48) === day - 1 && stop > first;
  return { first, stop, valid };
}
export function revealWindow(day, start, end) {
  clearWindow();
  const { first, stop, valid } = windowRange(day, start, end);
  const td = gridCellAt(day, valid ? first % 48 : 0);
  if (!td) return;
  td.parentElement.classList.add('row-focus');
  if (valid) {
    const rows = $('#schedule-grid').tBodies[0].rows;
    for (let n = first; n < stop; n++) rows[Math.floor(n / 48)].cells[n % 48 + 1].classList.add('window-cell');
  }
  focusGridCell(td, false);
  td.scrollIntoView({ block: 'center', inline: 'center', behavior: scrollBehavior() });
  highlightTimer = window.setTimeout(clearWindow, 3200);
}
