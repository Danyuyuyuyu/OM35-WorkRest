import { tr } from '../core/i18n.js';
/* Pure roster domain: rank/worksheet naming and crew-form validation.
   No DOM, no store, no network. */
export const RANK_ABBR = {
  'MASTER': 'MST', 'C/O': 'C/O', '2/O': '2/O', '3/O': '3/O',
  'C/E': 'C/E', '2/E': '2/E', '3/E': '3/E', 'EE': 'EE', 'J/O': 'J/O',
  'OS': 'OS', 'D/C': 'D/C', 'BSN': 'BSN', 'BOSUN': 'BSN', 'AB': 'AB',
  'AB1': 'AB1', 'AB2': 'AB2', 'AB3': 'AB3', 'FITTER': 'FIT', 'OLR': 'OLR',
  'E/C1': 'EC1', 'E/C2': 'EC2', 'C/COOK': 'COOK', 'COOK': 'COOK'
};
export const SHEET_BASE = {
  'MASTER': 'MASTER', 'C/O': 'CO', '2/O': '2O', '3/O': '3O',
  'C/E': 'CE', '2/E': '2E', '3/E': '3E', 'EE': 'EE', 'J/O': 'JO',
  'OS': 'OS', 'D/C': 'DC', 'BSN': 'BSN', 'BOSUN': 'BSN', 'AB': 'AB',
  'AB1': 'AB1', 'AB2': 'AB2', 'AB3': 'AB3', 'FITTER': 'FITTER',
  'OLR': 'OLR', 'E/C1': 'EC1', 'E/C2': 'EC2', 'C/COOK': 'COOK', 'COOK': 'COOK'
};
const NAME_BASES = new Set(['AB', 'OS', 'DC']);
const SHEET_INVALID = /[\\/:*?\[\]]/;

export function rankAbbr(rank, sheet) {
  const key = String(rank || '').trim().toUpperCase();
  if (RANK_ABBR[key]) return RANK_ABBR[key];
  const raw = String(rank || sheet || '?').trim().toUpperCase();
  return raw.slice(0, 4) || '?';
}

export function sheetBase(rank) {
  const key = String(rank || '').trim().toUpperCase();
  if (SHEET_BASE[key]) return SHEET_BASE[key];
  const cleaned = key.replace(/[^A-Z0-9]+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 10) : 'CREW';
}

function fold(value, input) {
  return Array.from(value.trim(), ch => input.caseFold[ch] ?? ch).join('');
}

export function suggestSheet(rank, name, selfIndex, crewList, input) {
  const base = sheetBase(rank);
  const others = (crewList || []).filter((_, i) => i !== selfIndex);
  const used = new Set(others.map((c) => fold(c.sheet || '', input)));
  const first = String(name || '').trim().split(/\s+/).filter(Boolean)[0] || '';
  const wantName = NAME_BASES.has(base) || ['AB1', 'AB2', 'AB3'].indexOf(base) >= 0;
  let cand = (wantName && first) ? (base + ' ' + first).slice(0, input.crewFields.sheet) : base;
  if (used.has(fold(cand, input))) {
    if (first) cand = (base + ' ' + first).slice(0, input.crewFields.sheet);
    let n = 2;
    while (used.has(fold(cand, input)) && n <= input.maxCrew + 1) {
      cand = (base + (first ? ' ' + first : '') + ' ' + n).replace(/\s+/g, ' ').trim().slice(0, input.crewFields.sheet);
      n += 1;
    }
  }
  return cand;
}

export function hasAnyMarks(data) {
  if (!data) return false;
  return data.crew.some((c) => (c.marks || []).some((row) => /[VX]/.test(String(row || ''))));
}

export function hasAnyRemarks(data) {
  if (!data) return false;
  return data.crew.some((c) => Object.keys(c.remarks || {}).some((k) => String(c.remarks[k] || '').trim()));
}

/* Returns null, or { field: 'rank'|'name'|'sheet'|null, message }.
   The crew modal maps field to its DOM control; messages use the current UI language. */
export function validateCrew(v, options, input) {
  const opts = options || {};
  const selfIndex = opts.selfIndex === undefined ? -1 : opts.selfIndex;
  const crewList = opts.crew || [];
  if (selfIndex < 0 && crewList.length >= input.maxCrew) return { field: null, message: tr(`人员数量不能超过 ${input.maxCrew} 人（当前已达上限）。`, `Limit of ${input.maxCrew} crew reached.`) };
  if (v.startDay === v.endDay && v.startSlot >= v.endSlot) {
    return { field: 'endSlot', message: tr('同日截止时刻必须晚于起始时刻。', 'The end time must be later than the start time on the same day.') };
  }
  if (v.startDay > v.endDay) return { field: 'endDay', message: tr('截止日不能早于起始日。', 'The last day cannot be earlier than the first day.') };
  if (v.crewId && crewList.some((c, i) => i !== selfIndex && fold(c.crewId || '', input) === fold(v.crewId, input))) {
    return { field: 'crewId', message: tr('船员编号重复，请核实人员身份。', 'Duplicate crew ID. Verify the crew member.') };
  }
  for (const [field, label] of Object.entries({rank: tr('职位', 'Rank'), name: tr('姓名', 'Name'), sheet: tr('工作表名', 'Sheet name'), crewId: tr('船员编号', 'Crew ID')})) {
    const value = v[field] || '';
    if (!value && field !== 'crewId') return { field, message: tr('请填写' + label + '。', label + ' is required.') };
    const limit = input.crewFields[field];
    if ([...value].length > limit) return { field, message: label + tr('不能超过 ' + limit + ' 个字符。', ` is limited to ${limit} characters.`) };
  }
  if (SHEET_INVALID.test(v.sheet)) return { field: 'sheet', message: tr('工作表名不能包含 : \\ / ? * [ ] 等字符。', 'Sheet names cannot contain : \\ / ? * [ ].') };
  if (v.sheet.startsWith("'") || v.sheet.endsWith("'")) return { field: 'sheet', message: tr("工作表名不能以单引号开头或结尾。", 'Sheet names cannot start or end with a single quote.') };
  if (v.sheet.startsWith('__')) return { field: 'sheet', message: tr('工作表名不能以 __ 开头。', 'Sheet names cannot start with __.') };
  if (['page 1', 'page 3'].indexOf(fold(v.sheet, input)) >= 0) return { field: 'sheet', message: tr('工作表名不能使用保留名称 PAGE 1 / PAGE 3。', 'PAGE 1 and PAGE 3 are reserved sheet names.') };
  const dup = crewList.some((c, i) => i !== selfIndex && fold(c.sheet || '', input) === fold(v.sheet, input));
  if (dup) return { field: 'sheet', message: tr(`工作表名「${v.sheet}」已存在，请更换；同一文件内每人的页签必须唯一。`, `Sheet name “${v.sheet}” is in use. Choose a unique name for each person.`) };
  return null;
}
