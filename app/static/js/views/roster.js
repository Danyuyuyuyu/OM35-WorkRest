import { tr } from '../core/i18n.js';
/* Roster list and undo toolbar views. */
import { $, prefersReducedMotion, updateValue } from '../core/dom.js';
import { canRestore } from '../core/history.js';
import { state, crew, boot } from '../core/store.js';
import { resultFor, visibleViolations } from '../analysis-state.js';
import { rankAbbr } from '../domain/roster.js';

function setText(el, value) {
  if (el.textContent !== value) el.textContent = value;
}

export function renderRoster() {
  const list = $('#roster-list');
  if (!list || !state.data) return;
  $('#crew-count').textContent = state.data.crew.length;
  const previous = $('.roster-item.active', list);
  const oldRect = previous && previous !== list.children[state.selected] ? previous.getBoundingClientRect() : null;
  while (list.children.length > state.data.crew.length) list.lastElementChild.remove();
  state.data.crew.forEach((c, i) => {
    let item = list.children[i];
    if (!item) {
      item = document.createElement('button');
      item.type = 'button';
      item.className = 'roster-item';
      item.dataset.index = i;
      item.innerHTML = '<span class="roster-avatar"></span><span class="roster-text"><span class="r-name"></span><span class="r-sub"></span></span><span class="roster-badge"></span>';
      list.append(item);
    }
    setText($('.roster-avatar', item), rankAbbr(c.rank, c.sheet));
    setText($('.r-name', item), c.name);
    setText($('.r-sub', item), c.rank + (c.watchkeeper ? tr(' · 值班', ' · Watch') : tr(' · 不值班', ' · No watch')));
    item.title = c.name + ' · ' + c.rank + tr('（WatchKeeper 仅显示，不参与检查）', ' (watch status does not affect checks)');
    item.classList.toggle('active', i === state.selected);
    item.setAttribute('aria-current', String(i === state.selected));
    const res = resultFor(i);
    const count = visibleViolations(res?.violations).length;
    const badge = $('.roster-badge', item);
    badge.className = 'roster-badge ' + (!res ? 'pending' : count ? 'bad' : 'ok');
    updateValue(badge, !res ? (state.analysisError ? '!' : '—') : count ? String(count) : '✓');
    badge.setAttribute('aria-busy', String(state.pendingCrew.has(c)));
    badge.title = state.analysisError ? tr('检查失败', 'Check failed') : !res ? '—' : count ? count + tr(' 项违规', count === 1 ? ' finding' : ' findings') : tr('本页未检出违规（仅内置规则自动检查）', 'No findings under built-in checks');
    item.setAttribute('aria-label', c.rank + ' ' + c.name + ' · ' + badge.title);
  });
  const active = list.children[state.selected];
  if (active && previous !== active) {
    const box = list.getBoundingClientRect();
    const r = active.getBoundingClientRect();
    if (r.left < box.left) list.scrollLeft += r.left - box.left - 3;
    else if (r.right > box.right) list.scrollLeft += r.right - box.right + 3;
    if (r.top < box.top) list.scrollTop += r.top - box.top - 3;
    else if (r.bottom > box.bottom) list.scrollTop += r.bottom - box.bottom + 3;
    if (oldRect && !prefersReducedMotion()) {
      const dx = oldRect.left - r.left, dy = oldRect.top - r.top;
      if (Math.abs(dx) < box.width && Math.abs(dy) < box.height) {
        active.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }],
          { duration: 160, easing: 'ease-out', pseudoElement: '::before' });
      }
    }
  }
  const addBtn = $('#btn-add-crew');
  if (addBtn) {
    const full = state.data.crew.length >= boot.input.maxCrew;
    addBtn.disabled = full;
    addBtn.title = full ? tr('人员数量已达 ' + boot.input.maxCrew + ' 人上限', `Limit of ${boot.input.maxCrew} crew reached`) : tr('添加人员', 'Add crew member');
  }
}

export function renderHistory() {
  $('#btn-undo').disabled = !canRestore(crew(), 'undo');
  $('#btn-redo').disabled = !canRestore(crew(), 'redo');
}
