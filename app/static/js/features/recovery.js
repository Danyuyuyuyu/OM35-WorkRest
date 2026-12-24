import { $, showToast } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { state } from '../core/store.js';
import { inService } from '../core/date.js';
import { changeMonth } from '../core/actions.js';
import { requestDraft, exportSnapshot, exportBackup, importBackup } from '../core/api.js';
import { downloadBlob } from './export.js';
import { demo, currentRevision, period, protect, flushDraft, saveNow, backupStatus, notifySaved } from './drafts.js';

const kinds = {
  auto:['自动版本','Automatic'], day:['当日最后版本','End of day'], manual:['手动创建','Manual'],
  clear:['清空工时前','Before clearing hours'], delete:['删除船员前','Before removing crew'],
  prefill:['预填排班前','Before applying schedule'], paste:['批量粘贴前','Before bulk paste'],
  restore:['恢复前','Before restore'], daily:['每日备份','Daily backup'],
  monthly:['每月备份','Monthly backup'], upgrade:['升级前','Before upgrade']
};
const stamp = value => value.slice(0,19).replace('T',' ');

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function summary(data) {
  let work = 0, extra = 0;
  for (const c of data.crew) {
    c.marks.forEach((row,i) => {
      for (let slot=0; slot<48; slot++) {
        if (!inService(c,i+1,slot)) continue;
        if (row[slot] === 'V' || row[slot] === 'X') work += 0.5;
        if (row[slot] === 'X') extra += 0.5;
      }
    });
  }
  return data.ship.name + ' · ' + data.crew.length + tr(' 人 · 工时 ', ' crew · Hours ') +
    work + tr(' · 加班 ', ' · Overtime ') + extra + ' h';
}

export function bindRecovery() {
  const history = $('#btn-history'), backups = $('#btn-backups');
  if (demo) {
    history.hidden = backups.hidden = true;
    return;
  }
  const dlg = $('#recovery-dialog'), list = $('#recovery-list'), preview = $('#recovery-preview');
  const message = $('#recovery-message'), create = $('#recovery-create');
  const transfers = $('#transfer-actions'), fileInput = $('#transfer-file'), download = $('#transfer-export');
  let all, fatal, busy = false;
  const monthly = (action, fields) => requestDraft({action, vesselId:state.vesselId, period:period(), revision:currentRevision(), ...fields});

  async function run(task) {
    if (busy) return;
    busy = true;
    message.textContent = tr('处理中…','Working…');
    message.classList.remove('is-error');
    dlg.setAttribute('aria-busy','true');
    try {
      const result = await task();
      message.textContent = result || '';
    } catch (err) {
      message.textContent = err.message;
      message.classList.add('is-error');
      message.scrollIntoView({block:'nearest'});
    } finally {
      busy = false;
      dlg.removeAttribute('aria-busy');
    }
  }
  function button(text, task, cls='') {
    const b = element('button',text);
    b.className = cls;
    b.onclick = () => run(task);
    return b;
  }
  function row(title, detail, action) {
    const line = element('div','');
    line.className = 'recovery-row';
    const info = element('div','');
    info.append(element('strong',title),element('small',detail));
    line.append(info, action);
    list.append(line);
    return line;
  }
  async function showVersion(item) {
    const draft = await monthly('preview',{id:item.id});
    const title = (item.label || tr(...kinds[item.kind])) + ' · ' + stamp(item.saved);
    preview.replaceChildren(element('strong',title),
      element('p',tr('当前　','Current · ') + summary(state.data)),
      element('p',tr('历史　','Version · ') + summary(draft.data)),
      button(tr('恢复此版本','Restore version'), async () => {
        if (!confirm(title + tr('\n恢复本月记录？当前版本会自动保留。','\nRestore this month? The current version will be kept.'))) return;
        const restored = await monthly('restore',{id:item.id});
        dlg.close();
        changeMonth(restored.data.year,restored.data.month,restored);
        showToast(tr('已恢复本月记录，恢复前的版本已保留。','Month restored. Previous version kept.'),'ok');
        notifySaved();
        backupStatus(restored);
      },'btn btn-primary'),
      button(tr('导出此版本','Export version'), async () => {
        const {blob} = await exportSnapshot(draft.data);
        downloadBlob(blob,'OM35_' + period() + '_v' + item.id + '.xlsx');
      },'btn'));
    preview.hidden = false;
    $('.modal-body',dlg).scrollTop = 0;
    $('button',preview).focus({preventScroll:true});
  }
  async function load(makeBackup=false) {
    list.replaceChildren();
    preview.hidden = true;
    if (all) {
      const {files,token} = await requestDraft({action:makeBackup ? 'backup' : 'backups'});
      for (const file of files) {
        const line = row(tr(...kinds[file.kind]),stamp(file.saved) + ' · ' + (file.size / 1048576).toFixed(2) + ' MB',
          button(tr('恢复整库','Restore all'), async () => {
            if (state.exporting) throw Error(tr('请等待导出完成。','Wait for the export to finish.'));
            if (!confirm(stamp(file.saved) + tr('\n将替换全部月份和历史版本。请先关闭其他窗口。当前数据库会另存，恢复后将重新载入。继续吗？',
              '\nReplace every month and version? Close other windows first. The current file will be kept and the app will reload.'))) return;
            await requestDraft({action:'recover',name:file.name,token});
            notifySaved(true);
            location.reload();
          }));
        if (file.kind === 'manual') {
          line.append(button(tr('导出','Export'), async () => {
            const blob = await exportBackup(file.name);
            downloadBlob(blob,file.name.replace('.sqlite3','.om35bak'));
          }));
          line.append(button(tr('删除','Delete'), async () => {
            if (!confirm(stamp(file.saved) + tr('\n永久删除这份手动备份？当前记录不受影响。','\nPermanently delete this manual backup? Current records will be kept.'))) return;
            await requestDraft({action:'removeBackup',name:file.name,fileToken:file.fileToken});
            return load();
          },'remove-copy'));
        }
      }
    } else {
      const items = await monthly('history');
      const seen = new Set();
      for (const item of items) {
        if (item.kind === 'auto' && (seen.has(item.revision) || item.revision === currentRevision())) continue;
        seen.add(item.revision);
        row(item.label || tr(...kinds[item.kind]),stamp(item.saved),
          button(tr('预览','Preview'),() => showVersion(item)));
      }
    }
    $('.modal-body',dlg).scrollTop = 0;
    if (!list.childElementCount) return all ? tr('暂无可用备份。','No backups available.') : tr('本月暂无历史版本。','No earlier versions this month.');
  }
  function open(database, startup=false) {
    if (dlg.open) return;
    all = database;
    fatal = startup;
    create.hidden = fatal;
    transfers.hidden = true;
    download.hidden = fatal;
    create.textContent = all ? tr('立即备份','Back up now') : tr('创建手动版本','Create version');
    $('#recovery-title').textContent = all ? backups.textContent : history.textContent;
    $('#recovery-scope').textContent = all ? tr('本机 · 所有月份','Local · All months') : state.data.year + ' / ' + state.data.month;
    $('#recovery-info').textContent = all ? tr('整库包含所有船舶、月份和历史版本。换电脑时请导出 .om35bak 文件，备份未加密，请妥善保管。',
      'All vessels, months and versions. Transfer with an .om35bak file. Keep this unencrypted backup private.') : tr('当前　','Current · ') + summary(state.data);
    list.replaceChildren();
    preview.hidden = true;
    dlg.showModal();
    run(async () => {
      if (!fatal && !await flushDraft()) {
        create.hidden = true;
        throw Error(tr('请先处理左下角的保存错误。','Resolve the save error first.'));
      }
      transfers.hidden = !all;
      return load();
    });
  }
  download.onclick = () => run(async () => {
    const blob = await exportBackup();
    const stamp = new Date().toISOString().replace(/[-:]/g,'').slice(0,15);
    downloadBlob(blob,'OM35_Backup_' + stamp + 'Z.om35bak');
    return tr('已请求下载，请确认备份文件保存位置。','Download requested. Verify the saved file.');
  });
  $('#transfer-import').onclick = () => {
    if (busy) return;
    fileInput.value = '';
    fileInput.click();
  };
  fileInput.onchange = () => run(async () => {
    const file = fileInput.files[0];
    if (!file) return;
    preview.hidden = true;
    if (file.size > 512*1024*1024) throw Error(tr('备份文件不能超过 512 MiB。','Maximum backup size is 512 MiB.'));
    const info = await importBackup(file);
    const count = info.ships.length;
    const apply = async mode => {
      if (state.exporting) throw Error(tr('请等待导出完成。','Wait for the export to finish.'));
      const text = mode === 'append'
        ? tr('保留本机记录，导入的同编号船舶将另存为独立船舶。','Keep local records. Matching vessel IDs will be imported as separate vessels.')
        : tr('将替换本机所有船舶、月份和历史版本。','Replace all local vessels, months and history.');
      if (!confirm(text + tr('请先关闭其他窗口。导入前会备份现有数据库。继续吗？',' Close other windows. The existing database will be backed up. Continue?'))) return;
      await importBackup(file,mode,info);
      notifySaved(true);
      location.reload();
    };
    preview.replaceChildren(element('strong',file.name),
      element('p',tr(count+' 艘船 · '+info.months+' 份月表 · '+info.versions+' 个历史版本',
        count+' vessels · '+info.months+' monthly records · '+info.versions+' versions')),
      element('p',info.ships.slice(0,12).join(' · ') + (count > 12 ? ' …' : '')));
    if (!fatal) preview.append(button(tr('保留本机并追加','Append as vessels'),()=>apply('append'),'btn btn-primary'));
    preview.append(button(tr('替换整库','Replace all'),()=>apply('replace'),'btn btn-outline-danger'));
    preview.hidden = false;
    $('.modal-body',dlg).scrollTop = 0;
  });
  create.onclick = () => run(async () => {
    if (all) {
      if (!await saveNow()) throw Error(tr('请先保存草稿。','Save the draft first.'));
      await load(true);
    } else {
      const label = prompt(tr('版本名称（最多 60 字，可留空）','Version name (optional, up to 60 characters)'),'');
      if (label === null || !await protect('manual',label)) return;
      await load();
    }
  });
  dlg.oncancel = e => { if (busy) e.preventDefault(); };
  dlg.onclick = e => { if (!busy && (e.target === dlg || e.target.closest('[data-close]'))) dlg.close(); };
  history.onclick = () => open(false);
  backups.onclick = () => open(true);
  $('#fatal-backups').onclick = () => open(true,true);
}
