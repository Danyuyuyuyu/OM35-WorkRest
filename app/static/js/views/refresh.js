/* Cross-view refresh orchestration. Views stay dumb; callers use these three
   entry points to repaint the right surfaces after a selection/analysis. */
import { $, prefersReducedMotion } from '../core/dom.js';
import { state } from '../core/store.js';
import { syncHeaderInputs } from './header.js';
import { renderRoster, renderHistory } from './roster.js';
import { renderCrewMeta } from './crew.js';
import { renderGrid, applyRowHighlights, revealWindow, setGridTabStop } from './grid.js';
import { renderReasons, focusFirstReason } from './reasons.js';
import { renderSummary, updateStatus } from './summary.js';

function refreshWorkspace(includeGrid) {
  renderRoster();
  renderCrewMeta();
  if (includeGrid) {
    renderHistory();
    renderGrid();
    $('#schedule-grid').dispatchEvent(new Event('gridrefresh'));
  } else {
    applyRowHighlights();
  }
  renderReasons();
  renderSummary();
  updateStatus();
}

export function refreshAnalysisUI() {
  refreshWorkspace(false);
}

export function renderAll() {
  syncHeaderInputs();
  refreshWorkspace(true);
}

export function selectCrew(index, opts) {
  const options = opts || {};
  if (!state.data || index < 0 || index >= state.data.crew.length) return;
  const changed = state.selected !== index;
  state.selected = index;
  state.autoPick = false;
  if (options.filter) state.reasonsFilter = options.filter;
  refreshWorkspace(true);
  const gs = $('#grid-scroll');
  if (changed) {
    if (!options.scrollDay) {
      gs.scrollTop = gs.scrollLeft = 0;
      setGridTabStop($('td.cell', gs));
    }
    if (!prefersReducedMotion()) {
      $('.crew-identity').animate([{ opacity: .45 }, { opacity: 1 }], { duration: 160 });
    }
  }
  if (options.scrollDay) revealWindow(options.scrollDay, options.start, options.end);
  else if (options.focusReasons) focusFirstReason();
}
