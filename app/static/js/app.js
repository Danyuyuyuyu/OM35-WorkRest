/* Entry point: load bootstrap, seed state, wire events and start the first
   analysis. Build-free native ES modules; no framework, no external assets. */
import { $, deepClone, showFatal } from './core/dom.js';
import { initLanguage, tr } from './core/i18n.js';
import { renderAll } from './views/refresh.js';
import { state, setBoot } from './core/store.js';
import { loadBootstrap } from './core/api.js';
import { isPage1Rows } from './domain/page1.js';
import { populateRuleFilter, rulesLabel } from './rulebook.js';
import { fillYearOptions, fillMonthOptions, populateRankDatalist } from './views/header.js';
import { scheduleAnalyze } from './analysis.js';
import { bindEvents } from './events.js';

import { bindFleet } from './features/fleet.js';
import { bindRecovery } from './features/recovery.js';
import { bindDrafts, readDraft, refreshDraftStatus } from './features/drafts.js';
import { restoreDraft } from './core/actions.js';
import { initDisplay, renderServiceStatus, renderFoldButton } from './features/display.js';

async function init() {
  initLanguage(() => {
    loadLabels();
    refreshDraftStatus();
    renderServiceStatus();
    const grid = $('#grid-scroll');
    const { scrollTop, scrollLeft } = grid;
    renderAll({ preserveReview:true });
    grid.scrollTo(scrollLeft,scrollTop);
    $('#toast').classList.remove('show');
    $('#export-label').textContent = state.exporting ? tr('正在生成…','Generating…') : tr('导出 Excel','Export Excel');
  });
  initDisplay();
  bindRecovery();
  let boot;
  try {
    boot = await loadBootstrap();
    if (!boot?.input || !isPage1Rows(boot.page1) || !boot.today) {
      throw new Error(tr('基础数据格式不正确。', 'Invalid startup data.'));
    }
  } catch (err) {
    const msg = (err && err.message) ? err.message : tr('未知错误', 'Unknown error');
    showFatal(tr('无法载入基础数据：', 'Cannot load startup data. ') + msg + tr('\n\n请确认已通过随附的启动程序打开本页面（默认 http://127.0.0.1:8765），不要直接双击 index.html。', '\n\nUse the supplied launcher (default http://127.0.0.1:8765). Opening index.html directly is unsupported.'));
    return;
  }
  setBoot(boot);
  for (const [prefix, fields] of [['f', boot.input.crewFields], ['ship', boot.input.shipFields]]) {
    for (const [key, size] of Object.entries(fields)) {
      const input = $('#' + prefix + '-' + key);
      if (input) input.maxLength = size;
    }
  }
  function loadLabels() {
    fillYearOptions();
    fillMonthOptions();
    populateRuleFilter();
    $('#btn-rules span').textContent = $('#rules-title').textContent = tr('规则 ' + rulesLabel() + ' 说明','Rules ' + rulesLabel());
    renderFoldButton();
  }
  loadLabels();
  populateRankDatalist();

  state.data = { ...boot.today, ship: {name:'', imo:'', flag:'', updated:''}, crew: [], page1:deepClone(boot.page1) };
  state.reasonsFilter = 'selected';
  try {
    await bindFleet();
    const draft = await readDraft();
    restoreDraft(draft);
    state.dirty = !!draft;
  } catch (error) {
    $('#fatal-backups').hidden = false;
    showFatal(tr('无法读取本机草稿。', 'Cannot load the local draft. ') + error.message);
    return;
  }
  bindEvents();
  bindDrafts(() => scheduleAnalyze(50));
  $('#app').inert = false;
  scheduleAnalyze(40, { repaint: true });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
