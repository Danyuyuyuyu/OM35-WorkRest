/* Schedule matrix mouse painting and keyboard entry. Handles input on the
   grid only; state/analysis and DOM helpers remain in their own modules. */
import { $, $$ } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { daysInMonth } from '../core/date.js';
import { cellAriaLabel } from '../views/grid.js';
import { setBrush } from '../views/roster.js';
import { touch, scheduleAnalyze } from '../analysis.js';

let painting = false;
let lastCell = null;

function finishPaint() {
  if (!painting) return;
  painting = false;
  lastCell = null;
  const grid = $('#grid-scroll');
  if (grid) grid.classList.remove('is-painting');
}
function paintCell(td) {
  lastCell = td;
  const c = crew();
  if (!c) return;
  const day = Number(td.dataset.day);
  const slot = Number(td.dataset.slot);
  if (!Number.isInteger(day) || !Number.isInteger(slot) || day < 1 || day > daysInMonth()) return;
  while (c.marks.length < daysInMonth()) c.marks.push('0'.repeat(48));
  let row = String(c.marks[day - 1] || '').padEnd(48, '0');
  const brush = state.brush;
  const current = row[slot] || '0';
  if (current === brush) return;
  row = row.slice(0, slot) + brush + row.slice(slot + 1);
  c.marks[day - 1] = row;
  td.classList.toggle('v', brush === 'V');
  td.classList.toggle('x', brush === 'X');
  td.textContent = brush === 'V' ? 'V' : brush === 'X' ? 'X' : '';
  td.setAttribute('aria-label', cellAriaLabel(day, slot, brush));
  touch();
  scheduleAnalyze();
}
function onGridPointerDown(e) {
  const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
  if (!td) return;
  // Touch taps are committed on click so a swipe can scroll the grid
  // without painting the first cell under the finger.
  if (e.pointerType === 'touch') return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  painting = true;
  lastCell = null;
  focusGridCell(td, false);
  const grid = $('#grid-scroll');
  if (grid) grid.classList.add('is-painting');
  paintCell(td);
}
function onGridPointerOver(e) {
  if (!painting) return;
  const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
  if (!td || td === lastCell) return;
  paintCell(td);
}
function onGridPointerUp() { finishPaint(); }

/* Keyboard entry: Tab/arrows move the active cell; V/X/0 paint it and move on. */
function gridCellAt(day, slot) {
  const dim = daysInMonth();
  if (!Number.isInteger(day) || !Number.isInteger(slot) || day < 1 || day > dim || slot < 0 || slot > 47) return null;
  return document.querySelector('#schedule-grid td.cell[data-day="' + day + '"][data-slot="' + slot + '"]');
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
  const pad = 4;
  if (cr.left < gr.left + leftInset + pad) grid.scrollLeft -= (gr.left + leftInset + pad - cr.left);
  else if (cr.right > gr.right - pad) grid.scrollLeft += (cr.right - (gr.right - pad));
  if (cr.top < gr.top + topInset + pad) grid.scrollTop -= (gr.top + topInset + pad - cr.top);
  else if (cr.bottom > gr.bottom - pad) grid.scrollTop += (cr.bottom - (gr.bottom - pad));
}
function focusGridCell(td, reveal) {
  if (!td) return;
  $$('#schedule-grid td.cell[tabindex="0"]').forEach((el) => { if (el !== td) el.setAttribute('tabindex', '-1'); });
  td.setAttribute('tabindex', '0');
  try { td.focus({ preventScroll: true }); } catch (_) { td.focus(); }
  if (reveal) revealGridCell(td);
}
function adjacentCell(td, step) {
  const day = Number(td.dataset.day);
  const slot = Number(td.dataset.slot);
  const next = (day - 1) * 48 + slot + step;
  if (next < 0 || next >= daysInMonth() * 48) return null;
  return gridCellAt(Math.floor(next / 48) + 1, next % 48);
}
function onGridKeyDown(e) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
  if (!td || !$('#schedule-grid').contains(td)) return;
  const k = e.key.toLowerCase();
  const brushFor = { v: 'V', x: 'X', '0': '0', backspace: '0', delete: '0' };
  if (Object.prototype.hasOwnProperty.call(brushFor, k)) {
    e.preventDefault();
    setBrush(brushFor[k]);
    paintCell(td);
    const next = adjacentCell(td, 1);
    if (next) focusGridCell(next, true);
    return;
  }
  if (k === 'tab') {
    const next = adjacentCell(td, e.shiftKey ? -1 : 1);
    if (!next) return;
    e.preventDefault();
    focusGridCell(next, true);
    return;
  }
  if (k === 'arrowleft' || k === 'arrowright' || k === 'arrowup' || k === 'arrowdown' || k === 'home' || k === 'end') {
    const day = Number(td.dataset.day);
    const slot = Number(td.dataset.slot);
    let nd = day, ns = slot;
    if (k === 'arrowleft') ns = Math.max(0, slot - 1);
    else if (k === 'arrowright') ns = Math.min(47, slot + 1);
    else if (k === 'arrowup') nd = Math.max(1, day - 1);
    else if (k === 'arrowdown') nd = Math.min(daysInMonth(), day + 1);
    else if (k === 'home') ns = 0;
    else if (k === 'end') ns = 47;
    e.preventDefault();
    if (nd !== day || ns !== slot) focusGridCell(gridCellAt(nd, ns), true);
  }
}

export function bindGridInput() {
  const gridScroll = $('#grid-scroll');
  if (!gridScroll) return;
  gridScroll.addEventListener('pointerdown', onGridPointerDown);
  gridScroll.addEventListener('keydown', onGridKeyDown);
  gridScroll.addEventListener('click', (e) => {
    const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
    if (td) { focusGridCell(td, false); paintCell(td); }
  });
  gridScroll.addEventListener('pointerover', onGridPointerOver);
  window.addEventListener('pointerup', onGridPointerUp, true);
  window.addEventListener('pointercancel', onGridPointerUp, true);
  window.addEventListener('blur', finishPaint);
}
