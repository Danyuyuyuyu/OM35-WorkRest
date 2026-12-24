import { protect } from './drafts.js';
import { tr } from '../core/i18n.js';
/* PAGE 1 schedule template modal and prefill flow. PAGE 1 is only a source
   for prefilling V/X; saving it never edits any crew marks. */
import { $, $$, esc, showToast, prefersReducedMotion } from '../core/dom.js';
import { state, boot, crew } from '../core/store.js';
import { daysInMonth, inService } from '../core/date.js';
import {
  parsePage1Schedule, formatPage1Hours, currentPage1Rows,
  matchPage1Rows, crewUnmatchedLabel
} from '../domain/page1.js';
import { hasAnyMarks, hasAnyRemarks } from '../domain/roster.js';
import { updateRecords } from '../core/actions.js';

const cols = ['sea','port'];
let rows;

function field(i, col) {
  return $('#page1-rows input[data-row="' + i + '"][data-col="' + col + '"]');
}

function cell(row, i, col) {
  const label = col === 'sea' ? tr('海上', 'At sea') : tr('在港', 'In port');
  return `<td class="p1-cell">
    <input class="p1-input" data-row="${i}" data-col="${col}" value="${esc(row[col])}"
      aria-label="${esc(row.rank)} · ${label}" autocomplete="off" spellcheck="false"
      placeholder="${tr('全天休息','Full day of rest')}">
    </td><td class="p1-hours"></td>`;
}

function message(text = '') {
  const error = $('#page1-error');
  error.hidden = !text;
  error.textContent = text;
}

function showFirstError(focus = false) {
  const first = $('#page1-rows [aria-invalid=true]');
  message(first ? first.getAttribute('aria-label') + ' · ' + first.title : '');
  if (first && focus) {
    first.focus({preventScroll:true});
    first.scrollIntoView({block:'center',inline:'nearest'});
  }
  return !first;
}

// Preview valid totals while typing. Format and report errors only when committed.
function readCell(input, commit = true) {
  const parsed = parsePage1Schedule(input.value, boot.input);
  const total = input.parentElement.nextElementSibling;
  if (parsed.ok) {
    if (commit) input.value = parsed.canonical;
    total.innerHTML = `<b>${formatPage1Hours(parsed.work)}</b> / ${formatPage1Hours(parsed.rest)}`;
  } else total.textContent = '—';
  if (!parsed.ok && commit) {
    input.title = parsed.error;
    input.setAttribute('aria-invalid','true');
    input.setAttribute('aria-describedby','page1-error');
  } else {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    input.title = parsed.ok ? parsed.canonical : '';
  }
  return parsed;
}

function renderRows(data) {
  rows = currentPage1Rows(data, boot.page1);
  $('#page1-rows').innerHTML = rows.map((row, i) => {
    const copy = esc(row.rank + tr(' · 海上复制到在港', ' · Copy sea to port'));
    return `<tr data-row="${i}">
      <th scope="row" class="p1-rank">${esc(row.rank)}</th>
      ${cell(row,i,'sea')}
      <td class="p1-copy"><button type="button" tabindex="-1" data-copy-row="${i}" title="${copy}" aria-label="${copy}">→</button></td>
      ${cell(row,i,'port')}
    </tr>`;
  }).join('');
  for (const input of $$('#page1-rows input')) readCell(input);
  $('#page1-table-wrap').scrollTo(0,0);
  showFirstError();
}

function validatedRows() {
  const parsed = rows.map((row, i) => ({
    ...row, seaParsed: readCell(field(i,'sea')), portParsed: readCell(field(i,'port'))
  }));
  if (!showFirstError(true)) return null;
  return parsed;
}

function canonicalRows(parsed) {
  return parsed.map(({rank, watchkeeping, seaParsed, portParsed}) => ({
    rank, watchkeeping, sea: seaParsed.canonical, port: portParsed.canonical
  }));
}

function saveSchedule() {
  const parsed = validatedRows();
  if (!parsed || !updateRecords(new Map(), {page1: canonicalRows(parsed)})) return;
  $('#page1-dialog').close();
  showToast(tr('排班已保存，现有工时未变。', 'Schedule saved. Recorded hours unchanged.'), 'ok');
}

function writeCell(target, value) {
  const changed = target.value !== value;
  target.value = value;
  readCell(target);
  if (changed && !prefersReducedMotion()) {
    target.animate([{backgroundColor:'var(--accent-bg)'},{}], {duration:280});
  }
}

function copyCell(source, target) {
  if (!source || !target) return;
  const parsed = readCell(source);
  if (parsed.ok) writeCell(target, parsed.canonical);
  showFirstError();
  if (target === document.activeElement) target.select();
}

function copyColumn(from) {
  const to = from === 'sea' ? 'port' : 'sea';
  const source = rows.map((_, i) => readCell(field(i,from)));
  if (source.some(p => !p.ok)) return showFirstError(true);
  const question = from === 'sea'
    ? tr('用海上排班覆盖全部在港排班？', 'Replace all port schedules with sea schedules?')
    : tr('用在港排班覆盖全部海上排班？', 'Replace all sea schedules with port schedules?');
  if (!confirm(question)) return;
  source.forEach((p, i) => writeCell(field(i,to), p.canonical));
  showFirstError();
}

// Excel uses tabs for columns and usually appends one line ending.
// Validate the entire rectangle first so a bad paste cannot partly overwrite rows.
function pasteSchedule(e) {
  const text = e.clipboardData?.getData('text/plain');
  if (!text || !/[\t\r\n]/.test(text)) return;
  e.preventDefault();
  const start = Number(e.target.dataset.row);
  const left = cols.indexOf(e.target.dataset.col);
  const lines = text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n');
  const width = lines[0].split('\t').length;
  if (start + lines.length > rows.length || left + width > cols.length) {
    return message(tr('粘贴范围超出排班表，请检查起始单元格和行列数。', 'Paste exceeds the table. Check the starting cell and range.'));
  }
  const pending = [];
  for (const [r, line] of lines.entries()) {
    const values = line.split('\t');
    if (values.length !== width) return message(tr('每行的列数应一致。','Each row must have the same number of columns.'));
    for (const [c, value] of values.entries()) {
      const parsed = parsePage1Schedule(value, boot.input);
      const target = field(start + r, cols[left + c]);
      if (!parsed.ok) return message(tr('未粘贴 · ','Paste cancelled · ') + target.getAttribute('aria-label') + ' · ' + parsed.error);
      pending.push([target, parsed.canonical]);
    }
  }
  for (const [target, value] of pending) writeCell(target, value);
  e.target.select();
  showFirstError();
}

function editKey(e) {
  const input = e.target;
  if (!input.matches('.p1-input') || e.isComposing) return;
  const i = Number(input.dataset.row), col = input.dataset.col;
  if (e.key === 'Enter') {
    e.preventDefault();
    const next = field(i + (e.shiftKey ? -1 : 1),col);
    if (next) next.focus();
    else {
      readCell(input);
      showFirstError();
      input.select();
    }
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    copyCell(field(i-1,col),input);
  } else if (e.altKey && e.key === 'ArrowRight') {
    e.preventDefault();
    copyCell(field(i,'sea'), field(i,'port'));
  }
}

function targetLabel() {
  const all = $('input[name=page1-scope]:checked').value === 'all';
  const targets = all ? state.data.crew : [crew()];
  const {matched, viaAb, unmatched} = matchPage1Rows(rows, targets);
  let label = all ? tr(`匹配 ${matched.length} / ${targets.length} 人`, `Matched ${matched.length} of ${targets.length} crew`)
    : crew().rank + ' · ' + crew().name;
  if (viaAb) label += tr(' · AB 按 AB1 预填',' · AB uses AB1');
  if (unmatched.length) label += all ? tr(' · 跳过未匹配职位',' · Unmatched ranks skipped') : tr(' · 职位未匹配',' · No matching rank');
  $('#page1-target').textContent = label;
  $('#page1-confirm-fill').disabled = !matched.length;
}

function closePopup(restore = false) {
  const trigger = $('#page1-form [aria-expanded=true]');
  if (!trigger) return;
  $('#' + trigger.getAttribute('aria-controls')).hidden = true;
  trigger.setAttribute('aria-expanded','false');
  if (restore) trigger.focus();
}

export function openPage1Modal() {
  if (!state.data) return;
  closePopup();
  renderRows(state.data);
  $('input[name=page1-prefill-col][value=sea]').checked = true;
  $('input[name=page1-scope][value=current]').checked = true;
  $('#page1-dialog').showModal();
  field(0,'sea').focus({preventScroll:true});
}

export function bindSchedule() {
  const form = $('#page1-form');
  const body = $('#page1-rows');
  form.addEventListener('submit', e => {
    e.preventDefault();
    closePopup();
    saveSchedule();
  });
  $('#page1-reset').onclick = () => renderRows(null);
  for (const button of $$('#page1-form [aria-controls]')) {
    button.onclick = () => {
      const show = button.getAttribute('aria-expanded') !== 'true';
      closePopup();
      if (!show) return;
      const popup = $('#' + button.getAttribute('aria-controls'));
      popup.hidden = false;
      button.setAttribute('aria-expanded','true');
      if (popup.id === 'page1-prefill') {
        targetLabel();
        $('input:checked',popup).focus();
      }
    };
  }
  for (const event of ['pointerdown','focusin']) form.addEventListener(event, e => {
    if (!e.target.closest('.p1-pop, [aria-expanded=true]')) closePopup();
  });
  form.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('#page1-prefill input')) {
      e.preventDefault();
      $('#page1-confirm-fill').focus();
      return;
    }
    if (e.key === 'Escape' && $('.p1-pop:not([hidden])',form)) {
      e.preventDefault();
      closePopup(true);
    }
  });
  $('#page1-prefill').onchange = targetLabel;
  $('#page1-cancel-fill').onclick = () => closePopup(true);
  $('#page1-confirm-fill').onclick = () => prefillFromPage1($('input[name=page1-scope]:checked').value);
  $('#page1-table').addEventListener('click', e => {
    const {copyCol, copyRow} = e.target.dataset;
    if (copyCol) copyColumn(copyCol);
    if (copyRow != null) copyCell(field(copyRow,'sea'), field(copyRow,'port'));
  });
  body.addEventListener('focusin', e => {
    if (e.target.matches('.p1-input')) e.target.select();
  });
  body.addEventListener('mousedown', e => {
    if (e.button === 0 && e.target.matches('.p1-input') && document.activeElement !== e.target) {
      e.preventDefault();
      e.target.focus();
    }
  });
  body.addEventListener('input', e => {
    readCell(e.target, false);
    showFirstError();
  });
  body.addEventListener('focusout', e => {
    if (!e.target.matches('.p1-input')) return;
    readCell(e.target);
    showFirstError();
  });
  body.addEventListener('keydown', editKey);
  body.addEventListener('paste', e => {
    if (e.target.matches('.p1-input')) pasteSchedule(e);
  });
}

async function prefillFromPage1(scope) {
  const parsedRows = validatedRows();
  if (!parsedRows) return;
  const col = $('input[name=page1-prefill-col]:checked').value;
  const colLabel = col === 'port' ? tr('在港', 'In port') : tr('海上', 'At sea');
  const targets = scope === 'current' ? [crew()] : state.data.crew;
  const match = matchPage1Rows(parsedRows, targets);
  const { matched, unmatched } = match;
  if (!matched.length) return;
  const needConfirm = matched.some(function (m) {
    return hasAnyMarks({ crew: [m.crew] }) || hasAnyRemarks({ crew: [m.crew] });
  });
  if (needConfirm) {
    const question = tr(`用${colLabel}排班覆盖 ${matched.length} 名船员记录期内的常规工时？\n\n保留加班 X、备注和事件。`,
      `Replace regular hours for ${matched.length} crew with the “${colLabel}” schedule?\n\nOvertime, notes and events will be kept.`);
    if (!window.confirm(question)) return;
  }
  closePopup(true);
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
  if (changes.size && !await protect('prefill')) return;
  if (!updateRecords(changes, { page1: canonicalRows(parsedRows) })) return;
  const dlg = $('#page1-dialog');
  if (dlg && dlg.open) dlg.close();
  const unmatchedNote = unmatched.length ? tr('；未匹配已跳过：', ' · Skipped unmatched ranks · ') + unmatched.map(crewUnmatchedLabel).join('、') : '';
  const abNote = match.viaAb ? tr(' · AB 按 AB1 预填', ' · AB uses AB1') : '';
  showToast(tr(`已按${colLabel}排班预填 ${matched.length} 人`, `${colLabel} schedule applied to ${matched.length} crew`) + abNote + unmatchedNote,
    unmatched.length ? '' : 'ok', unmatched.length ? 9500 : 4000);
}
