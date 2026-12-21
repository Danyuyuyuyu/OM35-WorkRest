/* 24h x month schedule matrix: header, cells, invalid-row markers. */
import { $, $$, esc, PAD, scrollBehavior } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { daysInMonth, weekdayOf } from '../core/date.js';
import { resultFor, visibleRowRules } from '../analysis-state.js';

function renderGridHead() {
  let html = '<thead><tr><th class="corner" rowspan="2"><span>日期</span><small>DAY</small></th>';
  for (let h = 0; h < 24; h += 1) html += `<th class="hour-head" colspan="2" scope="col">${PAD(h)}</th>`;
  html += '</tr><tr>';
  for (let h = 0; h < 24; h += 1) {
    html += '<th class="half-head" scope="col">00</th><th class="half-head" scope="col">30</th>';
  }
  html += '</tr></thead>';
  return html;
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
        <th class="day-head" scope="row"><div class="day-inner"><span class="dnum">${PAD(day)}</span><span class="dow">${weekdayOf(day)}</span><span class="dflag" aria-hidden="true"></span></div></th>${cells}</tr>`;
  }
  html += '</tbody>';
  table.innerHTML = html;
  applyRowHighlights();
}
export function applyRowHighlights() {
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
export function scrollRowIntoView(day) {
  const row = document.querySelector(`#schedule-grid tbody tr[data-day="${day}"]`);
  if (!row) return;
  row.scrollIntoView({ block: 'center', inline: 'nearest', behavior: scrollBehavior() });
  row.classList.add('row-focus');
  window.setTimeout(() => row.classList.remove('row-focus'), 1300);
}

/* Move keyboard focus to a day row after a reason card jumped there. Keeps the
   roving tabindex on the focused cell so Tab/arrow entry continues naturally. */
export function focusGridCellAt(day, slot) {
  const td = document.querySelector(`#schedule-grid td.cell[data-day="${day}"][data-slot="${slot || 0}"]`);
  if (!td) return;
  $$('#schedule-grid td.cell[tabindex="0"]').forEach((el) => { if (el !== td) el.setAttribute('tabindex', '-1'); });
  td.setAttribute('tabindex', '0');
  try { td.focus({ preventScroll: true }); } catch (_) { td.focus(); }
}
