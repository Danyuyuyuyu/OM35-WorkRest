import { tr } from '../core/i18n.js';
/* A pointer gesture changes selection only. Edits use the same commands
   from the toolbar, keys and context menu. */
import { $, $$, showToast } from '../core/dom.js';
import { state, crew } from '../core/store.js';
import { slotLabel } from '../core/date.js';
import { gridCellAt, focusGridCell, guideCell } from '../views/grid.js';
import { selected, rect, extend, complete, width, height } from '../domain/range.js';
import { applyAction, copyCells, pasteCells, fillHandle, clipboardSource, cancelClipboard } from './grid-actions.js';
import { renderSelection } from '../views/inspector.js';
import { bindMenu } from './grid-menu.js';

const point = td => ({d:Number(td.dataset.day), s:Number(td.dataset.slot)});
const keyOf = p => p.d*48+p.s;
const single = r => width(r) === 1 && height(r) === 1;
const error = err => showToast(err.message,'error',3400);

export function bindGridInput() {
  const table = $('#schedule-grid'), grid = $('#grid-scroll');
  const status = $('#selection-info');
  const handle = document.createElement('span');
  handle.id = 'fill-handle';
  let person, period, ranges = [], keys = new Set(), anchor, tip, drag, frame;
  const menu = bindMenu(run, () => focusGridCell(current(),false));

  // One outline in scroll coordinates, behind frozen headers and above cells.
  const clipInfo = $('#clipboard-info');
  const outline = document.createElement('div');
  outline.id = 'clipboard-outline';
  outline.hidden = true;
  grid.append(outline);
  function drawClipboard() {
    const item = clipboardSource();
    clipInfo.hidden = !item;
    if (item) {
      clipInfo.dataset.mode = item.cut ? 'cut' : 'copy';
      clipInfo.textContent = (item.cut ? tr('待剪切', 'Cut pending') : tr('已复制', 'Copied')) +
        ' · ' + rangeLabel(item.range) + ' · ' + height(item.range)*width(item.range) +
        tr(' 格 · Esc 取消',' cells · Esc to cancel');
      clipInfo.title = clipInfo.textContent;
    }
    outline.hidden = !item || item.person !== person;
    if (outline.hidden) return;
    const r = item.range;
    const first = gridCellAt(r.top,r.left).getBoundingClientRect();
    const last = gridCellAt(r.bottom,r.right).getBoundingClientRect();
    const origin = grid.getBoundingClientRect();
    outline.dataset.mode = item.cut ? 'cut' : 'copy';
    Object.assign(outline.style,{
      left: (first.left-origin.left-grid.clientLeft+grid.scrollLeft)+'px',
      top: (first.top-origin.top-grid.clientTop+grid.scrollTop)+'px',
      width: (last.right-first.left)+'px', height: (last.bottom-first.top)+'px'
    });
  }
  new ResizeObserver(drawClipboard).observe(table);

  function current() {
    return (tip && gridCellAt(tip.d,tip.s)) || $('td.cell[tabindex="0"]',table);
  }
  function pointAt(p) { return gridCellAt(p.d,p.s); }
  function rangeLabel(r) {
    const day = r.top === r.bottom ? String(r.top) : r.top + '–' + r.bottom;
    return tr(day + ' 日', (r.top === r.bottom ? 'Day ' : 'Days ') + day) +
      '  ' + slotLabel(r.left) + '–' + slotLabel(r.right + 1);
  }
  function label() {
    if (!ranges.length) return '';
    if (ranges.length > 1) return ranges.length + tr(' 个区域', ' areas');
    const r = ranges[0];
    const top = Math.max(r.top, person.startDay);
    const bottom = Math.min(r.bottom, person.endDay);
    if (top !== bottom) return rangeLabel({...r, top, bottom});
    return rangeLabel({top, bottom,
      left: top === person.startDay ? Math.max(r.left,person.startSlot) : r.left,
      right: bottom === person.endDay ? Math.min(r.right,person.endSlot-1) : r.right});
  }
  function openMenu(x,y) {
    if (!keys.size) return;
    // Bounds come from the union of in-service cells, even for header selections.
    let top = 32, bottom = 0, left = 48, right = 0;
    for (const k of keys) {
      const d = Math.floor(k/48), s = k%48;
      top = Math.min(top,d);
      bottom = Math.max(bottom,d);
      left = Math.min(left,s);
      right = Math.max(right,s);
    }
    const start = table.tBodies[0].rows[top-1].cells[left+1].getBoundingClientRect();
    const end = table.tBodies[0].rows[bottom-1].cells[right+1].getBoundingClientRect();
    const summary = ranges.length === 1 && top === bottom && width(ranges[0]) !== 48
      ? tr(top+' 日 · ', 'Day '+top+' · ')+slotLabel(left)+'–'+slotLabel(right+1)
      : (ranges.length > 1 ? label() : top === bottom ? tr(top+' 日','Day '+top) : tr(top+'–'+bottom+' 日', 'Days '+top+'–'+bottom)) +
        ' · ' + keys.size + tr(' 格', ' cells');
    menu.open(x, y, {
      summary, hours:keys.size/2, copyable:ranges.length === 1 && complete(person,ranges[0]),
      bounds:{top:start.top, left:start.left, bottom:end.bottom, right:end.right}
    });
  }
  function stats() {
    handle.title = tr('拖动以重复填充工时','Drag to repeat hours');
    status.hidden = !keys.size;
    let work = 0, overtime = 0;
    for (const key of keys) {
      const mark = person.marks[Math.floor(key/48)-1][key%48];
      if (mark !== '0') work++;
      if (mark === 'X') overtime++;
    }
    renderSelection(keys,ranges,work,overtime);
    if (!keys.size) return;
    status.textContent = label() + '  ·  ' + keys.size + tr(' 格',keys.size === 1 ? ' cell' : ' cells');
  }
  // A deliberate jump must not leave an unrelated edit target active.
  // Restore it on return only if the user did not start a new selection.
  let suspended;
  table.addEventListener('reviewjump', () => {
    if (!keys.size) return;
    const saved = { ranges, anchor, tip };
    reset();
    suspended = saved;
  });
  table.addEventListener('reviewclose', () => {
    if (!suspended) return;
    anchor = suspended.anchor;
    tip = suspended.tip;
    select(suspended.ranges);
    focusGridCell(current(),true);
  });
  function select(next, preview = false) {
    suspended = null;
    const nextKeys = selected(person,next);
    ranges = nextKeys.size ? next : [];
    handle.remove();
    for (const key of keys) {
      if (nextKeys.has(key)) continue;
      const td = gridCellAt(Math.floor(key/48),key%48);
      td?.removeAttribute('data-selected');
      td?.removeAttribute('aria-selected');
    }
    keys = nextKeys;
    for (const key of keys) {
      const s = key%48, td = gridCellAt(Math.floor(key/48),s);
      const edges = (!keys.has(key-48) ? 't' : '') + (!keys.has(key+48) ? 'b' : '') +
        (s === 0 || !keys.has(key-1) ? 'l' : '') + (s === 47 || !keys.has(key+1) ? 'r' : '');
      if (td.dataset.selected !== edges) {
        td.dataset.selected = edges;
        td.setAttribute('aria-selected','true');
      }
    }
    // Mirror the selected dates and columns on the frozen headers.
    const days = new Set(), slots = new Set();
    for (const key of keys) {
      days.add(Math.floor(key/48));
      slots.add(key%48);
    }
    for (const row of table.tBodies[0].rows)
      row.cells[0].classList.toggle('marked',days.has(+row.dataset.day));
    for (const th of table.tHead.rows[1].cells)
      th.classList.toggle('marked',slots.has(th.cellIndex));
    for (const th of $$('.hour-head',table))
      th.classList.toggle('marked',slots.has(th.dataset.hour*2) || slots.has(th.dataset.hour*2+1));
    table.classList.toggle('filling',preview);
    if (!preview && ranges.length === 1 && complete(person,ranges[0])) {
      const r = ranges[0];
      gridCellAt(r.bottom,r.right).append(handle);
    }
    for (const button of $$('.toolbar [data-action], .toolbar [data-panel]')) button.disabled = !keys.size;
    stats();
  }
  function reset() {
    anchor = tip = null;
    menu.close();
    select([]);
  }
  table.addEventListener('gridrefresh', () => {
    if (person !== crew() || period !== table.dataset.month) {
      drag = null;
      cancelAnimationFrame(frame);
      person = crew();
      period = table.dataset.month;
      reset();
    } else if (!suspended) select(ranges);
    drawClipboard();
  });
  function choose(p, shift=false, add=false) {
    const base = add ? ranges : shift ? ranges.slice(0,-1) : [];
    if (!shift || !anchor) anchor = p;
    tip = p;
    select([...base,rect(anchor,p)]);
  }
  async function run(name,text,clipboard) {
    try {
      if (name === 'undo' || name === 'redo') return applyAction(name);
      if (!keys.size) return;
      if (name === 'cut' || name === 'copy') {
        copyCells(ranges,name === 'cut',clipboard);
        drawClipboard();
        return;
      }
      if (name === 'paste') {
        const target = ranges;
        const next = await pasteCells(target, () => target === ranges, clipboard?.getData('text/plain'));
        if (next) { select(next); drawClipboard(); }
      } else applyAction(name,ranges,$('#sync-remark').checked,text);
    } catch (err) { error(err); }
  }
  $('#btn-undo').onclick = () => run('undo');
  $('#btn-redo').onclick = () => run('redo');

  function header(el) {
    const day = el.closest('[data-select-day]'), hour = el.closest('.hour-head'), half = el.closest('.half-head');
    const all = {top:person.startDay,bottom:person.endDay,left:0,right:47};
    if (el.closest('.corner')) return all;
    if (day) return {...all,top:+day.dataset.selectDay,bottom:+day.dataset.selectDay};
    if (hour) return {...all,left:2*hour.dataset.hour,right:2*hour.dataset.hour+1};
    if (half) return {...all,left:half.cellIndex,right:half.cellIndex};
  }
  function span(a,b) {
    return { top:Math.min(a.top,b.top), bottom:Math.max(a.bottom,b.bottom),
      left:Math.min(a.left,b.left), right:Math.max(a.right,b.right) };
  }
  function byHeader(r,shift,add) {
    const prior = ranges.at(-1);
    if (shift && prior) r = span(prior,r);
    const cells = selected(person,[r]);
    if (!cells.size) return;
    const key = cells.values().next().value;
    anchor = tip = {d:Math.floor(key/48),s:key%48};
    select(add ? [...ranges,r] : [r]);
    focusGridCell(current(),false);
    return r;
  }
  table.addEventListener('click', e => {
    if (e.target.closest('[data-remark-day]')) return reset();
    // Mouse gestures were handled on pointerdown. Keep keyboard and touch activation.
    if (e.detail && e.pointerType !== 'touch') return;
    const r = header(e.target);
    if (r) byHeader(r,e.shiftKey,e.ctrlKey || e.metaKey);
    else if (e.pointerType === 'touch' && e.target.closest('td.cell')) {
      choose(point(e.target.closest('td.cell')));
      focusGridCell(current(),false);
    }
  });
  table.addEventListener('contextmenu', e => {
    const td = e.target.closest('td.cell');
    const r = header(e.target);
    if (!td && !r) return;
    e.preventDefault();
    if (r) {
      const hit = selected(person,[r]);
      if (!hit.size) return;
      if (![...hit].every(k => keys.has(k))) byHeader(r,false,false);
    }
    else if (!keys.has(keyOf(point(td)))) choose(point(td));
    openMenu(e.clientX,e.clientY);
  });
  function track() {
    if (!drag) return;
    const {x,y} = drag;
    const corner = $('.corner',table).getBoundingClientRect();
    const {bottom:top,right:left} = corner;
    const right = $('.daily-total',table).getBoundingClientRect().left;
    const bottom = Math.min(table.getBoundingClientRect().bottom,
      grid.getBoundingClientRect().top+grid.clientTop+grid.clientHeight);
    const rowDrag = drag.band === 'day';
    const dx = rowDrag ? 0 : x < left ? -16 : x >= right ? 16 : 0;
    const dy = drag.band && !rowDrag ? 0 : y < top ? -20 : y >= bottom ? 20 : 0;
    const oldX = grid.scrollLeft, oldY = grid.scrollTop;
    if (dx || dy) grid.scrollBy(dx,dy);
    // Project the pointer onto its starting header even if it drifts into the grid.
    let hitX = Math.max(left+1,Math.min(x,right-2));
    let hitY = Math.max(top+1,Math.min(y,bottom-2));
    if (rowDrag) hitX = corner.left+corner.width/2;
    else if (drag.band) {
      const band = table.tHead.rows[drag.band === 'hour' ? 0 : 1].cells[1].getBoundingClientRect();
      hitY = band.top+band.height/2;
    }
    const el = document.elementFromPoint(hitX,hitY);
    const td = el?.closest('td.cell');
    if (drag.band && el) {
      let r;
      if (rowDrag) {
        const row = el.closest('tr[data-day]');
        if (row) {
          const day = Math.max(person.startDay,Math.min(person.endDay,+row.dataset.day));
          r = {...drag.start,top:day,bottom:day};
        }
      } else r = header(el);
      if (r && drag.last !== (rowDrag ? r.top : r.left)) {
        drag.last = rowDrag ? r.top : r.left;
        select([...drag.base,span(drag.start,r)]);
      }
    } else if (td) {
      const p = point(td);
      if (keyOf(p) !== drag.last) {
        drag.last = keyOf(p);
        if (drag.source) select([extend(drag.source,p)],true);
        else {
          tip = p;
          select([...drag.base,rect(anchor,p)]);
        }
      }
    }
    if (oldX !== grid.scrollLeft || oldY !== grid.scrollTop) frame = requestAnimationFrame(track);
  }
  grid.addEventListener('pointerdown',e => {
    const td = e.target.closest('td.cell');
    const r = header(e.target);
    if ((!td && !r) || drag || !e.isPrimary || e.button !== 0 || e.pointerType === 'touch') return;
    e.preventDefault();
    grid.setPointerCapture(e.pointerId);
    if (r) {
      const start = byHeader(r,e.shiftKey,e.ctrlKey || e.metaKey);
      if (!start || e.target.closest('.corner')) return;
      const band = e.target.closest('.day-head') ? 'day' : e.target.closest('.hour-head') ? 'hour' : 'half';
      drag = { id:e.pointerId, band, start, base:ranges.slice(0,-1),
        last:band === 'day' ? r.top : r.left, x:e.clientX, y:e.clientY };
      return;
    }
    const source = e.target === handle ? ranges[0] : null;
    if (!source) choose(point(td),e.shiftKey,e.ctrlKey || e.metaKey);
    focusGridCell(td,false);
    drag = { id:e.pointerId, base:ranges.slice(0,-1), source, last:keyOf(point(td)), x:e.clientX, y:e.clientY };
  });
  grid.addEventListener('pointermove',e => {
    if (!drag) return guideCell(e.target.closest('td.cell'));
    if (drag.id !== e.pointerId) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(track);
  });
  function finish(e) {
    if (!drag || (e.pointerId != null && drag.id !== e.pointerId)) return;
    if (e.type === 'pointerup') {
      drag.x = e.clientX;
      drag.y = e.clientY;
      track();
    }
    cancelAnimationFrame(frame);
    const {source} = drag;
    drag = null;
    if (source) {
      if (e.type === 'pointerup') fillHandle(source,ranges[0]);
      select(e.type === 'pointerup' ? ranges : [source]);
    }
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) grid.addEventListener(type,finish);
  window.addEventListener('blur',finish);
  grid.addEventListener('pointerleave',() => guideCell(null));
  grid.addEventListener('focusin',e => guideCell(e.target.closest('td.cell')));
  grid.addEventListener('focusout',() => guideCell(null));

  function editing(e) {
    return !state.data || $('#app').inert || e.target.closest('input,textarea,select,[contenteditable]') || $('dialog[open]');
  }
  for (const name of ['copy','cut','paste']) {
    document.addEventListener(name,e => {
      if (editing(e) || !keys.size || drag || !e.clipboardData) {
        if (name !== 'paste') { cancelClipboard(); drawClipboard(); }
        return;
      }
      if (name === 'paste' && !e.clipboardData.types.includes('text/plain')) return;
      e.preventDefault();
      run(name,null,e.clipboardData);
    });
  }
  document.addEventListener('keydown',e => {
    if (e.defaultPrevented || $('#more[open]') || e.altKey || e.isComposing || editing(e)) return;
    const k = e.key.toLowerCase(), td = e.target.closest('td.cell');
    if (k === 'escape') {
      if (drag) finish(e);
      if (clipboardSource()) {
        e.preventDefault();
        cancelClipboard();
        drawClipboard();
        showToast(tr('已取消复制或剪切', 'Clipboard cancelled'),'',900);
        return;
      }
      if (!keys.size) return;
      e.preventDefault();
      reset();
      $('#btn-remarks').focus();
      return;
    }
    if (drag) return;
    if (e.ctrlKey || e.metaKey) {
      if (k === 'a' && (td || keys.size)) byHeader(header($('.corner',table)));
      else if (k === 'z' || k === 'y') run(k === 'y' || e.shiftKey ? 'redo' : 'undo');
      // Windows Ctrl and macOS Command dispatch native clipboard events.
      // macOS Control does not, so also support Windows-style keys there.
      else if (keys.size && e.ctrlKey && /Mac/.test(navigator.platform) && ['c','x','v'].includes(k)) {
        run({c:'copy',x:'cut',v:'paste'}[k]);
      } else return;
      e.preventDefault();
      return;
    }
    if (e.target.closest('.grid-menu')) return;
    if (['shift','control','meta'].includes(k)) return;
    if (td && !keys.has(keyOf(point(td)))) choose(point(td));
    if (!keys.size) return;
    if (e.shiftKey && k === 'f10') {
      const r = current().getBoundingClientRect();
      openMenu(r.left,r.bottom);
    } else if (['v','x','b','backspace','delete'].includes(k)) {
      const advance = ranges.length === 1 && single(ranges[0]) && k.length === 1;
      run(k === 'v' ? 'V' : k === 'x' ? 'X' : '0');
      if (advance) move(1,false);
    } else if (td && ['arrowleft','arrowright','arrowup','arrowdown','tab','home','end'].includes(k)) {
      const delta = {arrowleft:-1,arrowright:1,arrowup:-48,arrowdown:48,
        tab:e.shiftKey ? -1 : 1, home:-tip.s, end:47-tip.s}[k];
      if (!move(delta,e.shiftKey && k !== 'tab') && k === 'tab') return;
    } else return;
    e.preventDefault();
  });
  function move(delta,shift) {
    const key = keyOf(tip)+delta;
    const p = {d:Math.floor(key/48),s:key%48};
    if (!pointAt(p)) return false;
    choose(p,shift);
    focusGridCell(pointAt(p),true);
    return true;
  }
}
