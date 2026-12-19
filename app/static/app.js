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
    exporting: false,
    reasonsFilter: 'all',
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
    if (!state.analysis || !Array.isArray(state.analysis.crew)) return null;
    return state.analysis.crew[index] || null;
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
  function invalidateAnalysis() {
    state.analysis = null;
    state.analysisError = null;
  }
  function touch(invalidate) {
    state.dirty = true;
    state.exportedAt = null;
    state.editVersion += 1;
    if (invalidate) invalidateAnalysis();
    updateStatus();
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
      if (state.analysisError) badge = '<span class="roster-badge pending" title="检查失败">!</span>';
      else if (!res) badge = '<span class="roster-badge pending" title="检查中">…</span>';
      else if (res.violations.length) badge = `<span class="roster-badge bad" title="${res.violations.length} 项违规">${res.violations.length}</span>`;
      else badge = '<span class="roster-badge ok" title="本页合规">✓</span>';
      const active = i === state.selected;
      html += `<button type="button" class="roster-item${active ? ' active' : ''}" data-index="${i}" title="切换至 ${esc(c.name)}" aria-current="${active ? 'true' : 'false'}">
        <span class="roster-avatar">${esc(rankAbbr(c.rank, c.sheet))}</span>
        <span class="roster-text">
          <span class="r-name">${esc(c.name)}</span>
          <span class="r-sub">${esc(c.rank)} · ${PAD(c.startDay)}–${PAD(c.endDay)}${c.watchkeeper ? ' · 值班' : ''}</span>
        </span>
        ${badge}
      </button>`;
    });
    list.innerHTML = html;
    list.scrollTop = scrollTop;
  }

  /* ------------------------------ rendering: crew head ------------------------------ */
  function renderCrewMeta() {
    const c = crew();
    if (!c) return;
    $('#crew-avatar').textContent = rankAbbr(c.rank, c.sheet);
    $('#crew-name').textContent = c.name;
    $('#crew-rank').textContent = c.rank;
    $('#crew-sheet').textContent = '工作表：' + String(c.sheet || '').trim();
    $('#crew-watch').textContent = 'WatchKeeper：' + (c.watchkeeper ? 'Y（值班）' : 'N（不值班）');
    $('#crew-range').textContent = '在船日期：' + PAD(c.startDay) + '–' + PAD(c.endDay) + ' 日';

    const res = resultFor(state.selected);
    const chip = $('#crew-violation-chip');
    if (state.analysisError) {
      chip.className = 'chip chip-error';
      chip.innerHTML = '检查失败';
      chip.removeAttribute('data-scroll-reasons');
    } else if (state.analyzing || !state.analysis) {
      chip.className = 'chip chip-pending';
      chip.innerHTML = '检查中…';
      chip.removeAttribute('data-scroll-reasons');
    } else if (res && res.violations.length === 0) {
      chip.className = 'chip chip-ok';
      chip.innerHTML = '✓ 本页合规';
      chip.removeAttribute('data-scroll-reasons');
    } else if (res) {
      chip.className = 'chip chip-bad';
      chip.innerHTML = '本页 ' + res.violations.length + ' 项违规 · 查看原因';
      chip.setAttribute('data-scroll-reasons', '1');
    } else {
      chip.className = 'chip chip-pending';
      chip.innerHTML = '检查中…';
      chip.removeAttribute('data-scroll-reasons');
    }

    const statsBox = $('#crew-stats');
    if (!res) {
      statsBox.innerHTML = '<span class="stats-empty">统计将在检查完成后显示。</span>';
    } else {
      const s = res.stats || {};
      const t = s.totals || {};
      const stat = (label, value, warn) => `<span class="stat${warn ? ' is-warn' : ''}"><b>${fmtH(value)}h</b>${label}</span>`;
      const warnA = res.violations.some((v) => v.rule === 'A');
      const warnB = res.violations.some((v) => v.rule === 'B');
      const warnC = res.violations.some((v) => v.rule === 'C');
      const warnD = res.violations.some((v) => v.rule === 'D');
      const warnE = res.violations.some((v) => v.rule === 'E');
      statsBox.innerHTML = [
        `<span class="stat"><b>${fmtH(t.work)}h</b>总工作</span>`,
        `<span class="stat"><b>${fmtH(t.overtime)}h</b>加班 X</span>`,
        stat('最长连续工作', s.maxWorkStretch, warnE && s.maxWorkStretch > (boot && boot.limits ? boot.limits.workStretch : 14)),
        stat('24h 最低休息', s.minRest24, warnA),
        stat('7天最低休息', s.minRest7d, warnB)
      ].join('');
    }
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
  function renderGrid() {
    const c = crew();
    const table = $('#schedule-grid');
    if (!c || !table) return;
    const dim = daysInMonth();
    let html = renderGridHead() + '<tbody>';
    for (let day = 1; day <= dim; day += 1) {
      const active = day >= c.startDay && day <= c.endDay;
      const row = String((c.marks && c.marks[day - 1]) || '').padEnd(48, '0');
      let cells = '';
      for (let slot = 0; slot < 48; slot += 1) {
        const ch = active ? (row[slot] || '0') : '0';
        let cls = 'cell ' + (slot % 2 === 0 ? 'slot-even' : 'slot-odd');
        if (ch === 'V') cls += ' v';
        else if (ch === 'X') cls += ' x';
        cells += `<td class="${cls}" data-day="${day}" data-slot="${slot}">${ch === 'V' ? 'V' : ch === 'X' ? 'X' : ''}</td>`;
      }
      html += `<tr class="day-row${active ? '' : ' row-inactive'}" data-day="${day}">
        <th class="day-head" scope="row"><div class="day-inner"><span class="dnum">${PAD(day)}</span><span class="dow">${weekdayOf(day)}</span><span class="dflag" aria-hidden="true"></span></div></th>${cells}</tr>`;
    }
    html += '</tbody>';
    table.innerHTML = html;
    applyRowHighlights();
  }
  function applyRowHighlights() {
    const res = resultFor(state.selected);
    const map = (res && res.rowRules) || {};
    $$('#schedule-grid tbody tr[data-day]').forEach((tr) => {
      const day = Number(tr.dataset.day);
      const rules = map[String(day)] || map[day] || [];
      const bad = rules.length > 0;
      tr.classList.toggle('row-bad', bad);
      const flag = tr.querySelector('.dflag');
      if (flag) {
        flag.textContent = bad ? '!' : '';
        flag.title = bad ? ('违规规则：' + rules.join(' / ')) : '';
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
    const meta = v.kind === 'split'
      ? `最长两段：${fmtH(v.top1)}h + ${fmtH(v.top2)}h = ${fmtH(v.actual)}h（需 ≥${fmtH(v.limit)}h，且一段 ≥6h）`
      : '';
    const shortDate = String(v.date || '').slice(5);
    return `<article class="reason-card" data-crew-index="${index}" data-day="${v.day}" tabindex="0" role="button" aria-label="规则 ${esc(v.rule)}：${esc(v.title)}，${esc(v.date || '')}，点击跳到对应人员与行">
      <div class="reason-top">
        <span class="rule-chip">${esc(v.rule)}</span>
        <span class="reason-title">${esc(v.title)}</span>
        <span class="day-chip" title="${esc(v.date || '')}">${esc(shortDate)}</span>
      </div>
      <p class="reason-text">${esc(v.text)}</p>
      ${meta ? `<div class="reason-meta">${esc(meta)}</div>` : ''}
    </article>`;
  }
  function renderReasons() {
    const body = $('#reasons-body');
    if (!body || !state.data) return;
    const filter = state.reasonsFilter;
    const sel = resultFor(state.selected);
    const selCount = sel ? sel.violations.length : null;
    const allCount = state.analysis ? state.analysis.totalViolations : null;
    const btnSel = $('#reasons-filter-selected');
    const btnAll = $('#reasons-filter-all');
    btnSel.classList.toggle('active', filter === 'selected');
    btnAll.classList.toggle('active', filter === 'all');
    btnSel.setAttribute('aria-selected', filter === 'selected' ? 'true' : 'false');
    btnAll.setAttribute('aria-selected', filter === 'all' ? 'true' : 'false');
    $('#reason-count-selected').textContent = state.analysisError ? '!' : (selCount === null ? '…' : String(selCount));
    $('#reason-count-all').textContent = state.analysisError ? '!' : (allCount === null ? '…' : String(allCount));

    if (state.analysisError) {
      body.classList.remove('is-pending');
      body.innerHTML = emptyState('error', '检查失败', '当前数据未通过检查，请根据提示修改后重试。', state.analysisError);
      return;
    }
    if (!state.analysis) {
      body.classList.remove('is-pending');
      body.innerHTML = emptyState('loading', '正在检查', '正在按规则 A–E 检查所有在船日期与滚动窗口。');
      return;
    }
    body.classList.toggle('is-pending', !!state.analyzing);

    let html = '';
    if (filter === 'selected') {
      if (!sel) {
        html = emptyState('loading', '正在检查', '稍候，正在检查当前人员。');
      } else if (sel.violations.length === 0) {
        html = emptyState('ok', '本页合规', '当前人员所有 24 小时 / 7 天窗口与休息分段均符合 A–E。');
      } else {
        html = sel.violations.map((v) => violationCard(v, state.selected)).join('');
      }
    } else {
      const groups = state.analysis.crew.map((c, i) => ({ c: c, i: i })).filter((x) => x.c.violations.length > 0);
      if (!groups.length) {
        html = emptyState('ok', '全部人员合规', '所有人员的 24 小时 / 7 天窗口与休息分段均符合 A–E。');
      } else {
        html = groups.map((g) => {
          const c = g.c;
          return `<button type="button" class="reason-group-head" data-crew-index="${g.i}" title="切换至 ${esc(c.name)}">
            <span class="grp-left"><span class="grp-sheet">${esc(String(c.sheet || '').trim())}</span><span class="grp-name">${esc(c.name)}</span></span>
            <span class="grp-count">${c.violations.length} 项</span>
          </button>` + c.violations.map((v) => violationCard(v, g.i)).join('');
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
    let cls = 'is-pending';
    let text = '正在检查…';
    if (state.analysisError) {
      cls = 'is-error';
      text = '检查失败';
    } else if (state.analyzing || !state.analysis) {
      cls = 'is-pending';
      text = '正在检查…';
    } else if (state.analysis.totalViolations > 0) {
      cls = 'is-bad';
      text = state.analysis.totalViolations + ' 项违规 · 涉及 ' + state.analysis.crewsWithViolations + ' 人';
    } else {
      cls = 'is-ok';
      text = '全部合规';
    }
    pill.className = 'summary-pill ' + cls;
    pill.innerHTML = '<span class="dot"></span><span>' + esc(text) + '</span>';

    const timeEl = $('#analysis-time');
    if (timeEl) {
      if (state.analyzing) timeEl.textContent = '正在检查…';
      else if (state.analysisError) timeEl.textContent = '检查失败';
      else if (state.analysis && state.lastAnalyzeAt) timeEl.textContent = '最近检查 ' + timeHMS(state.lastAnalyzeAt);
      else timeEl.textContent = '—';
    }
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
    const wasIdle = !state.analyzing || !!state.analysisError;
    state.analyzing = true;
    state.analysisError = null;
    if (wasIdle) {
      updateStatus();
      renderSummary();
    }
    const seq = state.analysisSeq;
    analyzeTimer = window.setTimeout(() => { runAnalyze(seq); }, delay === undefined ? 260 : delay);
  }
  async function runAnalyze(seq) {
    const snapshot = deepClone(state.data);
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
    if (seq !== state.analysisSeq) return; // a newer edit is already queued
    if (error) {
      state.analysis = null;
      state.analysisError = error;
      state.lastAnalyzeAt = null;
    } else {
      state.analysis = analysis;
      state.analysisError = null;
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
    if (marks) {
      const ok = window.confirm(`切换至 ${newYear} 年 ${newMonth} 月将清空所有人员的 V/X 记录（人员、船舶信息和备注保留）。\n\n是否继续？`);
      if (!ok) { syncMonthSelects(); return; }
    }
    const dim = new Date(Date.UTC(newYear, newMonth, 0)).getUTCDate();
    state.data.year = newYear;
    state.data.month = newMonth;
    state.data.crew.forEach((c) => {
      const start = Math.min(c.startDay, dim);
      const end = Math.min(c.endDay, dim);
      c.startDay = start;
      c.endDay = Math.max(start, end);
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
    if (state.dirty) {
      const ok = window.confirm('载入示例将覆盖当前所有编辑（船舶信息、人员、V/X 与备注），是否继续？');
      if (!ok) return;
    }
    state.data = deepClone(boot.sample);
    state.selected = 0;
    state.brush = 'V';
    state.dirty = false;
    state.exportedAt = null;
    state.editVersion += 1;
    state.reasonsFilter = 'all';
    state.lastAnalyzeAt = null;
    invalidateAnalysis();
    renderAll();
    scheduleAnalyze(30);
    showToast('已载入示例数据：ASL HAIPHONG / 2026-11。', 'ok', 3200);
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
  function fillDaySelects(dim) {
    const opts = [];
    for (let d = 1; d <= dim; d += 1) opts.push(`<option value="${d}">${PAD(d)} 日</option>`);
    const html = opts.join('');
    $('#f-start').innerHTML = html;
    $('#f-end').innerHTML = html;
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
    state.editingIndex = state.modalMode === 'edit' ? state.selected : -1;
    state.sheetTouched = state.modalMode === 'edit';
    const dim = daysInMonth();
    fillDaySelects(dim);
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
      $('#f-start').value = '1';
      $('#f-end').value = String(dim);
      $('#crew-delete').disabled = false;
    } else {
      const c = crew();
      if (!c) return;
      $('#f-rank').value = c.rank;
      $('#f-name').value = c.name;
      $('#f-sheet').value = String(c.sheet || '').trim();
      $('#f-watch').value = c.watchkeeper ? '1' : '0';
      $('#f-start').value = String(Math.min(c.startDay, dim));
      $('#f-end').value = String(Math.min(c.endDay, dim));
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
      watchkeeper: $('#f-watch').value === '1',
      startDay: Number($('#f-start').value),
      endDay: Number($('#f-end').value)
    };
  }
  function validateCrewForm(v, selfIndex) {
    const dim = daysInMonth();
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
    if (!Number.isInteger(v.startDay) || v.startDay < 1 || v.startDay > dim) return { field: '#f-start', message: '上船日无效，请重新选择。' };
    if (!Number.isInteger(v.endDay) || v.endDay < 1 || v.endDay > dim) return { field: '#f-end', message: '下船日无效，请重新选择。' };
    if (v.startDay > v.endDay) return { field: '#f-start', message: '上船日不能晚于下船日。' };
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
        startDay: v.startDay, endDay: v.endDay,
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
      c.startDay = v.startDay;
      c.endDay = v.endDay;
      const rows = [];
      for (let d = 1; d <= dim; d += 1) {
        const inRange = d >= c.startDay && d <= c.endDay;
        const oldRow = String((c.marks && c.marks[d - 1]) || '');
        rows.push(inRange && oldRow.length === 48 ? oldRow : '0'.repeat(48));
      }
      c.marks = rows;
      const kept = {};
      Object.keys(c.remarks || {}).forEach((k) => {
        const d = Number(k);
        if (d >= c.startDay && d <= c.endDay) kept[String(d)] = c.remarks[k];
      });
      c.remarks = kept;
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
    for (let d = c.startDay; d <= c.endDay && d <= dim; d += 1) {
      const remark = (c.remarks && c.remarks[String(d)]) || '';
      rows.push(`<label class="remark-row">
        <span>${PAD(d)} ${weekdayOf(d)}</span>
        <input type="text" data-day="${d}" maxlength="500" value="${esc(remark)}" placeholder="航行 / 作业 / 港口备注（可选）" autocomplete="off">
      </label>`);
    }
    $('#remarks-list').innerHTML = rows.join('') || '<div class="empty-state"><p>当前人员没有在船日期，无需填写备注。</p></div>';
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
    $('#remarks-dialog').close();
    showToast('备注已保存；导出 Excel 时会写入 Remark 栏。', 'ok', 3000);
  }
  function clearRemarkInputs() {
    $$('#remarks-list input[data-day]').forEach((inp) => { inp.value = ''; });
    showToast('已清空输入；点击「保存备注」后生效。', '', 3000);
  }

  /* ------------------------------ rules modal ------------------------------ */
  function buildRulesHtml() {
    const L = (boot && boot.limits) || {};
    const rows = [
      { letter: 'A', title: '24 小时休息下限', text: `任意连续 24 小时窗口内，休息时间不少于 ${L.rest24} 小时。休息 = 空白格，V/X 均计为工作；该窗口内工作也不得超过 14 小时（规则 C 为同一窗口的互补表述）。` },
      { letter: 'B', title: '7 天休息下限', text: `任意连续 7 天（168 小时）窗口内，休息时间不少于 ${L.rest7d} 小时。` },
      { letter: 'C', title: '24 小时工作上限', text: `任意连续 24 小时窗口内，工作时间不超过 ${L.work24} 小时；其中 V 为正常工时、X 为加班工时，均计入工作。` },
      { letter: 'D', title: '7 天工作上限', text: `任意连续 7 天窗口内，工作时间不超过 ${L.work7d} 小时。` },
      { letter: 'E', title: '休息分段与连续工作', text: `① 相邻休息段之间的连续工作（含 V/X 连续段）不得超过 ${L.workStretch} 小时。② 任意连续 24 小时窗口内，至少 10 小时休息应由最长两段组成，且最长一段不少于 ${L.longRest} 小时；更短的零散休息不改变结论。` }
    ];
    const list = rows.map((r) => `<div class="rulebook-item">
      <div class="rulebook-letter">${r.letter}</div>
      <div class="rulebook-text"><h4>${esc(r.title)}</h4><p>${esc(r.text)}</p></div>
    </div>`).join('');
    return `<p class="rulebook-intro">检查只依据每格填写的 V / X 与空白：V、X 都算工作，空白算休息。24 小时与 7 天窗口均按 30 分钟滑动；红色行表示违规规则的起始日期，点击下方“违规原因”卡片可跳到对应人员与行。</p>
      <div class="rulebook-list">${list}</div>
      <div class="rulebook-section">
        <h4>判定口径</h4>
        <ul>
          <li><strong>仅看 V/X：</strong>不读取 PAGE 1 排班与节假日，PAGE 1 不参与自动检查。船名、IMO、船旗会同步写入 PAGE 1 与各人员表头，其余 PAGE 1 内容与 PAGE 3 由人工在 Excel 中填写。</li>
          <li><strong>滑动窗口：</strong>24 小时窗口以每 30 分钟为起点连续滑动，7 天窗口同理；跨月不检查。在船不足 7 天时，B/D 不做 7 天判定，Excel 的 7 天休息列按实际在船天数合计。</li>
          <li><strong>违规日期：</strong>A–D 记为最差窗口的起始日；E 的连续工作超时记为超时工作开始日；E 的休息分段记为最差窗口的起始日；同一行可同时触发多条规则。</li>
          <li><strong>E 的分段口径：</strong>按与窗口相交的连续休息段长度，取最长两段合计判断（合计 ≥10h 且最长一段 ≥6h）；并非按所有零散休息段严格计数。若需按全部休息段严格计数，请先与管理人员确认后调整。</li>
          <li><strong>导出与格式：</strong>保留原模板版式、公式和条件格式；界面中的红色警示与原因不写入 Excel，请以人工审核与界面检查结果为准。</li>
          <li><strong>人员与页签：</strong>每人单独一张工作表，按名单顺序；PAGE 1 第一张、PAGE 3 最后一张；文件名为 OM35_工时检查_年-月_船名.xlsx。</li>
        </ul>
      </div>
      <p class="rulebook-foot">提示：本程序仅对填写的 V/X 做工时与休息合规检查，不替代公司 SMS、船旗国主管机关或港口国监督的正式审核；规则口径以公司规定为准。</p>`;
  }
  function openRules() {
    const body = $('#rules-body');
    if (body) body.innerHTML = buildRulesHtml();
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
    const versionAtStart = state.editVersion;
    const btn = $('#btn-export');
    state.exporting = true;
    btn.disabled = true;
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
      const total = state.analysis ? state.analysis.totalViolations : null;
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
      btn.disabled = false;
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
    if (!Number.isInteger(day) || !Number.isInteger(slot) || day < c.startDay || day > c.endDay) return;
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
    touch();
    scheduleAnalyze();
  }
  function onGridPointerDown(e) {
    const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
    if (!td) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (td.closest('.row-inactive')) return;
    e.preventDefault();
    painting = true;
    lastCell = null;
    const grid = $('#grid-scroll');
    if (grid) grid.classList.add('is-painting');
    paintCell(td);
  }
  function onGridPointerOver(e) {
    if (!painting) return;
    const td = e.target && e.target.closest ? e.target.closest('td.cell') : null;
    if (!td || td === lastCell) return;
    if (td.closest('.row-inactive')) return;
    paintCell(td);
  }
  function onGridPointerUp() { finishPaint(); }

  /* ------------------------------ event wiring ------------------------------ */
  function bindEvents() {
    // ship fields
    $('#ship-name').addEventListener('input', (e) => { if (!state.data) return; state.data.ship.name = e.target.value; touch(); });
    $('#ship-imo').addEventListener('input', (e) => { if (!state.data) return; state.data.ship.imo = e.target.value; touch(); });
    $('#ship-flag').addEventListener('input', (e) => { if (!state.data) return; state.data.ship.flag = e.target.value; touch(); });
    $('#year').addEventListener('change', onMonthChange);
    $('#month').addEventListener('change', onMonthChange);

    // top actions
    $('#btn-sample').addEventListener('click', onLoadSample);
    $('#btn-clear').addEventListener('click', onClearHours);
    $('#btn-export').addEventListener('click', handleExport);
    $('#btn-rules').addEventListener('click', openRules);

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
    $('#reasons-body').addEventListener('click', (e) => {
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
    gridScroll.addEventListener('pointerover', onGridPointerOver);
    window.addEventListener('pointerup', onGridPointerUp, true);
    window.addEventListener('pointercancel', onGridPointerUp, true);
    window.addEventListener('blur', finishPaint);

    // dialogs: close buttons + backdrop
    ['#crew-dialog', '#remarks-dialog', '#rules-dialog'].forEach((sel) => {
      const dlg = $(sel);
      if (!dlg) return;
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg || (e.target.closest && e.target.closest('[data-close]'))) dlg.close();
      });
    });

    // crew form
    $('#crew-form').addEventListener('submit', submitCrewForm);
    $('#crew-form').addEventListener('input', (e) => {
      if (e.target && e.target.id !== 'f-sheet') clearCrewError();
      else clearCrewError();
    });
    $('#f-rank').addEventListener('input', updateSuggestedSheet);
    $('#f-name').addEventListener('input', updateSuggestedSheet);
    $('#f-sheet').addEventListener('input', () => { state.sheetTouched = true; });
    $('#crew-delete').addEventListener('click', () => {
      if (state.modalMode === 'edit') deleteCrew(state.editingIndex);
    });

    // remarks form
    $('#remarks-form').addEventListener('submit', submitRemarks);
    $('#remarks-clear-btn').addEventListener('click', clearRemarkInputs);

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
      if (state.data && state.dirty) {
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
    bindEvents();

    state.data = deepClone(boot.sample);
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
