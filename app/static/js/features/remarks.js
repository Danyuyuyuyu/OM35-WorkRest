import { tr } from '../core/i18n.js';
/* Daily remarks and structured review notes. Neither edits the time grid. */
import { $, $$, esc, PAD, showToast } from '../core/dom.js';
import { state, crew, boot } from '../core/store.js';
import { weekdayOf, slotLabel, daysInMonth } from '../core/date.js';
import { updateRemarks } from '../core/actions.js';

function addEvent(item = {}) {
  const c = crew();
  const box = document.createElement('section');
  box.className = 'event-row form-grid';
  box.innerHTML = `
    <label class="form-field"><span>${tr('类别', 'Type')}</span><select name="type"></select></label>
    <label class="form-field"><span>${tr('日期', 'Day')}</span><select name="day"></select></label>
    <label class="form-field"><span>${tr('开始','Start')}</span><select name="startSlot"></select></label>
    <label class="form-field"><span>${tr('结束','End')}</span><select name="endSlot"></select></label>
    <label class="form-field form-field-wide"><span>${tr('事件说明（必填）', 'Event details (required)')}</span><input name="detail" maxlength="${boot.input.eventFields.detail}" required></label>
    <label class="form-field"><span>${tr('补休开始（选填）', 'Compensatory rest start (optional)')}</span><input name="restStart" type="datetime-local" step="1800"></label>
    <label class="form-field"><span>${tr('补休结束（选填）', 'Compensatory rest end (optional)')}</span><input name="restEnd" type="datetime-local" step="1800"></label>
    <label class="form-field"><span>${tr('依据或记录编号', 'Authority or record ID')}</span><input name="basis" maxlength="${boot.input.eventFields.basis}" placeholder="${tr('如 DMLC-II、集体协议条款', 'e.g. DMLC-II or agreement clause')}"></label>
    <label class="form-field"><span>${tr('复核人', 'Reviewer')}</span><input name="reviewer" maxlength="${boot.input.eventFields.reviewer}"></label>
    <label class="form-field form-field-wide"><span>${tr('复核结论', 'Review outcome')}</span><input name="conclusion" maxlength="${boot.input.eventFields.conclusion}" placeholder="${tr('留空标记为待复核', 'Leave blank for pending review')}"></label>
    <button type="button" class="btn btn-outline-danger">${tr('移除此事件', 'Remove event')}</button>`;
  const eventNames = {callout:'Call-out', emergency:'Emergency', drill:'Drill', exception:'Exception', clock:'Clock change'};
  for (const [key, label] of Object.entries(boot.eventTypes)) {
    $('[name=type]', box).add(new Option(tr(label,eventNames[key] ?? label), key));
  }
  for (let day = 1; day <= daysInMonth(); day++) {
    $('[name=day]', box).add(new Option(tr(day + ' 日','Day '+day), day));
  }
  for (let i = 0; i < 48; i++) {
    $('[name=startSlot]', box).add(new Option(slotLabel(i), i));
    $('[name=endSlot]', box).add(new Option(slotLabel(i+1), i+1));
  }
  const values = { day: c.startDay, startSlot: c.startSlot, endSlot: c.startSlot + 1, ...item };
  for (const field of $$('[name]', box)) {
    if (values[field.name] != null) field.value = values[field.name];
  }
  $('button', box).onclick = () => box.remove();
  $('#event-list').append(box);
  return box;
}

function readEvents() {
  $('#event-error').textContent = '';
  const events = [];
  for (const row of $$('.event-row')) {
    const event = {};
    for (const field of $$('[name]', row)) {
      if (!field.reportValidity()) return null;
      event[field.name] = ['day', 'startSlot', 'endSlot'].includes(field.name) ? Number(field.value) : field.value.trim();
    }
    let error = '';
    if (event.startSlot >= event.endSlot) error = tr('结束须晚于开始，跨午夜请分日登记。', 'End time must follow start time. Split overnight events at midnight.');
    else if (!event.detail) error = tr('请填写事件说明。', 'Enter the event details.');
    else if ([event.restStart, event.restEnd].some(value => value && !/^\d{4}-\d{2}-\d{2}T\d{2}:(00|30)$/.test(value))) {
      error = tr('补休时间应在整点或半点。', 'Use full or half hours for compensatory rest.');
    } else if ((event.restStart || event.restEnd) && (!event.restStart || event.restEnd <= event.restStart)) {
      error = tr('请成对填写补休时间，结束须晚于开始。', 'Enter both rest times. End must be later than start.');
    }
    if (error) {
      $('#event-error').textContent = tr('事件 ', 'Event ') + (events.length+1) + ' · ' + error;
      $('#event-error').scrollIntoView({block:'nearest'});
      return null;
    }
    events.push(event);
  }
  return events;
}

export function openRemarksModal() {
  if (!state.data) return;
  const c = crew();
  if (!c) return;
  $('#remarks-title').textContent = c.name + tr(' · 备注与事件', ' · Notes & events');
  $('#remarks-eyebrow').textContent = 'REMARK · ' + String(c.sheet || '').trim();
  $('#event-list').replaceChildren();
  $('#event-error').textContent = '';
  (c.events || []).forEach(addEvent);
  $('#add-event').onclick = () => {
    if ($$('.event-row').length >= boot.input.maxEvents) return showToast(tr('每人每月最多登记 ' + boot.input.maxEvents + ' 条事件。', `Limit of ${boot.input.maxEvents} events per person per month.`), 'error');
    const box = addEvent();
    $('select', box).focus();
    box.scrollIntoView({block: 'nearest'});
  };
  const rows = [];
  for (let d = c.startDay; d <= c.endDay; d += 1) {
    const remark = (c.remarks && c.remarks[String(d)]) || '';
    rows.push(`<label class="remark-row">
        <span>${PAD(d)} ${weekdayOf(d)}</span>
        <input type="text" data-day="${d}" maxlength="${boot.input.maxRemark}" value="${esc(remark)}" placeholder="${tr('航行 / 作业 / 港口备注（可选）', 'Voyage, work or port notes (optional)')}" autocomplete="off">
      </label>`);
  }
  $('#remarks-list').innerHTML = rows.join('');
  const dlg = $('#remarks-dialog');
  if (!dlg.open) dlg.showModal();
  $('.modal-body', dlg).scrollTop = 0;
  $('#add-event').focus();
}
export function submitRemarks(e) {
  e.preventDefault();
  const c = crew();
  if (!c) return;
  const events = readEvents();
  if (!events) return;
  const map = { ...c.remarks };
  $$('#remarks-list input[data-day]').forEach((inp) => {
    const val = inp.value.trim();
    if (val) map[inp.dataset.day] = val;
    else delete map[inp.dataset.day];
  });
  if (!updateRemarks(c, map, events)) return;
  $('#remarks-dialog').close();
  showToast(tr('已应用备注与事件。', 'Notes and events applied.'), 'ok', 3000);
}
export function clearRemarkInputs() {
  $$('#remarks-list input[data-day]').forEach((inp) => { inp.value = ''; });
  showToast(tr('已清空每日备注输入，保存后生效。', 'Daily remarks cleared. Save to apply.'), '', 3000);
}

// The displayed summary may contain event details. Edit only the actual note.
export function bindInlineRemarks() {
  const table = $('#schedule-grid');
  let active;
  function edit(button) {
    const person = crew(), day = Number(button.dataset.remarkDay);
    const input = document.createElement('input');
    input.className = 'remark-editor';
    input.maxLength = boot.input.maxRemark;
    input.autocomplete = 'off';
    input.setAttribute('aria-label',tr(day+' 日备注','Note for day '+day));
    input.title = tr('回车保存并移到次日，Shift+回车移到上一日，Esc 取消', 'Enter saves and moves down. Shift+Enter moves up. Esc cancels.');
    input.value = person.remarks?.[day] || '';
    state.autoPick = false;
    active = input;
    function finish(save) {
      if (active !== input) return;
      active = null;
      input.remove();
      const text = input.value.trim();
      if (!save || person !== crew() || text === (person.remarks?.[day] || '')) return;
      const remarks = { ...person.remarks };
      if (text) remarks[day] = text;
      else delete remarks[day];
      updateRemarks(person, remarks);
    }
    input.addEventListener('blur',() => finish(true));
    input.addEventListener('keydown',e => {
      if (e.isComposing || e.keyCode === 229 || !['Enter','Escape'].includes(e.key)) return;
      e.preventDefault();
      const save = e.key === 'Enter';
      finish(save);
      const next = day + (e.shiftKey ? -1 : 1);
      const target = save && table.querySelector('[data-remark-day="'+next+'"]');
      if (target) edit(target);
      else button.focus({preventScroll:true});
    });
    button.after(input);
    input.focus({preventScroll:true});
    input.select();
    const rect = input.getBoundingClientRect();
    const grid = $('#grid-scroll');
    const header = table.tHead.querySelector('.corner').getBoundingClientRect();
    const bottom = grid.getBoundingClientRect().top+grid.clientTop+grid.clientHeight;
    if (rect.top < header.bottom) grid.scrollTop -= header.bottom-rect.top;
    else if (rect.bottom > bottom) grid.scrollTop += rect.bottom-bottom;
  }
  table.addEventListener('click',e => {
    const button = e.target.closest('[data-remark-day]');
    if (button) edit(button);
  });
  window.addEventListener('beforeunload',() => active?.blur());
}
