/* DOM query, formatting and transient UI feedback helpers. */
export const $ = (sel, root) => (root || document).querySelector(sel);
export const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
export const PAD = (n) => String(n).padStart(2, '0');

export function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

export function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }

export function fmtH(value) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—';
  return Number(value).toFixed(1);
}

export function timeHM(d) { return PAD(d.getHours()) + ':' + PAD(d.getMinutes()); }
export function timeHMS(d) { return PAD(d.getHours()) + ':' + PAD(d.getMinutes()) + ':' + PAD(d.getSeconds()); }

export function prefersReducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

export function updateValue(el, text) {
  if (el.textContent === text) return;
  const animate = el.textContent && el.textContent !== '—' && !prefersReducedMotion();
  el.textContent = text;
  if (animate) el.animate([{ opacity: .55 }, { opacity: 1 }], { duration: 170, easing: 'ease-out' });
}

export function scrollBehavior() { return prefersReducedMotion() ? 'auto' : 'smooth'; }

let toastTimer = null;
export function showToast(message, kind, duration) {
  const el = $('#toast');
  if (!el) return;
  window.clearTimeout(toastTimer);
  el.textContent = message;
  el.className = 'toast show' + (kind ? ' ' + kind : '');
  toastTimer = window.setTimeout(() => { el.classList.remove('show'); }, duration || 3400);
}

export function showFatal(message) {
  const box = $('#fatal');
  const msg = $('#fatal-message');
  if (msg) msg.textContent = message;
  if (box) box.hidden = false;
}
