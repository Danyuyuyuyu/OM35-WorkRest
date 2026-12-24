import { tr, english } from './core/i18n.js';
/* Rule catalogue and thresholds come from /api/bootstrap. */
import { $, esc } from './core/dom.js';
import { state, boot } from './core/store.js';

// Only translate presentation. Thresholds and the finding itself come from Python.
export function ruleInfo(code) {
  const original = boot.rules[code];
  if (!english) return original;
  const { rest24, rest7d, longRest, gapRest } = boot.limits;
  switch (code) {
    case 'R1': return { short: `Rest in 24 h ≥ ${rest24} h`, title: 'Insufficient rest in 24 h',
      description: `Every rolling 24-hour window must include at least ${rest24} hours of rest. Windows start every half-hour.` };
    case 'R2': return { short: `Rest in 7 days ≥ ${rest7d} h`, title: 'Insufficient rest in 7 days',
      description: `Every complete 168-hour window must include at least ${rest7d} hours of rest.` };
    case 'R3': return { short: `Two rests ≥ ${rest24} h`, title: 'Two longest rests too short',
      description: `In the 24 hours after work resumes, the two longest rests must total at least ${rest24} hours. Extra rests are allowed. R1 covers insufficient total rest.` };
    case 'R4': return { short: `One rest ≥ ${longRest} h`, title: `No ${longRest}-hour rest in 24 h`,
      description: `At least one uninterrupted rest of ${longRest} hours is required in the 24 hours after work resumes. Only time inside the window counts.` };
    case 'R5': return { short: `Gap ≤ ${gapRest} h`, title: `Rest gap exceeds ${gapRest} h`,
      description: `The gap between consecutive rest periods must not exceed ${gapRest} hours.` };
    default: return original;
  }
}

export function ruleCodes() {
  const rules = (boot && boot.rules && typeof boot.rules === 'object') ? boot.rules : {};
  return Object.keys(rules);
}
export function rulesLabel() {
  const codes = ruleCodes().slice().sort();
  if (!codes.length) return tr('内置规则', 'Built-in rules');
  const parsed = codes.map((c) => /^([A-Za-z]+)(\d+)$/.exec(c));
  const sequential = parsed.every(Boolean) && parsed.every((m, i) => i === 0 || (m[1] === parsed[0][1] && Number(m[2]) === Number(parsed[0][2]) + i));
  return sequential && codes.length > 1 ? codes[0] + '–' + codes[codes.length - 1] : codes.join('、');
}
export function populateRuleFilter() {
  const sel = $('#reasons-rule-filter');
  if (!sel) return;
  const codes = ruleCodes();
  sel.innerHTML = '';
  const add = (value, label) => {
    const opt = document.createElement('option');
    opt.value = value; opt.textContent = label; sel.appendChild(opt);
  };
  add('all', tr('全部规则', 'All rules'));
  codes.slice().sort().forEach((code) => {
    const meta = ruleInfo(code) || {};
    add(code, code + (meta.short ? ' · ' + meta.short : (meta.title ? ' · ' + meta.title : '')));
  });
  const valid = state.rulesFilter === 'all' || codes.indexOf(state.rulesFilter) >= 0;
  sel.value = valid ? state.rulesFilter : 'all';
}
export function buildRulesHtml() {
  const profile = boot.ruleProfile;
  const list = ruleCodes().map(code =>
    `<div class="rulebook-item"><span class="rulebook-letter">${esc(code)}</span>
    <div class="rulebook-text"><h4>${esc(ruleInfo(code).title)}</h4><p>${esc(ruleInfo(code).description)}</p></div></div>`
  ).join('');
  if (english) return `<p class="rulebook-intro">${esc(profile.basis.replace('利比里亚','Liberia'))} · ${esc(profile.version)}<br>
    Standard rest limits apply to all crew in this screening. Exceptions are reviewed manually.
    Each cell is half an hour. V and X count as work. Blank cells count as rest. Right-click a selection or press V for work, X for overtime, B or Delete for rest.</p>
    <div class="rulebook-list">${list}</div>
    <div class="rulebook-section"><h4>How to review</h4><ul>
    <li>Edit each crew member’s service dates and times in half-hour steps. Checks and exports exclude time outside this period. PAGE 1 is a template. Verify the actual hours on the grid.</li>
    <li>Adjacent drafts are matched by IMO number, or by vessel name if absent. Crew are matched by ID, or by unique name when neither month has an ID. Demo windows ignore drafts.</li>
    <li>Only complete windows are checked. R3 and R4 start when work resumes after rest or if the record starts with work. The most severe finding per day and rule is shown, except R5 which lists each gap. Cross-month findings show the true start and highlight only this month.</li>
    <li>Record call-outs, emergencies, compensatory rest, clock changes and agreements under Notes &amp; events. Excel includes events. Alerts appear only on screen. Watch status does not exempt anyone. Verify flag, agreement, emergency and compensatory rest requirements manually.</li>
    </ul></div>`;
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
  if (title) title.textContent = tr('规则 ' + rulesLabel() + ' 说明', 'Rules ' + rulesLabel());
  const btn = $('#btn-rules span');
  if (btn) btn.textContent = tr('规则 ' + rulesLabel() + ' 说明', 'Rules ' + rulesLabel());
  const dlg = $('#rules-dialog');
  if (!dlg.open) dlg.showModal();
}
