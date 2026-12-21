import { state } from './store.js';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function daysInMonth(year, month) {
  const y = year === undefined ? state.data.year : year;
  const m = month === undefined ? state.data.month : month;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function weekdayOf(day) {
  return WEEKDAYS[new Date(Date.UTC(state.data.year, state.data.month - 1, day)).getUTCDay()];
}
