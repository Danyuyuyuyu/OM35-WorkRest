import { tr } from '../core/i18n.js';
import { $, deepClone, showToast, timeHMS } from '../core/dom.js';
import { state } from '../core/store.js';
import { requestDraft } from '../core/api.js';

export const demo = new URLSearchParams(location.search).get('demo') === '1';
const updates = !demo && typeof BroadcastChannel !== 'undefined' ?
  new BroadcastChannel('om35-month-saved') : null;
let revision = 0;
let savedSelection;
let pending = false;
let timer;
let writing;
let retryWrite;
let attempts = 0;
let conflict = false;
let protecting = false;
export const currentRevision = () => revision;
export const period = () => state.data.year * 100 + state.data.month;

export function notifySaved(all = false) {
  updates?.postMessage(all ? 'recovered' : {vessel:state.vesselId, month:state.data.year * 12 + state.data.month});
}

export function backupStatus(result) {
  if (result.backupFailed) {
    const msg = tr('草稿已保存，自动备份失败。请检查磁盘空间并手动备份。','Draft saved, automatic backup failed. Check disk space and back up manually.');
    status('已保存 · 备份失败','Saved · Backup failed', msg);
    showToast(msg, 'error', 9000);
  }
}

let lastStatus;
export function refreshDraftStatus() {
  if (lastStatus) status(...lastStatus);
}
function status(zh, en, error = '') {
  lastStatus = [zh, en, error];
  const el = $('#draft-status');
  el.textContent = tr(zh,en);
  el.classList.toggle('is-error', !!error);
  el.title = error || (demo ? tr('示例窗口的修改仅在当前页面有效', 'Changes stay in this demo window') : tr('按月份保存在当前 Windows 账户，点击立即保存', 'Monthly drafts are stored in your Windows account. Click to save now.'));
}

export function readDraft(period) {
  return demo ? null : requestDraft({ action: 'read', period, vesselId: state.vesselId });
}

export function useDraft(draft) {
  revision = draft?.revision || 0;
  if (draft) state.vesselId = draft.vesselId;
  savedSelection = draft?.selected;
  conflict = false;
  attempts = 0;
  retryWrite = null;
  if (draft) {
    status('已恢复本机草稿','Draft restored');
    if (draft.convertedSlots) window.alert(tr('旧草稿中有 ' + draft.convertedSlots + ' 个旧标记（? 或旧 B）已按空白休息处理。请核对实际工时。', `Converted ${draft.convertedSlots} legacy marks (? or old B) to blank rest. Please verify hours.`));
  } else status(demo ? '示例窗口 · 不保存' : '编辑后自动保存',demo ? 'Demo · Not saved' : 'Autosave on edit');
}

export function queueSave() {
  if (demo) return;
  clearTimeout(timer);
  pending = true;
  if (conflict) return;
  status('正在保存…','Saving…');
  timer = setTimeout(flushDraft, 150);
}

export function unsaved() {
  return demo ? state.dirty : pending || !!writing || !!retryWrite;
}

// Keep exactly one request in flight. An edit during a write sets pending
// again and is submitted with the newly returned revision.
async function drain() {
  try {
    while (pending || retryWrite) {
      if (!retryWrite) {
        pending = false;
        retryWrite = { action: 'save', vesselId: state.vesselId, requestId: crypto.randomUUID(), revision,
          data: deepClone(state.data), selected: state.selected };
      }
      const result = await requestDraft(retryWrite);
      state.vesselId = result.vesselId;
      savedSelection = retryWrite.selected;
      retryWrite = null;
      attempts = 0;
      revision = result.revision;
      notifySaved();
      if (!pending) {
        const time = timeHMS(new Date(result.saved));
        status('已保存到本机 ' + time, 'Saved locally ' + time);
        backupStatus(result);
      }
    }
    return !pending;
  } catch (err) {
    clearTimeout(timer);
    const message = err.status ? err.message : tr('无法保存，请检查本地服务是否运行。', 'Could not save. Check the local service.');
    if (!err.status || err.status === 503) {
      if (!err.status) document.dispatchEvent(new Event('om35-check-service'));
      // Keep the exact body and ID until the outcome of the in-flight write is known.
      const seconds = [2,5,10,30][Math.min(attempts++,3)];
      status('未保存 · ' + seconds + ' 秒后重试', 'Unsaved · Retry in ' + seconds + 's', message);
      timer = setTimeout(flushDraft, seconds * 1000);
    } else {
      pending = true;
      retryWrite = null;
      conflict = err.status === 409;
      if (conflict) status('版本冲突 · 点击查看','Conflict · Details',message);
      else status('未保存 · 点击重试','Unsaved · Retry',message);
    }
    if (attempts <= 1) showToast(message, 'error', 7000);
    return false;
  } finally {
    writing = null;
  }
}

export function flushDraft() {
  clearTimeout(timer);
  if (writing) return writing;
  if (conflict) return Promise.resolve(false);
  if (!pending && !retryWrite) return Promise.resolve(true);
  writing = drain();
  return writing;
}

export function saveNow() {
  if (demo) return Promise.resolve(true);
  if (conflict) {
    window.alert(lastStatus[2]);
    return Promise.resolve(false);
  }
  if ((!revision || savedSelection !== state.selected) && !unsaved()) queueSave();
  return flushDraft();
}

// Prevent a second edit between saving the current state and protecting it.
export async function protect(kind, label = '') {
  if (demo) return true;
  if (protecting || $('#app').inert) return false;
  protecting = true;
  const dialog = $('dialog[open]');
  const focus = document.activeElement;
  $('#app').inert = true;
  if (dialog) dialog.inert = true;
  try {
    if (!await saveNow()) throw Error(lastStatus[2]);
    const result = await requestDraft({action:'snapshot', vesselId:state.vesselId, period:period(), revision, kind, label});
    state.vesselId = result.vesselId;
    return true;
  } catch (err) {
    window.alert(tr('未能创建恢复点，操作已取消。', 'Could not create a restore point. Action cancelled. ') + err.message);
    return false;
  } finally {
    $('#app').inert = false;
    if (dialog) dialog.inert = false;
    focus?.focus({preventScroll:true});
    protecting = false;
  }
}

export function bindDrafts(onNeighborSaved) {
  updates?.addEventListener('message', e => {
    const current = state.data.year * 12 + state.data.month;
    if (e.data === 'recovered' || (e.data?.vessel === state.vesselId && Math.abs(e.data.month - current) === 1)) onNeighborSaved();
  });
  $('#draft-status').disabled = demo;
  $('#draft-status').addEventListener('click', saveNow);
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
    e.preventDefault();
    if (demo || e.repeat || $('#app').inert) return;
    const modal = $('dialog[open]');
    if (modal) {
      if (['crew-dialog','remarks-dialog','page1-dialog'].includes(modal.id)) $('form', modal).requestSubmit();
      if (modal.open) return;
    }
    if (document.activeElement?.matches('.remark-editor')) document.activeElement.blur();
    saveNow();
  });
  document.addEventListener('om35-reconnected', () => {
    if (retryWrite && !writing) flushDraft();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushDraft();
  });
}
