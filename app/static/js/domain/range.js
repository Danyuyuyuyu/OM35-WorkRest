import { tr } from '../core/i18n.js';
/* Rectangles use inclusive day (1..31) and half-hour (0..47) bounds. */
import { inService } from '../core/date.js';

export function rect(a, b = a) {
  return { top: Math.min(a.d,b.d), bottom: Math.max(a.d,b.d),
    left: Math.min(a.s,b.s), right: Math.max(a.s,b.s) };
}
export const width = r => r.right - r.left + 1;
export const height = r => r.bottom - r.top + 1;
export const contains = (r,d,s) => d >= r.top && d <= r.bottom && s >= r.left && s <= r.right;
export const complete = (person,r) => inService(person,r.top,r.left) && inService(person,r.bottom,r.right);

// Convert overlaps to a union before changing marks or counting hours.
export function selected(person, ranges) {
  const keys = new Set();
  for (const r of ranges) {
    for (let d=r.top; d<=r.bottom; d++) {
      for (let s=r.left; s<=r.right; s++) if (inService(person,d,s)) keys.add(d*48+s);
    }
  }
  return keys;
}

export function matrix(person, r) {
  if (!complete(person,r)) throw Error(tr('请只复制记录期内的完整矩形。', 'Copy a complete rectangle within the service period.'));
  return person.marks.slice(r.top-1,r.bottom).map(row => row.slice(r.left,r.right+1));
}

export function parseCells(text) {
  if (text.length > 16384) throw Error(tr('复制内容过大。', 'Clipboard content is too large.'));
  const rows = text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(line =>
    line.split('\t').map(cell => {
      const value = cell.trim().toUpperCase();
      if (['V','X'].includes(value)) return value;
      if (['','0','B'].includes(value)) return '0';
      throw Error(tr('仅可粘贴工时格（V、X、B、0 或空白）。', 'Only V, X, B, 0 or blank cells can be pasted.'));
    }).join(''));
  if (rows.length > 31 || rows[0].length > 48 || rows.some(row => row.length !== rows[0].length))
    throw Error(tr('请复制最多 31 行、48 列的矩形区域。', 'Copy a rectangle up to 31 rows by 48 columns.'));
  return rows;
}

export function pasteRanges(person, ranges, rows) {
  const h = rows.length, w = rows[0].length;
  return ranges.map(target => {
    const r = width(target) === 1 && height(target) === 1 ?
      { ...target, right: target.left+w-1, bottom: target.top+h-1 } : target;
    if (r.right > 47 || !complete(person,r)) throw Error(tr('粘贴会超出当天或记录期，未做修改。', 'Paste would exceed the day or service period. No changes made.'));
    if (width(r)%w || height(r)%h) throw Error(tr('请点选粘贴起点，或选择原区域大小的整数倍。', 'Click a starting cell or select a whole multiple of the source dimensions.'));
    return r;
  });
}

// Extend the longer drag axis, keeping the source fixed for repeated fills.
export function extend(source, {d,s}) {
  const dy = Math.max(0,d-source.bottom,source.top-d);
  const dx = Math.max(0,s-source.right,source.left-s);
  return dy >= dx ? { ...source, top: Math.min(d,source.top), bottom: Math.max(d,source.bottom) } :
    { ...source, left: Math.min(s,source.left), right: Math.max(s,source.right) };
}
