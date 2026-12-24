/* Analysis lifecycle: edit versioning, debounce, request race guard and
   post-response UI refresh. The Python engine remains the only rule judge. */
import { state } from './core/store.js';
import { deepClone, showToast } from './core/dom.js';
import { analyzeSnapshot } from './core/api.js';
import { invalidateAnalysis, visibleViolations } from './analysis-state.js';
import { renderAll, refreshAnalysisUI, selectCrew } from './views/refresh.js';

let analyzeTimer = null;

export function scheduleAnalyze(delay = 260, full = false) {
  if (!state.data) return;
  window.clearTimeout(analyzeTimer);
  const entering = !state.analyzing;
  invalidateAnalysis();
  state.analyzing = true;
  if (full) renderAll();
  else if (entering) refreshAnalysisUI();
  const seq = state.analysisSeq;
  if (delay !== null) analyzeTimer = window.setTimeout(() => runAnalyze(seq), delay);
}

export async function runAnalyze(seq) {
  const snapshot = deepClone(state.data);
  const versionAtRequest = state.editVersion;
  const result = await analyzeSnapshot(snapshot);
  // Ignore responses that do not belong to the latest edit and request.
  if (seq !== state.analysisSeq || versionAtRequest !== state.editVersion) return;
  if (!result.ok) {
    state.analysis = null;
    state.analysisError = result.error;
    state.analysisVersion = -1;
    state.lastAnalyzeAt = null;
  } else {
    state.analysis = result.analysis;
    state.analysisError = null;
    state.analysisVersion = versionAtRequest;
    state.lastAnalyzeAt = new Date();
  }
  state.analyzing = false;
  const autoPick = state.autoPick;
  state.autoPick = false;
  const firstViolator = result.ok && result.analysis && Array.isArray(result.analysis.crew)
    ? result.analysis.crew.findIndex((c) => visibleViolations(c && c.violations).length > 0)
    : -1;
  if (autoPick && firstViolator >= 0 && firstViolator !== state.selected) {
    // On first load, "本页" should open on a person who actually has a finding.
    selectCrew(firstViolator);
  } else {
    refreshAnalysisUI();
  }
  if (!result.ok) showToast('检查失败：' + result.error, 'error', 5600);
}
