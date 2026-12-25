import { tr } from '../core/i18n.js';
import { $, $$ } from '../core/dom.js';
import { checkHealth } from '../core/api.js';

let online = null;

export function renderServiceStatus() {
  const badge = $('#service-status');
  const text = online === null ? tr('正在连接','Connecting…')
    : online ? tr('已连接','Connected') : tr('连接中断','Disconnected');
  if (badge.textContent === text) return;
  badge.textContent = text;
  badge.dataset.state = online === null ? 'pending' : online ? 'online' : 'offline';
  badge.title = online === false
    ? tr('请保留当前页面，检查这台电脑上的 OM 35 是否还在运行。重新连接后，请查看左下角的保存状态。','Cannot reach OM 35. Keep this page open and check the save status after reconnection.')
    : tr('这里显示与这台电脑上 OM 35 程序的连接情况。无需连接互联网。','Local OM 35 service status, independent of internet access');
}

function monitorService() {
  const offline = $('#offline-dialog');
  const retry = $('#offline-retry');
  $('#offline-dismiss').onclick = () => offline.close();
  retry.onclick = probe;
  let timer, busy = false, warned = false;
  async function probe() {
    clearTimeout(timer);
    if (document.hidden || busy) return;
    busy = true;
    const reconnect = online === false;
    retry.disabled = true;
    online = await checkHealth();
    retry.disabled = false;
    if (online && offline.open) offline.close();
    if (online) warned = false;
    if (!online && !warned && !$('#app').inert) {
      warned = true;
      offline.showModal();
    }
    if (reconnect && online) document.dispatchEvent(new Event('om35-reconnected'));
    busy = false;
    renderServiceStatus();
    if (!document.hidden) timer = setTimeout(probe, 5000);
  }
  renderServiceStatus();
  document.addEventListener('om35-check-service', probe);
  document.addEventListener('visibilitychange', probe);
  window.addEventListener('focus', probe);
  probe();
}

export function renderFoldButton() {
  const folded = document.documentElement.classList.contains('folded');
  const button = $('#btn-collapse');
  button.title = folded ? tr('展开名单', 'Expand roster') : tr('收起名单', 'Collapse roster');
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-expanded', String(!folded));
}

export function initDisplay() {
  monitorService();
  const root = document.documentElement;
  const small = matchMedia('(max-height: 800px), (max-width: 1199px)');
  const narrow = matchMedia('(max-width: 959px)');
  function toggle(name, auto) {
    const btn = $('#btn-' + name);
    let preference, transitionTimer;
    try { preference = localStorage.getItem('om35-' + name); } catch { /* use defaults */ }
    const apply = () => {
      const on = preference == null ? !!auto?.matches : preference === 'true';
      root.classList.toggle(name, on);
      btn.setAttribute('aria-pressed', String(on));
    };
    apply();
    auto?.addEventListener('change', apply);
    btn.addEventListener('click', () => {
      if (name === 'bars') {
        root.classList.add('switching-bars');
        clearTimeout(transitionTimer);
        transitionTimer = setTimeout(() => root.classList.remove('switching-bars'), 200);
      }
      preference = String(!root.classList.contains(name));
      try { localStorage.setItem('om35-' + name, preference); } catch { /* session only */ }
      apply();
    });
  }
  toggle('night');
  toggle('compact', small);
  toggle('bars', matchMedia('(min-width: 1600px)'));
  let preference;
  try { preference = localStorage.getItem('om35-folded'); } catch { /* use defaults */ }
  function fold(collapsed) {
    root.classList.toggle('folded', collapsed);
    renderFoldButton();
  }
  const applyFold = () => fold(narrow.matches || preference === 'true');
  applyFold();
  narrow.addEventListener('change', applyFold);
  $('#btn-collapse').onclick = () => {
    const collapsed = !root.classList.contains('folded');
    fold(collapsed);
    if (!narrow.matches) {
      preference = String(collapsed);
      try { localStorage.setItem('om35-folded', preference); } catch { /* session only */ }
    }
  };
  $('#roster-list').addEventListener('click', () => { if (narrow.matches) fold(true); });
  const more = $('#more');
  const trigger = $('summary', more);
  const closeMore = () => {
    more.open = false;
    trigger.focus({preventScroll:true});
  };
  // Let several preferences be adjusted together. Actions close the disclosure
  // before the dialog opens, so focus returns to a visible trigger.
  more.addEventListener('click', e => {
    if (e.target.closest('#btn-page1, #btn-rules, #btn-clear, #btn-history, #btn-backups, #btn-fleet')) closeMore();
  }, true);
  more.addEventListener('keydown', e => {
    if (!more.open || !['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return;
    e.preventDefault();
    // Up/down moves between rows. Left/right selects a language within its row.
    const items = $$('button, a, input:checked',more).filter(el => !el.hidden && !el.disabled);
    const i = items.indexOf(e.target);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length-1 :
      e.key === 'ArrowDown' ? (i+1)%items.length : (i <= 0 ? items.length-1 : i-1);
    items[next].focus();
  });
  function dismissOutside(e) {
    for (const menu of $$('.topbar details[open]')) {
      if (!menu.contains(e.target)) menu.open = false;
    }
  }
  document.addEventListener('pointerdown', dismissOutside);
  document.addEventListener('focusin', dismissOutside);
  $('#ship-done').onclick = () => { $('.vessel').open = false; };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('dialog[open]') && !e.defaultPrevented) {
      if (more.open) {
        e.preventDefault();
        closeMore();
      } else if ($('.vessel').open) {
        e.preventDefault();
        $('.vessel').open = false;
      } else if (narrow.matches && !root.classList.contains('folded')) fold(true);
      else if (!$('#reasons-panel').hidden) $('#review-close').click();
    }
  });
}
