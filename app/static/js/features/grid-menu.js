import { tr } from '../core/i18n.js';
import { $, $$, showToast, fmtH } from '../core/dom.js';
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

const clamp = (pos, limit) => Math.max(6, Math.min(pos, limit-6));

function overlap(bounds, x, y, w, h) {
  const width = Math.min(x+w,bounds.right) - Math.max(x,bounds.left);
  const height = Math.min(y+h,bounds.bottom) - Math.max(y,bounds.top);
  return Math.max(0,width) * Math.max(0,height);
}

function place(box, x, y, bounds) {
  box.hidden = false;
  box.inert = false;
  const w = box.offsetWidth, h = box.offsetHeight;
  const fit = ([a,b]) => [clamp(a,innerWidth-w), clamp(b,innerHeight-h)];
  let [left,top] = fit([x,y]);
  if (bounds) {
    // Prefer a nearby free edge. For very large selections stay near the pointer.
    const candidates = [[x+7,y+5],[x-w-7,y+5],[x+7,y-h-5],[x-w-7,y-h-5],
      [bounds.right+6,y],[bounds.left-w-6,y],[x,bounds.bottom+6],[x,bounds.top-h-6]];
    const score = ([a,b]) => {
      const distance = Math.hypot(Math.max(a-x,x-a-w,0),Math.max(b-y,y-b-h,0));
      return distance + Math.min(150,overlap(bounds,a,b,w,h));
    };
    [left,top] = candidates.map(fit).sort((a,b) => score(a)-score(b))[0];
    box.style.transformOrigin = (x-left)+'px '+(y-top)+'px';
  }
  box.style.left = left+'px';
  box.style.top = top+'px';
  box.scrollTop = 0;
}

export function bindMenu(run, focusGrid) {
  const menu = $('#grid-menu'), sub = $('#grid-submenu'), dialog = $('#note-dialog');
  const input = $('#note-text');
  let opener, hoverTimer, selectionBounds;
  for (const button of $$('[data-panel]')) {
    button.setAttribute('aria-controls',sub.id);
    button.setAttribute('aria-expanded','false');
  }
  function collapse() {
    clearTimeout(hoverTimer);
    opener?.setAttribute('aria-expanded','false');
    opener?.classList.remove('opens-left');
    opener = null;
    sub.inert = sub.hidden = true;
  }
  function close() {
    collapse();
    menu.inert = menu.hidden = true;
    selectionBounds = null;
  }
  function open(x,y,{summary,hours,copyable,bounds}) {
    close();
    $('#menu-range').textContent = summary;
    $('#menu-duration').textContent = fmtH(hours)+' h';
    for (const btn of $$('[data-action=cut], [data-action=copy]',menu)) {
      btn.disabled = !copyable;
      btn.title = copyable ? '' : tr('剪切、复制需要记录期内的单个完整矩形选区。','Select one complete rectangle within the service period to cut or copy.');
    }
    $('[data-action=undo]',menu).disabled = !canRestore(crew(),'undo');
    $('[data-action=redo]',menu).disabled = !canRestore(crew(),'redo');
    selectionBounds = bounds;
    place(menu,x,y,bounds);
    $('button',menu).focus({preventScroll:true});
  }
  function expand(button) {
    clearTimeout(hoverTimer);
    if (opener === button) return;
    collapse();
    const fromToolbar = !menu.contains(button);
    if (fromToolbar) menu.inert = menu.hidden = true;
    opener = button;
    opener.setAttribute('aria-expanded','true');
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
    sub.hidden = false;
    if (fromToolbar) {
      sub.style.setProperty('--slide','0px');
      place(sub,r.left,r.bottom+4);
    } else {
      // An upward-opening menu near midnight may sit to the left of the target.
      // Keep the submenu on the free side when both directions fit.
      const w = sub.offsetWidth, h = sub.offsetHeight;
      const y = clamp(r.top-5,innerHeight-h);
      const left = menu.offsetLeft-w, right = menu.offsetLeft+menu.offsetWidth;
      const openLeft = right+w > innerWidth-6 || (left >= 6 &&
        overlap(selectionBounds,left,y,w,h) < overlap(selectionBounds,right,y,w,h));
      button.classList.toggle('opens-left',openLeft);
      sub.style.setProperty('--slide',openLeft ? '4px' : '-4px');
      place(sub,openLeft ? left : right,y);
    }
    $('#note-options').scrollTop = 0;
  }
  function editNotes(manage) {
    dialog.dataset.mode = manage ? 'manage' : 'custom';
    $('#note-title').textContent = manage ? tr('管理常用备注', 'Manage quick notes') : tr('填写选中日期的备注', 'Note for selected days');
    $('#note-help').textContent = manage ? tr('每行一项，最多 30 项，保存在当前浏览器。', 'One per line, up to 30. Stored in this browser.') : tr('应用到所选日期，留空可清除原备注。', 'Applies to selected dates. Leave blank to clear existing notes.');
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
      if (lines.length > 30 || lines.some(s => s.length > boot.input.maxRemark)) return window.alert(tr('最多 30 项，每项限 ' + boot.input.maxRemark + ' 字。', `Up to 30 notes of ${boot.input.maxRemark} characters each.`));
      try { localStorage.setItem(storageKey, JSON.stringify(lines)); }
      catch { return window.alert(tr('浏览器禁止保存，请检查本地存储设置。', 'The browser blocked saving. Check local storage settings.')); }
      showToast(tr('常用备注已保存', 'Quick notes saved'),'ok');
    } else {
      if (text.length > boot.input.maxRemark) return window.alert(tr('每日备注限 ' + boot.input.maxRemark + ' 字。', `Daily notes are limited to ${boot.input.maxRemark} characters.`));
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
        if (e.detail === 0) $('button:not([disabled])',sub.querySelector(':scope > div:not([hidden])'))?.focus();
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
    if (!btn || btn.contains(e.relatedTarget) || e.pointerType === 'touch') return;
    clearTimeout(hoverTimer);
    // A diagonal trip into an open submenu may briefly cross another row.
    hoverTimer = setTimeout(() => {
      if (!menu.hidden && btn.matches(':hover')) btn.dataset.panel ? expand(btn) : collapse();
    }, 150);
  };
  menu.onpointerleave = sub.onpointerenter = () => clearTimeout(hoverTimer);
  menu.onscroll = () => {
    if (opener && menu.contains(opener)) collapse();
  };
  document.addEventListener('pointerdown',e => {
    if (!e.target.closest('.grid-menu, [data-panel]')) close();
  });
  document.addEventListener('keydown',e => {
    if (menu.hidden && sub.hidden) return;
    clearTimeout(hoverTimer);
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      focusGrid();
    } else if (e.key === 'Tab') close();
    else if (e.key === 'ArrowLeft' && !sub.hidden) {
      e.preventDefault();
      opener?.focus();
      collapse();
    } else if (e.key === 'ArrowRight' && e.target.dataset.panel) {
      e.preventDefault();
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
