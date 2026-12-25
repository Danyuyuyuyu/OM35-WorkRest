import { tr } from './core/i18n.js';
/* DOM event wiring. All listeners live here; handlers are imported from
   feature/view modules so this file reads as a map of user interactions. */
import { $ } from './core/dom.js';
import { state } from './core/store.js';
import { updateShip } from './core/actions.js';
import { scheduleAnalyze } from './analysis.js';
import { renderReasons, setReasonsFilter, activateReason, reasonCrew, reasonAtOffset, selectRest, clearReview } from './views/reasons.js';
import { selectCrew } from './views/refresh.js';
import { onMonthChange, onClearHours } from './features/dataset.js';
import { openCrewModal, resetCrewPeriod, submitCrewForm, updateSuggestedSheet, clearCrewError, deleteCrew } from './features/crew.js';
import { bindInlineRemarks, openRemarksModal, submitRemarks, clearRemarkInputs } from './features/remarks.js';
import { openPage1Modal, bindSchedule } from './features/page1.js';
import { openRules } from './rulebook.js';
import { handleExport } from './features/export.js';
import { bindGridInput } from './features/grid-input.js';

import { flushDraft, unsaved } from './features/drafts.js';

export function bindEvents() {
  // ship fields
  for (const field of ['name', 'imo', 'flag', 'updated']) {
    $('#ship-' + field).addEventListener('input', e => {
      if (!state.data) return;
      if (!updateShip(field, e.target.value)) {
        e.target.value = state.data.ship[field];
        return;
      }
      if (field === 'name') $('#ship-label').textContent = e.target.value || tr('填写船名', 'Enter vessel name');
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
  $('#btn-remarks').addEventListener('click', () => openRemarksModal());
  bindInlineRemarks();
  const panel = $('#reasons-panel');
  let trigger;
  function reviewMode(open) {
    panel.hidden = !open;
    $('#app').classList.toggle('reviewing', open);
    $('#mode-entry').setAttribute('aria-pressed',String(!open));
    $('#mode-review').setAttribute('aria-pressed',String(open));
  }
  function showReview(e) {
    trigger = e.currentTarget;
    reviewMode(true);
    state.rulesFilter = 'all';
    setReasonsFilter(trigger.matches('#summary-pill, #review-open') ? 'all' : 'selected');
    $('#reasons-filter-' + state.reasonsFilter).focus();
    $('.review-scroll').scrollTop = 0;
  }
  for (const selector of ['#mode-review', '#entry-review', '#crew-violation-chip', '#summary-pill', '#review-open']) {
    $(selector).addEventListener('click', showReview);
  }
  $('#mode-entry').onclick = $('#review-close').onclick = () => {
    if (panel.hidden) return;
    reviewMode(false);
    clearReview();
    trigger?.focus({preventScroll:true});
    $('#schedule-grid').dispatchEvent(new Event('reviewclose'));
  };
  $('#reason-detail').addEventListener('click', e => {
    const button = e.target.closest('[data-rest]');
    if (button) selectRest(button);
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
  function jumpToReason(id) {
    const index = reasonCrew(id);
    if (index == null) return;
    if (index !== state.selected) selectCrew(index);
    $('#schedule-grid').dispatchEvent(new Event('reviewjump'));
    activateReason(id);
  }
  $('#reason-prev').onclick = () => jumpToReason(reasonAtOffset(-1));
  $('#reason-next').onclick = () => jumpToReason(reasonAtOffset(1));
  $('#reasons-body').addEventListener('click', (e) => {
    if (e.target.closest('[data-retry-analysis]')) {
      scheduleAnalyze(0);
      return;
    }
    const card = e.target.closest('.reason-card');
    if (card) {
      jumpToReason(Number(card.dataset.reason));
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
    jumpToReason(Number(card.dataset.reason));
  });

  // grid selection and editing
  bindGridInput();

  // dialogs: close buttons + backdrop. Inputs are snapshotted when a dialog
  // opens; Esc, backdrop and Cancel ask before throwing away edits. Programmatic
  // closes after Save/Prefill/Delete bypass this path deliberately.
  const dialogSnapshot = (dlg) => Array.from(dlg.querySelectorAll(dlg.id === 'page1-dialog' ? '.p1-input' : 'input, textarea, select')).map((el) => (
    el.type === 'checkbox' || el.type === 'radio' ? (el.checked ? '1' : '0') : el.value
  ));
  const dialogIsDirty = (dlg) => Array.isArray(dlg._openSnapshot) && JSON.stringify(dialogSnapshot(dlg)) !== JSON.stringify(dlg._openSnapshot);
  const confirmDiscard = () => window.confirm(tr('当前窗口有尚未保存的修改，确定放弃并关闭吗？', 'Discard unsaved changes and close this window?'));
  const requestCloseDialog = (dlg) => {
    if (dialogIsDirty(dlg) && !confirmDiscard()) return;
    dlg.close();
  };
  ['#crew-dialog', '#remarks-dialog', '#page1-dialog', '#rules-dialog', '#note-dialog'].forEach((sel) => {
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
  $('#crew-full').onclick = resetCrewPeriod;
  $('#crew-next').onclick = e => submitCrewForm(e, true);
  $('#empty-add').onclick = () => openCrewModal('add');
  $('#empty-import').onclick = () => $('#btn-backups').click();
  $('#empty-ship').onclick = () => {
    $('.vessel').open = true;
    $('#ship-name').focus();
  };
  $('#f-sheet').addEventListener('input', () => { state.sheetTouched = true; });
  $('#crew-delete').addEventListener('click', () => {
    if (state.modalMode === 'edit') deleteCrew(state.editingIndex);
  });

  // remarks form
  $('#remarks-form').addEventListener('submit', submitRemarks);
  $('#remarks-clear-btn').addEventListener('click', clearRemarkInputs);

  bindSchedule();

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
