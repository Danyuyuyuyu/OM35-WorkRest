/* Rulebook catalogue: limits/labels come from /api/bootstrap; explanatory
   text is kept next to the dialog it renders. R3 was removed in v2.1. */
import { $, esc } from './core/dom.js';
import { state, boot } from './core/store.js';
import { PAGE1_LIMITS_FALLBACK } from './domain/page1.js';

export function ruleLimit(key) {
  const L = (boot && boot.limits) || {};
  const v = L[key];
  return (v === null || v === undefined || v === '') ? PAGE1_LIMITS_FALLBACK[key] : String(v);
}
export function ruleCodes() {
  const rules = (boot && boot.rules && typeof boot.rules === 'object') ? boot.rules : {};
  /* R3 was removed in v2.1; ignore it defensively even if an older backend still returns it. */
  return Object.keys(rules).filter((code) => code !== 'R3');
}
export function rulesLabel() {
  const codes = ruleCodes().slice().sort();
  if (!codes.length) return '内置规则';
  const parsed = codes.map((c) => /^([A-Za-z]+)(\d+)$/.exec(c));
  const sequential = parsed.every(Boolean) && parsed.every((m, i) => i === 0 || (m[1] === parsed[0][1] && Number(m[2]) === Number(parsed[0][2]) + i));
  return sequential && codes.length > 1 ? codes[0] + '–' + codes[codes.length - 1] : codes.join('、');
}
export function populateRuleFilter() {
  const sel = $('#reasons-rule-filter');
  if (!sel) return;
  const rules = (boot && boot.rules) || {};
  const codes = ruleCodes();
  sel.innerHTML = '';
  const add = (value, label) => {
    const opt = document.createElement('option');
    opt.value = value; opt.textContent = label; sel.appendChild(opt);
  };
  add('all', '全部规则');
  codes.slice().sort().forEach((code) => {
    const meta = rules[code] || {};
    add(code, code + (meta.short ? ' · ' + meta.short : (meta.title ? ' · ' + meta.title : '')));
  });
  const valid = state.rulesFilter === 'all' || codes.indexOf(state.rulesFilter) >= 0;
  sel.value = valid ? state.rulesFilter : 'all';
}
export function rulesFootHtml() {
  const codes = ruleCodes();
  const use = (code) => codes.length ? codes.indexOf(code) >= 0 : true;
  const parts = [];
  if (use('R1')) parts.push('R1 任意 24h 休息 ≥' + esc(ruleLimit('rest24')) + 'h');
  if (use('R2')) parts.push('R2 任意 7 天休息 ≥' + esc(ruleLimit('rest7d')) + 'h');
  if (use('R4')) parts.push('R4 任意 24h 窗口须有一段与其相交的完整连续休息段 ≥' + esc(ruleLimit('longRest')) + 'h（不裁剪窗口两端）');
  if (use('R5')) parts.push('R5 整月相邻完整休息段之间的工作间隔 ≤' + esc(ruleLimit('gapRest')) + 'h');
  return '<strong>口径提示：</strong>' + parts.join('；') + '。窗口仅在本月内滑动、不跨月；空白 = 休息（含 30 分钟短休），V/X 均计工作；R4/R5 的完整连续休息段以整月为界、不裁剪。点击“规则 ' + esc(rulesLabel()) + ' 说明”查看完整口径与法规说明。';
}

export function buildRulesHtml() {
  const rules = (boot && boot.rules) || {};
  const rest24 = ruleLimit('rest24');
  const rest7d = ruleLimit('rest7d');
  const longRest = ruleLimit('longRest');
  const gapRest = ruleLimit('gapRest');
  const explain = {
    R1: '任意连续 24 小时窗口内，休息时间合计不得少于 ' + rest24 + ' 小时。窗口每 30 分钟滑动一次，仅在本月内滑动，不跨月。',
    R2: '任意连续 7 天（168 小时）窗口内，休息时间合计不得少于 ' + rest7d + ' 小时。仅检查完全落在本月内的 168 小时窗口；不足 7 天的月末剩余时段不单独成窗，也不向前覆盖或跨月拼窗。',
    R4: '任意连续 24 小时窗口内，必须至少有一段与其相交的完整连续休息段，且该完整连续休息段的长度不得少于 ' + longRest + ' 小时。完整连续休息段按整月内极大连续空白时段计算，不因窗口两端或 24 小时边界裁剪；休息段只要与窗口有交集，就以整段完整长度参与 R4 比较。仅检查完全落在本月内的 24 小时窗口。',
    R5: '整月中相邻两段完整休息段之间的工作间隔不得超过 ' + gapRest + ' 小时。仅统计整月内被两段完整休息段夹住的工作间隔；月首、月末边界单独工作段不按 R5 检查，也不与月外拼接。不足两段完整休息段时无间隔可查，不触发 R5。'
  };
  const titles = { R1: '24小时休息不足', R2: '7天休息不足', R4: '24小时内没有连续 ' + longRest + ' 小时休息', R5: '相邻休息段间隔超过 ' + gapRest + ' 小时' };
  const allowed = ['R1', 'R2', 'R4', 'R5'];
  const fromBoot = Object.keys(rules).filter(function (code) { return allowed.indexOf(code) >= 0; }).sort();
  const codes = fromBoot.length ? fromBoot : allowed;
  const rows = codes.map(function (code) {
    return { letter: code, title: (rules[code] && rules[code].title) || titles[code] || code, text: explain[code] || (rules[code] && rules[code].short) || '' };
  });
  const list = rows.map(function (r) {
    return '<div class="rulebook-item">' +
      '<div class="rulebook-letter">' + r.letter + '</div>' +
      '<div class="rulebook-text"><h4>' + esc(r.title) + '</h4><p>' + esc(r.text) + '</p></div>' +
    '</div>';
  }).join('');
  const label = esc(rulesLabel());
  return '<p class="rulebook-intro">检查只依据每格填写的 V / X 与空白：V、X 都计为工作，空白计为休息（含 30 分钟及更短的零散休息）。每人按所选月份 1 日至月末整月参与检查；24 小时与 7 天窗口均按 30 分钟滑动，仅在本月内滑动，不跨月。红色行标出违规的“锚点日”：R1、R2、R4 为最差窗口的开始日，R5 为工作间隔（相邻完整休息段之间）的开始日；同一行可同时触发多条规则。</p>' +
    '<p class="rulebook-intro"><strong>PAGE 1</strong> 是软件内可编辑的排班模板（按职位，海上 / 在港分别设置），仅作为预填个人 V/X 的来源，不直接参与判定；判定始终基于每个人最终的 V/X 与空白。</p>' +
    '<div class="rulebook-list">' + list + '</div>' +
    '<div class="rulebook-section">' +
      '<h4>判定口径</h4>' +
      '<ul>' +
        '<li><strong>仅看最终 V/X 与空白：</strong>判定始终以每位人员最终的 V/X 与空白为准。PAGE 1 是软件内可编辑的排班模板（按职位、海上 / 在港设置），仅作为“预填当前人员 / 预填全部人员”的来源，不直接参与规则判定；保存 PAGE 1 设置不会修改任何 V/X。导出 Excel 时会包含当前编辑后的 PAGE 1 排班与合计。</li>' +
        '<li><strong>空白与整月：</strong>空白格 = 休息；V/X 格 = 工作（X 同时计为加班）。只检查所选月份已录入的整月时段，不补算月外数据；空白月份全部为休息，不会产生违规。</li>' +
        '<li><strong>完整休息段与窗口：</strong>完整休息段为整月内极大的连续空白时段（含 30 分钟短休），以整月为界、不裁剪。R1/R2 统计窗口内被裁剪后的休息小时合计；R4 只看与 24 小时窗口有交集的完整连续休息段，至少一段的完整长度 ≥ ' + esc(longRest) + 'h（不因窗口边界裁剪）；R5 只看整月内相邻两段完整休息段之间的工作间隔（≤ ' + esc(gapRest) + 'h），月首、月末边界单独工作段不参与。</li>' +
        '<li><strong>人员与 WatchKeeper：</strong>所有在册人员（无论 WatchKeeper 为 Y 或 N）均按同一套规则检查；WatchKeeper 仅用于界面显示并写入 Excel 表头，不参与任何规则或统计判定。</li>' +
        '<li><strong>无独立工时上限：</strong>本程序不设独立的日/周总工时上限；总工作、加班 X、总休息只作信息统计。' + label + ' 均为休息与休息间隔规则，不是对总工时的独立限制。</li>' +
        '<li><strong>法规与公司标准：</strong>上述限值来自公司提供的内部检查口径，参考 MLC 2006 规则 2.3（A2.3）与 STCW 公约 A-VIII/1 的休息要求；船旗国规定、集体协议（CBA）或公司 SMS 可能另有更严或不同的要求。本程序不会自动切换标准，结果仅为内部辅助检查，不构成法律意见或正式合规认定。</li>' +
        '<li><strong>导出与格式：</strong>保留原模板版式、公式、条件格式与保护；界面中的红色警示与原因不写入 Excel。原模板自带公式可能与本界面 ' + label + ' 的完整休息段 / 滚动窗口口径不同，请以人工审核与界面检查结果为准。</li>' +
        '<li><strong>人员与页签：</strong>每人单独一张工作表，按名单顺序；PAGE 1 第一张、PAGE 3 最后一张；文件名为 OM35_工时检查_年-月_船名.xlsx。</li>' +
      '</ul>' +
    '</div>' +
    '<p class="rulebook-foot">提示：本程序仅对填写的 V/X 做自动排查，不替代公司 SMS、船旗国主管机关或港口国监督的正式审核；如对规则口径、船旗/CBA 要求有疑问，请先与管理人员确认。</p>';
}

export function openRules() {
  const body = $('#rules-body');
  if (body) body.innerHTML = buildRulesHtml();
  const title = $('#rules-title');
  if (title) title.textContent = '规则 ' + rulesLabel() + ' 说明';
  const btn = $('#btn-rules');
  if (btn) btn.textContent = '规则 ' + rulesLabel() + ' 说明';
  const dlg = $('#rules-dialog');
  if (!dlg.open) dlg.showModal();
}
