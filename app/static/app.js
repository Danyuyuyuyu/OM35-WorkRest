/* ============================================================
   OM 35 · 工时与休息检查  —  browser UI controller
   - state lives in memory; every edit is checked via /api/analyze
   - the checks are computed by the Python engine (no duplicated rules)
   - export posts the exact current state to /api/export
   ============================================================ */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const PAD = (n) => String(n).padStart(2, '0');

  const RANK_ABBR = {
    'MASTER': 'MST', 'C/O': 'C/O', '2/O': '2/O', '3/O': '3/O',
    'C/E': 'C/E', '2/E': '2/E', '3/E': '3/E', 'EE': 'EE', 'J/O': 'J/O',
    'OS': 'OS', 'D/C': 'D/C', 'BSN': 'BSN', 'BOSUN': 'BSN', 'AB': 'AB',
    'AB1': 'AB1', 'AB2': 'AB2', 'AB3': 'AB3', 'FITTER': 'FIT', 'OLR': 'OLR',
    'E/C1': 'EC1', 'E/C2': 'EC2', 'C/COOK': 'COOK', 'COOK': 'COOK'
  };
  const SHEET_BASE = {
    'MASTER': 'MASTER', 'C/O': 'CO', '2/O': '2O', '3/O': '3O',
    'C/E': 'CE', '2/E': '2E', '3/E': '3E', 'EE': 'EE', 'J/O': 'JO',
    'OS': 'OS', 'D/C': 'DC', 'BSN': 'BSN', 'BOSUN': 'BSN', 'AB': 'AB',
    'AB1': 'AB1', 'AB2': 'AB2', 'AB3': 'AB3', 'FITTER': 'FITTER',
    'OLR': 'OLR', 'E/C1': 'EC1', 'E/C2': 'EC2', 'C/COOK': 'COOK', 'COOK': 'COOK'
  };
  const NAME_BASES = new Set(['AB', 'OS', 'DC']);
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const SHEET_INVALID = /[\\/:*?\[\]]/;

  const state = {
    data: null,
    selected: 0,
    brush: 'V',
    dirty: false,
    exportedAt: null,
    editVersion: 0,
    analyzing: false,
    analysis: null,
    analysisError: null,
    lastAnalyzeAt: null,
    analysisSeq: 0,
    analysisVersion: -1,
    exporting: false,
    reasonsFilter: 'all',
    rulesFilter: 'all',
    modalMode: 'add',
    editingIndex: -1,
    sheetTouched: false
  };

  let boot = null;
  let analyzeTimer = null;
  let painting = false;
  let lastCell = null;
  let toastTimer = null;
  let focusTimer = null;
  let page1Draft = null;

  /* ------------------------------ helpers ------------------------------ */
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }
  function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }
  function fmtH(value) {
    if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—';
    return Number(value).toFixed(1);
  }
  function timeHM(d) { return PAD(d.getHours()) + ':' + PAD(d.getMinutes()); }
  function timeHMS(d) { return PAD(d.getHours()) + ':' + PAD(d.getMinutes()) + ':' + PAD(d.getSeconds()); }

  function daysInMonth(year, month) {
    const y = year === undefined ? state.data.year : year;
    const m = month === undefined ? state.data.month : month;
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  }
  function weekdayOf(day) {
    return WEEKDAYS[new Date(Date.UTC(state.data.year, state.data.month - 1, day)).getUTCDay()];
  }
  function crew() {
    if (!state.data || !state.data.crew.length) return null;
    if (state.selected < 0 || state.selected >= state.data.crew.length) state.selected = 0;
    return state.data.crew[state.selected];
  }
  function resultFor(index) {
    const analysis = freshAnalysis();
    if (!analysis || !Array.isArray(analysis.crew)) return null;
    return analysis.crew[index] || null;
  }
  function rankAbbr(rank, sheet) {
    const key = String(rank || '').trim().toUpperCase();
    if (RANK_ABBR[key]) return RANK_ABBR[key];
    const raw = String(rank || sheet || '?').trim().toUpperCase();
    return raw.slice(0, 4) || '?';
  }
  function sheetBase(rank) {
    const key = String(rank || '').trim().toUpperCase();
    if (SHEET_BASE[key]) return SHEET_BASE[key];
    const cleaned = key.replace(/[^A-Z0-9]+/g, ' ').trim();
    return cleaned ? cleaned.slice(0, 10) : 'CREW';
  }
  function suggestSheet(rank, name, selfIndex) {
    const base = sheetBase(rank);
    const others = state.data.crew.filter((_, i) => i !== selfIndex);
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
  function hasAnyMarks() {
    if (!state.data) return false;
    return state.data.crew.some((c) => (c.marks || []).some((row) => /[VX]/.test(String(row || ''))));
  }
  function hasAnyRemarks() {
    if (!state.data) return false;
    return state.data.crew.some((c) => Object.keys(c.remarks || {}).some((k) => String(c.remarks[k] || '').trim()));
  }
  /* ------------------------------ PAGE 1 schedule template ------------------------------ */
  /* Shipped fallback rows, identical to app/page1.py DEFAULT_ROWS.  Only used when
     /api/bootstrap does not provide a valid 20-row page1 array (boot.page1 wins). */
  const PAGE1_DEFAULTS = [
    { rank: 'MASTER', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0800-1200 1300-1700' },
    { rank: 'C/O', watchkeeping: true, sea: '0400-0800 1600-2000', port: '0400-0800 1600-2000' },
    { rank: '2/O', watchkeeping: true, sea: '0000-0400 1200-1600', port: '0000-0400 1200-1600' },
    { rank: '3/O', watchkeeping: true, sea: '0800-1200 2000-2400', port: '0800-1200 2000-2400' },
    { rank: 'C/E', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0800-1200 1300-1700' },
    { rank: '2/E', watchkeeping: false, sea: '0800-1200 1400-1700 2100-2200', port: '0800-1200 1400-1700 2100-2200' },
    { rank: '3/E', watchkeeping: false, sea: '0800-1200 1400-1700 2100-2200', port: '0800-1200 1400-1700 2100-2200' },
    { rank: 'EE', watchkeeping: false, sea: '0800-1200 1400-1700 2100-2200', port: '0800-1200 1400-1700 2100-2200' },
    { rank: 'J/O', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0400-0800 1600-2000' },
    { rank: 'OS', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0000-0400 1200-1600' },
    { rank: 'D/C', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0800-1200 2000-2400' },
    { rank: 'BOSUN', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0800-1200 1300-1700' },
    { rank: 'AB1', watchkeeping: true, sea: '0800-1200 2000-2400', port: '0800-1200 2000-2400' },
    { rank: 'AB2', watchkeeping: true, sea: '0000-0400 1200-1600', port: '0000-0400 1200-1600' },
    { rank: 'AB3', watchkeeping: true, sea: '0400-0800 1600-2000', port: '0400-0800 1600-2000' },
    { rank: 'FITTER', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0800-1200 1300-1700' },
    { rank: 'OLR', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0800-1200 1300-1700' },
    { rank: 'E/C1', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0800-1200 1300-1700' },
    { rank: 'E/C2', watchkeeping: false, sea: '0800-1200 1300-1700', port: '0800-1200 1300-1700' },
    { rank: 'C/COOK', watchkeeping: false, sea: '0600-0800 1000-1200 1400-1800', port: '0600-0800 1000-1200 1400-1800' }
  ];
  const PAGE1_RANK_ALIASES = { BSN: 'BOSUN', COOK: 'C/COOK', CO: 'C/O', '2O': '2/O', '3O': '3/O', JO: 'J/O', DC: 'D/C', CE: 'C/E', '2E': '2/E', '3E': '3/E', EC1: 'E/C1', EC2: 'E/C2' };
  const PAGE1_CLOCK_RE = /^(?:(\d{1,2}):(\d{2})|(\d{3,4}))$/;
  const PAGE1_INTERVAL_SRC = '(\\d{1,2}:\\d{2}|\\d{3,4})\\s*[-–—~～至]\\s*(\\d{1,2}:\\d{2}|\\d{3,4})';
  const PAGE1_SEPARATORS = ' \t\r\n,，;；、';
  const PAGE1_LIMITS_FALLBACK = { rest24: 10, rest7d: 77, longRest: 6, gapRest: 14 };

  function normalizePage1Rank(raw) {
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
    if (!m) throw new Error('时间“' + token + '”格式不正确，请用 HHMM 或 HH:MM，例如 0800-1200');
    let hour;
    let minute;
    if (m[1] !== undefined) {
      hour = Number(m[1]); minute = Number(m[2]);
    } else {
      const digits = m[3];
      if (digits.length === 3) { hour = Number(digits[0]); minute = Number(digits.slice(1)); }
      else { hour = Number(digits.slice(0, 2)); minute = Number(digits.slice(2)); }
    }
    if (minute >= 60) throw new Error('时间“' + token + '”的分钟数无效');
    if (hour > 24 || (hour === 24 && (minute !== 0 || !isEnd))) throw new Error('时间“' + token + '”超出范围（00:00–24:00，且 2400 只能作为结束时间）');
    if (minute !== 0 && minute !== 30) throw new Error('时间“' + token + '”须按 30 分钟对齐（分钟只能是 00 或 30）');
    return hour * 60 + minute;
  }
  /* Mirrors app/page1.py parse_schedule(): validates intervals and returns the
     occupied half-hour slot set plus work/rest hours. Never throws. */
  function parsePage1Schedule(text) {
    try {
      if (typeof text !== 'string') throw new Error('工作时间段必须是文本');
      const raw = text.trim();
      if (!raw) return { ok: true, intervals: [], slots: new Set(), work: 0, rest: 24, canonical: '' };
      const intervals = [];
      const occupied = new Set();
      const re = new RegExp(PAGE1_INTERVAL_SRC, 'g');
      let pos = 0;
      let match;
      while ((match = re.exec(raw)) !== null) {
        const between = raw.slice(pos, match.index);
        if (!page1OnlySeparators(between)) throw new Error('无法识别“' + between.trim() + '”；时间段请用空格、逗号或分号分隔');
        if (intervals.length && !between) throw new Error('相邻的工作时间段之间请用空格、逗号或分号分隔');
        const start = parsePage1Clock(match[1], false);
        const end = parsePage1Clock(match[2], true);
        if (start === end) throw new Error('时间段“' + match[0] + '”的开始与结束时间相同，不能为零时长');
        let duration;
        if (end > start) duration = end - start;
        else if (end === 1440) duration = 1440 - start;
        else duration = end + 1440 - start;
        const used = new Set();
        const firstSlot = start / 30;
        for (let i = 0; i < duration / 30; i += 1) used.add((firstSlot + i) % 48);
        used.forEach((slot) => { if (occupied.has(slot)) throw new Error('时间段“' + match[0] + '”与之前的时间段重叠'); });
        used.forEach((slot) => occupied.add(slot));
        intervals.push({ start: start, end: end, duration: duration, slots: used, text: page1ClockText(start) + '-' + page1ClockText(end) });
        if (intervals.length > 12) throw new Error('每个排班最多填写 12 个工作时段');
        pos = match.index + match[0].length;
      }
      const trailing = raw.slice(pos);
      if (!page1OnlySeparators(trailing)) throw new Error('无法识别“' + trailing.trim() + '”；请使用 HHMM-HHMM，例如 0800-1200');
      if (!intervals.length) throw new Error('未找到有效的时间段，请填写 HHMM-HHMM，例如 0800-1200');
      const work = occupied.size / 2;
      return { ok: true, intervals: intervals, slots: occupied, work: work, rest: 24 - work, canonical: intervals.map((it) => it.text).join(' ') };
    } catch (err) {
      return { ok: false, error: (err && err.message) ? err.message : '排班格式不正确' };
    }
  }
  function formatPage1Hours(value) {
    const n = Number(value);
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  }
  function isPage1Rows(rows) {
    return Array.isArray(rows) && rows.length === 20 && rows.every((r) => r && typeof r === 'object' && typeof r.rank === 'string' && typeof r.sea === 'string' && typeof r.port === 'string');
  }
  /* Default = boot.page1 (from template.xlsx PAGE 1) when present and valid; otherwise built-in rows. */
  function defaultPage1() {
    if (boot && isPage1Rows(boot.page1)) {
      const rows = deepClone(boot.page1);
      if (rows.every((r) => parsePage1Schedule(r.sea).ok && parsePage1Schedule(r.port).ok)) return rows;
    }
    return deepClone(PAGE1_DEFAULTS);
  }
  function currentPage1Rows() {
    if (state.data && isPage1Rows(state.data.page1)) {
      const rows = deepClone(state.data.page1);
      if (rows.every((r) => parsePage1Schedule(r.sea).ok && parsePage1Schedule(r.port).ok)) return rows;
    }
    return defaultPage1();
  }
  function ruleLimit(key) {
    const L = (boot && boot.limits) || {};
    const v = L[key];
    return (v === null || v === undefined || v === '') ? PAGE1_LIMITS_FALLBACK[key] : String(v);
  }

  function ruleCodes() {
    const rules = (boot && boot.rules && typeof boot.rules === 'object') ? boot.rules : {};
    /* R3 was removed in v2.1; ignore it defensively even if an older backend still returns it. */
    return Object.keys(rules).filter((code) => code !== 'R3');
  }
  function rulesLabel() {
    const codes = ruleCodes().slice().sort();
    if (!codes.length) return '内置规则';
    const parsed = codes.map((c) => /^([A-Za-z]+)(\d+)$/.exec(c));
    const sequential = parsed.every(Boolean) && parsed.every((m, i) => i === 0 || (m[1] === parsed[0][1] && Number(m[2]) === Number(parsed[0][2]) + i));
    return sequential && codes.length > 1 ? codes[0] + '–' + codes[codes.length - 1] : codes.join('、');
  }
  function populateRuleFilter() {
    const sel = $('#reasons-rule-filter');
    if (!sel) return;
    const rules = (boot && boot.rules) || {};
    const codes = ruleCodes();
    sel.innerHTML = '';
    const add = (value, label) => {
      const opt = document.createElement('option');
      opt.value = value; opt.textContent = label; sel.appendChild(opt);
    };
    add('all', '全部规则');
    codes.slice().sort().forEach((code) => {
      const meta = rules[code] || {};
      add(code, code + (meta.short ? ' · ' + meta.short : (meta.title ? ' · ' + meta.title : '')));
    });
    const valid = state.rulesFilter === 'all' || codes.indexOf(state.rulesFilter) >= 0;
    sel.value = valid ? state.rulesFilter : 'all';
  }
  function rulesFootHtml() {
    const codes = ruleCodes();
    const use = (code) => codes.length ? codes.indexOf(code) >= 0 : true;
    const parts = [];
    if (use('R1')) parts.push('R1 任意 24h 休息 ≥' + esc(ruleLimit('rest24')) + 'h');
    if (use('R2')) parts.push('R2 任意 7 天休息 ≥' + esc(ruleLimit('rest7d')) + 'h');
    if (use('R4')) parts.push('R4 任意 24h 窗口须有一段与其相交的完整连续休息段 ≥' + esc(ruleLimit('longRest')) + 'h（不裁剪窗口两端）');
    if (use('R5')) parts.push('R5 整月相邻完整休息段之间的工作间隔 ≤' + esc(ruleLimit('gapRest')) + 'h');
    return '<strong>口径提示：</strong>' + parts.join('；') + '。窗口仅在本月内滑动、不跨月；空白 = 休息（含 30 分钟短休），V/X 均计工作；R4/R5 的完整连续休息段以整月为界、不裁剪。点击“规则 ' + esc(rulesLabel()) + ' 说明”查看完整口径与法规说明。';
  }
  /* R3 was removed from the rule set; ignore any stale R3 entries defensively. */
  function visibleViolations(list) {
    return (Array.isArray(list) ? list : []).filter((v) => v && v.rule !== 'R3');
  }
  function visibleRowRules(rules) {
    return (Array.isArray(rules) ? rules : []).filter((code) => code !== 'R3');
  }
  function visibleTotals(analysis) {
    let total = 0;
    let crews = 0;
    if (analysis && Array.isArray(analysis.crew)) {
      analysis.crew.forEach((c) => {
        const n = visibleViolations(c && c.violations).length;
        total += n;
        if (n > 0) crews += 1;
      });
    }
    return { total: total, crews: crews };
  }
  /* A result is only usable for display/export when it belongs to the
     current data version and no newer check is in flight or failed. */
  function freshAnalysis() {
    if (state.analyzing || state.analysisError || !state.analysis) return null;
    if (state.analysisVersion !== state.editVersion) return null;
    return state.analysis;
  }
  function isAnalysisFresh() {
    return !!freshAnalysis();
  }
  function refreshAnalysisUI() {
    renderRoster();
    renderCrewMeta();
    applyRowHighlights();
    renderReasons();
    renderSummary();
    updateStatus();
  }
  function invalidateAnalysis() {
    const hadJudgement = state.analysis !== null || state.analysisError !== null || state.analysisVersion !== -1;
    state.analysis = null;
    state.analysisError = null;
    state.analysisVersion = -1;
    state.lastAnalyzeAt = null;
    state.analysisSeq += 1;
    return hadJudgement;
  }
  function touch() {
    state.dirty = true;
    state.exportedAt = null;
    state.editVersion += 1;
    const hadJudgement = invalidateAnalysis();
    updateStatus();
    if (hadJudgement) refreshAnalysisUI();
  }

  /* ------------------------------ toast / fatal ------------------------------ */
  function showToast(message, kind, duration) {
    const el = $('#toast');
    if (!el) return;
    window.clearTimeout(toastTimer);
    el.textContent = message;
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    toastTimer = window.setTimeout(() => { el.classList.remove('show'); }, duration || 3400);
  }
  function showFatal(message) {
    const box = $('#fatal');
    const msg = $('#fatal-message');
    if (msg) msg.textContent = message;
    if (box) box.hidden = false;
  }
  async function errorMessage(res) {
    let text = '';
    try { text = await res.text(); } catch (_) { /* ignore */ }
    if (text) {
      try {
        const data = JSON.parse(text);
        if (data && data.error) return data.error;
      } catch (_) { /* not json */ }
      return text.slice(0, 400);
    }
    return 'HTTP ' + res.status;
  }

  /* ------------------------------ bootstrap / options ------------------------------ */
  function fillYearOptions() {
    const sampleYear = Number(boot.sample.year) || new Date().getFullYear();
    const nowYear = new Date().getFullYear();
    const minYear = Math.min(2020, sampleYear, nowYear);
    const maxYear = Math.max(2035, sampleYear, nowYear);
    const sel = $('#year');
    let html = '';
    for (let y = minYear; y <= maxYear; y += 1) html += `<option value="${y}">${y} 年</option>`;
    sel.innerHTML = html;
  }
  function fillMonthOptions() {
    const sel = $('#month');
    let html = '';
    for (let m = 1; m <= 12; m += 1) html += `<option value="${m}">${m} 月</option>`;
    sel.innerHTML = html;
  }
  function populateRankDatalist() {
    const list = $('#rank-list');
    if (!list || !boot) return;
    list.innerHTML = (boot.ranks || []).map((r) => `<option value="${esc(r.label)}"></option>`).join('');
  }
  function syncHeaderInputs() {
    if (!state.data) return;
    const ship = state.data.ship || {};
    $('#ship-name').value = ship.name || '';
    $('#ship-imo').value = ship.imo || '';
    $('#ship-flag').value = ship.flag || '';
    $('#year').value = String(state.data.year);
    $('#month').value = String(state.data.month);
  }
  function syncMonthSelects() {
    if (!state.data) return;
    $('#year').value = String(state.data.year);
    $('#month').value = String(state.data.month);
  }

  /* ------------------------------ rendering: roster ------------------------------ */
  function renderRoster() {
    const list = $('#roster-list');
    if (!list || !state.data) return;
    const scrollTop = list.scrollTop;
    let html = '';
    state.data.crew.forEach((c, i) => {
      const res = resultFor(i);
      let badge;
      if (state.analysisError) badge = '<span class="roster-badge pending" title="检查失败，未给出结论">!</span>';
      else if (state.analyzing || !state.analysis || !res) badge = '<span class="roster-badge pending" title="检查中，尚未出结果">…</span>';
      else if (visibleViolations(res.violations).length) { const n = visibleViolations(res.violations).length; badge = `<span class="roster-badge bad" title="${n} 项违规">${n}</span>`; }
      else badge = '<span class="roster-badge ok" title="本页未检出违规（仅内置规则自动检查）">✓</span>';
      const active = i === state.selected;
      html += `<button type="button" class="roster-item${active ? ' active' : ''}" data-index="${i}" title="切换至 ${esc(c.name)}（WatchKeeper 仅显示，不参与检查）" aria-current="${active ? 'true' : 'false'}">
        <span class="roster-avatar">${esc(rankAbbr(c.rank, c.sheet))}</span>
        <span class="roster-text">
          <span class="r-name">${esc(c.name)}</span>
          <span class="r-sub">${esc(c.rank)}${c.watchkeeper ? ' · 值班' : ' · 不值班'}</span>
        </span>
        ${badge}
      </button>`;
    });
    list.innerHTML = html;
    list.scrollTop = scrollTop;
    const addBtn = $('#btn-add-crew');
    if (addBtn) {
      const full = state.data.crew.length >= 80;
      addBtn.disabled = full;
      addBtn.title = full ? '人员数量已达 80 人上限' : '添加人员';
    }
  }

  /* ------------------------------ rendering: crew head ------------------------------ */
  function renderCrewMeta() {
    const c = crew();
    if (!c) return;
    $('#crew-avatar').textContent = rankAbbr(c.rank, c.sheet);
    $('#crew-name').textContent = c.name;
    $('#crew-rank').textContent = c.rank;
    $('#crew-sheet').textContent = '工作表：' + String(c.sheet || '').trim();
    const watchEl = $('#crew-watch');
    watchEl.textContent = 'WatchKeeper：' + (c.watchkeeper ? 'Y' : 'N') + '（仅显示，不参与检查）';
    watchEl.title = 'WatchKeeper 仅用于界面显示并写入 Excel 表头，不参与任何规则或统计判定。';

    const res = resultFor(state.selected);
    const chip = $('#crew-violation-chip');
    if (state.analysisError) {
      chip.className = 'chip chip-error';
      chip.textContent = '检查失败';
      chip.title = '检查失败，未给出结论；点击查看详情';
      chip.setAttribute('data-scroll-reasons', '1');
    } else if (!isAnalysisFresh() || !res) {
      chip.className = 'chip chip-pending';
      chip.textContent = '检查中…';
      chip.title = '正在检查，检查完成前不显示旧结论';
      chip.removeAttribute('data-scroll-reasons');
    } else if (res && visibleViolations(res.violations).length === 0) {
      chip.className = 'chip chip-ok';
      chip.textContent = '✓ 本页未检出违规';
      chip.title = '仅按内置规则自动检查，不构成正式合规认定';
      chip.removeAttribute('data-scroll-reasons');
    } else if (res) {
      const vCount = visibleViolations(res.violations).length;
      chip.className = 'chip chip-bad';
      chip.textContent = '本页 ' + vCount + ' 项违规 · 查看原因';
      chip.title = '点击查看本页违规原因';
      chip.setAttribute('data-scroll-reasons', '1');
    }

    const statsBox = $('#crew-stats');
    if (state.analysisError) {
      statsBox.innerHTML = '<span class="stats-empty">检查失败，暂不显示旧统计；修正数据或重试后重新检查。</span>';
      return;
    }
    if (!isAnalysisFresh() || !res) {
      statsBox.innerHTML = '<span class="stats-empty">正在检查，完成后显示本页统计。</span>';
      return;
    }
    const s = res.stats || {};
    const t = s.totals || {};
    const L = (boot && boot.limits) || {};
    const hasVal = (v) => v !== null && v !== undefined && !Number.isNaN(Number(v));
    const statH = (label, value, warn, title) => `<span class="stat${warn ? ' is-warn' : ''}" title="${esc(title || '')}"><b>${fmtH(value)}${hasVal(value) ? 'h' : ''}</b>${esc(label)}</span>`;
    statsBox.innerHTML = [
      statH('总工作', t.work, false, 'V 与 X 均计为工作；仅作信息统计，不设独立总工时上限。'),
      statH('加班 X', t.overtime, false, 'X 格计为加班，同时计入总工作；仅作信息统计。'),
      statH('总休息', t.rest, false, '空白格计为休息（含 30 分钟短休）；仅作信息统计。'),
      statH('24h 最低休息', s.minRest24, hasVal(s.minRest24) && s.minRest24 < L.rest24, `所有 24h 滑动窗口中的最低休息时长；低于 ${L.rest24}h 触发 R1。`),
      statH('7天最低休息', s.minRest7d, hasVal(s.minRest7d) && s.minRest7d < L.rest7d, `所有 7 天滑动窗口中的最低休息时长；低于 ${L.rest7d}h 触发 R2。`),
      statH('24h 单段休息最低值', s.minLongestRest24, hasVal(s.minLongestRest24) && s.minLongestRest24 < L.longRest, `所有与 24h 窗口相交的完整连续休息段中，最长一段的最小值；低于 ${L.longRest}h 触发 R4（完整休息段不因窗口边界裁剪）。`),
      statH('相邻休息最长间隔', s.maxRestGap, hasVal(s.maxRestGap) && s.maxRestGap > L.gapRest, `整月相邻完整休息段之间的最长工作间隔；超过 ${L.gapRest}h 触发 R5；不足两段完整休息段时显示 —。`)
    ].join('');
  }

  /* ------------------------------ rendering: toolbar ------------------------------ */
  function renderToolbar() {
    $$('.brush-btn').forEach((btn) => {
      const active = btn.getAttribute('data-brush') === state.brush;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  function setBrush(brush) {
    if (['V', 'X', '0'].indexOf(brush) < 0) return;
    state.brush = brush;
    renderToolbar();
  }

  /* ------------------------------ rendering: grid ------------------------------ */
  function renderGridHead() {
    let html = '<thead><tr><th class="corner" rowspan="2"><span>日期</span><small>DAY</small></th>';
    for (let h = 0; h < 24; h += 1) html += `<th class="hour-head" colspan="2" scope="col">${PAD(h)}</th>`;
    html += '</tr><tr>';
    for (let h = 0; h < 24; h += 1) {
      html += '<th class="half-head" scope="col">00</th><th class="half-head" scope="col">30</th>';
    }
    html += '</tr></thead>';
    return html;
  }
  function cellAriaLabel(day, slot, ch) {
    const month = (state.data && state.data.month) ? state.data.month + '月' : '';
    const time = PAD(Math.floor(slot / 2)) + ':' + (slot % 2 === 0 ? '00' : '30');
    const mark = ch === 'V' ? '工作 V' : ch === 'X' ? '加班 X' : '空白（休息）';
    return month + day + '日 ' + time + ' ' + mark;
  }
  function renderGrid() {
    const c = crew();
    const table = $('#schedule-grid');
    if (!c || !table) return;
    const dim = daysInMonth();
    let html = renderGridHead() + '<tbody>';
    for (let day = 1; day <= dim; day += 1) {
      const row = String((c.marks && c.marks[day - 1]) || '').padEnd(48, '0');
      let cells = '';
      for (let slot = 0; slot < 48; slot += 1) {
        const ch = row[slot] || '0';
        let cls = 'cell ' + (slot % 2 === 0 ? 'slot-even' : 'slot-odd');
        if (ch === 'V') cls += ' v';
        else if (ch === 'X') cls += ' x';
        const tabindex = (day === 1 && slot === 0) ? '0' : '-1';
        const shown = ch === 'V' ? 'V' : ch === 'X' ? 'X' : '';
        cells += `<td class="${cls}" data-day="${day}" data-slot="${slot}" tabindex="${tabindex}" aria-label="${esc(cellAriaLabel(day, slot, ch))}">${shown}</td>`;
      }
      html += `<tr class="day-row" data-day="${day}">
        <th class="day-head" scope="row"><div class="day-inner"><span class="dnum">${PAD(day)}</span><span class="dow">${weekdayOf(day)}</span><span class="dflag" aria-hidden="true"></span></div></th>${cells}</tr>`;
    }
    html += '</tbody>';
    table.innerHTML = html;
    applyRowHighlights();
  }
  function applyRowHighlights() {
    const res = resultFor(state.selected);
    const map = (res && res.rowRules) || ({});
    $$('#schedule-grid tbody tr[data-day]').forEach((tr) => {
      const day = Number(tr.dataset.day);
      const rules = visibleRowRules(map[String(day)] || map[day] || []);
      const bad = rules.length > 0;
      tr.classList.toggle('row-bad', bad);
      const flag = tr.querySelector('.dflag');
      if (flag) {
        flag.textContent = bad ? '!' : '';
        if (bad) flag.title = '违规规则：' + rules.join(' / ') + '（锚点日）';
        else flag.removeAttribute('title');
      }
    });
  }
  function scrollRowIntoView(day) {
    const row = document.querySelector(`#schedule-grid tbody tr[data-day="${day}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    row.classList.add('row-focus');
    window.setTimeout(() => row.classList.remove('row-focus'), 1300);
  }

  /* ------------------------------ rendering: reasons ------------------------------ */
  function emptyState(kind, title, desc, detail) {
    return `<div class="empty-state ${kind || ''}">
      <div class="empty-icon">${kind === 'ok' ? '✓' : kind === 'error' ? '!' : '…'}</div>
      <h4>${esc(title)}</h4>
      <p>${esc(desc)}</p>
      ${detail ? `<span class="error-detail">${esc(detail)}</span>` : ''}
    </div>`;
  }
  function violationCard(v, index) {
    const shortDate = String(v.date || '').slice(5);
    const winLabel = (v.window && v.window.label) ? String(v.window.label) : '';
    const text = String(v.text || '');
    const meta = winLabel && text.indexOf(winLabel) < 0 ? `窗口：${winLabel}` : '';
    return `<article class="reason-card" data-crew-index="${index}" data-day="${v.day}" tabindex="0" role="button" aria-label="规则 ${esc(v.rule)}：${esc(v.title)}，${esc(v.date || '')}${winLabel ? '，窗口 ' + esc(winLabel) : ''}，点击跳到对应人员与行">
      <div class="reason-top">
        <span class="rule-chip">${esc(v.rule)}</span>
        <span class="reason-title">${esc(v.title)}</span>
        <span class="day-chip" title="${esc(v.date || '')}">${esc(shortDate)}</span>
      </div>
      <p class="reason-text">${esc(text)}</p>
      ${meta ? `<div class="reason-meta">${esc(meta)}</div>` : ''}
    </article>`;
  }
  function renderReasons() {
    const body = $('#reasons-body');
    if (!body || !state.data) return;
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
    $('#reason-count-selected').textContent = state.analysisError ? '!' : (selList === null ? '…' : String(selList.length));
    $('#reason-count-all').textContent = state.analysisError ? '!' : (allCount === null ? '…' : String(allCount));
    const ruleSel = $('#reasons-rule-filter');
    if (ruleSel && ruleSel.value !== ruleFilter) ruleSel.value = ruleFilter;

    if (state.analysisError) {
      body.classList.remove('is-pending');
      body.innerHTML = emptyState('error', '检查失败', '当前数据未通过检查，请根据提示修改后重试，或点击下方重新检查。', state.analysisError) + '<div class="empty-actions"><button type="button" class="btn btn-small btn-outline" data-retry-analysis>重新检查</button></div>';
      return;
    }
    if (!analysis) {
      body.classList.remove('is-pending');
      body.innerHTML = emptyState('loading', '正在检查', '正在按规则 ' + rulesLabel() + ' 检查整月日期与滑动窗口。');
      return;
    }
    body.classList.remove('is-pending');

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
  function scrollToReasons() {
    const panel = $('#reasons-panel');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function setReasonsFilter(filter) {
    state.reasonsFilter = filter === 'all' ? 'all' : 'selected';
    renderReasons();
  }
  function selectCrew(index, opts) {
    const options = opts || {};
    if (!state.data || index < 0 || index >= state.data.crew.length) return;
    state.selected = index;
    if (options.filter) state.reasonsFilter = options.filter;
    renderRoster();
    renderCrewMeta();
    renderToolbar();
    renderGrid();
    renderReasons();
    renderSummary();
    const gs = $('#grid-scroll');
    if (gs) gs.scrollTop = 0;
    if (options.scrollDay) {
      window.setTimeout(() => scrollRowIntoView(options.scrollDay), 60);
    }
  }

  /* ------------------------------ rendering: summary / status ------------------------------ */
  function renderSummary() {
    const pill = $('#summary-pill');
    if (!pill) return;
    const analysis = freshAnalysis();
    let cls = 'is-pending';
    let text = '正在检查…';
    if (state.analysisError) {
      cls = 'is-error';
      text = '检查失败';
    } else if (!analysis) {
      cls = 'is-pending';
      text = '正在检查…';
    } else {
      const totals = visibleTotals(analysis);
      if (totals.total > 0) {
        cls = 'is-bad';
        text = totals.total + ' 项违规 · 涉及 ' + totals.crews + ' 人';
      } else {
        cls = 'is-ok';
        text = '未检出违规（0 项）';
      }
    }
    pill.className = 'summary-pill ' + cls;
    pill.innerHTML = '<span class="dot"></span><span>' + esc(text) + '</span>';
    pill.title = '仅按内置规则 ' + rulesLabel() + ' 自动检查，不构成正式合规认定';

    const timeEl = $('#analysis-time');
    if (timeEl) {
      if (state.analyzing) timeEl.textContent = '正在检查…';
      else if (state.analysisError) timeEl.textContent = '检查失败';
      else if (analysis && state.lastAnalyzeAt) timeEl.textContent = '最近检查 ' + timeHMS(state.lastAnalyzeAt);
      else timeEl.textContent = '—';
    }
  }
  function syncExportButton() {
    const btn = $('#btn-export');
    if (!btn) return;
    let reason = '';
    if (state.exporting) reason = '正在生成 Excel…';
    else if (!state.data) reason = '正在载入数据…';
    else if (state.analysisError) reason = '检查失败，请修正数据或重试后再导出';
    else if (state.analyzing || !isAnalysisFresh()) reason = '正在检查最新修改，完成前不能导出';
    btn.disabled = !!reason;
    btn.title = reason || '按原模板格式导出 Excel（当前检查已完成；检查结果仅在界面提示）';
  }
  function updateStatus() {
    const box = $('#save-state');
    if (!box) return;
    const textEl = box.querySelector('.save-text');
    box.classList.remove('is-dirty', 'is-ok', 'is-busy', 'is-error');
    let cls = '';
    let text = '示例数据 · 尚未导出';
    if (state.exporting) { cls = 'is-busy'; text = '正在生成 Excel…'; }
    else if (state.analyzing) { cls = 'is-busy'; text = '检查中…'; }
    else if (state.analysisError) { cls = 'is-error'; text = '检查失败 · 请修改后重试'; }
    else if (state.dirty) { cls = 'is-dirty'; text = '本地编辑中 · 尚未导出'; }
    else if (state.exportedAt) { cls = 'is-ok'; text = '已导出 · ' + timeHM(state.exportedAt); }
    if (cls) box.classList.add(cls);
    if (textEl) textEl.textContent = text;
    box.title = text;
    syncExportButton();
  }

  function renderAll() {
    syncHeaderInputs();
    renderRoster();
    renderCrewMeta();
    renderToolbar();
    renderGrid();
    renderReasons();
    renderSummary();
    updateStatus();
  }

  /* ------------------------------ analysis ------------------------------ */
  function scheduleAnalyze(delay) {
    if (!state.data) return;
    window.clearTimeout(analyzeTimer);
    state.analysisSeq += 1;
    state.analyzing = true;
    state.analysisError = null;
    state.analysis = null;
    state.analysisVersion = -1;
    state.lastAnalyzeAt = null;
    refreshAnalysisUI();
    const seq = state.analysisSeq;
    analyzeTimer = window.setTimeout(() => { runAnalyze(seq); }, delay === undefined ? 260 : delay);
  }
  async function runAnalyze(seq) {
    const snapshot = deepClone(state.data);
    const versionAtRequest = state.editVersion;
    let error = null;
    let analysis = null;
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot)
      });
      let payload = null;
      try { payload = await res.json(); } catch (_) { payload = null; }
      if (!res.ok || !payload || !payload.ok) {
        error = (payload && payload.error) ? payload.error : ('检查服务返回错误（HTTP ' + res.status + '）');
      } else {
        analysis = payload.analysis;
      }
    } catch (err) {
      error = '无法连接本地检查服务，请确认程序窗口仍在运行。';
    }
    // Ignore responses that do not belong to the latest edit and request.
    if (seq !== state.analysisSeq || versionAtRequest !== state.editVersion) return;
    if (error) {
      state.analysis = null;
      state.analysisError = error;
      state.analysisVersion = -1;
      state.lastAnalyzeAt = null;
    } else {
      state.analysis = analysis;
      state.analysisError = null;
      state.analysisVersion = versionAtRequest;
      state.lastAnalyzeAt = new Date();
    }
    state.analyzing = false;
    afterAnalysis();
    if (error) showToast('检查失败：' + error, 'error', 5600);
  }
  function afterAnalysis() {
    renderRoster();
    renderCrewMeta();
    applyRowHighlights();
    renderReasons();
    renderSummary();
    updateStatus();
  }

  /* ------------------------------ month / sample / clear ------------------------------ */
  function onMonthChange() {
    if (!state.data) return;
    const newYear = Number($('#year').value);
    const newMonth = Number($('#month').value);
    if (newYear === state.data.year && newMonth === state.data.month) return;
    const marks = hasAnyMarks();
    const hasRemarks = hasAnyRemarks();
    if (marks || hasRemarks) {
      const ok = window.confirm(`切换至 ${newYear} 年 ${newMonth} 月将清空所有人员的 V/X 记录${hasRemarks ? '，并删除备注中超出新月天数的条目' : ''}（人员、船舶信息与仍在新月天数内的备注保留）。\n\n是否继续？`);
      if (!ok) { syncMonthSelects(); return; }
    }
    const dim = new Date(Date.UTC(newYear, newMonth, 0)).getUTCDate();
    state.data.year = newYear;
    state.data.month = newMonth;
    state.data.crew.forEach((c) => {
      c.marks = Array.from({ length: dim }, () => '0'.repeat(48));
      const kept = {};
      Object.keys(c.remarks || {}).forEach((k) => {
        const day = Number(k);
        if (day >= 1 && day <= dim) kept[String(day)] = c.remarks[k];
      });
      c.remarks = kept;
    });
    state.dirty = true;
    state.exportedAt = null;
    state.editVersion += 1;
    invalidateAnalysis();
    if (state.selected >= state.data.crew.length) state.selected = 0;
    renderAll();
    scheduleAnalyze(30);
    showToast(`已切换至 ${newYear} 年 ${newMonth} 月（${dim} 天）${marks ? '，所有 V/X 已清空' : ''}。`, 'ok', 3600);
  }
  function onLoadSample() {
    if (!state.data) return;
    const ok = window.confirm('载入示例将覆盖当前所有内容（船舶信息、人员、V/X 与备注），无法撤销。是否继续？');
    if (!ok) return;
    state.data = deepClone(boot.sample);
    state.data.page1 = defaultPage1();
    state.selected = 0;
    state.brush = 'V';
    state.dirty = false;
    state.exportedAt = null;
    state.editVersion += 1;
    state.reasonsFilter = 'all';
    state.rulesFilter = 'all';
    syncMonthSelects();
    populateRuleFilter();
    state.lastAnalyzeAt = null;
    invalidateAnalysis();
    renderAll();
    scheduleAnalyze(30);
    showToast('已载入示例数据：' + state.data.ship.name + ' / ' + state.data.year + '-' + PAD(state.data.month) + '。', 'ok', 3200);
  }
  function onClearHours() {
    if (!state.data) return;
    if (!hasAnyMarks()) { showToast('当前没有 V/X 记录可清空。'); return; }
    const ok = window.confirm('将清空所有人员的 V/X 记录（人员、船舶信息与备注保留），是否继续？');
    if (!ok) return;
    state.data.crew.forEach((c) => { c.marks = Array.from({ length: daysInMonth() }, () => '0'.repeat(48)); });
    state.dirty = true;
    state.exportedAt = null;
    state.editVersion += 1;
    invalidateAnalysis();
    renderAll();
    scheduleAnalyze(30);
    showToast('已清空所有人员的 V/X 记录；备注保留。', 'ok', 3200);
  }

  /* ------------------------------ crew modal ------------------------------ */
  function clearCrewError() {
    const box = $('#crew-error');
    if (box) { box.hidden = true; box.textContent = ''; }
    $$('#crew-form .is-invalid').forEach((el) => el.classList.remove('is-invalid'));
  }
  function showCrewError(err) {
    const box = $('#crew-error');
    if (box) { box.textContent = err.message; box.hidden = false; }
    if (err.field) {
      const field = $(err.field);
      if (field) { field.classList.add('is-invalid'); field.focus(); if (field.select) { try { field.select(); } catch (_) { /* ignore */ } } }
    }
  }
  function updateSuggestedSheet() {
    if (state.sheetTouched) return;
    const rank = $('#f-rank').value;
    const name = $('#f-name').value;
    $('#f-sheet').value = suggestSheet(rank, name, state.editingIndex);
  }
  function openCrewModal(mode) {
    if (!state.data) return;
    state.modalMode = mode === 'edit' ? 'edit' : 'add';
    if (state.modalMode === 'add' && state.data.crew.length >= 80) {
      showToast('人员数量已达 80 人上限，请先删除不再需要的人员。', 'error', 3600);
      return;
    }
    state.editingIndex = state.modalMode === 'edit' ? state.selected : -1;
    state.sheetTouched = state.modalMode === 'edit';
    clearCrewError();
    const isAdd = state.modalMode === 'add';
    $('#crew-dialog-title').textContent = isAdd ? '添加人员' : '编辑人员';
    $('#crew-dialog-eyebrow').textContent = isAdd ? 'ROSTER · 添加人员' : 'ROSTER · 编辑人员';
    $('#crew-delete').hidden = isAdd;
    if (isAdd) {
      $('#f-rank').value = 'AB';
      $('#f-name').value = '';
      $('#f-sheet').value = suggestSheet('AB', '', -1);
      $('#f-watch').value = '0';
      $('#crew-delete').disabled = false;
    } else {
      const c = crew();
      if (!c) return;
      $('#f-rank').value = c.rank;
      $('#f-name').value = c.name;
      $('#f-sheet').value = String(c.sheet || '').trim();
      $('#f-watch').value = c.watchkeeper ? '1' : '0';
      $('#crew-delete').disabled = state.data.crew.length <= 1;
    }
    const dlg = $('#crew-dialog');
    if (!dlg.open) dlg.showModal();
    window.setTimeout(() => { const f = $('#f-name'); if (f) f.focus(); }, 40);
  }
  function readCrewForm() {
    return {
      rank: $('#f-rank').value.trim(),
      name: $('#f-name').value.trim(),
      sheet: $('#f-sheet').value.trim(),
      watchkeeper: $('#f-watch').value === '1'
    };
  }
  function validateCrewForm(v, selfIndex) {
    if (selfIndex < 0 && state.data.crew.length >= 80) return { field: null, message: '人员数量不能超过 80 人（当前已达上限）。' };
    if (!v.rank) return { field: '#f-rank', message: '请填写职位（Rank），例如 MASTER / AB / OS。' };
    if (v.rank.length > 24) return { field: '#f-rank', message: '职位不能超过 24 个字符。' };
    if (!v.name) return { field: '#f-name', message: '请填写姓名（Name）。' };
    if (v.name.length > 40) return { field: '#f-name', message: '姓名不能超过 40 个字符。' };
    if (!v.sheet) return { field: '#f-sheet', message: '请填写工作表名（Worksheet）。' };
    if (v.sheet.length > 31) return { field: '#f-sheet', message: '工作表名不能超过 31 个字符（Excel 限制）。' };
    if (SHEET_INVALID.test(v.sheet)) return { field: '#f-sheet', message: '工作表名不能包含 : \\ / ? * [ ] 等字符。' };
    if (v.sheet.startsWith("'") || v.sheet.endsWith("'")) return { field: '#f-sheet', message: "工作表名不能以单引号开头或结尾。" };
    if (v.sheet.startsWith('__')) return { field: '#f-sheet', message: '工作表名不能以 __ 开头。' };
    if (['page 1', 'page 3'].indexOf(v.sheet.toLowerCase()) >= 0) return { field: '#f-sheet', message: '工作表名不能使用保留名称 PAGE 1 / PAGE 3。' };
    const dup = state.data.crew.some((c, i) => i !== selfIndex && String(c.sheet || '').trim().toLowerCase() === v.sheet.toLowerCase());
    if (dup) return { field: '#f-sheet', message: `工作表名「${v.sheet}」已存在，请更换；同一文件内每人的页签必须唯一。` };
    return null;
  }
  function submitCrewForm(e) {
    e.preventDefault();
    const v = readCrewForm();
    const err = validateCrewForm(v, state.editingIndex);
    if (err) { showCrewError(err); return; }
    const dim = daysInMonth();
    if (state.modalMode === 'add') {
      const c = {
        sheet: v.sheet, rank: v.rank, name: v.name, watchkeeper: v.watchkeeper,
        marks: Array.from({ length: dim }, () => '0'.repeat(48)),
        remarks: {}
      };
      state.data.crew.push(c);
      state.selected = state.data.crew.length - 1;
      state.reasonsFilter = 'selected';
    } else {
      const idx = state.editingIndex;
      const c = state.data.crew[idx];
      if (!c) return;
      c.sheet = v.sheet;
      c.rank = v.rank;
      c.name = v.name;
      c.watchkeeper = v.watchkeeper;
      while (c.marks.length < dim) c.marks.push('0'.repeat(48));
      c.marks = c.marks.slice(0, dim);
      c.remarks = c.remarks || {};
    }
    state.dirty = true;
    state.exportedAt = null;
    state.editVersion += 1;
    invalidateAnalysis();
    $('#crew-dialog').close();
    renderAll();
    scheduleAnalyze(30);
    showToast(state.modalMode === 'add' ? `已添加人员：${v.name}（${v.sheet}）。` : `已保存人员：${v.name}（${v.sheet}）。`, 'ok', 3000);
  }
  function deleteCrew(index) {
    if (!state.data) return;
    if (state.data.crew.length <= 1) {
      showToast('至少需要保留 1 名人员。', 'error', 3200);
      return;
    }
    const c = state.data.crew[index];
    if (!c) return;
    const ok = window.confirm(`删除人员「${c.name}」（工作表：${c.sheet}）？\n\n该人员的 V/X 与备注将一并删除，无法撤销。`);
    if (!ok) return;
    state.data.crew.splice(index, 1);
    if (state.selected >= state.data.crew.length) state.selected = state.data.crew.length - 1;
    if (state.reasonsFilter === 'selected' && state.selected < 0) state.selected = 0;
    state.dirty = true;
    state.exportedAt = null;
    state.editVersion += 1;
    invalidateAnalysis();
    const dlg = $('#crew-dialog');
    if (dlg && dlg.open) dlg.close();
    renderAll();
    scheduleAnalyze(30);
    showToast(`已删除人员：${c.name}（${c.sheet}）。`, 'ok', 3000);
  }

  /* ------------------------------ remarks modal ------------------------------ */
  function openRemarksModal() {
    if (!state.data) return;
    const c = crew();
    if (!c) return;
    $('#remarks-title').textContent = c.name + ' · 备注';
    $('#remarks-eyebrow').textContent = 'REMARK · ' + String(c.sheet || '').trim();
    const dim = daysInMonth();
    const rows = [];
    for (let d = 1; d <= dim; d += 1) {
      const remark = (c.remarks && c.remarks[String(d)]) || '';
      rows.push(`<label class="remark-row">
        <span>${PAD(d)} ${weekdayOf(d)}</span>
        <input type="text" data-day="${d}" maxlength="500" value="${esc(remark)}" placeholder="航行 / 作业 / 港口备注（可选）" autocomplete="off">
      </label>`);
    }
    $('#remarks-list').innerHTML = rows.join('');
    const dlg = $('#remarks-dialog');
    if (!dlg.open) dlg.showModal();
    window.setTimeout(() => { const first = $('#remarks-list input'); if (first) first.focus(); }, 40);
  }
  function submitRemarks(e) {
    e.preventDefault();
    const c = crew();
    if (!c) return;
    const map = {};
    $$('#remarks-list input[data-day]').forEach((inp) => {
      const val = inp.value.trim();
      if (val) map[String(inp.dataset.day)] = val;
    });
    c.remarks = map;
    touch();
    scheduleAnalyze();
    $('#remarks-dialog').close();
    showToast('备注已保存；导出 Excel 时会写入 Remark 栏。', 'ok', 3000);
  }
  function clearRemarkInputs() {
    $$('#remarks-list input[data-day]').forEach((inp) => { inp.value = ''; });
    showToast('已清空输入；点击「保存备注」后生效。', '', 3000);
  }


  /* ------------------------------ PAGE 1 modal ------------------------------ */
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
      const parsed = parsePage1Schedule(input ? input.value : '');
      const label = col === 'sea' ? '海' : '港';
      if (!parsed.ok) return '<span class="p1-total-line is-bad">' + label + '：时间有误</span>';
      return '<span class="p1-total-line"><span class="p1-total-col">' + label + '</span> 工 <b>' + esc(formatPage1Hours(parsed.work)) + 'h</b> / 休 <b>' + esc(formatPage1Hours(parsed.rest)) + 'h</b></span>';
    });
    cell.innerHTML = parts.join('');
  }
  function page1InvalidCount() {
    return $$('#page1-rows input.p1-input').filter(function (inp) { return !parsePage1Schedule(inp.value).ok; }).length;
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
    updatePage1ErrorSummary();
  }
  function updatePage1Field(input) {
    if (!page1Draft) return;
    const i = Number(input.dataset.row);
    const col = input.dataset.col;
    if (!Number.isInteger(i) || !page1Draft.rows[i] || (col !== 'sea' && col !== 'port')) return;
    page1Draft.rows[i][col] = input.value;
    const parsed = parsePage1Schedule(input.value);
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
      const seaParsed = parsePage1Schedule(seaInput ? seaInput.value : '');
      const portParsed = parsePage1Schedule(portInput ? portInput.value : '');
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
  function openPage1Modal() {
    if (!state.data) return;
    const dlg = $('#page1-dialog');
    if (!dlg) return;
    page1Draft = { rows: currentPage1Rows() };
    const seaRadio = $('input[name="page1-prefill-col"][value="sea"]');
    if (seaRadio) seaRadio.checked = true;
    renderPage1Rows();
    const wrap = $('#page1-table-wrap');
    if (wrap) wrap.scrollTop = 0;
    if (!dlg.open) dlg.showModal();
  }
  function savePage1Settings() {
    if (!state.data || !page1Draft) return;
    const v = page1ValidateDraft();
    if (!v.ok) { page1FocusFirstError(v); return; }
    state.data.page1 = page1CanonicalRows(v);
    state.dirty = true;
    state.exportedAt = null;
    state.editVersion += 1;
    invalidateAnalysis();
    const dlg = $('#page1-dialog');
    if (dlg && dlg.open) dlg.close();
    renderAll();
    scheduleAnalyze(30);
    showToast('PAGE 1 排班已保存；未修改任何人员的 V/X 与备注。', 'ok', 3800);
  }
  function resetPage1Draft() {
    page1Draft = { rows: defaultPage1() };
    renderPage1Rows();
    const wrap = $('#page1-table-wrap');
    if (wrap) wrap.scrollTop = 0;
    showToast('已将 PAGE 1 草稿恢复为默认排班；点击“保存设置”后生效。', '', 3600);
  }
  function crewHasAnyMarks(c) { return (c.marks || []).some(function (row) { return /[VX]/.test(String(row || '')); }); }
  function crewHasAnyRemarks(c) { return Object.keys(c.remarks || {}).some(function (k) { return String(c.remarks[k] || '').trim(); }); }
  function crewUnmatchedLabel(c) { return (c.name || '未命名') + '（' + (c.rank || '—') + '）'; }
  function prefillFromPage1(scope) {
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
    const rowByRank = {};
    v.rows.forEach(function (r) { rowByRank[normalizePage1Rank(r.rank)] = r; });
    const matched = [];
    const unmatched = [];
    let viaAb = false;
    targets.forEach(function (c) {
      const key = normalizePage1Rank(c.rank);
      const alias = PAGE1_RANK_ALIASES[key] || key;
      let hit = rowByRank[alias] || null;
      let isAb = false;
      if (!hit && key === 'AB' && rowByRank['AB1']) { hit = rowByRank['AB1']; isAb = true; }
      if (!hit) { unmatched.push(c); return; }
      if (isAb) viaAb = true;
      matched.push({ crew: c, row: hit });
    });
    if (!matched.length) {
      const names = unmatched.map(crewUnmatchedLabel).join('、');
      showToast('未匹配到任何 PAGE 1 职位，未修改数据。' + (names ? '未匹配：' + names : ''), 'error', 6000);
      return;
    }
    const needConfirm = matched.some(function (m) { return crewHasAnyMarks(m.crew) || crewHasAnyRemarks(m.crew); });
    if (needConfirm) {
      const message = '即将按“' + colLabel + '”PAGE 1 排班覆盖 ' + matched.length + ' 名人员的整月 V/X（其中有人已有 V/X 或备注；备注会保留，姓名、职位、工作表不变）。\n\n原有 V/X（含 X 加班）将被替换：工作时段填 V，其余时段为空白休息。\n\n是否继续？';
      if (!window.confirm(message)) return;
    }
    const dim = daysInMonth();
    matched.forEach(function (m) {
      const parsed = col === 'port' ? m.row.portParsed : m.row.seaParsed;
      const slots = parsed.slots;
      m.crew.marks = Array.from({ length: dim }, function () {
        let row = '';
        for (let s = 0; s < 48; s += 1) row += slots.has(s) ? 'V' : '0';
        return row;
      });
    });
    state.data.page1 = page1CanonicalRows(v);
    state.dirty = true;
    state.exportedAt = null;
    state.editVersion += 1;
    invalidateAnalysis();
    const dlg = $('#page1-dialog');
    if (dlg && dlg.open) dlg.close();
    renderAll();
    scheduleAnalyze(30);
    const unmatchedNote = unmatched.length ? '；未匹配已跳过：' + unmatched.map(crewUnmatchedLabel).join('、') : '';
    const abNote = viaAb ? '；通用 AB 暂按 AB1 排班预填，可把职位改为 AB1/AB2/AB3 或在个人记录中改班。' : '';
    showToast('已按' + colLabel + '排班预填 ' + matched.length + ' 名人员的整月 V/X，并保存 PAGE 1 设置' + unmatchedNote + abNote + '。', (unmatched.length || viaAb) ? '' : 'ok', (unmatched.length || viaAb) ? 9500 : 4600);
  }

  /* ------------------------------ rules modal ------------------------------ */
  function buildRulesHtml() {
    const rules = (boot && boot.rules) || {};
    const rest24 = ruleLimit('rest24');
    const rest7d = ruleLimit('rest7d');
    const longRest = ruleLimit('longRest');
    const gapRest = ruleLimit('gapRest');
    const explain = {
      R1: '任意连续 24 小时窗口内，休息时间合计不得少于 ' + rest24 + ' 小时。窗口每 30 分钟滑动一次，仅在本月内滑动，不跨月。',
      R2: '任意连续 7 天（168 小时）窗口内，休息时间合计不得少于 ' + rest7d + ' 小时。仅检查完全落在本月内的 168 小时窗口；不足 7 天的月末剩余时段不单独成窗，也不向前覆盖或跨月拼窗。',
      R4: '任意连续 24 小时窗口内，必须至少有一段与其相交的完整连续休息段，且该完整休息段的长度不得少于 ' + longRest + ' 小时。完整连续休息段按整月内极大连续空白时段计算，不因窗口两端或 24 小时边界裁剪；休息段只要与窗口有交集，就以整段完整长度参与 R4 比较。仅检查完全落在本月内的 24 小时窗口。',
      R5: '整月中相邻两段完整休息段之间的工作间隔不得超过 ' + gapRest + ' 小时。仅统计整月内被两段完整休息段夹住的工作间隔；月首、月末边界单独工作段不按 R5 检查，也不与月外拼接。不足两段完整休息段时无间隔可查，不触发 R5。'
    };
    const titles = { R1: '24小时休息不足', R2: '7天休息不足', R4: '24小时内没有连续 ' + longRest + ' 小时休息', R5: '相邻休息段间隔超过 ' + gapRest + ' 小时' };
    const allowed = ['R1', 'R2', 'R4', 'R5'];
    const fromBoot = Object.keys(rules).filter(function (code) { return allowed.indexOf(code) >= 0; }).sort();
    const codes = fromBoot.length ? fromBoot : allowed;
    const rows = codes.map(function (code) {
      return { letter: code, title: (rules[code] && rules[code].title) || titles[code] || code, text: explain[code] || (rules[code] && rules[code].short) || '' };
    });
    const list = rows.map(function (r) {
      return '<div class="rulebook-item">' +
        '<div class="rulebook-letter">' + r.letter + '</div>' +
        '<div class="rulebook-text"><h4>' + esc(r.title) + '</h4><p>' + esc(r.text) + '</p></div>' +
      '</div>';
    }).join('');
    const label = esc(rulesLabel());
    return '<p class="rulebook-intro">检查只依据每格填写的 V / X 与空白：V、X 都计为工作，空白计为休息（含 30 分钟及更短的零散休息）。每人按所选月份 1 日至月末整月参与检查；24 小时与 7 天窗口均按 30 分钟滑动，仅在本月内滑动，不跨月。红色行标出违规的“锚点日”：R1、R2、R4 为最差窗口的开始日，R5 为工作间隔（相邻完整休息段之间）的开始日；同一行可同时触发多条规则。</p>' +
      '<p class="rulebook-intro"><strong>PAGE 1</strong> 是软件内可编辑的排班模板（按职位，海上 / 在港分别设置），仅作为预填个人 V/X 的来源，不直接参与判定；判定始终基于每个人最终的 V/X 与空白。</p>' +
      '<div class="rulebook-list">' + list + '</div>' +
      '<div class="rulebook-section">' +
        '<h4>判定口径</h4>' +
        '<ul>' +
          '<li><strong>仅看最终 V/X 与空白：</strong>判定始终以每位人员最终的 V/X 与空白为准。PAGE 1 是软件内可编辑的排班模板（按职位、海上 / 在港设置），仅作为“预填当前人员 / 预填全部人员”的来源，不直接参与规则判定；保存 PAGE 1 设置不会修改任何 V/X。导出 Excel 时会包含当前编辑后的 PAGE 1 排班与合计。</li>' +
          '<li><strong>空白与整月：</strong>空白格 = 休息；V/X 格 = 工作（X 同时计为加班）。只检查所选月份已录入的整月时段，不补算月外数据；空白月份全部为休息，不会产生违规。</li>' +
          '<li><strong>完整休息段与窗口：</strong>完整休息段为整月内极大的连续空白时段（含 30 分钟短休），以整月为界、不裁剪。R1/R2 统计窗口内被裁剪后的休息小时合计；R4 只看与 24 小时窗口有交集的完整连续休息段，至少一段的完整长度 ≥ ' + esc(longRest) + 'h（不因窗口边界裁剪）；R5 只看整月内相邻两段完整休息段之间的工作间隔（≤ ' + esc(gapRest) + 'h），月首、月末边界单独工作段不参与。</li>' +
          '<li><strong>人员与 WatchKeeper：</strong>所有在册人员（无论 WatchKeeper 为 Y 或 N）均按同一套规则检查；WatchKeeper 仅用于界面显示并写入 Excel 表头，不参与任何规则或统计判定。</li>' +
          '<li><strong>无独立工时上限：</strong>本程序不设独立的日/周总工时上限；总工作、加班 X、总休息只作信息统计。' + label + ' 均为休息与休息间隔规则，不是对总工时的独立限制。</li>' +
          '<li><strong>法规与公司标准：</strong>上述限值来自公司提供的内部检查口径，参考 MLC 2006 规则 2.3（A2.3）与 STCW 公约 A-VIII/1 的休息要求；船旗国规定、集体协议（CBA）或公司 SMS 可能另有更严或不同的要求。本程序不会自动切换标准，结果仅为内部辅助检查，不构成法律意见或正式合规认定。</li>' +
          '<li><strong>导出与格式：</strong>保留原模板版式、公式、条件格式与保护；界面中的红色警示与原因不写入 Excel。原模板自带公式可能与本界面 ' + label + ' 的完整休息段 / 滚动窗口口径不同，请以人工审核与界面检查结果为准。</li>' +
          '<li><strong>人员与页签：</strong>每人单独一张工作表，按名单顺序；PAGE 1 第一张、PAGE 3 最后一张；文件名为 OM35_工时检查_年-月_船名.xlsx。</li>' +
        '</ul>' +
      '</div>' +
      '<p class="rulebook-foot">提示：本程序仅对填写的 V/X 做自动排查，不替代公司 SMS、船旗国主管机关或港口国监督的正式审核；如对规则口径、船旗/CBA 要求有疑问，请先与管理人员确认。</p>';
  }

  function openRules() {
    const body = $('#rules-body');
    if (body) body.innerHTML = buildRulesHtml();
    const title = $('#rules-title');
    if (title) title.textContent = '规则 ' + rulesLabel() + ' 说明';
    const btn = $('#btn-rules');
    if (btn) btn.textContent = '规则 ' + rulesLabel() + ' 说明';
    const dlg = $('#rules-dialog');
    if (!dlg.open) dlg.showModal();
  }

  /* ------------------------------ export ------------------------------ */
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      try { a.remove(); } catch (_) { /* ignore */ }
      URL.revokeObjectURL(url);
    }, 2500);
  }
  async function handleExport() {
    if (state.exporting || !state.data) return;
    if (state.analyzing || state.analysisError || !isAnalysisFresh()) {
      const why = state.analysisError
        ? '检查失败，请修正数据或重试后再导出。'
        : '正在检查最新修改，请等待检查完成后再导出。';
      showToast(why, 'error', 3600);
      syncExportButton();
      return;
    }
    const versionAtStart = state.editVersion;
    const btn = $('#btn-export');
    state.exporting = true;
    btn.classList.add('is-busy');
    $('#export-label').textContent = '正在生成…';
    updateStatus();
    try {
      const res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.data)
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      const blob = await res.blob();
      let filename = 'OM35_工时检查_' + state.data.year + '-' + PAD(state.data.month) + '.xlsx';
      const header = res.headers.get('X-Export-Filename');
      if (header) {
        try { filename = decodeURIComponent(header); } catch (_) { /* keep fallback */ }
      }
      downloadBlob(blob, filename);
      if (state.editVersion === versionAtStart) {
        state.dirty = false;
        state.exportedAt = new Date();
      }
      const currentAnalysis = freshAnalysis();
      const total = currentAnalysis ? currentAnalysis.totalViolations : null;
      let msg = '已导出：' + filename;
      if (total) msg += '（当前仍有 ' + total + ' 项违规，文件按现有数据生成）';
      if (state.editVersion !== versionAtStart) msg += '；导出期间又有修改，请重新导出。';
      showToast(msg, 'ok', 4600);
    } catch (err) {
      let msg = err && err.message ? err.message : '未知错误';
      if (err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(msg)) {
        msg = '无法连接本地导出服务，请确认程序窗口仍在运行。';
      }
      showToast('导出失败：' + msg, 'error', 5600);
    } finally {
      state.exporting = false;
      btn.classList.remove('is-busy');
      $('#export-label').textContent = '导出 Excel';
      updateStatus();
    }
  }

  /* ------------------------------ grid painting ------------------------------ */
  function finishPaint() {
    if (!painting) return;
    painting = false;
    lastCell = null;
    const grid = $('#grid-scroll');
    if (grid) grid.classList.remove('is-painting');
  }
  function paintCell(td) {
    lastCell = td;
    const c = crew();
    if (!c) return;
    const day = Number(td.dataset.day);
    const slot = Number(td.dataset.slot);
    if (!Number.isInteger(day) || !Number.isInteger(slot) || day < 1 || day > daysInMonth()) return;
    while (c.marks.length < daysInMonth()) c.marks.push('0'.repeat(48));
    let row = String(c.marks[day - 1] || '').padEnd(48, '0');
    const brush = state.brush;
    const current = row[slot] || '0';
    if (current === brush) return;
    row = row.slice(0, slot) + brush + row.slice(slot + 1);
    c.marks[day - 1] = row;
    td.classList.toggle('v', brush === 'V');
    td.classList.toggle('x', brush === 'X');
    td.textContent = brush === 'V' ? 'V' : brush === 'X' ? 'X' : '';
    td.setAttribute('aria-label', cellAriaLabel(day, slot, brush));
    touch();
    scheduleAnalyze();
  }
  function onGridPointerDown(e) {
    const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
    if (!td) return;
    // Touch taps are committed on click so a swipe can scroll the grid
    // without painting the first cell under the finger.
    if (e.pointerType === 'touch') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    painting = true;
    lastCell = null;
    focusGridCell(td, false);
    const grid = $('#grid-scroll');
    if (grid) grid.classList.add('is-painting');
    paintCell(td);
  }
  function onGridPointerOver(e) {
    if (!painting) return;
    const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
    if (!td || td === lastCell) return;
    paintCell(td);
  }
  function onGridPointerUp() { finishPaint(); }

  /* Keyboard entry: Tab/arrows move the active cell; V/X/0 paint it and move on. */
  function gridCellAt(day, slot) {
    const dim = daysInMonth();
    if (!Number.isInteger(day) || !Number.isInteger(slot) || day < 1 || day > dim || slot < 0 || slot > 47) return null;
    return document.querySelector('#schedule-grid td.cell[data-day="' + day + '"][data-slot="' + slot + '"]');
  }
  function revealGridCell(td) {
    const grid = $('#grid-scroll');
    if (!grid) return;
    const cr = td.getBoundingClientRect();
    const gr = grid.getBoundingClientRect();
    const corner = grid.querySelector('.corner');
    const dayHead = grid.querySelector('.day-head');
    const topInset = corner ? Math.max(0, corner.getBoundingClientRect().bottom - gr.top) : 0;
    const leftInset = dayHead ? Math.max(0, dayHead.getBoundingClientRect().right - gr.left) : 0;
    const pad = 4;
    if (cr.left < gr.left + leftInset + pad) grid.scrollLeft -= (gr.left + leftInset + pad - cr.left);
    else if (cr.right > gr.right - pad) grid.scrollLeft += (cr.right - (gr.right - pad));
    if (cr.top < gr.top + topInset + pad) grid.scrollTop -= (gr.top + topInset + pad - cr.top);
    else if (cr.bottom > gr.bottom - pad) grid.scrollTop += (cr.bottom - (gr.bottom - pad));
  }
  function focusGridCell(td, reveal) {
    if (!td) return;
    $$('#schedule-grid td.cell[tabindex="0"]').forEach((el) => { if (el !== td) el.setAttribute('tabindex', '-1'); });
    td.setAttribute('tabindex', '0');
    try { td.focus({ preventScroll: true }); } catch (_) { td.focus(); }
    if (reveal) revealGridCell(td);
  }
  function adjacentCell(td, step) {
    const day = Number(td.dataset.day);
    const slot = Number(td.dataset.slot);
    const next = (day - 1) * 48 + slot + step;
    if (next < 0 || next >= daysInMonth() * 48) return null;
    return gridCellAt(Math.floor(next / 48) + 1, next % 48);
  }
  function onGridKeyDown(e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
    if (!td || !$('#schedule-grid').contains(td)) return;
    const k = e.key.toLowerCase();
    const brushFor = { v: 'V', x: 'X', '0': '0', backspace: '0', delete: '0' };
    if (Object.prototype.hasOwnProperty.call(brushFor, k)) {
      e.preventDefault();
      setBrush(brushFor[k]);
      paintCell(td);
      const next = adjacentCell(td, 1);
      if (next) focusGridCell(next, true);
      return;
    }
    if (k === 'tab') {
      const next = adjacentCell(td, e.shiftKey ? -1 : 1);
      if (!next) return;
      e.preventDefault();
      focusGridCell(next, true);
      return;
    }
    if (k === 'arrowleft' || k === 'arrowright' || k === 'arrowup' || k === 'arrowdown' || k === 'home' || k === 'end') {
      const day = Number(td.dataset.day);
      const slot = Number(td.dataset.slot);
      let nd = day, ns = slot;
      if (k === 'arrowleft') ns = Math.max(0, slot - 1);
      else if (k === 'arrowright') ns = Math.min(47, slot + 1);
      else if (k === 'arrowup') nd = Math.max(1, day - 1);
      else if (k === 'arrowdown') nd = Math.min(daysInMonth(), day + 1);
      else if (k === 'home') ns = 0;
      else if (k === 'end') ns = 47;
      e.preventDefault();
      if (nd !== day || ns !== slot) focusGridCell(gridCellAt(nd, ns), true);
    }
  }

  /* ------------------------------ event wiring ------------------------------ */
  function bindEvents() {
    // ship fields
    $('#ship-name').addEventListener('input', (e) => { if (!state.data) return; state.data.ship.name = e.target.value; touch(); scheduleAnalyze(); });
    $('#ship-imo').addEventListener('input', (e) => { if (!state.data) return; state.data.ship.imo = e.target.value; touch(); scheduleAnalyze(); });
    $('#ship-flag').addEventListener('input', (e) => { if (!state.data) return; state.data.ship.flag = e.target.value; touch(); scheduleAnalyze(); });
    $('#year').addEventListener('change', onMonthChange);
    $('#month').addEventListener('change', onMonthChange);

    // top actions
    $('#btn-sample').addEventListener('click', onLoadSample);
    $('#btn-clear').addEventListener('click', onClearHours);
    $('#btn-export').addEventListener('click', handleExport);
    $('#btn-rules').addEventListener('click', openRules);
    $('#btn-page1').addEventListener('click', openPage1Modal);

    // roster / crew
    $('#roster-list').addEventListener('click', (e) => {
      const btn = e.target.closest('.roster-item');
      if (!btn) return;
      selectCrew(Number(btn.dataset.index), { filter: 'selected' });
    });
    $('#btn-add-crew').addEventListener('click', () => openCrewModal('add'));
    $('#btn-edit').addEventListener('click', () => openCrewModal('edit'));
    $('#btn-delete').addEventListener('click', () => deleteCrew(state.selected));
    $('#btn-remarks').addEventListener('click', openRemarksModal);
    $('.crew-title-line').addEventListener('click', (e) => {
      if (e.target.closest('[data-scroll-reasons]')) {
        state.reasonsFilter = 'selected';
        renderReasons();
        scrollToReasons();
      }
    });

    // toolbar
    $('.brush-group').addEventListener('click', (e) => {
      const btn = e.target.closest('.brush-btn');
      if (!btn) return;
      setBrush(btn.getAttribute('data-brush'));
    });

    // reasons
    $('#reasons-filter-selected').addEventListener('click', () => setReasonsFilter('selected'));
    $('#reasons-filter-all').addEventListener('click', () => setReasonsFilter('all'));
    const ruleSel = $('#reasons-rule-filter');
    if (ruleSel) ruleSel.addEventListener('change', () => {
      state.rulesFilter = ruleSel.value || 'all';
      renderReasons();
    });
    $('#reasons-body').addEventListener('click', (e) => {
      if (e.target.closest('[data-retry-analysis]')) {
        scheduleAnalyze(0);
        return;
      }
      const card = e.target.closest('.reason-card');
      if (card) {
        const idx = Number(card.dataset.crewIndex);
        const day = Number(card.dataset.day);
        selectCrew(idx, { filter: 'selected', scrollDay: day });
        return;
      }
      const group = e.target.closest('.reason-group-head');
      if (group) {
        selectCrew(Number(group.dataset.crewIndex), { filter: 'selected' });
      }
    });
    $('#reasons-body').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.reason-card');
      if (!card) return;
      e.preventDefault();
      const idx = Number(card.dataset.crewIndex);
      const day = Number(card.dataset.day);
      selectCrew(idx, { filter: 'selected', scrollDay: day });
    });

    // grid painting
    const gridScroll = $('#grid-scroll');
    gridScroll.addEventListener('pointerdown', onGridPointerDown);
    gridScroll.addEventListener('keydown', onGridKeyDown);
    gridScroll.addEventListener('click', (e) => {
      const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
      if (td) { focusGridCell(td, false); paintCell(td); }
    });
    gridScroll.addEventListener('pointerover', onGridPointerOver);
    window.addEventListener('pointerup', onGridPointerUp, true);
    window.addEventListener('pointercancel', onGridPointerUp, true);
    window.addEventListener('blur', finishPaint);

    // dialogs: close buttons + backdrop
    ['#crew-dialog', '#remarks-dialog', '#page1-dialog', '#rules-dialog'].forEach((sel) => {
      const dlg = $(sel);
      if (!dlg) return;
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg || (e.target.closest && e.target.closest('[data-close]'))) dlg.close();
      });
    });

    // crew form
    $('#crew-form').addEventListener('submit', submitCrewForm);
    $('#crew-form').addEventListener('input', () => clearCrewError());
    $('#f-rank').addEventListener('input', updateSuggestedSheet);
    $('#f-name').addEventListener('input', updateSuggestedSheet);
    $('#f-sheet').addEventListener('input', () => { state.sheetTouched = true; });
    $('#crew-delete').addEventListener('click', () => {
      if (state.modalMode === 'edit') deleteCrew(state.editingIndex);
    });

    // remarks form
    $('#remarks-form').addEventListener('submit', submitRemarks);
    $('#remarks-clear-btn').addEventListener('click', clearRemarkInputs);

    // PAGE 1 schedule template modal
    $('#page1-form').addEventListener('submit', (e) => { e.preventDefault(); savePage1Settings(); });
    $('#page1-reset').addEventListener('click', resetPage1Draft);
    $('#page1-prefill-current').addEventListener('click', () => prefillFromPage1('current'));
    $('#page1-prefill-all').addEventListener('click', () => prefillFromPage1('all'));
    $('#page1-rows').addEventListener('input', (e) => {
      const input = e.target && e.target.closest ? e.target.closest('input.p1-input') : null;
      if (input) updatePage1Field(input);
    });

    // keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('dialog[open]')) return;
      const k = e.key.toLowerCase();
      if (k === 'v') { setBrush('V'); e.preventDefault(); }
      else if (k === 'x') { setBrush('X'); e.preventDefault(); }
      else if (k === '0' || k === 'backspace' || k === 'delete') { setBrush('0'); e.preventDefault(); }
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.data && (state.dirty || state.exporting)) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
      return undefined;
    });
  }

  /* ------------------------------ init ------------------------------ */
  async function init() {
    try {
      const res = await fetch('/api/bootstrap', { cache: 'no-store' });
      if (!res.ok) throw new Error(await errorMessage(res));
      boot = await res.json();
      if (!boot || !boot.sample || !Array.isArray(boot.sample.crew) || !boot.sample.crew.length) {
        throw new Error('基础数据格式不正确。');
      }
    } catch (err) {
      const msg = (err && err.message) ? err.message : '未知错误';
      showFatal('无法载入基础数据：' + msg + '\n\n请确认已通过随附的启动程序打开本页面（默认 http://127.0.0.1:8765），不要直接双击 index.html。');
      return;
    }
    fillYearOptions();
    fillMonthOptions();
    populateRankDatalist();
    populateRuleFilter();
    $('#btn-rules').textContent = '规则 ' + rulesLabel() + ' 说明';
    $('#rules-title').textContent = '规则 ' + rulesLabel() + ' 说明';
    $('#btn-sample').title = '重新载入内置示例（' + boot.sample.ship.name + ' / ' + boot.sample.year + '-' + PAD(boot.sample.month) + '）';
    const foot = $('#reasons-foot');
    if (foot) foot.innerHTML = rulesFootHtml();
    bindEvents();

    state.data = deepClone(boot.sample);
    state.data.page1 = defaultPage1();
    state.data.crew.forEach((c) => {
      c.remarks = c.remarks || {};
      c.marks = Array.isArray(c.marks) ? c.marks : [];
    });
    state.selected = 2 < state.data.crew.length ? 2 : 0; // show a violating crew on first load
    state.brush = 'V';
    state.reasonsFilter = 'all';
    state.analyzing = true;
    state.analysis = null;
    state.analysisError = null;
    state.lastAnalyzeAt = null;
    renderAll();
    scheduleAnalyze(40);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
