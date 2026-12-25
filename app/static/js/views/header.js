import { tr, monthName } from '../core/i18n.js';
/* Header fields: ship/month selects, rank datalist and sync helpers. */
import { $, esc } from '../core/dom.js';
import { state, boot } from '../core/store.js';

export function fillYearOptions() {
  const activeYear = Number(state.data?.year || boot.today.year) || new Date().getFullYear();
  const nowYear = new Date().getFullYear();
  const minYear = Math.min(2020, activeYear, nowYear);
  const maxYear = Math.max(2035, activeYear, nowYear);
  const sel = $('#year');
  let html = '';
  for (let y = minYear; y <= maxYear; y += 1) html += `<option value="${y}">${y}${tr(' 年','')}</option>`;
  sel.innerHTML = html;
}
export function fillMonthOptions() {
  const sel = $('#month');
  let html = '';
  for (let m = 1; m <= 12; m += 1) html += `<option value="${m}">${tr(m+' 月',monthName(m))}</option>`;
  sel.innerHTML = html;
}
export function populateRankDatalist() {
  const list = $('#rank-list');
  if (!list || !boot) return;
  list.innerHTML = (boot.ranks || []).map((r) => `<option value="${esc(r.label)}"></option>`).join('');
}
export function syncHeaderInputs() {
  if (!state.data) return;
  const ship = state.data.ship || {};
  $('#ship-label').textContent = ship.name || tr('填写船名', 'Enter vessel name');
  $('#ship-name').value = ship.name || '';
  $('#ship-imo').value = ship.imo || '';
  $('#ship-updated').value = ship.updated || '';
  $('#ship-flag').value = ship.flag || '';
  $('#year').value = String(state.data.year);
  $('#month').value = String(state.data.month);
}
export function syncMonthSelects() {
  if (!state.data) return;
  $('#year').value = String(state.data.year);
  $('#month').value = String(state.data.month);
}
