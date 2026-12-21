/* Analysis lifecycle: edit versioning, debounce, request race guard and
   post-response UI refresh. The Python engine remains the only rule judge. */
import { state } from './core/store.js';
import { deepClone, showToast } from './core/dom.js';
import { analyzeSnapshot } from './core/api.js';
import { invalidateAnalysis, visibleViolations } from './analysis-state.js';
import { refreshAnalysisUI, selectCrew } from './views/refresh.js';
import { updateStatus } from './views/summary.js';

let analyzeTimer = null;

/* One place for every data edit: marks dirty, advances the version and
   invalidates the previous judgement. Options.dirty=false is used when
   replacing the whole dataset with a clean sample. */
export function markEdited(options) {
  const opts = options || {};
  state.dirty = opts.dirty === undefined ? true : !!opts.dirty;
  state.exportedAt = null;
  state.editVersion += 1;
  state.autoPick = false;
  return invalidateAnalysis();
}

export function touch() {
  const hadJudgement = markEdited();
  updateStatus();
  if (hadJudgement) refreshAnalysisUI();
}

export function scheduleAnalyze(delay) {
  if (!state.data) return;
  window.clearTimeout(analyzeTimer);
  state.analysisSeq += 1;
  state.analyzing = true;
  state.analysisError = null;
  state.analysis = null;
  state.analysisVersion = -1;
  state.lastAnalyzeAt = null;
  refreshAnalysisUI();
  const seq = state.analysisSeq;
  analyzeTimer = window.setTimeout(() => { runAnalyze(seq); }, delay === undefined ? 260 : delay);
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
    afterAnalysis();
  }
  if (!result.ok) showToast('检查失败：' + result.error, 'error', 5600);
}

export function afterAnalysis() {
  refreshAnalysisUI();
}
