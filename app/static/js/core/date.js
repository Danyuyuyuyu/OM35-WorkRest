import { tr } from './i18n.js';
import { state } from './store.js';

export function slotLabel(slot) {
  return String(Math.floor(slot / 2)).padStart(2,'0') + (slot % 2 ? ':30' : ':00');
}

export function inService(c, day, slot) {
  return day >= c.startDay && day <= c.endDay &&
    (day !== c.startDay || slot >= c.startSlot) && (day !== c.endDay || slot < c.endSlot);
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function daysInMonth(year, month) {
  const y = year === undefined ? state.data.year : year;
  const m = month === undefined ? state.data.month : month;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function weekdayOf(day) {
  return tr(WEEKDAYS,['Sun','Mon','Tue','Wed','Thu','Fri','Sat'])[new Date(Date.UTC(state.data.year, state.data.month - 1, day)).getUTCDay()];
}
