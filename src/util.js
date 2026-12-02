const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** 서버 데이터·사용자 입력은 모두 esc()로 넣는다 */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export function rid(prefix) {
  const r = globalThis.crypto?.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
  return prefix + Date.now().toString(36) + r; // ^[A-Za-z0-9_-]{1,64}$
}

export const kb = (bytes) => `${Math.max(1, Math.round(bytes / 1024))}KB`;
export const fmt2 = (v) => (v === null || v === undefined || v === '' ? '' : Number(v).toFixed(2));

/** ISO 시각(+09:00 등) 또는 ms → 'YYYY-MM-DD HH:MM' (기기 로컬) */
export function stamp(t) {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return String(t || '');
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

let toastTimer;
export function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}
