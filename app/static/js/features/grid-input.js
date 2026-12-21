/* Pointer and keyboard input share mark updates and per-crew history. */
import { $ } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { daysInMonth } from '../core/date.js';
import { rememberMarks, restoreMarks } from '../core/history.js';
import { gridCellAt, focusGridCell, updateCell, syncMarks, guideCell } from '../views/grid.js';
import { setBrush, renderHistory } from '../views/roster.js';
import { commitEdit, scheduleAnalyze } from '../analysis.js';

import { queueSave } from './drafts.js';

let stroke = null;

function applyCell(action, td) {
  const { person, brush } = action;
  const day = Number(td.dataset.day);
  const slot = Number(td.dataset.slot);
  const row = (person.marks[day - 1] || '').padEnd(48, '0');
  if (action === stroke) td.classList.add('in-stroke');
  if (row[slot] === brush) return;
  if (!action.changed) {
    rememberMarks(person);
    action.changed = true;
    commitEdit({ hold: action === stroke });
  }
  while (person.marks.length < day) person.marks.push('0'.repeat(48));
  person.marks[day - 1] = row.slice(0, slot) + brush + row.slice(slot + 1);
  updateCell(td, brush);
}

function paintSingle(td) {
  applyCell({ person: crew(), brush: state.brush }, td);
  renderHistory();
}

function extendStroke(td) {
  const last = stroke.last;
  stroke.last = td;
  if (!td || last === td) return;
  if (!last) {
    applyCell(stroke, td);
    return;
  }
  // A single pointer sample can cross several half-hours or days.
  const day = Number(last.dataset.day), slot = Number(last.dataset.slot);
  const dy = Number(td.dataset.day) - day, dx = Number(td.dataset.slot) - slot;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  for (let i = 1; i <= steps; i++) {
    applyCell(stroke, gridCellAt(day + Math.round(dy * i / steps), slot + Math.round(dx * i / steps)));
  }
}

function startStroke(e) {
  const td = e.target.closest('td.cell');
  if (!td || stroke || e.pointerType === 'touch' || !e.isPrimary || e.button !== 0) return;
  e.preventDefault();
  state.autoPick = false;
  e.currentTarget.setPointerCapture(e.pointerId);
  stroke = { id: e.pointerId, person: crew(), brush: state.brush };
  focusGridCell(td, false);
  extendStroke(td);
}

function moveStroke(e) {
  if (stroke && stroke.id !== e.pointerId) return;
  const target = stroke ? document.elementFromPoint(e.clientX, e.clientY) : e.target;
  const td = target?.closest('#schedule-grid td.cell');
  guideCell(td);
  if (stroke) extendStroke(td);
}

function finishStroke(e) {
  if (!stroke || (e.pointerId != null && e.pointerId !== stroke.id)) return;
  if (e.type === 'pointerup') moveStroke(e);
  const { changed } = stroke;
  stroke = null;
  document.querySelectorAll('.in-stroke').forEach(td => td.classList.remove('in-stroke'));
  if (changed) { queueSave(); scheduleAnalyze(); }
  renderHistory();
}

function restore(direction) {
  if (stroke || !restoreMarks(crew(), direction)) return;
  syncMarks();
  renderHistory();
  commitEdit();
}

function adjacentCell(td, step) {
  const day = Number(td.dataset.day);
  const slot = Number(td.dataset.slot);
  const next = (day - 1) * 48 + slot + step;
  if (next < 0 || next >= daysInMonth() * 48) return null;
  return gridCellAt(Math.floor(next / 48) + 1, next % 48);
}
function onGridKeyDown(e) {
  if (stroke || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
  if (!td || !$('#schedule-grid').contains(td)) return;
  const k = e.key.toLowerCase();
  const brushFor = { v: 'V', x: 'X', '0': '0', backspace: '0', delete: '0' };
  if (Object.prototype.hasOwnProperty.call(brushFor, k)) {
    e.preventDefault();
    setBrush(brushFor[k]);
    paintSingle(td);
    const next = adjacentCell(td, 1);
    if (next) focusGridCell(next, true);
    return;
  }
  if (k === 'escape') {
    e.preventDefault();
    $('#btn-remarks').focus();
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
  const grid = $('#grid-scroll');
  grid.addEventListener('pointerdown', startStroke);
  grid.addEventListener('pointermove', moveStroke);
  grid.addEventListener('pointerleave', () => guideCell(null));
  grid.addEventListener('focusin', e => guideCell(e.target.closest('td.cell')));
  grid.addEventListener('focusout', () => guideCell(null));
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    grid.addEventListener(type, finishStroke);
  }
  window.addEventListener('blur', finishStroke);
  grid.addEventListener('keydown', onGridKeyDown);
  // Touch commits on tap, so finger scrolling never paints a cell.
  grid.addEventListener('click', e => {
    if (stroke || (e.pointerType && e.pointerType !== 'touch')) return;
    const td = e.target.closest('td.cell');
    if (td) { focusGridCell(td, false); paintSingle(td); }
  });

  $('#btn-undo').addEventListener('click', () => restore('undo'));
  $('#btn-redo').addEventListener('click', () => restore('redo'));
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return;
    if (e.target.closest('input,textarea,select,[contenteditable]') || $('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    e.preventDefault();
    restore(k === 'y' || e.shiftKey ? 'redo' : 'undo');
  });
}
