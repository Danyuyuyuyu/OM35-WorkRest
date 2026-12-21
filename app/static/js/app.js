/* Entry point: load bootstrap, seed state, wire events and start the first
   analysis. Build-free native ES modules; no framework, no external assets. */
import { $, PAD, deepClone, showFatal } from './core/dom.js';
import { state, setBoot } from './core/store.js';
import { loadBootstrap } from './core/api.js';
import { defaultPage1 } from './domain/page1.js';
import { populateRuleFilter, rulesFootHtml, rulesLabel } from './rulebook.js';
import { fillYearOptions, fillMonthOptions, populateRankDatalist } from './views/header.js';
import { renderAll } from './views/refresh.js';
import { scheduleAnalyze } from './analysis.js';
import { bindEvents } from './events.js';

async function init() {
  let boot;
  try {
    boot = await loadBootstrap();
    if (!boot || !boot.sample || !Array.isArray(boot.sample.crew) || !boot.sample.crew.length) {
      throw new Error('基础数据格式不正确。');
    }
  } catch (err) {
    const msg = (err && err.message) ? err.message : '未知错误';
    showFatal('无法载入基础数据：' + msg + '\n\n请确认已通过随附的启动程序打开本页面（默认 http://127.0.0.1:8765），不要直接双击 index.html。');
    return;
  }
  setBoot(boot);
  fillYearOptions();
  fillMonthOptions();
  populateRankDatalist();
  populateRuleFilter();
  $('#btn-rules').textContent = '规则 ' + rulesLabel() + ' 说明';
  $('#rules-title').textContent = '规则 ' + rulesLabel() + ' 说明';
  $('#btn-sample').title = '重新载入内置示例（' + boot.sample.ship.name + ' / ' + boot.sample.year + '-' + PAD(boot.sample.month) + '）';
  const foot = $('#reasons-foot');
  if (foot) foot.innerHTML = rulesFootHtml();
  bindEvents();

  state.data = deepClone(boot.sample);
  state.data.page1 = defaultPage1(boot.page1);
  state.data.crew.forEach((c) => {
    c.remarks = c.remarks || {};
    c.marks = Array.isArray(c.marks) ? c.marks : [];
  });
  state.selected = 2 < state.data.crew.length ? 2 : 0;
  state.brush = 'V';
  state.reasonsFilter = 'selected';
  state.autoPick = true;
  state.analyzing = true;
  state.analysis = null;
  state.analysisError = null;
  state.lastAnalyzeAt = null;
  renderAll();
  scheduleAnalyze(40);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
