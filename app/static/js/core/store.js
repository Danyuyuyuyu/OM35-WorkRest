/* Single in-memory application store. Every edit is versioned so a late
   /api/analyze response can never be shown against newer data. */
export const state = {
  data: null,
  vesselId: null,
  selected: 0,
  dirty: false,
  exportedAt: null,
  editVersion: 0,
  analyzing: false,
  pendingCrew: new Set(),
  checkedCrew: [],
  showProgress: false,
  analysis: null,
  analysisError: null,
  lastAnalyzeAt: null,
  analysisSeq: 0,
  analysisVersion: -1,
  exporting: false,
  reasonsFilter: 'selected',
  rulesFilter: 'all',
  modalMode: 'add',
  editingIndex: -1,
  sheetTouched: false,
  autoPick: false
};

export let boot = null;
export function setBoot(value) { boot = value; }

/* Current crew row, repairing a stale selection index. */
export function crew() {
  if (!state.data || !state.data.crew.length) return null;
  if (state.selected < 0 || state.selected >= state.data.crew.length) state.selected = 0;
  return state.data.crew[state.selected];
}
