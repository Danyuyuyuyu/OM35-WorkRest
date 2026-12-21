/* Roster list and brush toolbar views. */
import { $, $$, esc } from '../core/dom.js';
import { state } from '../core/store.js';
import { resultFor, visibleViolations } from '../analysis-state.js';
import { rankAbbr } from '../domain/roster.js';

export function renderRoster() {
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

export function renderToolbar() {
  $$('.brush-btn').forEach((btn) => {
    const active = btn.getAttribute('data-brush') === state.brush;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}
export function setBrush(brush) {
  if (['V', 'X', '0'].indexOf(brush) < 0) return;
  state.brush = brush;
  renderToolbar();
}
