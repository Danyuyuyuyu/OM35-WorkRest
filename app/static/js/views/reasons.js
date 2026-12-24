/* Violation reasons panel: filtered cards, grouped "all crew" list and
   empty/error/loading states. */
import { $, esc } from '../core/dom.js';
import { state } from '../core/store.js';
import { freshAnalysis, resultFor, visibleViolations } from '../analysis-state.js';
import { windowRange } from './grid.js';
import { rulesLabel } from '../rulebook.js';

function emptyState(kind, title, desc, detail) {
  return `<div class="empty-state ${kind || ''}">
    <div class="empty-icon">${kind === 'ok' ? '✓' : kind === 'error' ? '!' : '…'}</div>
    <h4>${esc(title)}</h4>
    <p>${esc(desc)}</p>
    ${detail ? `<span class="error-detail">${esc(detail)}</span>` : ''}
  </div>`;
}

function timeline(v, index) {
  const { first, stop, valid } = windowRange(v.day, v.window?.start, v.window?.end);
  if (!valid) return '';
  const marks = state.data.crew[index].marks;
  const origin = Date.UTC(state.data.year, state.data.month - 1, 1);
  const localLabel = n => new Date(origin + n * 1800000).toISOString().slice(5,16).replace('T',' ');
  let segments = '';
  for (let i = first; i < stop;) {
    const row = marks[Math.floor(i / 48)] || '';
    const ch = row[i % 48] || '0';
    let next = i + 1;
    while (next < stop && next % 48 && (row[next % 48] || '0') === ch) next++;
    segments += `<i class="${ch === 'V' ? 'v' : ch === 'X' ? 'x' : ''}${i % 48 === 0 ? ' midnight' : ''}" style="flex:${next - i}"></i>`;
    i = next;
  }
  return `<div class="timeline" title="青绿为工作，蓝色为加班，灰色为休息，竖线为午夜"><span>${localLabel(first)}</span><div>${segments}</div><span>${localLabel(stop)}</span></div>`;
}

function violationCard(v, index) {
  const shortDate = String(v.date || '').slice(5);
  const winLabel = (v.window && v.window.label) ? String(v.window.label) : '';
  const text = String(v.text || '');
  const meta = winLabel && text.indexOf(winLabel) < 0 ? `窗口：${winLabel}` : '';
  return `<article class="reason-card" data-crew-index="${index}" data-day="${v.day}" data-start="${esc(v.window?.start)}" data-end="${esc(v.window?.end)}" tabindex="0" role="button" aria-label="规则 ${esc(v.rule)}：${esc(v.title)}，${esc(v.date || '')}${winLabel ? '，窗口 ' + esc(winLabel) : ''}，点击定位到该人员的窗口起点">
      <div class="reason-top">
        <span class="rule-chip">${esc(v.rule)}</span>
        <span class="reason-title">${esc(v.title)}</span>
        <span class="day-chip" title="${esc(v.date || '')}">${esc(shortDate)}</span>
      </div>
      <p class="reason-text">${esc(text)}</p>
      ${meta ? `<div class="reason-meta">${esc(meta)}</div>` : ''}
      ${timeline(v, index)}
    </article>`;
}
export function renderReasons() {
  const body = $('#reasons-body');
  if (!body || !state.data) return;
  if ($('#reasons-panel').hidden) return;
  const filter = state.reasonsFilter;
  const ruleFilter = state.rulesFilter || 'all';
  const matchRule = (v) => ruleFilter === 'all' || v.rule === ruleFilter;
  const analysis = freshAnalysis();
  const sel = resultFor(state.selected);
  const selList = sel ? visibleViolations(sel.violations).filter(matchRule) : null;
  const allCount = analysis ? analysis.crew.reduce((acc, c) => acc + visibleViolations(c.violations).filter(matchRule).length, 0) : null;
  const btnSel = $('#reasons-filter-selected');
  const btnAll = $('#reasons-filter-all');
  btnSel.classList.toggle('active', filter === 'selected');
  btnAll.classList.toggle('active', filter === 'all');
  btnSel.setAttribute('aria-selected', filter === 'selected' ? 'true' : 'false');
  btnAll.setAttribute('aria-selected', filter === 'all' ? 'true' : 'false');
  btnSel.setAttribute('tabindex', filter === 'selected' ? '0' : '-1');
  btnAll.setAttribute('tabindex', filter === 'all' ? '0' : '-1');
  body.setAttribute('aria-labelledby', filter === 'all' ? 'reasons-filter-all' : 'reasons-filter-selected');
  $('#reason-count-selected').textContent = state.analysisError ? '!' : (selList === null ? '…' : String(selList.length));
  $('#reason-count-all').textContent = state.analysisError ? '!' : (allCount === null ? '…' : String(allCount));
  const ruleSel = $('#reasons-rule-filter');
  if (ruleSel && ruleSel.value !== ruleFilter) ruleSel.value = ruleFilter;

  if (state.analysisError) {
    body.innerHTML = emptyState('error', '检查失败', '当前数据未通过检查，请根据提示修改后重试，或点击下方重新检查。', state.analysisError) + '<div class="empty-actions"><button type="button" class="btn btn-small btn-outline" data-retry-analysis>重新检查</button></div>';
    return;
  }
  if (!analysis) {
    body.innerHTML = emptyState('loading', '正在检查', '正在按规则 ' + rulesLabel() + ' 检查整月日期与滑动窗口。');
    return;
  }

  let html = '';
  if (filter === 'selected') {
    if (!sel) {
      html = emptyState('loading', '正在检查', '稍候，正在检查当前人员。');
    } else if (selList.length === 0) {
      html = emptyState('ok', ruleFilter === 'all' ? '本页未检出违规' : '当前筛选下本页未检出违规',
        ruleFilter === 'all'
          ? '当前人员未检出 ' + rulesLabel() + ' 中任何规则的违规。'
          : '当前人员在该规则下无匹配项；不代表全部规则均无违规。');
    } else {
      html = selList.map((v) => violationCard(v, state.selected)).join('');
    }
  } else {
    const groups = analysis.crew.map((c, i) => ({ c: c, i: i, list: visibleViolations(c.violations).filter(matchRule) })).filter((x) => x.list.length > 0);
    if (!groups.length) {
      html = emptyState('ok', ruleFilter === 'all' ? '全部人员未检出违规' : '当前筛选下未检出违规',
        ruleFilter === 'all'
          ? '所有人员未检出 ' + rulesLabel() + ' 中任何规则的违规。'
          : '在该规则下没有匹配的违规项；不代表全部规则均无违规。');
    } else {
      html = groups.map((g) => {
        const c = g.c;
        return `<button type="button" class="reason-group-head" data-crew-index="${g.i}" title="切换至 ${esc(c.name)}">
          <span class="grp-left"><span class="grp-sheet">${esc(String(c.sheet || '').trim())}</span><span class="grp-name">${esc(c.name)}</span></span>
          <span class="grp-count">${g.list.length} 项</span>
        </button>` + g.list.map((v) => violationCard(v, g.i)).join('');
      }).join('');
    }
  }
  body.innerHTML = html;
}
/* After a grouped reason list collapses to the selected crew, keep keyboard
   focus inside the reasons panel instead of dropping it on <body>. */
export function focusFirstReason() {
  const body = $('#reasons-body');
  if (!body) return;
  const target = body.querySelector('.reason-card') || body;
  try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
}
export function setReasonsFilter(filter) {
  state.reasonsFilter = filter === 'all' ? 'all' : 'selected';
  renderReasons();
}
