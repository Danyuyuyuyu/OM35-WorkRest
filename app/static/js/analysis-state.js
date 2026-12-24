/* Read-only analysis selectors + invalidation. Kept separate from the
   network runner so views can import it without a circular dependency. */
import { state } from './core/store.js';


export function visibleViolations(list) {
  return (Array.isArray(list) ? list : []).filter(Boolean);
}
export function visibleRowRules(rules) {
  return (Array.isArray(rules) ? rules : []).filter(Boolean);
}
export function visibleTotals(analysis) {
  let total = 0;
  let crews = 0;
  if (analysis && Array.isArray(analysis.crew)) {
    analysis.crew.forEach((c) => {
      const n = visibleViolations(c && c.violations).length;
      total += n;
      if (n > 0) crews += 1;
    });
  }
  return { total: total, crews: crews };
}
/* Actions and export must never consume the visual preview. */
export function freshAnalysis() {
  if (state.analyzing || state.analysisError || !state.analysis) return null;
  if (state.analysisVersion !== state.editVersion) return null;
  return state.analysis;
}
export function isAnalysisFresh() {
  return !!freshAnalysis();
}
export function displayAnalysis() {
  return state.analyzing ? state.analysis : freshAnalysis();
}
export function resultFor(index) {
  return displayAnalysis()?.crew[index] || null;
}
export function invalidateAnalysis(reset) {
  if (reset) {
    state.analysis = null;
    state.checkedCrew = [];
    state.lastAnalyzeAt = null;
    state.pendingCrew.clear();
  } else if (state.analysis && state.checkedCrew.length !== state.data.crew.length) {
    // Add/remove can shift row numbers. Reattach previews by person identity.
    const byPerson = new Map(state.checkedCrew.map((person, index) => [person, state.analysis.crew[index]]));
    state.checkedCrew = state.data.crew.slice();
    state.analysis = { crew: state.checkedCrew.map(person => byPerson.get(person)) };
  }
  state.analysisError = null;
  state.analysisVersion = -1;
  state.analysisSeq += 1;
}
