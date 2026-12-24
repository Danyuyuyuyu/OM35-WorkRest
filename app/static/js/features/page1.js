/* PAGE 1 schedule template modal and prefill flow. PAGE 1 is only a source
   for prefilling V/X; saving it never edits any crew marks. */
import { $, $$, esc, showToast } from '../core/dom.js';
import { state, boot, crew } from '../core/store.js';
import { daysInMonth, inService } from '../core/date.js';
import {
  parsePage1Schedule, formatPage1Hours, currentPage1Rows,
  matchPage1Rows, crewUnmatchedLabel
} from '../domain/page1.js';
import { hasAnyMarks, hasAnyRemarks } from '../domain/roster.js';
import { updateRecords } from '../core/actions.js';

let page1Draft = null;

function page1Input(i, col) { return document.querySelector('#page1-rows input[data-row="' + i + '"][data-col="' + col + '"]'); }
function page1ErrorEl(i, col) { return document.querySelector('#page1-rows [data-error="' + i + '-' + col + '"]'); }
function page1TotalsEl(i) { return document.querySelector('#page1-rows [data-totals="' + i + '"]'); }
function page1RowsHtml(rows) {
  return rows.map(function (row, i) {
    const watch = !!row.watchkeeping;
    return '<tr data-row="' + i + '">' +
      '<th scope="row" class="p1-rank"><span class="p1-rank-name">' + esc(row.rank) + '</span></th>' +
      '<td class="p1-watch"><span class="p1-tag ' + (watch ? 'is-watch' : 'is-off') + '">' + (watch ? '值班' : '非值班') + '</span></td>' +
      '<td class="p1-cell"><input type="text" class="p1-input" data-row="' + i + '" data-col="sea" value="' + esc(row.sea || '') + '" spellcheck="false" autocomplete="off" aria-label="' + esc(row.rank) + ' 海上工作时间" placeholder="如 0800-1200 1300-1700"><div class="p1-field-error" data-error="' + i + '-sea" hidden></div></td>' +
      '<td class="p1-cell"><input type="text" class="p1-input" data-row="' + i + '" data-col="port" value="' + esc(row.port || '') + '" spellcheck="false" autocomplete="off" aria-label="' + esc(row.rank) + ' 在港工作时间" placeholder="如 0800-1200 2000-2400"><div class="p1-field-error" data-error="' + i + '-port" hidden></div></td>' +
      '<td class="p1-totals" data-totals="' + i + '"></td>' +
    '</tr>';
  }).join('');
}
function updatePage1RowTotals(i) {
  const cell = page1TotalsEl(i);
  if (!cell) return;
  const parts = ['sea', 'port'].map(function (col) {
    const input = page1Input(i, col);
    const parsed = parsePage1Schedule(input ? input.value : '', boot.input);
    const label = col === 'sea' ? '海' : '港';
    if (!parsed.ok) return '<span class="p1-total-line is-bad">' + label + '：时间有误</span>';
    return '<span class="p1-total-line"><span class="p1-total-col">' + label + '</span> 工 <b>' + esc(formatPage1Hours(parsed.work)) + 'h</b> / 休 <b>' + esc(formatPage1Hours(parsed.rest)) + 'h</b></span>';
  });
  cell.innerHTML = parts.join('');
}
function page1InvalidCount() {
  return $$('#page1-rows input.p1-input').filter(function (inp) { return !parsePage1Schedule(inp.value, boot.input).ok; }).length;
}
function updatePage1ErrorSummary() {
  const box = $('#page1-error');
  if (!box) return;
  const bad = page1InvalidCount();
  if (bad) { box.hidden = false; box.textContent = '共有 ' + bad + ' 处输入有误，请修正后再保存或预填。'; }
  else { box.hidden = true; box.textContent = ''; }
}
function renderPage1Rows() {
  const tbody = $('#page1-rows');
  if (!tbody || !page1Draft) return;
  tbody.innerHTML = page1RowsHtml(page1Draft.rows);
  page1Draft.rows.forEach(function (_, i) { updatePage1RowTotals(i); });
  const countNote = $('#page1-row-count-note');
  if (countNote) countNote.textContent = '共 ' + page1Draft.rows.length + ' 个职位，表内可上下滚动查看全部。';
  updatePage1ErrorSummary();
}
export function updatePage1Field(input) {
  if (!page1Draft) return;
  const i = Number(input.dataset.row);
  const col = input.dataset.col;
  if (!Number.isInteger(i) || !page1Draft.rows[i] || (col !== 'sea' && col !== 'port')) return;
  page1Draft.rows[i][col] = input.value;
  const parsed = parsePage1Schedule(input.value, boot.input);
  const err = page1ErrorEl(i, col);
  if (err) { err.textContent = parsed.ok ? '' : parsed.error; err.hidden = parsed.ok; }
  input.classList.toggle('is-invalid', !parsed.ok);
  if (parsed.ok) input.removeAttribute('aria-invalid'); else input.setAttribute('aria-invalid', 'true');
  updatePage1RowTotals(i);
  updatePage1ErrorSummary();
}
function page1ValidateDraft() {
  let count = 0;
  let first = null;
  const rows = page1Draft.rows.map(function (base, i) {
    const seaInput = page1Input(i, 'sea');
    const portInput = page1Input(i, 'port');
    const seaParsed = parsePage1Schedule(seaInput ? seaInput.value : '', boot.input);
    const portParsed = parsePage1Schedule(portInput ? portInput.value : '', boot.input);
    [['sea', seaParsed, seaInput], ['port', portParsed, portInput]].forEach(function (item) {
      const col = item[0], parsed = item[1], input = item[2];
      const err = page1ErrorEl(i, col);
      if (!parsed.ok) {
        count += 1;
        if (input) { input.classList.add('is-invalid'); input.setAttribute('aria-invalid', 'true'); if (!first) first = input; }
        if (err) { err.textContent = parsed.error; err.hidden = false; }
      } else if (input) {
        input.classList.remove('is-invalid'); input.removeAttribute('aria-invalid');
        if (err) { err.textContent = ''; err.hidden = true; }
      }
    });
    return { rank: base.rank, watchkeeping: !!base.watchkeeping, seaParsed: seaParsed, portParsed: portParsed };
  });
  return { ok: count === 0, count: count, first: first, rows: rows };
}
function page1FocusFirstError(v) {
  const box = $('#page1-error');
  if (box) { box.hidden = false; box.textContent = '共有 ' + v.count + ' 处输入有误，请修正后再保存或预填。'; }
  if (v.first) {
    try { v.first.focus({ preventScroll: true }); } catch (_) { v.first.focus(); }
    if (v.first.scrollIntoView) v.first.scrollIntoView({ block: 'center', inline: 'nearest' });
  }
}
function page1CanonicalRows(validated) {
  return validated.rows.map(function (r) {
    return { rank: r.rank, watchkeeping: !!r.watchkeeping, sea: r.seaParsed.canonical, port: r.portParsed.canonical };
  });
}
export function openPage1Modal() {
  if (!state.data) return;
  const dlg = $('#page1-dialog');
  if (!dlg) return;
  page1Draft = { rows: currentPage1Rows(state.data, boot && boot.page1) };
  const seaRadio = $('input[name="page1-prefill-col"][value="sea"]');
  if (seaRadio) seaRadio.checked = true;
  renderPage1Rows();
  const wrap = $('#page1-table-wrap');
  if (wrap) wrap.scrollTop = 0;
  if (!dlg.open) dlg.showModal();
}
export function savePage1Settings() {
  if (!state.data || !page1Draft) return;
  const v = page1ValidateDraft();
  if (!v.ok) { page1FocusFirstError(v); return; }
  if (!updateRecords(new Map(), { page1: page1CanonicalRows(v) })) return;
  const dlg = $('#page1-dialog');
  if (dlg && dlg.open) dlg.close();
  showToast('PAGE 1 排班已保存；未修改任何人员的 V/X 与备注。', 'ok', 3800);
}
export function resetPage1Draft() {
  page1Draft = { rows: currentPage1Rows(null, boot.page1) };
  renderPage1Rows();
  const wrap = $('#page1-table-wrap');
  if (wrap) wrap.scrollTop = 0;
  showToast('已将 PAGE 1 草稿恢复为默认排班；点击“保存设置”后生效。', '', 3600);
}
export function prefillFromPage1(scope) {
  if (!state.data || !page1Draft) return;
  const v = page1ValidateDraft();
  if (!v.ok) { page1FocusFirstError(v); return; }
  const colInput = $('input[name="page1-prefill-col"]:checked');
  const col = (colInput && colInput.value === 'port') ? 'port' : 'sea';
  const colLabel = col === 'port' ? '在港（In Port）' : '海上（At Sea）';
  let targets = [];
  if (scope === 'current') {
    const c = crew();
    if (!c) { showToast('当前没有可预填的人员。', 'error', 3200); return; }
    targets = [c];
  } else {
    targets = state.data.crew.slice();
  }
  const match = matchPage1Rows(v.rows, targets);
  const matched = match.matched;
  const unmatched = match.unmatched;
  if (!matched.length) {
    const names = unmatched.map(crewUnmatchedLabel).join('、');
    showToast('未匹配到任何 PAGE 1 职位，未修改数据。' + (names ? '未匹配：' + names : ''), 'error', 6000);
    return;
  }
  const needConfirm = matched.some(function (m) {
    return hasAnyMarks({ crew: [m.crew] }) || hasAnyRemarks({ crew: [m.crew] });
  });
  if (needConfirm) {
    const message = '即将按“' + colLabel + '”PAGE 1 排班覆盖 ' + matched.length + ' 名人员记录期内的常规工时（保留备注与事件）。\n\n工作时段填 V，其余计为休息，保留原有加班 X。\n\n是否继续？';
    if (!window.confirm(message)) return;
  }
  const dim = daysInMonth();
  const changes = new Map();
  matched.forEach(function (m) {
    const parsed = col === 'port' ? m.row.portParsed : m.row.seaParsed;
    const row = Array.from({ length: 48 }, (_, slot) => parsed.slots.has(slot) ? 'V' : '0').join('');
    const { marks } = m.crew;
    const filled = Array.from({ length: dim }, (_, i) => Array.from(row, (ch, slot) =>
      inService(m.crew,i+1,slot) && marks[i]?.[slot] !== 'X' ? ch : marks[i]?.[slot] || '0').join(''));
    if (filled.every((value, i) => value === marks[i])) return;
    changes.set(m.crew, { marks: filled });
  });
  if (!updateRecords(changes, { page1: page1CanonicalRows(v) })) return;
  const dlg = $('#page1-dialog');
  if (dlg && dlg.open) dlg.close();
  const unmatchedNote = unmatched.length ? '；未匹配已跳过：' + unmatched.map(crewUnmatchedLabel).join('、') : '';
  const abNote = match.viaAb ? '；通用 AB 暂按 AB1 排班预填，可把职位改为 AB1/AB2/AB3 或在个人记录中改班。' : '';
  showToast('已按' + colLabel + '排班预填 ' + matched.length + ' 名人员的工作。已保留加班 X，空白计为休息，排班设置已保存' + unmatchedNote + abNote + '。', (unmatched.length || match.viaAb) ? '' : 'ok', (unmatched.length || match.viaAb) ? 9500 : 4600);
}
