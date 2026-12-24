import { tr } from '../core/i18n.js';
/* PAGE 1 schedule template domain: parsing, formatting, validation and
   rank matching. Pure functions; mirrors app/page1.py but never decides
   compliance (only turns template text into half-hour slots). */
import { PAD, deepClone } from '../core/dom.js';

export const PAGE1_RANK_ALIASES = { BSN: 'BOSUN', COOK: 'C/COOK', CO: 'C/O', '2O': '2/O', '3O': '3/O', JO: 'J/O', DC: 'D/C', CE: 'C/E', '2E': '2/E', '3E': '3/E', EC1: 'E/C1', EC2: 'E/C2' };
const PAGE1_CLOCK_RE = /^(?:(\d{1,2}):(\d{2})|(\d{1,4}))$/;
const PAGE1_INTERVAL_SRC = '(\\d{8})|(\\d{1,2}:\\d{2}|\\d{1,4})\\s*[-–—~～至]\\s*(\\d{1,2}:\\d{2}|\\d{1,4})';
const PAGE1_SEPARATORS = ' \t\r\n,，;；、';

export function normalizePage1Rank(raw) {
  return String(raw == null ? '' : raw).trim().toUpperCase().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ');
}
function page1OnlySeparators(text) {
  for (let i = 0; i < text.length; i += 1) if (PAGE1_SEPARATORS.indexOf(text[i]) < 0) return false;
  return true;
}
function page1ClockText(minutes) {
  return minutes === 1440 ? '2400' : PAD(Math.floor(minutes / 60)) + PAD(minutes % 60);
}
function parsePage1Clock(token, isEnd) {
  const m = PAGE1_CLOCK_RE.exec(token);
  if (!m) throw new Error(tr('时间“' + token + '”格式不正确，请用 HHMM 或 HH:MM，例如 0800-1200', `Invalid time “${token}”. Use HHMM or HH:MM, e.g. 0800-1200.`));
  let hour;
  let minute;
  if (m[1] !== undefined) {
    hour = Number(m[1]); minute = Number(m[2]);
  } else {
    const digits = m[3];
    if (digits.length <= 2) { hour = Number(digits); minute = 0; }
    else { hour = Number(digits.slice(0, -2)); minute = Number(digits.slice(-2)); }
  }
  if (minute >= 60) throw new Error(tr('时间“' + token + '”的分钟数无效', `Invalid minutes in “${token}”.`));
  if (hour > 24 || (hour === 24 && (minute !== 0 || !isEnd))) throw new Error(tr('时间“' + token + '”超出范围（00:00–24:00，且 2400 只能作为结束时间）', `“${token}” must be within 00:00–24:00. Use 2400 only as an end time.`));
  if (minute !== 0 && minute !== 30) throw new Error(tr('时间“' + token + '”须按 30 分钟对齐（分钟只能是 00 或 30）', `Use minutes 00 or 30 in “${token}”.`));
  return hour * 60 + minute;
}
/* Mirrors app/page1.py parse_schedule(): validates intervals and returns the
   occupied half-hour slot set plus work/rest hours. Never throws. */
export function parsePage1Schedule(text, input) {
  try {
    if (typeof text !== 'string') throw new Error(tr('工作时间段必须是文本', 'Work periods must be text.'));
    const raw = Array.from(text.trim(), ch => input.decimalDigits[ch] ?? ch).join('');
    if (!raw) return { ok: true, intervals: [], slots: new Set(), work: 0, rest: 24, canonical: '' };
    const intervals = [];
    const occupied = new Set();
    const re = new RegExp(PAGE1_INTERVAL_SRC, 'g');
    let pos = 0;
    let match;
    while ((match = re.exec(raw)) !== null) {
      const between = raw.slice(pos, match.index);
      if (!page1OnlySeparators(between)) throw new Error(tr('无法识别“' + between.trim() + '”；时间段请用空格、逗号或分号分隔', `Unrecognized “${between.trim()}”. Separate periods with spaces, commas or semicolons.`));
      if (intervals.length && !between) throw new Error(tr('相邻的工作时间段之间请用空格、逗号或分号分隔', 'Separate periods with spaces, commas or semicolons.'));
      const start = parsePage1Clock(match[1] ? match[1].slice(0, 4) : match[2], false);
      const end = parsePage1Clock(match[1] ? match[1].slice(4) : match[3], true);
      if (start === end) throw new Error(tr('时间段“' + match[0] + '”的开始与结束时间相同，不能为零时长', `Start and end are identical in “${match[0]}”.`));
      let duration;
      if (end > start) duration = end - start;
      else if (end === 1440) duration = 1440 - start;
      else duration = end + 1440 - start;
      const used = new Set();
      const firstSlot = start / 30;
      for (let i = 0; i < duration / 30; i += 1) used.add((firstSlot + i) % 48);
      used.forEach((slot) => { if (occupied.has(slot)) throw new Error(tr('时间段“' + match[0] + '”与之前的时间段重叠', `“${match[0]}” overlaps another period.`)); });
      used.forEach((slot) => occupied.add(slot));
      intervals.push({ start: start, end: end, duration: duration, slots: used, text: page1ClockText(start) + '-' + page1ClockText(end) });
      if (intervals.length > input.maxIntervals) throw new Error(tr('每个排班最多填写 ' + input.maxIntervals + ' 个工作时段', `Use at most ${input.maxIntervals} periods per schedule.`));
      pos = match.index + match[0].length;
    }
    const trailing = raw.slice(pos);
    if (!page1OnlySeparators(trailing)) throw new Error(tr('无法识别“' + trailing.trim() + '”；请使用 HHMM-HHMM，例如 0800-1200', `Unrecognized “${trailing.trim()}”. Use HHMM-HHMM, e.g. 0800-1200.`));
    if (!intervals.length) throw new Error(tr('未找到有效的时间段，请填写 HHMM-HHMM，例如 0800-1200', 'No valid periods. Use HHMM-HHMM, e.g. 0800-1200.'));
    const work = occupied.size / 2;
    return { ok: true, intervals: intervals, slots: occupied, work: work, rest: 24 - work, canonical: intervals.map((it) => it.text).join(' ') };
  } catch (err) {
    return { ok: false, error: (err && err.message) ? err.message : tr('排班格式不正确', 'Invalid schedule format') };
  }
}
export function formatPage1Hours(value) {
  const n = Number(value);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}
export function isPage1Rows(rows) {
  return Array.isArray(rows) && rows.length === 20 && rows.every((r) => r && typeof r === 'object' && typeof r.rank === 'string' && typeof r.sea === 'string' && typeof r.port === 'string');
}
// The controlled workbook supplies the only default schedule.
export function currentPage1Rows(data, defaults) {
  return deepClone(isPage1Rows(data?.page1) ? data.page1 : defaults);
}
export function crewUnmatchedLabel(c) { return (c.name || tr('未命名', 'Unnamed')) + '（' + (c.rank || '—') + '）'; }

/* Match target crew against validated PAGE 1 rows (rank aliases + generic AB -> AB1). */
export function matchPage1Rows(validatedRows, targets) {
  const rowByRank = {};
  validatedRows.forEach((r) => { rowByRank[normalizePage1Rank(r.rank)] = r; });
  const matched = [];
  const unmatched = [];
  let viaAb = false;
  targets.forEach((c) => {
    const key = normalizePage1Rank(c.rank);
    const alias = PAGE1_RANK_ALIASES[key] || key;
    let hit = rowByRank[alias] || null;
    let isAb = false;
    if (!hit && key === 'AB' && rowByRank['AB1']) { hit = rowByRank['AB1']; isAb = true; }
    if (!hit) { unmatched.push(c); return; }
    if (isAb) viaAb = true;
    matched.push({ crew: c, row: hit });
  });
  return { matched: matched, unmatched: unmatched, viaAb: viaAb };
}
