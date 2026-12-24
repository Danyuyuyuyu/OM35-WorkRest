import { protect } from './drafts.js';
import { tr } from '../core/i18n.js';
import { showToast } from '../core/dom.js';
import { state, crew, boot } from '../core/store.js';
import { selected, matrix, complete, parseCells, pasteRanges } from '../domain/range.js';
import { matchPage1Rows, parsePage1Schedule, currentPage1Rows } from '../domain/page1.js';
import { updateRecords, undoOrRedo } from '../core/actions.js';

// Commit once, including optional daily notes, regardless of selection size.
function change(ranges, value, note, onlyEmpty = false) {
  const c = crew();
  const days = new Set();
  const marks = c.marks.slice(), remarks = { ...c.remarks };
  for (const key of selected(c,ranges)) {
    const d = Math.floor(key/48), s = key%48;
    days.add(d);
    if (!value) continue;
    const row = marks[d-1];
    const mark = value(d,s,row[s]);
    if (mark !== row[s]) marks[d-1] = row.slice(0,s) + mark + row.slice(s+1);
  }
  if (note != null) {
    const overwrite = [...days].some(d => remarks[d] && remarks[d] !== note);
    if (!onlyEmpty && overwrite && !confirm(tr('替换选中日期已有的备注吗？', 'Replace existing notes for the selected dates?'))) return;
    for (const day of days) {
      if (onlyEmpty && remarks[day]) continue;
      if (note) remarks[day] = note;
      else delete remarks[day];
    }
  }
  if (marks.every((row,i) => row === c.marks[i]) &&
      [...days].every(d => remarks[d] === c.remarks?.[d])) return;
  updateRecords(new Map([[c, { marks, remarks }]]));
}

export function applyAction(name, ranges, syncNote, text) {
  if (name === 'undo' || name === 'redo') {
    undoOrRedo(name);
  } else if (name === 'note') {
    change(ranges,null,text);
  } else if (name === 'sea' || name === 'port') {
    const match = matchPage1Rows(currentPage1Rows(state.data,boot.page1),[crew()]);
    const row = match.matched[0]?.row;
    if (!row) throw Error(tr('排班中没有匹配的职位，请先核对职位。', 'No matching schedule. Check the rank.'));
    const schedule = parsePage1Schedule(row[name], boot.input);
    if (!schedule.ok) throw Error(schedule.error);
    const note = name === 'sea' ? 'AT SEA' : 'IN PORT';
    change(ranges, (d,s,old) => old === 'X' ? 'X' : schedule.slots.has(s) ? 'V' : '0',
      syncNote ? note : null, true);
    if (match.viaAb) showToast(tr('通用 AB 使用了 AB1 排班。', 'AB uses the AB1 schedule.'));
  } else if (['0','V','X'].includes(name)) {
    change(ranges, () => name);
  }
}

export function fillHandle(source, target) {
  const rows = matrix(crew(),source);
  const h = rows.length, w = rows[0].length;
  change([target], (d,s) => rows[((d-source.top)%h+h)%h][((s-source.left)%w+w)%w]);
}

let internal;

export function cancelClipboard() {
  internal = null;
}

// A pending cut must never clear a different month, person or edited range.
export function clipboardSource() {
  if (!internal) return null;
  const { person, range, rows } = internal;
  if (!state.data.crew.includes(person) || !complete(person,range) ||
      matrix(person,range).some((row,i) => row !== rows[i])) cancelClipboard();
  return internal;
}

export function copyCells(ranges, cut, clipboard) {
  if (ranges.length !== 1) throw Error(tr('剪切、复制请使用单个矩形选区。', 'Select a single rectangle to cut or copy.'));
  const rows = matrix(crew(),ranges[0]);
  const text = rows.map(row => [...row].map(ch => ch === '0' ? '' : ch).join('\t')).join('\r\n')+'\r\n';
  const item = internal = { person:crew(), range:ranges[0], rows, cut, text, localOnly:!clipboard };
  if (clipboard) clipboard.setData('text/plain',text);
  else {
    const fallback = () => {
      if (item === internal) showToast(tr('已复制到程序内。向 Excel 复制请按 Ctrl+C。', 'Copied within OM 35. Use Ctrl+C to copy to Excel.'));
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => { item.localOnly = false; },fallback);
    } else queueMicrotask(fallback);
  }
  showToast(cut ? tr('待剪切 · 粘贴后移动，Esc 取消', 'Cut pending · Paste to move or Esc to cancel') : tr('已复制选区 · Esc 取消', 'Copied · Esc to cancel'), 'ok', 1300);
}

// Build all affected rows before committing. For overlapping moves, clear
// first and then write the captured source matrix, never the cleared cells.
function writeRows(marks, r, rows) {
  for (let day = r.top; day <= r.bottom; day++) {
    const before = marks[day-1];
    const pattern = rows[(day-r.top)%rows.length];
    const part = pattern.repeat((r.right-r.left+1)/pattern.length);
    marks[day-1] = before.slice(0,r.left) + part + before.slice(r.right+1);
  }
}

export async function pasteCells(ranges, stillCurrent, text) {
  const version = state.editVersion;
  const item = clipboardSource();
  if (text === undefined) {
    try { text = item?.localOnly ? item.text : await navigator.clipboard.readText(); }
    catch { text = item?.text; }
  }
  if (!stillCurrent() || version !== state.editVersion || item !== clipboardSource()) return;
  if (!text) throw Error(tr('请先复制工时，或按 Ctrl+V 粘贴。', 'Copy some hours first or press Ctrl+V to paste.'));
  const rows = parseCells(text);
  const dest = crew();
  const targets = pasteRanges(dest,ranges,rows);
  const same = item && text.replace(/\r\n?/g,'\n') === item.text.replace(/\r\n/g,'\n');
  const moving = same && item.cut;
  const updates = new Map([[dest,dest.marks.slice()]]);
  if (moving) {
    if (item.person !== dest) updates.set(item.person,item.person.marks.slice());
    writeRows(updates.get(item.person),item.range,['0']);
  }
  for (const target of targets) writeRows(updates.get(dest),target,rows);

  const changed = [...updates.keys()].filter(p => updates.get(p).some((row,i) => row !== p.marks[i]));
  if (changed.length) {
    const size = targets.reduce((sum,r) => sum + (r.bottom-r.top+1)*(r.right-r.left+1),0);
    if (size >= 48 && (!await protect('paste') || version !== state.editVersion)) return;
    const changes = new Map([...updates].map(([person, marks]) => [person, { marks }]));
    if (!updateRecords(changes, { linked: true })) return;
  }
  if (!same || moving) cancelClipboard();
  return targets;
}
