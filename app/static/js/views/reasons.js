import { tr, english } from '../core/i18n.js';
/* Violation reasons panel: filtered cards, grouped "all crew" list and
   empty/error/loading states. */
import { $, $$, esc, fmtH } from '../core/dom.js';
import { state } from '../core/store.js';
import { freshAnalysis, resultFor, visibleViolations } from '../analysis-state.js';
import { clippedRange, windowRange, clearWindow, revealWindow, highlightRest } from './grid.js';
import { rulesLabel, ruleInfo } from '../rulebook.js';

function emptyState(kind, title, desc, detail) {
  return `<div class="empty-state ${kind || ''}">
    <div class="empty-icon">${kind === 'ok' ? '✓' : kind === 'error' ? '!' : '…'}</div>
    <h4>${esc(title)}</h4>
    <p>${esc(desc)}</p>
    ${detail ? `<span class="error-detail">${esc(detail)}</span>` : ''}
  </div>`;
}

function timeline(v, index, kind = 'timeline') {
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
    segments += `<i data-slot-start="${i}" data-slot-stop="${next}" class="${ch === 'V' ? 'v' : ch === 'X' ? 'x' : ''}${i % 48 === 0 ? ' midnight' : ''}" style="flex:${next - i}"></i>`;
    i = next;
  }
  return `<div class="${kind}" title="${tr('青绿为工作，蓝色为加班，灰色为休息，竖线为午夜', 'Teal for work, blue for overtime, grey for rest. Lines mark midnight.')}"><span>${localLabel(first)}</span><div>${segments}</div><span>${localLabel(stop)}</span></div>`;
}

// A pending preview is inert. Reconcile the selected window by identity
// when the fresh result arrives, since earlier findings may have disappeared.
let items = [];
let position = -1;

function findingTitle(v) {
  return english ? ruleInfo(v.rule)?.title ?? v.title : v.title;
}

function findingText(v) {
  if (!english) return v.text;
  const metric = {R1:'Rest in 24 h', R2:'Rest in 7 days', R3:'Two longest rests in 24 h',
    R4:'Longest rest in 24 h', R5:'Continuous work between rests'}[v.rule];
  if (!metric) return v.text;
  const comparison = v.rule === 'R5' ? 'above' : 'below';
  let text = `${v.window.label} · ${metric} was ${fmtH(v.actual)} h, ${comparison} the limit of ${fmtH(v.limit)} h.`;
  if (v.restPeriods) {
    const periods = v.restPeriods.map(r => `${r.label} (${fmtH(r.hours)} h)`);
    text += periods.length ? ' Rest periods in this window · ' + periods.join(', ') : ' No rest in this window.';
  }
  return text;
}

function violationCard(v, index) {
  const id = items.push({ v, index }) - 1;
  return `<article class="reason-card" data-reason="${id}" title="${esc(findingTitle(v))}" data-crew-index="${index}" data-day="${v.day}"
      tabindex="0" role="button" aria-label="${esc(v.rule)} ${esc(findingTitle(v))}${tr('，',', ')}${esc(v.window.label)}${tr('，定位到窗口起点',', go to start')}">
      <div class="reason-top">
        <span class="rule-chip">${esc(v.rule)}</span>
        <span class="reason-title">${esc(findingTitle(v))}</span>
        <span class="grow"></span><b>${fmtH(v.actual)}h</b>
      </div>
      <span class="reason-date">${esc(v.window.label)}</span>
      <p class="reason-text">${esc(findingText(v))}</p>
      ${timeline(v, index)}
    </article>`;
}

function restList(v) {
  if (!v.restPeriods?.length) return '';
  const periods = v.restPeriods;
  const counted = [...periods].sort((a,b) => b.hours - a.hours).slice(0,v.rule === 'R3' ? 2 : 1);
  const buttons = periods.map((r,i) => {
    const { first, stop } = clippedRange(r.start, r.end);
    const outside = stop <= first;
    const label = r.start.slice(0,10) === r.end.slice(0,10)
      ? r.start.slice(5,16).replace('T',' ') + '–' + r.end.slice(11,16) : r.label;
    return `<button data-rest="${i}" aria-pressed="false" title="${esc(r.label)}" ${outside ? 'disabled' : ''}>
        ${esc(label)}${counted.includes(r) ? '<span class="counted">'+tr('计入','Used')+'</span>' : ''}<b>${r.hours}h</b>
      </button>`;
  });
  return `<div class="rest-list"><div class="block-title">${tr('窗口内休息段', 'Rest periods')}<small>${periods.length}${tr(' 段','')}</small></div>${buttons.join('')}</div>`;
}

function detail(v, index) {
  const gap = v.rule === 'R5';
  const delta = fmtH(Math.abs(v.actual - v.limit));
  return `<div class="reason-top"><span class="rule-chip">${esc(v.rule)}</span>${esc(findingTitle(v))}</div>
    <div class="reason-value">${fmtH(v.actual)} h <small>${tr('要求', 'Required')} ${gap ? '≤' : '≥'} ${v.limit} h</small></div>
    <div class="reason-delta">${gap ? tr('超出','Over by') : tr('少','Short by')} ${delta} ${tr('小时','h')}</div>
    <div class="reason-window">${esc(v.window.label)}</div>
    ${timeline(v,index,'detail-track')}
    ${restList(v)}
    <details class="reason-more"><summary>${tr('完整说明', 'Full details')}</summary><p>${esc(findingText(v))}</p></details>`;
}

export function clearReview() {
  items = [];
  position = -1;
  clearWindow();
  $('#reason-detail').hidden = true;
  $('#reason-detail').replaceChildren();
  $('#reason-index').textContent = '';
  $('#reason-prev').disabled = $('#reason-next').disabled = true;
}

export function reasonAtOffset(delta) {
  if (position === -1) return delta < 0 ? items.length - 1 : 0;
  return (position + delta + items.length) % items.length;
}

export function reasonCrew(id) {
  return freshAnalysis() ? items[id]?.index : undefined;
}

export function activateReason(id, focus = true) {
  const item = items[id];
  if (!item || item.index !== state.selected || !freshAnalysis()) return;
  position = id;
  const { v, index } = item;
  const box = $('#reason-detail');
  box.innerHTML = detail(v,index);
  box.hidden = false;
  $('#reason-index').textContent = (id + 1) + ' / ' + items.length;
  $('.reason-card[aria-current]')?.removeAttribute('aria-current');
  $('[data-reason="' + id + '"]').setAttribute('aria-current','true');
  $('.review-scroll').scrollTop = 0;
  revealWindow(v.day, v.window.start, v.window.end, focus);
}

export function selectRest(button) {
  const r = items[position]?.v.restPeriods?.[+button.dataset.rest];
  if (!r || !freshAnalysis()) return;
  const on = button.getAttribute('aria-pressed') !== 'true';
  for (const b of $$('[data-rest]')) b.setAttribute('aria-pressed', String(b === button && on));
  highlightRest(on ? r.start : null, r.end);
  const {first, stop} = clippedRange(r.start,r.end);
  for (const el of $$('.detail-track i')) {
    el.classList.toggle('rest-hit',on && +el.dataset.slotStart < stop && +el.dataset.slotStop > first);
  }
}

export function renderReasons({ preserveReview = false } = {}) {
  const body = $('#reasons-body');
  if (!body || !state.data) return;
  if ($('#reasons-panel').hidden) return;
  const scroll = $('.review-scroll');
  scroll.inert = state.analyzing;
  scroll.setAttribute('aria-busy', String(state.analyzing));
  if (state.analyzing && preserveReview && state.analysis) {
    $('#reason-prev').disabled = $('#reason-next').disabled = true;
    return;
  }
  const top = scroll.scrollTop;
  const previous = preserveReview && position >= 0 && {
    ...items[position], expanded:$('.reason-more')?.open,
    rest:$('[data-rest][aria-pressed="true"]')?.dataset.rest
  };
  clearReview();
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
  $('#reason-count-selected').textContent = state.analysisError ? '!' : (selList === null ? '—' : String(selList.length));
  $('#reason-count-all').textContent = state.analysisError ? '!' : (allCount === null ? '—' : String(allCount));
  const ruleSel = $('#reasons-rule-filter');
  if (ruleSel && ruleSel.value !== ruleFilter) ruleSel.value = ruleFilter;

  if (state.analysisError) {
    body.innerHTML = emptyState('error', tr('检查失败', 'Check failed'), tr('当前数据未通过检查，请根据提示修改后重试，或点击下方重新检查。', 'Correct the data and try again, or retry below.'), state.analysisError) + '<div class="empty-actions"><button type="button" class="btn btn-small btn-outline" data-retry-analysis>'+tr('重新检查','Retry')+'</button></div>';
    return;
  }
  if (!analysis) {
    body.replaceChildren();
    return;
  }

  let html = '';
  if (filter === 'selected') {
    if (!sel) {
      html = '';
    } else if (selList.length === 0) {
      html = emptyState('ok', ruleFilter === 'all' ? tr('本页未检出违规', 'No findings for this crew member') : tr('当前筛选下本页未检出违规', 'No matching findings'),
        ruleFilter === 'all'
          ? tr('当前人员未检出 ' + rulesLabel() + ' 中任何规则的违规。', `No findings under ${rulesLabel()} for this crew member.`)
          : tr('当前人员在该规则下无匹配项；不代表全部规则均无违规。', 'No findings for this person under this rule. Other rules may have findings.'));
    } else {
      html = selList.map((v) => violationCard(v, state.selected)).join('');
    }
  } else {
    const groups = analysis.crew.map((c, i) => ({ c: c, i: i, list: visibleViolations(c.violations).filter(matchRule) })).filter((x) => x.list.length > 0);
    if (!groups.length) {
      html = emptyState('ok', ruleFilter === 'all' ? tr('全部人员未检出违规', 'No findings for any crew') : tr('当前筛选下未检出违规', 'No matching findings'),
        ruleFilter === 'all'
          ? tr('所有人员未检出 ' + rulesLabel() + ' 中任何规则的违规。', `No findings under ${rulesLabel()} for any crew.`)
          : tr('在该规则下没有匹配的违规项；不代表全部规则均无违规。', 'No matches for this rule. Other rules may have findings.'));
    } else {
      html = groups.map((g) => {
        const c = g.c;
        return `<button type="button" class="reason-group-head" data-crew-index="${g.i}" title="${tr('切换至 ', 'Switch to ')}${esc(c.name)}">
          <span class="grp-left"><span class="grp-sheet">${esc(String(c.sheet || '').trim())}</span><span class="grp-name">${esc(c.name)}</span></span>
          <span class="grp-count">${g.list.length}${tr(' 项','')}</span>
        </button>` + g.list.map((v) => violationCard(v, g.i)).join('');
      }).join('');
    }
  }
  body.innerHTML = html;
  $('#reason-prev').disabled = $('#reason-next').disabled = !items.length;
  if (items.length) $('#reason-index').textContent = '— / ' + items.length;
  const match = previous ? items.findIndex(({index, v}) => index === previous.index &&
    v.rule === previous.v.rule && v.window.start === previous.v.window.start &&
    v.window.end === previous.v.window.end) : -1;
  activateReason(match >= 0 ? match : items.findIndex(item => item.index === state.selected), false);
  if (match >= 0) {
    const rest = $('[data-rest="' + previous.rest + '"]');
    if (rest && JSON.stringify(previous.v.restPeriods) === JSON.stringify(items[match].v.restPeriods)) selectRest(rest);
    if (previous.expanded && $('.reason-more')) $('.reason-more').open = true;
  }
  if (preserveReview) scroll.scrollTop = top;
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
