/* DOM event wiring. All listeners live here; handlers are imported from
   feature/view modules so this file reads as a map of user interactions. */
import { $ } from './core/dom.js';
import { state } from './core/store.js';
import { commitEdit, scheduleAnalyze } from './analysis.js';
import { setBrush } from './views/roster.js';
import { renderReasons, setReasonsFilter } from './views/reasons.js';
import { selectCrew } from './views/refresh.js';
import { onMonthChange, onClearHours } from './features/dataset.js';
import { openCrewModal, submitCrewForm, updateSuggestedSheet, clearCrewError, deleteCrew } from './features/crew.js';
import { openRemarksModal, submitRemarks, clearRemarkInputs } from './features/remarks.js';
import { openPage1Modal, savePage1Settings, resetPage1Draft, prefillFromPage1, updatePage1Field } from './features/page1.js';
import { openRules } from './rulebook.js';
import { handleExport } from './features/export.js';
import { bindGridInput } from './features/grid-input.js';

import { flushDraft, unsaved } from './features/drafts.js';

export function bindEvents() {
  // ship fields
  for (const field of ['name', 'imo', 'flag']) {
    $('#ship-' + field).addEventListener('input', e => {
      if (!state.data) return;
      state.data.ship[field] = e.target.value;
      if (field === 'name') $('#ship-label').textContent = e.target.value || '填写船名';
      commitEdit();
    });
  }
  $('#year').addEventListener('change', onMonthChange);
  $('#month').addEventListener('change', onMonthChange);

  // top actions
  $('#btn-clear').addEventListener('click', onClearHours);
  $('#btn-export').addEventListener('click', handleExport);
  $('#btn-rules').addEventListener('click', openRules);
  $('#btn-page1').addEventListener('click', openPage1Modal);

  // roster / crew
  $('#roster-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.roster-item');
    if (!btn) return;
    selectCrew(Number(btn.dataset.index), { filter: 'selected' });
  });
  $('#btn-add-crew').addEventListener('click', () => openCrewModal('add'));
  $('#btn-edit').addEventListener('click', () => openCrewModal('edit'));
  $('#btn-remarks').addEventListener('click', openRemarksModal);
  const panel = $('#reasons-panel');
  let trigger;
  function showReview(e) {
    trigger = e.currentTarget;
    panel.hidden = false;
    state.rulesFilter = 'all';
    setReasonsFilter(trigger.id === 'crew-violation-chip' ? 'selected' : 'all');
    $('#reasons-filter-' + state.reasonsFilter).focus();
    $('#reasons-body').scrollTop = 0;
  }
  for (const selector of ['#crew-violation-chip', '#summary-pill', '#review-open']) {
    $(selector).addEventListener('click', showReview);
  }
  $('#review-close').onclick = () => {
    panel.hidden = true;
    trigger?.focus();
  };

  // toolbar
  $('.brush-group').addEventListener('click', (e) => {
    const btn = e.target.closest('.brush-btn');
    if (!btn) return;
    setBrush(btn.getAttribute('data-brush'));
  });

  // reasons
  $('#reasons-filter-selected').addEventListener('click', () => setReasonsFilter('selected'));
  $('#reasons-filter-all').addEventListener('click', () => setReasonsFilter('all'));
  const reasonTabs = [$('#reasons-filter-selected'), $('#reasons-filter-all')];
  reasonTabs.forEach((tab, i) => {
    tab.addEventListener('keydown', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) < 0) return;
      e.preventDefault();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? 1 : (i === 0 ? 1 : 0);
      setReasonsFilter(next === 0 ? 'selected' : 'all');
      reasonTabs[next].focus();
    });
  });
  const ruleSel = $('#reasons-rule-filter');
  if (ruleSel) ruleSel.addEventListener('change', () => {
    state.rulesFilter = ruleSel.value || 'all';
    renderReasons();
  });
  function jumpToReason(card) {
    const { crewIndex, day, start, end } = card.dataset;
    selectCrew(Number(crewIndex), { filter: 'selected', scrollDay: Number(day), start, end });
  }
  $('#reasons-body').addEventListener('click', (e) => {
    if (e.target.closest('[data-retry-analysis]')) {
      scheduleAnalyze(0);
      return;
    }
    const card = e.target.closest('.reason-card');
    if (card) {
      jumpToReason(card);
      return;
    }
    const group = e.target.closest('.reason-group-head');
    if (group) {
      selectCrew(Number(group.dataset.crewIndex), { filter: 'selected', focusReasons: true });
    }
  });
  $('#reasons-body').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.reason-card');
    if (!card) return;
    e.preventDefault();
    jumpToReason(card);
  });

  // grid painting
  bindGridInput();

  // dialogs: close buttons + backdrop. Inputs are snapshotted when a dialog
  // opens; Esc, backdrop and Cancel ask before throwing away edits. Programmatic
  // closes after Save/Prefill/Delete bypass this path deliberately.
  const dialogSnapshot = (dlg) => Array.from(dlg.querySelectorAll('input, textarea, select')).map((el) => (
    el.type === 'checkbox' || el.type === 'radio' ? (el.checked ? '1' : '0') : el.value
  ));
  const dialogIsDirty = (dlg) => Array.isArray(dlg._openSnapshot) && JSON.stringify(dialogSnapshot(dlg)) !== JSON.stringify(dlg._openSnapshot);
  const confirmDiscard = () => window.confirm('当前窗口有尚未保存的修改，确定放弃并关闭吗？');
  const requestCloseDialog = (dlg) => {
    if (dialogIsDirty(dlg) && !confirmDiscard()) return;
    dlg.close();
  };
  ['#crew-dialog', '#remarks-dialog', '#page1-dialog', '#rules-dialog'].forEach((sel) => {
    const dlg = $(sel);
    if (!dlg) return;
    // Also works on offline Edge installations without dialog toggle events.
    new MutationObserver(() => {
      dlg._openSnapshot = dlg.open ? dialogSnapshot(dlg) : null;
    }).observe(dlg, { attributes: true, attributeFilter: ['open'] });
    dlg.addEventListener('cancel', (e) => {
      if (!dialogIsDirty(dlg)) return;
      e.preventDefault();
      if (confirmDiscard()) dlg.close();
    });
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || (e.target.closest && e.target.closest('[data-close]'))) requestCloseDialog(dlg);
    });
  });

  // crew form
  $('#crew-form').addEventListener('submit', submitCrewForm);
  $('#crew-form').addEventListener('input', () => clearCrewError());
  $('#f-rank').addEventListener('input', updateSuggestedSheet);
  $('#f-name').addEventListener('input', updateSuggestedSheet);
  $('#f-sheet').addEventListener('input', () => { state.sheetTouched = true; });
  $('#crew-delete').addEventListener('click', () => {
    if (state.modalMode === 'edit') deleteCrew(state.editingIndex);
  });

  // remarks form
  $('#remarks-form').addEventListener('submit', submitRemarks);
  $('#remarks-clear-btn').addEventListener('click', clearRemarkInputs);

  // PAGE 1 schedule template modal
  $('#page1-form').addEventListener('submit', (e) => { e.preventDefault(); savePage1Settings(); });
  $('#page1-reset').addEventListener('click', resetPage1Draft);
  $('#page1-prefill-current').addEventListener('click', () => prefillFromPage1('current'));
  $('#page1-prefill-all').addEventListener('click', () => prefillFromPage1('all'));
  $('#page1-rows').addEventListener('input', (e) => {
    const input = e.target && e.target.closest ? e.target.closest('input.p1-input') : null;
    if (input) updatePage1Field(input);
  });

  // keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if (k === 'v') { setBrush('V'); e.preventDefault(); }
    else if (k === 'x') { setBrush('X'); e.preventDefault(); }
    else if (k === '0' || k === 'backspace' || k === 'delete') { setBrush('0'); e.preventDefault(); }
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.data && (unsaved() || state.exporting || Array.from(document.querySelectorAll('dialog[open]')).some(dialogIsDirty))) {
      flushDraft();
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
    return undefined;
  });
}
