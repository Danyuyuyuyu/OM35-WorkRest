import { protect } from './drafts.js';
import { tr, monthName } from '../core/i18n.js';
/* Crew add/edit/delete modal flow. */
import { $, $$, showToast } from '../core/dom.js';
import { state, crew, boot } from '../core/store.js';
import { daysInMonth, slotLabel } from '../core/date.js';
import { suggestSheet, validateCrew } from '../domain/roster.js';
import { updateCrew, removeCrew } from '../core/actions.js';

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
    if (field && box) (field.closest('.crew-info, .crew-times') || field.closest('.form-field'))?.after(box);
    if (field) { field.classList.add('is-invalid'); field.focus(); if (field.select) { try { field.select(); } catch (_) { /* ignore */ } } }
  }
}
export function updateSuggestedSheet() {
  if (state.sheetTouched || !state.data) return;
  const rank = $('#f-rank').value;
  $('#f-sheet').value = suggestSheet(rank, state.editingIndex, state.data.crew, boot.input);
}
export function openCrewModal(mode) {
  if (!state.data) return;
  state.modalMode = mode === 'edit' ? 'edit' : 'add';
  if (state.modalMode === 'add' && state.data.crew.length >= boot.input.maxCrew) {
    showToast(tr('人员数量已达 ' + boot.input.maxCrew + ' 人上限，请先删除不再需要的人员。', `Limit of ${boot.input.maxCrew} crew reached. Remove an unused entry first.`), 'error', 3600);
    return;
  }
  state.editingIndex = state.modalMode === 'edit' ? state.selected : -1;
  state.sheetTouched = state.modalMode === 'edit';
  clearCrewError();
  const isAdd = state.modalMode === 'add';
  $('#crew-dialog-title').textContent = isAdd ? tr('添加人员', 'Add crew member') : tr('编辑人员', 'Edit crew member');
  const {year, month} = state.data;
  $('#crew-period').textContent = tr(year + ' 年 ' + month + ' 月', monthName(month) + ' ' + year);
  $('#crew-next').hidden = !isAdd || state.data.crew.length + 1 >= boot.input.maxCrew;
  $('#crew-delete').hidden = isAdd;
  if (isAdd) {
    $('#f-rank').value = 'AB';
    $('#f-name').value = '';
    $('#f-sheet').value = suggestSheet('AB', -1, state.data.crew, boot.input);
    $('#f-no-watch').checked = true;
    $('#crew-delete').disabled = false;
  } else {
    const c = crew();
    if (!c) return;
    $('#f-rank').value = c.rank;
    $('#f-name').value = c.name;
    $('#f-sheet').value = String(c.sheet || '').trim();
    $(c.watchkeeper ? '#f-watch' : '#f-no-watch').checked = true;
    $('#crew-delete').disabled = state.data.crew.length <= 1;
  }
  const person = isAdd ? null : crew();
  for (const key of ['startSlot', 'endSlot']) {
    const select = $('#f-' + key);
    const first = key === 'startSlot' ? 0 : 1;
    select.replaceChildren(...Array.from({length: 48}, (_, i) => new Option(slotLabel(i+first), i+first)));
    select.value = person?.[key] ?? (first ? 48 : 0);
  }
  const dim = daysInMonth();
  for (const key of ['startDay', 'endDay']) {
    const select = $('#f-' + key);
    select.replaceChildren(...Array.from({ length: dim }, (_, i) => new Option(tr((i+1)+' 日','Day '+(i+1)), i+1)));
    select.value = person?.[key] ?? (key === 'startDay' ? 1 : dim);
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
    crewId: state.data.crew[state.editingIndex]?.crewId || '',
    startSlot: Number($('#f-startSlot').value),
    endSlot: Number($('#f-endSlot').value),
    startDay: Number($('#f-startDay').value),
    endDay: Number($('#f-endDay').value),
    watchkeeper: $('#f-watch').checked
  };
}
export function resetCrewPeriod() {
  clearCrewError();
  $('#f-startDay').value = '1';
  $('#f-startSlot').value = '0';
  $('#f-endDay').value = daysInMonth();
  $('#f-endSlot').value = '48';
}
export function submitCrewForm(e, again = false) {
  e.preventDefault();
  const v = readCrewForm();
  const err = validateCrew(v, { selfIndex: state.editingIndex, crew: state.data.crew }, boot.input);
  if (err) { showCrewError(err); return; }
  if (!updateCrew(state.editingIndex, v)) return;
  $('#crew-dialog').close();
  showToast(state.modalMode === 'add' ? tr('已添加人员。', 'Crew member added.') : tr('已更新人员。', 'Crew member updated.'), 'ok', 2000);
  if (again) openCrewModal('add');
}
export async function deleteCrew(index) {
  if (!state.data) return;
  if (state.data.crew.length <= 1) {
    showToast(tr('至少需要保留 1 名人员。', 'Keep at least one crew member.'), 'error', 3200);
    return;
  }
  const c = state.data.crew[index];
  if (!c) return;
  const ok = window.confirm(tr(`删除人员「${c.name}」（工作表：${c.sheet}）？\n\n该人员的 工时、备注与事件将一并删除。`, `Remove ${c.name} (sheet ${c.sheet})?\n\nTheir hours, remarks and events will be removed.`));
  if (!ok || !await protect('delete')) return;
  removeCrew(index);
  const dlg = $('#crew-dialog');
  if (dlg && dlg.open) dlg.close();
  showToast(tr(`已删除人员：${c.name}（${c.sheet}）。`, `Removed ${c.name} (${c.sheet}).`), 'ok', 3000);
}
