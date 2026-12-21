/* Read-only analysis selectors + invalidation. Kept separate from the
   network runner so views can import it without a circular dependency. */
import { state } from './core/store.js';

/* R3 was removed from the rule set; ignore any stale R3 entries defensively. */
export function visibleViolations(list) {
  return (Array.isArray(list) ? list : []).filter((v) => v && v.rule !== 'R3');
}
export function visibleRowRules(rules) {
  return (Array.isArray(rules) ? rules : []).filter((code) => code !== 'R3');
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
/* A result is only usable for display/export when it belongs to the
   current data version and no newer check is in flight or failed. */
export function freshAnalysis() {
  if (state.analyzing || state.analysisError || !state.analysis) return null;
  if (state.analysisVersion !== state.editVersion) return null;
  return state.analysis;
}
export function isAnalysisFresh() {
  return !!freshAnalysis();
}
export function resultFor(index) {
  const analysis = freshAnalysis();
  if (!analysis || !Array.isArray(analysis.crew)) return null;
  return analysis.crew[index] || null;
}
/* Drops the old judgement immediately; returns true when there was one to
   repaint (so callers can refresh dependent views). */
export function invalidateAnalysis() {
  const hadJudgement = state.analysis !== null || state.analysisError !== null || state.analysisVersion !== -1;
  state.analysis = null;
  state.analysisError = null;
  state.analysisVersion = -1;
  state.lastAnalyzeAt = null;
  state.analysisSeq += 1;
  return hadJudgement;
}
