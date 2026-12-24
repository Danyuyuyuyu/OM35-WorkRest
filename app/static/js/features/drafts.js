import { $, showToast, timeHMS } from '../core/dom.js';
import { state } from '../core/store.js';
import { requestDraft } from '../core/api.js';

export const demo = new URLSearchParams(location.search).get('demo') === '1';
const updates = !demo && typeof BroadcastChannel !== 'undefined' ?
  new BroadcastChannel('om35-month-saved') : null;
let revision = 0;
let pending = false;
let holding = false;
let timer;
let writing;

function status(text, error = '') {
  const el = $('#draft-status');
  el.textContent = text;
  el.classList.toggle('is-error', !!error);
  el.title = error || (demo ? '示例窗口的修改仅在当前页面有效' : '按月份保存在当前 Windows 账户，点击立即保存');
}

export function readDraft(period) {
  return demo ? null : requestDraft({ action: 'read', period });
}

export function useDraft(draft) {
  revision = draft?.revision || 0;
  if (draft) {
    state.data = draft.data;
    state.selected = draft.selected;
    status('已恢复本机草稿');
    if (draft.convertedSlots) window.alert('旧草稿中有 ' + draft.convertedSlots + ' 个旧标记（? 或旧 B）已按空白休息处理。请核对实际工时。');
  } else status(demo ? '示例窗口 · 不保存' : '编辑后自动保存');
}

export function queueSave(hold = false) {
  if (demo) return;
  clearTimeout(timer);
  pending = true;
  holding = hold;
  status('正在保存…');
  if (!hold) timer = setTimeout(flushDraft, 150);
}

export function unsaved() {
  return demo ? state.dirty : pending || !!writing;
}

// Keep exactly one request in flight. An edit during a write sets pending
// again and is submitted with the newly returned revision.
async function drain() {
  try {
    while (pending && !holding) {
      pending = false;
      const result = await requestDraft({
        action: 'save', revision, data: state.data, selected: state.selected
      });
      revision = result.revision;
      updates?.postMessage(state.data.year * 12 + state.data.month);
      if (!pending) status('已保存到本机 ' + timeHMS(new Date(result.saved)));
    }
    return !pending;
  } catch (err) {
    pending = true;
    const message = err.name === 'Error' ? err.message : '无法保存，请检查本地服务是否运行。';
    status('未保存 · 点击重试', message);
    showToast(message, 'error', 7000);
    return false;
  } finally {
    writing = null;
  }
}

export function flushDraft() {
  clearTimeout(timer);
  if (writing) return writing;
  if (!pending || holding) return Promise.resolve(!pending);
  writing = drain();
  return writing;
}

export function bindDrafts(onNeighborSaved) {
  updates?.addEventListener('message', e => {
    const current = state.data.year * 12 + state.data.month;
    if (!holding && Math.abs(e.data - current) === 1) onNeighborSaved();
  });
  $('#draft-status').disabled = demo;
  $('#draft-status').addEventListener('click', () => {
    if (!revision && !unsaved()) queueSave();
    flushDraft();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushDraft();
  });
}
