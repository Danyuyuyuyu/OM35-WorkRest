import { tr } from './i18n.js';
/* All month edits pass here before history, autosave and analysis change. */
import { state, crew, boot } from './store.js';
import { daysInMonth } from './date.js';
import { rememberMarks, restoreMarks } from './history.js';
import { scheduleAnalyze } from '../analysis.js';
import { isAnalysisFresh } from '../analysis-state.js';
import { renderAll } from '../views/refresh.js';
import { queueSave, useDraft } from '../features/drafts.js';

const blank = '0'.repeat(48);
const encoder = new TextEncoder();

export function monthBytes(data) {
  // The server pads every grid to 31 rows even for short months.
  const extraRows = data.crew.reduce((sum, c) => sum + Math.max(0, 31 - c.marks.length), 0);
  return encoder.encode(JSON.stringify(data)).byteLength + extraRows * (blank.length + 3);
}

function fits(data) {
  const bytes = monthBytes(data);
  if (bytes <= boot.input.maxMonthBytes) return true;
  // A legacy oversized draft must remain editable so it can be reduced.
  if (bytes < monthBytes(state.data)) return true;
  window.alert(tr('本月记录已达保存容量上限，此次修改未应用。请缩短事件说明或备注后重试。', 'This month has reached its storage limit. The edit was cancelled. Shorten event descriptions or notes and try again.'));
  return false;
}

function commitEdit({ save = true, repaint = true, changed = null, reset = false } = {}) {
  const reuse = changed?.length === 0 && isAnalysisFresh();
  state.editVersion++;
  state.dirty = true;
  state.exportedAt = null;
  if (save) queueSave();
  if (reuse) {
    state.analysisVersion = state.editVersion;
    renderAll({ preserveReview: true });
    return;
  }
  scheduleAnalyze(repaint ? 90 : 260, { repaint, changed, reset });
}

export function updateShip(field, value) {
  const ship = { ...state.data.ship, [field]: value };
  if (!fits({ ...state.data, ship })) return false;
  state.data.ship = ship;
  if (!state.data.crew.length) return true;
  commitEdit({ repaint: false, changed: state.data.crew });
  return true;
}

export function updateCrew(index, fields) {
  const list = state.data.crew.slice();
  const dim = daysInMonth();
  const adding = index < 0;
  if (adding) {
    list.push({ ...fields, marks: Array(dim).fill(blank), remarks: {}, events: [] });
  } else {
    if (!list[index]) return false;
    list[index] = { ...list[index], ...fields };
  }
  if (!fits({ ...state.data, crew: list })) return false;
  if (adding) {
    state.data.crew = list;
    state.selected = list.length - 1;
    state.reasonsFilter = 'selected';
  } else {
    // History and clipboard both track person objects by identity.
    Object.assign(state.data.crew[index], fields);
  }
  commitEdit({ changed: [state.data.crew[adding ? state.selected : index]] });
  return true;
}

export function removeCrew(index) {
  if (!state.data.crew[index] || state.data.crew.length <= 1) return;
  state.data.crew.splice(index, 1);
  state.selected = Math.min(state.selected, state.data.crew.length - 1);
  commitEdit({ changed: state.data.crew });
}

function fitsRecords(changes, page1) {
  const list = state.data.crew.map(c => changes.has(c) ? { ...c, ...changes.get(c) } : c);
  return fits({ ...state.data, crew: list, page1 });
}

function sameEvents(a, b) {
  return a === b || (a.length === b.length && a.every((event, i) =>
    Object.keys(event).length === Object.keys(b[i]).length &&
    Object.entries(event).every(([field, value]) => value === b[i][field])));
}

function affectedCrew(changes) {
  const affected = [];
  for (const [person, patch] of changes) {
    if (patch.marks?.some((row, i) => row !== person.marks[i]) ||
        (patch.events && !sameEvents(patch.events, person.events || []))) {
      affected.push(person);
    }
  }
  return affected;
}

// A cut across two people is one undo step. Bulk clear/prefill remains
// independently undoable for each person.
export function updateRecords(changes, { linked = false, page1 = state.data.page1 } = {}) {
  if (!fitsRecords(changes, page1)) return false;
  const changed = affectedCrew(changes);
  if (linked) rememberMarks(...changes.keys());
  for (const [person, patch] of changes) {
    if (!linked) rememberMarks(person);
    Object.assign(person, patch);
  }
  state.data.page1 = page1;
  commitEdit({ changed });
  return true;
}

export function updateRemarks(person, remarks, events = person.events) {
  return updateRecords(new Map([[person, { remarks, events }]]));
}

export function undoOrRedo(direction) {
  let changed;
  if (restoreMarks(crew(), direction, step => {
    changed = affectedCrew(step);
    return fitsRecords(step, state.data.page1);
  })) commitEdit({ changed });
}

export function restoreDraft(draft) {
  useDraft(draft);
  if (draft) {
    state.data = draft.data;
    state.selected = draft.selected;
  }
}

export function changeMonth(year, month, draft) {
  restoreDraft(draft);
  state.reasonsFilter = 'selected';
  state.rulesFilter = 'all';
  if (!draft) {
    const dim = daysInMonth(year, month);
    const list = state.data.crew.map(person => ({
      ...person, startDay: 1, startSlot: 0, endSlot: 48, endDay: dim,
      marks: Array(dim).fill(blank), remarks: {}, events: []
    }));
    state.data = { ...state.data, year, month, crew: list };
  }
  commitEdit({ save: !draft, reset: true });
}
