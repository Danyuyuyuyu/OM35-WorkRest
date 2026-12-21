/* Selected-crew header: identity, violation chip and stats strip. */
import { $, esc, fmtH, prefersReducedMotion } from '../core/dom.js';
import { state, boot, crew } from '../core/store.js';
import { resultFor, visibleViolations } from '../analysis-state.js';
import { rankAbbr } from '../domain/roster.js';

let lastCrew;
let lastValues = [];

export function renderCrewMeta() {
  const c = crew();
  if (!c) return;
  $('#crew-avatar').textContent = rankAbbr(c.rank, c.sheet);
  $('#crew-name').title = c.name;
  $('#crew-name').textContent = c.name;
  $('#crew-rank').textContent = c.rank;
  $('#crew-sheet').textContent = '工作表：' + String(c.sheet || '').trim();
  const watchEl = $('#crew-watch');
  watchEl.textContent = c.watchkeeper ? '值班' : '不值班';
  watchEl.title = 'WatchKeeper 仅用于界面显示并写入 Excel 表头，不参与任何规则或统计判定。';

  const res = resultFor(state.selected);
  const chip = $('#crew-violation-chip');
  if (state.analysisError) {
    chip.className = 'chip chip-error';
    chip.textContent = '检查失败';
    chip.title = '检查失败，未给出结论；点击查看详情';
    chip.setAttribute('aria-label', '检查失败，查看详情');
  } else if (!res) {
    chip.className = 'chip chip-pending';
    chip.textContent = '检查中…';
    chip.title = '正在检查，检查完成前不显示旧结论';
    chip.removeAttribute('aria-label');
  } else if (res && visibleViolations(res.violations).length === 0) {
    chip.className = 'chip chip-ok';
    chip.textContent = '✓ 未检出违规';
    chip.title = '仅按内置规则自动检查，不构成正式合规认定';
    chip.removeAttribute('aria-label');
  } else if (res) {
    const vCount = visibleViolations(res.violations).length;
    chip.className = 'chip chip-bad';
    chip.textContent = vCount + ' 项违规  ↓';
    chip.title = '点击查看本页违规原因';
    chip.setAttribute('aria-label', '本页 ' + vCount + ' 项违规，查看原因');
  }

  const statsBox = $('#crew-stats');
  statsBox.setAttribute('aria-busy', String(state.analyzing));
  const s = res?.stats || {};
  const t = s.totals || {};
  const L = (boot && boot.limits) || {};
  const hasVal = (v) => v !== null && v !== undefined && !Number.isNaN(Number(v));
  const statH = (label, value, warn, title) => `<span class="stat${warn ? ' is-warn' : ''}" title="${esc(title || '')}"><b>${fmtH(value)}${hasVal(value) ? 'h' : ''}</b>${esc(label)}</span>`;
  const html = [
    statH('总工作', t.work, false, 'V 与 X 均计为工作；仅作信息统计，不设独立总工时上限。'),
    statH('加班', t.overtime, false, 'X 格计为加班，同时计入总工作；仅作信息统计。'),
    statH('总休息', t.rest, false, '空白格计为休息（含 30 分钟短休）；仅作信息统计。'),
    statH('24h 最低休息', s.minRest24, hasVal(s.minRest24) && s.minRest24 < L.rest24, `所有 24h 滑动窗口中的最低休息时长；低于 ${L.rest24}h 触发 R1。`),
    statH('7天最低休息', s.minRest7d, hasVal(s.minRest7d) && s.minRest7d < L.rest7d, `所有 7 天滑动窗口中的最低休息时长；低于 ${L.rest7d}h 触发 R2。`),
    statH('24h 单段休息最低值', s.minLongestRest24, hasVal(s.minLongestRest24) && s.minLongestRest24 < L.longRest, `所有与 24h 窗口相交的完整连续休息段中，最长一段的最小值；低于 ${L.longRest}h 触发 R4（完整休息段不因窗口边界裁剪）。`),
    statH('相邻休息最长间隔', s.maxRestGap, hasVal(s.maxRestGap) && s.maxRestGap > L.gapRest, `整月相邻完整休息段之间的最长工作间隔；超过 ${L.gapRest}h 触发 R5；不足两段完整休息段时显示 —。`)
  ];
  statsBox.innerHTML = html.slice(0, 3).join('');
  $('#check-stats').innerHTML = html.slice(3).join('');
  if (!res) return;
  const values = Array.from(statsBox.querySelectorAll('b'), (el, i) => {
    if (lastCrew === c && el.textContent !== lastValues[i] && !prefersReducedMotion()) {
      el.animate([{ backgroundColor: 'rgba(226,166,44,.32)' }, { backgroundColor: 'transparent' }], { duration: 300 });
    }
    return el.textContent;
  });
  lastCrew = c;
  lastValues = values;
}
