import { tr } from '../core/i18n.js';
/* Selected-crew header: identity, violation chip and stats strip. */
import { $, esc, fmtH, prefersReducedMotion, updateValue } from '../core/dom.js';
import { state, boot, crew } from '../core/store.js';
import { resultFor, visibleViolations } from '../analysis-state.js';
import { slotLabel } from '../core/date.js';
import { rankAbbr } from '../domain/roster.js';

let lastCrew, lastResult, lastLanguage;
let lastValues = [];

export function renderCrewMeta() {
  const c = crew();
  if (!c) return;
  $('#crew-avatar').textContent = rankAbbr(c.rank, c.sheet);
  $('#crew-name').title = c.name;
  $('#crew-name').textContent = c.name;
  $('#crew-rank').textContent = c.rank;
  const watchEl = $('#crew-watch');
  watchEl.textContent = c.watchkeeper ? tr('值班', 'Watch') : tr('不值班', 'No watch');
  watchEl.title = tr('WatchKeeper 仅用于界面显示并写入 Excel 表头，不参与任何规则或统计判定。', 'Watch status appears in the UI and Excel header only. It does not affect checks or totals.');

  const res = resultFor(state.selected);
  const range = c.startSlot || c.endSlot < 48 ?
    `${c.startDay}${tr('日','')} ${slotLabel(c.startSlot)}–${c.endDay}${tr('日','')} ${slotLabel(c.endSlot)}` : tr('','Days ') + c.startDay + '–' + c.endDay + tr(' 日','');
  const coverage = res?.coverage;
  const connected = [coverage?.previous && tr('上月', 'prev'), coverage?.next && tr('下月', 'next')].filter(Boolean);
  $('#crew-sheet').textContent = c.sheet + ' · ' + range + (connected.length ? tr(' · 已接', ' · Linked to ') + connected.join(tr('、', ', ')) : '');
  $('#crew-sheet').title = range;
  const chip = $('#crew-violation-chip');
  const pending = state.pendingCrew.has(c);
  chip.setAttribute('aria-busy', String(pending));
  if (state.analysisError) {
    chip.className = 'chip chip-error';
    chip.textContent = tr('检查失败', 'Check failed');
    chip.title = tr('检查失败，未给出结论；点击查看详情', 'Check failed. No result available. Click for details.');
    chip.setAttribute('aria-label', tr('检查失败，查看详情', 'Check failed. See details.'));
  } else if (!res) {
    chip.className = 'chip chip-pending';
    chip.textContent = '—';
    chip.title = tr('复核当前船员', 'Review this crew member');
    chip.removeAttribute('aria-label');
  } else if (res && visibleViolations(res.violations).length === 0) {
    chip.className = 'chip chip-ok';
    updateValue(chip, tr('✓ 未检出违规', '✓ No findings'));
    chip.title = tr('仅检查记录覆盖的完整窗口', 'Only complete windows covered by records are checked');
    chip.removeAttribute('aria-label');
  } else if (res) {
    const vCount = visibleViolations(res.violations).length;
    chip.className = 'chip chip-bad';
    updateValue(chip, vCount + tr(' 项违规 ›',vCount === 1 ? ' finding ›' : ' findings ›'));
    chip.title = tr('点击查看本页违规原因', 'Review findings for this person');
    chip.setAttribute('aria-label', tr('本页 ' + vCount + ' 项违规，查看原因','Review findings · '+vCount));
  }

  $('#entry-review').classList.toggle('is-bad', chip.classList.contains('chip-bad'));
  const statsBox = $('#crew-stats');
  statsBox.setAttribute('aria-busy', String(pending));
  const checks = $('#check-stats');
  if (lastCrew === c && lastResult === res && lastLanguage === document.documentElement.lang) return;
  lastLanguage = document.documentElement.lang;
  lastResult = res;
  const s = res?.stats || {};
  const t = s.totals || {};
  const L = (boot && boot.limits) || {};
  const hasVal = (v) => v !== null && v !== undefined && !Number.isNaN(Number(v));
  const statH = (label, value, warn, title) => `<span class="stat${warn ? ' is-warn' : ''}" title="${esc(title || '')}"><b>${fmtH(value)}${hasVal(value) ? 'h' : ''}</b>${esc(label)}</span>`;
  const html = [
    statH(tr('总工作', 'Work'), t.work, false, tr('V 与 X 均计为工作；仅作信息统计，不设独立总工时上限。', 'V and X count as work. No independent total hours limit is applied.')),
    statH(tr('加班', 'Overtime'), t.overtime, false, tr('X 格计为加班，同时计入总工作；仅作信息统计。', 'X counts as overtime and is included in total work.')),
    statH(tr('总休息', 'Rest'), t.rest, false, tr('记录期内的空白格计为休息。', 'Blank cells during service count as rest.')),
    statH(tr('24h 最低休息', 'Min. rest in 24 h'), s.minRest24, hasVal(s.minRest24) && s.minRest24 < L.rest24, tr(`所有 24h 滑动窗口中的最低休息时长；低于 ${L.rest24}h 触发 R1。`, `Minimum rest in rolling 24 h windows. R1 flags less than ${L.rest24} h.`)),
    statH(tr('7天最低休息', 'Min. rest in 7 days'), s.minRest7d, hasVal(s.minRest7d) && s.minRest7d < L.rest7d, tr(`所有 7 天滑动窗口中的最低休息时长；低于 ${L.rest7d}h 触发 R2。`, `Minimum rest in rolling 7-day windows. R2 flags less than ${L.rest7d} h.`)),
    statH(tr('24h 单段休息最低值', 'Min. longest rest in 24 h'), s.minLongestRest24, hasVal(s.minLongestRest24) && s.minLongestRest24 < L.longRest, tr(`复工后 24h 窗口内最长连续休息的最低值；低于 ${L.longRest}h 触发 R4（仅计窗口内时长）。`, `Shortest of the longest rests in 24 h windows after resuming work. R4 flags less than ${L.longRest} h inside the window.`)),
    statH(tr('相邻休息最长间隔', 'Longest gap between rests'), s.maxRestGap, hasVal(s.maxRestGap) && s.maxRestGap > L.gapRest, tr(`有效记录内相邻休息段之间的最长间隔；超过 ${L.gapRest}h 触发 R5；不足两段完整休息段时显示 —。`, `Longest gap between rest periods. R5 flags more than ${L.gapRest} h. A dash means fewer than two complete periods.`))
  ];
  const totalsHTML = html.slice(0, 3).join('');
  const checksHTML = html.slice(3).join('');
  if (statsBox.innerHTML !== totalsHTML) statsBox.innerHTML = totalsHTML;
  if (checks.innerHTML !== checksHTML) checks.innerHTML = checksHTML;
  if (!res) return;
  const values = Array.from(statsBox.querySelectorAll('b'), (el, i) => {
    if (lastCrew === c && el.textContent !== lastValues[i] && !prefersReducedMotion()) {
      el.animate([{ backgroundColor: 'rgba(226,166,44,.32)' }, { backgroundColor: 'transparent' }], { duration: 180 });
    }
    return el.textContent;
  });
  lastCrew = c;
  lastValues = values;
}
