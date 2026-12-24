/* Entry point: load bootstrap, seed state, wire events and start the first
   analysis. Build-free native ES modules; no framework, no external assets. */
import { $, PAD, deepClone, showFatal } from './core/dom.js';
import { state, setBoot } from './core/store.js';
import { loadBootstrap } from './core/api.js';
import { isPage1Rows } from './domain/page1.js';
import { populateRuleFilter, rulesLabel } from './rulebook.js';
import { fillYearOptions, fillMonthOptions, populateRankDatalist } from './views/header.js';
import { scheduleAnalyze } from './analysis.js';
import { bindEvents } from './events.js';

import { bindDrafts, readDraft } from './features/drafts.js';
import { restoreDraft } from './core/actions.js';
import { initDisplay } from './features/display.js';

async function init() {
  initDisplay();
  let boot;
  try {
    boot = await loadBootstrap();
    if (!boot?.input || !isPage1Rows(boot.page1) || !boot.sample || !Array.isArray(boot.sample.crew) || !boot.sample.crew.length) {
      throw new Error('基础数据格式不正确。');
    }
  } catch (err) {
    const msg = (err && err.message) ? err.message : '未知错误';
    showFatal('无法载入基础数据：' + msg + '\n\n请确认已通过随附的启动程序打开本页面（默认 http://127.0.0.1:8765），不要直接双击 index.html。');
    return;
  }
  setBoot(boot);
  for (const [prefix, fields] of [['f', boot.input.crewFields], ['ship', boot.input.shipFields]]) {
    for (const [key, size] of Object.entries(fields)) $('#' + prefix + '-' + key).maxLength = size;
  }
  fillYearOptions();
  fillMonthOptions();
  populateRankDatalist();
  populateRuleFilter();
  $('#btn-rules').textContent = '规则 ' + rulesLabel() + ' 说明';
  $('#rules-title').textContent = '规则 ' + rulesLabel() + ' 说明';
  $('#btn-sample').title = '在独立窗口打开示例（' + boot.sample.ship.name + ' / ' + boot.sample.year + '-' + PAD(boot.sample.month) + '）';

  state.data = deepClone(boot.sample);
  state.data.page1 = deepClone(boot.page1);
  state.data.crew.forEach((c) => {
    c.remarks = c.remarks || {};
    c.marks = Array.isArray(c.marks) ? c.marks : [];
  });
  state.selected = 2 < state.data.crew.length ? 2 : 0;
  state.reasonsFilter = 'selected';
  try {
    const draft = await readDraft();
    restoreDraft(draft);
    state.autoPick = !draft;
    state.dirty = !!draft;
  } catch (error) {
    showFatal('无法读取本机草稿。' + error.message);
    return;
  }
  bindEvents();
  bindDrafts(() => scheduleAnalyze(50));
  $('#app').inert = false;
  scheduleAnalyze(40, true);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
