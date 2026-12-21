import { $, $$ } from '../core/dom.js';

export function initDisplay() {
  const root = document.documentElement;
  const small = matchMedia('(max-height: 800px), (max-width: 1199px)');
  const narrow = matchMedia('(max-width: 959px)');
  function toggle(name, auto) {
    const btn = $('#btn-' + name);
    let preference;
    try { preference = localStorage.getItem('om35-' + name); } catch { /* use defaults */ }
    const apply = () => {
      const on = preference == null ? !!auto?.matches : preference === 'true';
      root.classList.toggle(name, on);
      btn.setAttribute('aria-pressed', String(on));
    };
    apply();
    auto?.addEventListener('change', apply);
    btn.addEventListener('click', () => {
      preference = String(!root.classList.contains(name));
      try { localStorage.setItem('om35-' + name, preference); } catch { /* session only */ }
      apply();
    });
  }
  toggle('night');
  toggle('compact', small);
  toggle('bars');

  function fold(collapsed) {
    root.classList.toggle('folded', collapsed);
    $('#btn-focus span').textContent = collapsed ? '船员名单' : '专注录入';
    $('#btn-focus').setAttribute('aria-expanded', String(!collapsed));
    if (!collapsed) $('.roster-item.active')?.scrollIntoView({ block: 'nearest' });
  }
  fold(narrow.matches);
  narrow.addEventListener('change', () => fold(narrow.matches));
  $('#btn-collapse').onclick = () => fold(true);
  $('#btn-focus').onclick = () => fold(!root.classList.contains('folded'));
  $('#roster-list').addEventListener('click', () => { if (narrow.matches) fold(true); });
  const closeMenus = () => $$('details[open]').forEach(menu => { menu.open = false; });
  document.addEventListener('click', e => {
    for (const menu of $$('details[open]')) {
      if (!menu.contains(e.target) || e.target.closest('.pop button, .pop a')) menu.open = false;
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('dialog[open]')) {
      if ($('details[open]')) closeMenus();
      else if (narrow.matches && !root.classList.contains('folded')) fold(true);
      else if (!e.defaultPrevented && !$('#reasons-panel').hidden) $('#review-close').click();
    }
  });
}
