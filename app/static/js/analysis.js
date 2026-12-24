import { tr } from './core/i18n.js';
/* Analysis lifecycle: edit versioning, debounce, request race guard and
   post-response UI refresh. The Python engine remains the only rule judge. */
import { state } from './core/store.js';
import { deepClone, showToast } from './core/dom.js';
import { analyzeSnapshot } from './core/api.js';
import { invalidateAnalysis, visibleViolations } from './analysis-state.js';
import { renderAll, refreshAnalysisUI, selectCrew } from './views/refresh.js';
import { renderCheckTime } from './views/summary.js';

let analyzeTimer, progressTimer;
let forceCheck = false;

export function scheduleAnalyze(delay = 260, { repaint = false, changed = null, reset = false } = {}) {
  if (!state.data) return;
  window.clearTimeout(analyzeTimer);
  const rosterChanged = state.analysis && state.analysis.crew.length !== state.data.crew.length;
  invalidateAnalysis(reset);
  forceCheck ||= changed === null;
  for (const person of changed ?? state.data.crew) state.pendingCrew.add(person);
  if (!state.analyzing) {
    progressTimer = window.setTimeout(() => {
      state.showProgress = true;
      renderCheckTime();
    }, 300);
  }
  state.analyzing = true;
  if (repaint) renderAll({ preserveReview: !reset && !rosterChanged });
  else refreshAnalysisUI();
  const seq = state.analysisSeq;
  if (delay === 0) return runAnalyze(seq);
  analyzeTimer = window.setTimeout(() => runAnalyze(seq), delay);
}

async function runAnalyze(seq) {
  const snapshot = deepClone(state.data);
  const versionAtRequest = state.editVersion;
  const result = await analyzeSnapshot(snapshot, state.vesselId, forceCheck);
  // Ignore responses that do not belong to the latest edit and request.
  if (seq !== state.analysisSeq || versionAtRequest !== state.editVersion) return;
  if (!result.ok) {
    state.analysis = null;
    state.analysisError = result.error;
    state.analysisVersion = -1;
    state.lastAnalyzeAt = null;
  } else {
    state.analysis = result.analysis;
    state.checkedCrew = state.data.crew.slice();
    state.analysisError = null;
    state.analysisVersion = versionAtRequest;
    state.lastAnalyzeAt = new Date();
  }
  window.clearTimeout(progressTimer);
  state.showProgress = state.analyzing = forceCheck = false;
  state.pendingCrew.clear();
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
  if (!result.ok) showToast(tr('检查失败：', 'Check failed. ') + result.error, 'error', 5600);
  return result.ok;
}
