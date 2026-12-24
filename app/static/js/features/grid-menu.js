import { $, $$, showToast } from '../core/dom.js';
import { crew, boot } from '../core/store.js';
import { canRestore } from '../core/history.js';

const storageKey = 'om35-quick-notes';
const defaults = ['AT SEA','ARRIVAL','DEPARTURE','AT ANCHOR','BERTH','DRILL','TRAINING'];
function presets() {
  try {
    const list = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(list) && list.every(s => typeof s === 'string')) return list;
  } catch { /* Use built-in notes if browser storage is disabled. */ }
  return defaults;
}

function place(box,x,y,side) {
  box.hidden = false;
  if (side && x+box.offsetWidth > innerWidth-6) x = side.left - box.offsetWidth;
  box.style.left = Math.max(6, Math.min(x,innerWidth-box.offsetWidth-6))+'px';
  box.style.top = Math.max(6, Math.min(y,innerHeight-box.offsetHeight-6))+'px';
}

export function bindMenu(run, focusGrid) {
  const menu = $('#grid-menu'), sub = $('#grid-submenu'), dialog = $('#note-dialog');
  const input = $('#note-text');
  let opener;
  function close() {
    menu.hidden = sub.hidden = true;
    opener = null;
  }
  function open(x,y,label) {
    close();
    $('.menu-summary',menu).textContent = label;
    $('[data-action=undo]',menu).disabled = !canRestore(crew(),'undo');
    $('[data-action=redo]',menu).disabled = !canRestore(crew(),'redo');
    place(menu,x,y);
    $('button',menu).focus({preventScroll:true});
  }
  function expand(button) {
    const fromToolbar = !menu.contains(button);
    if (fromToolbar) menu.hidden = true;
    opener = button;
    const notes = button.dataset.panel === 'notes';
    $('#quick-notes').hidden = !notes;
    $('#quick-fill').hidden = notes;
    if (notes) {
      $('#note-options').replaceChildren(...presets().map(text => {
        const b = document.createElement('button');
        b.dataset.action = 'note';
        b.title = b.textContent = text;
        return b;
      }));
    }
    const r = button.getBoundingClientRect();
    if (fromToolbar) place(sub,r.left,r.bottom+4);
    else place(sub,menu.getBoundingClientRect().right,r.top-5,menu.getBoundingClientRect());
  }
  function editNotes(manage) {
    dialog.dataset.mode = manage ? 'manage' : 'custom';
    $('#note-title').textContent = manage ? '管理常用备注' : '填写选中日期的备注';
    $('#note-help').textContent = manage ? '每行一项，最多 30 项，保存在当前浏览器。' : '应用到所选日期，留空可清除原备注。';
    input.rows = manage ? 9 : 3;
    input.value = manage ? presets().join('\n') : '';
    dialog.showModal();
    input.focus();
  }
  $('#note-form').onsubmit = e => {
    e.preventDefault();
    const lines = [...new Set(input.value.split('\n').map(s => s.trim()).filter(Boolean))];
    const text = input.value.trim().replace(/\n+/g,' ');
    if (dialog.dataset.mode === 'manage') {
      if (lines.length > 30 || lines.some(s => s.length > boot.input.maxRemark)) return window.alert('最多 30 项，每项限 ' + boot.input.maxRemark + ' 字。');
      try { localStorage.setItem(storageKey, JSON.stringify(lines)); }
      catch { return window.alert('浏览器禁止保存，请检查本地存储设置。'); }
      showToast('常用备注已保存','ok');
    } else {
      if (text.length > boot.input.maxRemark) return window.alert('每日备注限 ' + boot.input.maxRemark + ' 字。');
      run('note',text);
    }
    dialog.close();
    focusGrid();
  };
  for (const box of [menu,sub,$('.toolbar')]) {
    box.addEventListener('click',e => {
      const button = e.target.closest('button[data-action],button[data-panel]');
      if (!button) return;
      if (button.dataset.panel) {
        if (opener === button && box !== menu) return close();
        expand(button);
        if (e.detail === 0) $('button:not([disabled])',sub.querySelector('div:not([hidden])'))?.focus();
        return;
      }
      const name = button.dataset.action;
      close();
      if (name === 'custom' || name === 'manage') return editNotes(name === 'manage');
      run(name,button.textContent);
      focusGrid();
    });
  }
  menu.onpointerover = e => {
    const btn = e.target.closest('button');
    if (btn?.dataset.panel) expand(btn);
    else if (btn) sub.hidden = true;
  };
  document.addEventListener('pointerdown',e => {
    if (!e.target.closest('.grid-menu, [data-panel]')) close();
  });
  document.addEventListener('keydown',e => {
    if (menu.hidden && sub.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      focusGrid();
    } else if (e.key === 'Tab') close();
    else if (e.key === 'ArrowLeft' && !sub.hidden) {
      sub.hidden = true;
      opener?.focus();
    } else if (e.key === 'ArrowRight' && e.target.dataset.panel) {
      e.target.click();
    } else if (['ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const buttons = $$('button:enabled,input',e.target.closest('.grid-menu') || sub)
        .filter(el => el.getClientRects().length);
      const i = buttons.indexOf(e.target);
      buttons[(i+(e.key === 'ArrowDown' ? 1 : -1)+buttons.length)%buttons.length]?.focus();
    }
  },true);
  window.addEventListener('resize',close);
  $('#grid-scroll').addEventListener('scroll',close);
  return {open,close};
}
