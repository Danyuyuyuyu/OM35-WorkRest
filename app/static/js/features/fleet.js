import { $, showToast } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { state, boot } from '../core/store.js';
import { requestDraft } from '../core/api.js';
import { changeMonth } from '../core/actions.js';
import { suggestSheet } from '../domain/roster.js';
import { demo, period, flushDraft, backupStatus, notifySaved } from './drafts.js';

const monthLabel = n => String(n).slice(0,4) + '-' + String(n).slice(4);
const name = ship => (ship.name || tr('未命名','Unnamed')) + (ship.imo ? ' · IMO ' + ship.imo : '');

export async function bindFleet() {
  const menu = $('#btn-fleet'), shortcut = $('#ship-switch');
  if (demo) {
    menu.hidden = shortcut.hidden = true;
    return;
  }
  const dlg = $('#fleet-dialog'), list = $('#fleet-list'), form = $('#fleet-form');
  const fields = $('#fleet-fields'), submit = $('#fleet-submit'), add = $('#fleet-add');
  const back = $('#fleet-back'), copy = $('#new-copy'), help = $('#fleet-help'), error = $('#fleet-error');
  let busy = false, mode, finishMigration, cancelMigration;
  const legacy = await requestDraft({action:'legacy'});
  function view(next) {
    mode = next;
    error.hidden = true;
    fields.hidden = next !== 'new';
    list.hidden = !fields.hidden;
    add.hidden = next !== 'list';
    back.hidden = fields.hidden;
    submit.hidden = !add.hidden;
    submit.textContent = next === 'legacy' ? tr('确认归属并升级','Confirm and upgrade') : tr('创建并打开','Create and open');
    $('#fleet-title').textContent = next === 'legacy' ? tr('确认旧月份的船舶归属','Assign existing months') :
      next === 'new' ? add.textContent : menu.textContent;
    if (next === 'new') {
      form.reset();
      const date = monthLabel(period());
      help.textContent = tr('新船从 ' + date + ' 开始，工时、备注与事件为空。','Start in ' + date + ' with no hours, notes or events.');

    } else if (next === 'list') {
      help.textContent = tr('选择已保存的月份打开。修改船名不会新建船舶。','Open a saved month. Renaming a vessel keeps its identity.');
    }
    copy.onchange();
    if (next === 'new') $('#new-ship').focus();
  }
  copy.onchange = () => {
    for (const input of fields.querySelectorAll('input')) {
      input.disabled = fields.hidden || (copy.checked && input.matches('#new-person,#new-rank'));
    }
  };
  async function run(fn) {
    if (busy) return;
    busy = true;
    error.hidden = true;
    dlg.setAttribute('aria-busy','true');
    try { await fn(); }
    catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      error.scrollIntoView({block:'nearest'});
    } finally {
      busy = false;
      dlg.removeAttribute('aria-busy');
    }
  }
  function close() {
    if (busy) return;
    if (mode === 'legacy') cancelMigration(Error(tr('尚未升级，原记录未改动。重新载入后可继续。','Upgrade cancelled. Reload to resume.')));
    dlg.close();
  }
  $('#fleet-close').onclick = close;
  dlg.oncancel = e => { e.preventDefault(); close(); };
  dlg.onclick = e => { if (e.target === dlg) close(); };
  function open(draft) {
    if (!draft) throw Error(tr('找不到该月，请重新打开列表。','Month not found. Reopen the list.'));
    dlg.close();
    changeMonth(draft.data.year, draft.data.month, draft);
    $('#grid-scroll').scrollTo(0,0);
    showToast(tr('已打开 ','Opened ') + name(draft.data.ship) + ' · ' + monthLabel(period()),'ok');
    backupStatus(draft);
  }
  function line(label, select) {
    const row = document.createElement('div');
    row.className = 'recovery-row';
    const info = document.createElement('div');
    info.textContent = label;
    select.setAttribute('aria-label',label);
    row.append(info,select);
    list.append(row);
    return row;
  }
  menu.onclick = shortcut.onclick = () => run(async () => {
    $('.vessel').open = false;
    view('list');
    add.disabled = true;
    list.replaceChildren();
    dlg.showModal();
    if (!await flushDraft()) throw Error(tr('请先处理保存错误。','Resolve the save error first.'));
    const ships = await requestDraft({action:'fleet'});
    for (const ship of ships) {
      const current = ship.vesselId === state.vesselId;
      const select = document.createElement('select');
      const latest = ship.months[0];
      for (const month of ship.months.sort((a,b) => b-a)) select.add(new Option(monthLabel(month),month));
      select.value = current && ship.months.includes(period()) ? period() : latest;
      const row = line(name(ship),select);
      const detail = document.createElement('small');
      detail.textContent = (current ? tr('当前船舶 · ','Current · ') : '') + (ship.vesselId?.slice(0,8) || tr('旧版','Legacy'));
      row.firstChild.append(detail);
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = tr('打开','Open');
      button.onclick = () => run(async () => open(await requestDraft({action:'read', vesselId:ship.vesselId, period:Number(select.value)})));
      row.append(button);
    }
    if (!ships.length) list.textContent = tr('暂无已保存的船舶。','No saved vessels.');
    add.disabled = false;
  });
  add.onclick = () => { if (!busy) view('new'); };
  back.onclick = () => { if (!busy) view('list'); };
  form.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      if (mode === 'legacy') {
        const assignments = Object.fromEntries([...list.querySelectorAll('select')].map(s => [s.dataset.period,s.value]));
        await requestDraft({action:'migrate', token:legacy.token, assignments});
        dlg.close();
        finishMigration();
        return;
      }
      if (mode !== 'new') return;
      const {year,month} = state.data;
      const ship = {name:$('#new-ship').value.trim(),imo:$('#new-imo').value.trim()};
      const rank = $('#new-rank').value.trim(), person = $('#new-person').value.trim();
      const crew = copy.checked ? state.data.crew.map(({name,rank,crewId,sheet,watchkeeper}) =>
        ({name,rank,crewId,sheet,watchkeeper})) :
        [{rank,name:person,sheet:suggestSheet(rank,person,-1,[],boot.input),watchkeeper:false}];
      const data = {year,month,ship,crew,page1:copy.checked ? state.data.page1 : boot.page1};
      const draft = await requestDraft({action:'createVessel',vesselId:crypto.randomUUID(),requestId:crypto.randomUUID(),data});
      open(draft);
      notifySaved();
    });
  };
  if (!legacy) return;
  view('legacy');
  help.textContent = tr('原库包含不同船舶资料。请选择每月所属的船舶，历史版本随该月迁移。确认后会先备份原库。',
    'Assign each month and its history to a vessel. The original database will be backed up first.');
  const groups = new Map();
  for (const ship of legacy.months) {
    const key = JSON.stringify([ship.name,ship.imo]);
    if (!groups.has(key)) groups.set(key,{label:name(ship),id:crypto.randomUUID()});
  }
  for (const ship of legacy.months) {
    const select = document.createElement('select');
    select.dataset.period = ship.period;
    for (const group of groups.values()) select.add(new Option(group.label,group.id));
    select.value = groups.get(JSON.stringify([ship.name,ship.imo])).id;
    line(monthLabel(ship.period) + ' · ' + name(ship),select);
  }
  dlg.showModal();
  await new Promise((resolve,reject) => { finishMigration = resolve; cancelMigration = reject; });
}
