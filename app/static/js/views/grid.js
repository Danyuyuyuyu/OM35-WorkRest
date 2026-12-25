import { tr, monthName } from '../core/i18n.js';
/* 24h x month schedule matrix: header, cells, invalid-row markers. */
import { $, $$, esc, PAD, prefersReducedMotion } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { daysInMonth, weekdayOf, inService } from '../core/date.js';
import { resultFor, visibleRowRules } from '../analysis-state.js';

function renderGridHead() {
  let html = '<thead><tr><th class="corner" rowspan="2"><span>' + tr('日期','Day') + '</span><small>DAY</small></th>';
  for (let h = 0; h < 24; h += 1) html += `<th class="hour-head" data-hour="${h}" title="${tr('拖动选择一个或多个小时', 'Drag to select hours')}" colspan="2" scope="col">${PAD(h)}</th>`;
  html += `<th class="daily-total" scope="col" rowspan="2" title="${tr('当日工时（V 和 X，含加班）', 'Daily hours including overtime (V and X)')}">${tr('工时','Work')}</th>
    <th class="daily-overtime" scope="col" rowspan="2" title="${tr('当日加班小时数（每格 X 为 0.5 小时）', 'Daily overtime (0.5 h per X)')}">${tr('加班','OT')}</th>
    <th class="daily-remark" scope="col" rowspan="2" title="${tr('单击编辑，回车保存并移到下一日，Esc 取消', 'Click to edit. Enter saves and moves to the next day. Esc cancels.')}">${tr('备注','Notes')} <small>Remark</small></th></tr><tr>`;
  for (let h = 0; h < 24; h += 1) {
    html += '<th class="half-head" scope="col" title="' + tr('按半小时拖选','Drag to select half-hours') + '">00</th><th class="half-head" scope="col" title="' + tr('按半小时拖选','Drag to select half-hours') + '">30</th>';
  }
  html += '</tr></thead>';
  return html;
}
function updateHours(row, marks, day) {
  const c = crew();
  const active = marks.slice(day === c.startDay ? c.startSlot : 0, day === c.endDay ? c.endSlot : 48);
  const work = (active.match(/[VX]/g) || []).length / 2;
  const extra = (active.match(/X/g) || []).length / 2;
  $('.daily-total', row).textContent = work.toFixed(1);
  const overtime = $('.daily-overtime', row);
  overtime.textContent = extra.toFixed(1);
  overtime.classList.toggle('has-overtime', extra > 0);
}
function syncDetails(table, c) {
  for (const button of $$('[data-remark-day]', table)) {
    const day = Number(button.dataset.remarkDay);
    const row = button.closest('tr');
    updateHours(row, c.marks[day - 1] || '', day);
    const events = (c.events || []).filter(e => e.day === day &&
      inService(c, day, e.startSlot) && inService(c, day, e.endSlot - 1));
    const text = [c.remarks?.[day], ...events.map(e => tr('事件 · ', 'Event · ') + e.detail)].filter(Boolean).join(' / ');
    button.textContent = text;
    button.title = text || tr('添加 ' + day + ' 日备注', 'Add note for day '+day);
    button.setAttribute('aria-label', tr(day + ' 日，编辑备注', 'Edit day '+day+' note') + (text ? tr('，',', ') + text : ''));
  }
}
function clock(slot) {
  return PAD(Math.floor(slot / 2)) + ':' + (slot % 2 ? '30' : '00');
}
export function cellAriaLabel(day, slot, ch) {
  const month = (state.data && state.data.month) ? tr(state.data.month + '月', monthName(state.data.month)+' ') : '';
  const time = PAD(Math.floor(slot / 2)) + ':' + (slot % 2 === 0 ? '00' : '30');
  const mark = ({V:tr('工作 V', 'Work V'), X:tr('加班 X', 'Overtime X'), '0':tr('休息', 'Rest')})[ch];
  return month + day + tr('日 ',' ') + time + ' ' + mark;
}
// A run may start or stop midway through a service day. Hidden marks must
// not influence the duration or position of the visible label.
function syncBars(row, marks, day, c) {
  const from = day === c.startDay ? c.startSlot : 0;
  const to = day === c.endDay ? c.endSlot : 48;
  for (const cell of $$('[data-bar], .bar-start, .bar-end',row)) {
    cell.classList.remove('bar-even','bar-start','bar-end','bar-short');
    delete cell.dataset.bar;
    delete cell.dataset.symbol;
  }
  for (const match of marks.slice(from,to).matchAll(/V+|X+/g)) {
    const pos = from + match.index + 1, count = match[0].length;
    const symbol = match[0][0], center = row.cells[pos + Math.floor(count / 2)];
    row.cells[pos].classList.add('bar-start');
    row.cells[pos + count - 1].classList.add('bar-end');
    center.dataset.bar = symbol + (count >= 4 ? ' · ' + count / 2 + 'h' : '');
    center.dataset.symbol = symbol;
    center.classList.toggle('bar-short', count < 5);
    center.classList.toggle('bar-even', count % 2 === 0);
  }
}

let renderedCrew;
export function renderGrid() {
  const c = crew();
  const table = $('#schedule-grid');
  if (!c || !table) return;
  guideCell(null);
  const month = [state.data.year, state.data.month, c.startDay, c.endDay, c.startSlot, c.endSlot].join('-');
  if (table.dataset.month === month && table.lang === document.documentElement.lang) {
    syncMarks(renderedCrew === c);
    renderedCrew = c;
    applyRowHighlights();
    return;
  }
  const cursor = table.dataset.month === month && $('td.cell[tabindex="0"]',table)?.dataset;
  table.lang = document.documentElement.lang;
  table.dataset.month = month;
  const dim = daysInMonth();
  table.style.setProperty('--month-days', dim);
  let html = renderGridHead() + '<tbody>';
  for (let day = 1; day <= dim; day += 1) {
    const dateLabel = `<span class="dnum">${PAD(day)}</span><span class="dow">${weekdayOf(day)}</span>`;
    if (day < c.startDay || day > c.endDay) {
      html += `<tr class="day-row inactive" data-day="${day}"><th class="day-head" scope="row"><span class="day-inner">${dateLabel}</span></th><td colspan="48">${tr('不在记录期', 'Outside service')}</td>
        <td class="daily-total">—</td><td class="daily-overtime">—</td><td class="daily-remark"></td></tr>`;
      continue;
    }
    const row = String((c.marks && c.marks[day - 1]) || '').padEnd(48, '0');
    let cells = '';
    for (let slot = 0; slot < 48; slot += 1) {
      if (!inService(c,day,slot)) {
        cells += `<td class="inactive-slot" title="${tr('不在记录期', 'Outside service')}"></td>`;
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
        <th class="day-head" scope="row"><button class="day-inner" data-select-day="${day}" title="${tr('选中 '+day+' 日，拖动可选多天','Select day '+day+' or drag across days')}">${dateLabel}<span class="dflag" aria-hidden="true"></span></button></th>${cells}
        <td class="daily-total"></td><td class="daily-overtime"></td>
        <td class="daily-remark"><button type="button" data-remark-day="${day}"></button></td></tr>`;
  }
  html += '</tbody>';
  table.innerHTML = html;
  if (cursor) setGridTabStop(gridCellAt(+cursor.day,+cursor.slot));
  renderedCrew = c;
  for (const tr of table.tBodies[0].rows) {
    if (!tr.classList.contains('inactive')) syncBars(tr, c.marks[tr.sectionRowIndex] || '', +tr.dataset.day, c);
  }
  syncDetails(table, c);
  applyRowHighlights();
}
export function applyRowHighlights() {
  clearWindow();
  const res = resultFor(state.selected);
  $('#schedule-grid').classList.toggle('stale-flags', state.pendingCrew.has(crew()));
  const map = (res && res.rowRules) || ({});
  $$('#schedule-grid tbody tr[data-day]').forEach((row) => {
    const day = Number(row.dataset.day);
    const rules = visibleRowRules(map[String(day)] || map[day] || []);
    const bad = rules.length > 0;
    row.classList.toggle('row-bad', bad);
    const flag = row.querySelector('.dflag');
    if (flag) {
      flag.textContent = '!';
      if (bad) flag.title = tr('违规规则：', 'Rules flagged · ') + rules.join(' / ') + tr('（锚点日）', ' (anchor day)');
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

export function syncMarks(animate) {
  const changed = [];
  const c = crew();
  const table = $('#schedule-grid');
  for (const row of table.tBodies[0].rows) {
    if (row.classList.contains('inactive')) continue;
    const before = changed.length;
    const data = c.marks[row.sectionRowIndex] || '';
    for (let slot = 0; slot < 48; slot++) {
      const td = row.cells[slot + 1];
      if (!td.classList.contains('cell')) continue;
      const mark = data[slot] || '0';
      if ((td.textContent || '0') !== mark) {
        changed.push(td);
        showMark(td, mark);
      }
    }
    if (before !== changed.length) syncBars(row, data, +row.dataset.day, c);
  }
  if (animate && changed.length <= 96 && !prefersReducedMotion()) {
    for (const td of changed) td.animate([{backgroundColor:'var(--focus)'},{}], { duration:160, easing:'ease-out' });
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
  $('#cursor-info').textContent = tr(td.dataset.day + ' 日  ', 'Day '+td.dataset.day+'  ') + clock(slot) + ' – ' + clock(slot + 1);
  guided = [td, td.parentElement, table.tHead.rows[0].cells[1 + Math.floor(slot / 2)], table.tHead.rows[1].cells[slot]];
  for (const row of table.tBodies[0].rows) {
    if (!row.classList.contains('inactive')) guided.push(row.cells[slot + 1]);
  }
  guided.forEach(el => el.classList.add('guided'));
}

// Interpret the server's ship-clock labels without applying the PC's time zone.
// Half-open intervals also handle a window ending at 00:00 next month.
export function clearWindow() {
  for (const el of $$('.window-cell, .row-focus')) {
    el.classList.remove('window-cell', 'window-start', 'window-end', 'rest-focus', 'row-focus');
    el.style.removeProperty('--sweep');
  }
}
function slotIndex(value) {
  const origin = Date.UTC(state.data.year, state.data.month - 1, 1);
  return (Date.parse(value + 'Z') - origin) / 1800000;
}
export function clippedRange(start, end) {
  return { first: Math.max(0,slotIndex(start)), stop: Math.min(daysInMonth()*48,slotIndex(end)) };
}
export function windowRange(day, start, end) {
  const {first,stop} = clippedRange(start,end);
  const valid = Number.isInteger(first) && Number.isInteger(stop) &&
    Math.floor(first / 48) === day - 1 && stop > first;
  return { first, stop, valid };
}
export function revealWindow(day, start, end, focus = true) {
  clearWindow();
  const { first, stop, valid } = windowRange(day, start, end);
  if (!valid) return;
  const td = gridCellAt(day, first % 48);
  if (!td) return;
  td.parentElement.classList.add('row-focus');
  const rows = $('#schedule-grid').tBodies[0].rows;
  for (let n = first; n < stop; n++) {
    const cell = rows[Math.floor(n / 48)].cells[n % 48 + 1];
    cell.classList.add('window-cell');
    if (n === first || n % 48 === 0) cell.classList.add('window-start');
    if (n === stop - 1 || n % 48 === 47) cell.classList.add('window-end');
    cell.style.setProperty('--sweep', (210 * (n - first) / (stop - first)) + 'ms');
  }
  if (focus) focusGridCell(td, true);
}

export function highlightRest(start, end) {
  for (const el of $$('.rest-focus')) el.classList.remove('rest-focus');
  if (!start) return;
  const {first,stop} = clippedRange(start,end);
  for (let n = first; n < stop; n++) {
    const td = gridCellAt(Math.floor(n/48)+1,n%48);
    if (!td?.classList.contains('window-cell')) continue;
    td.classList.add('rest-focus');
    if (n === first) revealGridCell(td);
  }
}
