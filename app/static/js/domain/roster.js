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

export function suggestSheet(rank, name, selfIndex, crewList) {
  const base = sheetBase(rank);
  const others = (crewList || []).filter((_, i) => i !== selfIndex);
  const used = new Set(others.map((c) => String(c.sheet || '').trim().toLowerCase()));
  const first = String(name || '').trim().split(/\s+/).filter(Boolean)[0] || '';
  const wantName = NAME_BASES.has(base) || ['AB1', 'AB2', 'AB3'].indexOf(base) >= 0;
  let cand = (wantName && first) ? (base + ' ' + first).slice(0, 31) : base;
  if (used.has(cand.toLowerCase())) {
    if (first) cand = (base + ' ' + first).slice(0, 31);
    let n = 2;
    while (used.has(cand.toLowerCase()) && n < 100) {
      cand = (base + (first ? ' ' + first : '') + ' ' + n).replace(/\s+/g, ' ').trim().slice(0, 31);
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
   The crew modal maps field to its DOM control; messages are user-facing Chinese. */
export function validateCrew(v, options) {
  const opts = options || {};
  const selfIndex = opts.selfIndex === undefined ? -1 : opts.selfIndex;
  const crewList = opts.crew || [];
  if (selfIndex < 0 && crewList.length >= 80) return { field: null, message: '人员数量不能超过 80 人（当前已达上限）。' };
  if (v.startDay === v.endDay && v.startSlot >= v.endSlot) {
    return { field: 'endSlot', message: '同日截止时刻必须晚于起始时刻。' };
  }
  if (v.startDay > v.endDay) return { field: 'endDay', message: '截止日不能早于起始日。' };
  if (v.crewId && crewList.some((c, i) => i !== selfIndex && c.crewId?.toLowerCase() === v.crewId.toLowerCase())) {
    return { field: 'crewId', message: '船员编号重复，请核实人员身份。' };
  }
  if (!v.rank) return { field: 'rank', message: '请填写职位（Rank），例如 MASTER / AB / OS。' };
  if (v.rank.length > 24) return { field: 'rank', message: '职位不能超过 24 个字符。' };
  if (!v.name) return { field: 'name', message: '请填写姓名（Name）。' };
  if (v.name.length > 40) return { field: 'name', message: '姓名不能超过 40 个字符。' };
  if (!v.sheet) return { field: 'sheet', message: '请填写工作表名（Worksheet）。' };
  if (v.sheet.length > 31) return { field: 'sheet', message: '工作表名不能超过 31 个字符（Excel 限制）。' };
  if (SHEET_INVALID.test(v.sheet)) return { field: 'sheet', message: '工作表名不能包含 : \\ / ? * [ ] 等字符。' };
  if (v.sheet.startsWith("'") || v.sheet.endsWith("'")) return { field: 'sheet', message: "工作表名不能以单引号开头或结尾。" };
  if (v.sheet.startsWith('__')) return { field: 'sheet', message: '工作表名不能以 __ 开头。' };
  if (['page 1', 'page 3'].indexOf(v.sheet.toLowerCase()) >= 0) return { field: 'sheet', message: '工作表名不能使用保留名称 PAGE 1 / PAGE 3。' };
  const dup = crewList.some((c, i) => i !== selfIndex && String(c.sheet || '').trim().toLowerCase() === v.sheet.toLowerCase());
  if (dup) return { field: 'sheet', message: `工作表名「${v.sheet}」已存在，请更换；同一文件内每人的页签必须唯一。` };
  return null;
}
