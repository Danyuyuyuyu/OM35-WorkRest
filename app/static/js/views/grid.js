/* 24h x month schedule matrix: header, cells, invalid-row markers. */
import { $, $$, esc, PAD, scrollBehavior } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { daysInMonth, weekdayOf } from '../core/date.js';
import { resultFor, visibleRowRules } from '../analysis-state.js';

function renderGridHead() {
  let html = '<thead><tr><th class="corner" rowspan="2"><span>日期</span><small>DAY</small></th>';
  for (let h = 0; h < 24; h += 1) html += `<th class="hour-head" colspan="2" scope="col">${PAD(h)}</th>`;
  html += '<th class="daily-total" rowspan="2" title="当日工作小时数（含加班）">工时</th></tr><tr>';
  for (let h = 0; h < 24; h += 1) {
    html += '<th class="half-head" scope="col">00</th><th class="half-head" scope="col">30</th>';
  }
  html += '</tr></thead>';
  return html;
}
function dailyHours(marks) {
  return ((marks.match(/[VX]/g) || []).length / 2).toFixed(1);
}
function clock(slot) {
  return PAD(Math.floor(slot / 2)) + ':' + (slot % 2 ? '30' : '00');
}
export function cellAriaLabel(day, slot, ch) {
  const month = (state.data && state.data.month) ? state.data.month + '月' : '';
  const time = PAD(Math.floor(slot / 2)) + ':' + (slot % 2 === 0 ? '00' : '30');
  const mark = ch === 'V' ? '工作 V' : ch === 'X' ? '加班 X' : '空白（休息）';
  return month + day + '日 ' + time + ' ' + mark;
}
export function renderGrid() {
  const c = crew();
  const table = $('#schedule-grid');
  if (!c || !table) return;
  guideCell(null);
  const month = state.data.year + '-' + state.data.month;
  if (table.dataset.month === month) {
    syncMarks();
    applyRowHighlights();
    return;
  }
  table.dataset.month = month;
  const dim = daysInMonth();
  let html = renderGridHead() + '<tbody>';
  for (let day = 1; day <= dim; day += 1) {
    const row = String((c.marks && c.marks[day - 1]) || '').padEnd(48, '0');
    let cells = '';
    for (let slot = 0; slot < 48; slot += 1) {
      const ch = row[slot] || '0';
      let cls = 'cell ' + (slot % 2 === 0 ? 'slot-even' : 'slot-odd');
      if (ch === 'V') cls += ' v';
      else if (ch === 'X') cls += ' x';
      const tabindex = (day === 1 && slot === 0) ? '0' : '-1';
      const shown = ch === 'V' ? 'V' : ch === 'X' ? 'X' : '';
      cells += `<td class="${cls}" data-day="${day}" data-slot="${slot}" tabindex="${tabindex}" aria-label="${esc(cellAriaLabel(day, slot, ch))}">${shown}</td>`;
    }
    html += `<tr class="day-row" data-day="${day}">
        <th class="day-head" scope="row"><div class="day-inner"><span class="dnum">${PAD(day)}</span><span class="dow">${weekdayOf(day)}</span><span class="dflag" aria-hidden="true"></span></div></th>${cells}<td class="daily-total">${dailyHours(row)}</td></tr>`;
  }
  html += '</tbody>';
  table.innerHTML = html;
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
  const right = gr.left + grid.clientWidth - grid.querySelector('.daily-total').offsetWidth;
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

export function updateCell(td, mark) {
  const marks = crew().marks[Number(td.dataset.day) - 1] || '';
  td.parentElement.lastElementChild.textContent = dailyHours(marks);
  td.classList.toggle('v', mark === 'V');
  td.classList.toggle('x', mark === 'X');
  td.textContent = mark === '0' ? '' : mark;
  td.setAttribute('aria-label', cellAriaLabel(Number(td.dataset.day), Number(td.dataset.slot), mark));
}

export function syncMarks() {
  const { marks } = crew();
  for (const row of $('#schedule-grid').tBodies[0].rows) {
    const data = marks[row.sectionRowIndex] || '';
    for (let slot = 0; slot < 48; slot++) {
      const td = row.cells[slot + 1];
      const mark = data[slot] || '0';
      if ((td.textContent || '0') !== mark) updateCell(td, mark);
    }
  }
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
  for (const row of table.tBodies[0].rows) guided.push(row.cells[slot + 1]);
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
  const first = index(start), stop = index(end);
  const valid = Number.isInteger(first) && Number.isInteger(stop) && first >= 0 &&
    Math.floor(first / 48) === day - 1 && stop > first && stop <= daysInMonth() * 48;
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
