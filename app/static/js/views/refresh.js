/* Cross-view refresh orchestration. Views stay dumb; callers use these three
   entry points to repaint the right surfaces after a selection/analysis. */
import { $ } from '../core/dom.js';
import { state } from '../core/store.js';
import { syncHeaderInputs } from './header.js';
import { renderRoster, renderToolbar } from './roster.js';
import { renderCrewMeta } from './crew.js';
import { renderGrid, applyRowHighlights, scrollRowIntoView, focusGridCellAt } from './grid.js';
import { renderReasons, focusFirstReason } from './reasons.js';
import { renderSummary, updateStatus } from './summary.js';

export function refreshAnalysisUI() {
  renderRoster();
  renderCrewMeta();
  applyRowHighlights();
  renderReasons();
  renderSummary();
  updateStatus();
}

export function renderAll() {
  syncHeaderInputs();
  renderRoster();
  renderCrewMeta();
  renderToolbar();
  renderGrid();
  renderReasons();
  renderSummary();
  updateStatus();
}

export function selectCrew(index, opts) {
  const options = opts || {};
  if (!state.data || index < 0 || index >= state.data.crew.length) return;
  state.selected = index;
  state.autoPick = false;
  if (options.filter) state.reasonsFilter = options.filter;
  renderRoster();
  renderCrewMeta();
  renderToolbar();
  renderGrid();
  renderReasons();
  renderSummary();
  updateStatus();
  const gs = $('#grid-scroll');
  if (gs) gs.scrollTop = 0;
  if (options.scrollDay) {
    window.setTimeout(() => {
      scrollRowIntoView(options.scrollDay);
      focusGridCellAt(options.scrollDay, 0);
    }, 60);
  } else if (options.focusReasons) {
    window.setTimeout(focusFirstReason, 30);
  }
}
