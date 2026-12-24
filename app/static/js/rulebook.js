/* Rule catalogue and thresholds come from /api/bootstrap. */
import { $, esc } from './core/dom.js';
import { state, boot } from './core/store.js';

export function ruleCodes() {
  const rules = (boot && boot.rules && typeof boot.rules === 'object') ? boot.rules : {};
  return Object.keys(rules);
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
export function buildRulesHtml() {
  const rules = (boot && boot.rules) || {};
  const profile = boot.ruleProfile;
  const list = ruleCodes().map(code =>
    `<div class="rulebook-item"><span class="rulebook-letter">${esc(code)}</span>
    <div class="rulebook-text"><h4>${esc(rules[code].title)}</h4><p>${esc(rules[code].description)}</p></div></div>`
  ).join('');
  return `<p class="rulebook-intro">${esc(profile.basis)} · ${esc(profile.version)}<br>${esc(profile.scope)}每格 30 分钟，V 和 X 均计工作。空白计为休息。框选后右键操作，按 V、X 填写工作或加班，按 B 或 Delete 恢复休息。</p>
    <div class="rulebook-list">${list}</div>
    <div class="rulebook-section"><h4>如何复核</h4><ul>
    <li>在人员编辑中设置本月起止日，可细化到半小时。范围外不检查、不导出。PAGE 1 排班仅供预填，请在网格中核对工作和休息。</li>
    <li>正常窗口读取相邻月草稿。按 IMO 匹配船舶，无 IMO 时按船名。按船员编号匹配人员，两月均无编号时按唯一姓名匹配。示例窗口不读取草稿。</li>
    <li>只检查资料覆盖的完整窗口。R3、R4 从休息后复工开始，记录起点已在工作时也作筛查。同日同规则保留最严重一项，R5 逐段列出。跨月卡片显示真实起点，网格只高亮本月部分。</li>
    <li>在“备注与事件”登记召回、应急、补休、调钟及协议依据。自动告警只在界面显示，事件写入 Excel。全员按同一口径初筛，WatchKeeper 不豁免。请人工确认船旗、集体协议、应急及补休要求。</li>
    </ul></div>`;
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
