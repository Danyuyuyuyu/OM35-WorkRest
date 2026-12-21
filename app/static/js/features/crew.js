/* Crew add/edit/delete modal flow. */
import { $, $$, showToast } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { daysInMonth } from '../core/date.js';
import { suggestSheet, validateCrew } from '../domain/roster.js';
import { markEdited, scheduleAnalyze } from '../analysis.js';
import { renderAll } from '../views/refresh.js';

export function clearCrewError() {
  const box = $('#crew-error');
  if (box) { box.hidden = true; box.textContent = ''; }
  $$('#crew-form .is-invalid').forEach((el) => el.classList.remove('is-invalid'));
}
export function showCrewError(err) {
  const box = $('#crew-error');
  if (box) { box.textContent = err.message; box.hidden = false; }
  if (err.field) {
    const selector = err.field.charAt(0) === '#' ? err.field : '#f-' + err.field;
    const field = $(selector);
    if (field) { field.classList.add('is-invalid'); field.focus(); if (field.select) { try { field.select(); } catch (_) { /* ignore */ } } }
  }
}
export function updateSuggestedSheet() {
  if (state.sheetTouched || !state.data) return;
  const rank = $('#f-rank').value;
  const name = $('#f-name').value;
  $('#f-sheet').value = suggestSheet(rank, name, state.editingIndex, state.data.crew);
}
export function openCrewModal(mode) {
  if (!state.data) return;
  state.modalMode = mode === 'edit' ? 'edit' : 'add';
  if (state.modalMode === 'add' && state.data.crew.length >= 80) {
    showToast('人员数量已达 80 人上限，请先删除不再需要的人员。', 'error', 3600);
    return;
  }
  state.editingIndex = state.modalMode === 'edit' ? state.selected : -1;
  state.sheetTouched = state.modalMode === 'edit';
  clearCrewError();
  const isAdd = state.modalMode === 'add';
  $('#crew-dialog-title').textContent = isAdd ? '添加人员' : '编辑人员';
  $('#crew-dialog-eyebrow').textContent = isAdd ? 'ROSTER · 添加人员' : 'ROSTER · 编辑人员';
  $('#crew-delete').hidden = isAdd;
  if (isAdd) {
    $('#f-rank').value = 'AB';
    $('#f-name').value = '';
    $('#f-sheet').value = suggestSheet('AB', '', -1, state.data.crew);
    $('#f-watch').value = '0';
    $('#crew-delete').disabled = false;
  } else {
    const c = crew();
    if (!c) return;
    $('#f-rank').value = c.rank;
    $('#f-name').value = c.name;
    $('#f-sheet').value = String(c.sheet || '').trim();
    $('#f-watch').value = c.watchkeeper ? '1' : '0';
    $('#crew-delete').disabled = state.data.crew.length <= 1;
  }
  const dlg = $('#crew-dialog');
  if (!dlg.open) dlg.showModal();
  window.setTimeout(() => { const f = $('#f-name'); if (f) f.focus(); }, 40);
}
function readCrewForm() {
  return {
    rank: $('#f-rank').value.trim(),
    name: $('#f-name').value.trim(),
    sheet: $('#f-sheet').value.trim(),
    watchkeeper: $('#f-watch').value === '1'
  };
}
export function submitCrewForm(e) {
  e.preventDefault();
  const v = readCrewForm();
  const err = validateCrew(v, { selfIndex: state.editingIndex, crew: state.data.crew });
  if (err) { showCrewError(err); return; }
  const dim = daysInMonth();
  if (state.modalMode === 'add') {
    const c = {
      sheet: v.sheet, rank: v.rank, name: v.name, watchkeeper: v.watchkeeper,
      marks: Array.from({ length: dim }, () => '0'.repeat(48)),
      remarks: {}
    };
    state.data.crew.push(c);
    state.selected = state.data.crew.length - 1;
    state.reasonsFilter = 'selected';
  } else {
    const idx = state.editingIndex;
    const c = state.data.crew[idx];
    if (!c) return;
    c.sheet = v.sheet;
    c.rank = v.rank;
    c.name = v.name;
    c.watchkeeper = v.watchkeeper;
    while (c.marks.length < dim) c.marks.push('0'.repeat(48));
    c.marks = c.marks.slice(0, dim);
    c.remarks = c.remarks || {};
  }
  markEdited();
  $('#crew-dialog').close();
  renderAll();
  scheduleAnalyze(30);
  showToast(state.modalMode === 'add' ? `已添加人员：${v.name}（${v.sheet}）。` : `已保存人员：${v.name}（${v.sheet}）。`, 'ok', 3000);
}
export function deleteCrew(index) {
  if (!state.data) return;
  if (state.data.crew.length <= 1) {
    showToast('至少需要保留 1 名人员。', 'error', 3200);
    return;
  }
  const c = state.data.crew[index];
  if (!c) return;
  const ok = window.confirm(`删除人员「${c.name}」（工作表：${c.sheet}）？\n\n该人员的 V/X 与备注将一并删除，无法撤销。`);
  if (!ok) return;
  state.data.crew.splice(index, 1);
  if (state.selected >= state.data.crew.length) state.selected = state.data.crew.length - 1;
  if (state.reasonsFilter === 'selected' && state.selected < 0) state.selected = 0;
  markEdited();
  const dlg = $('#crew-dialog');
  if (dlg && dlg.open) dlg.close();
  renderAll();
  scheduleAnalyze(30);
  showToast(`已删除人员：${c.name}（${c.sheet}）。`, 'ok', 3000);
}
