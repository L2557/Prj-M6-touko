import Toast from 'bootstrap/js/dist/toast';

export const $ = (sel, root = document) => root.querySelector(sel);
export const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'style') Object.assign(n.style, v);
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
  return n;
};

export const fmtTime = iso => new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
export const fmtDay = iso => {
  const d = new Date(iso), today = new Date(), yest = new Date(Date.now() - 864e5);
  if (d.toDateString() === today.toDateString()) return 'Hoje';
  if (d.toDateString() === yest.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
};
export const fmtSize = b => (b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const hueOf = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
export const safeUrl = raw => { try { const u = new URL(raw); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; } };
export const safeColor = c => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : null);

async function parse(r) {
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) throw Object.assign(new Error(data.error || 'Ocorreu um erro.'), { status: r.status, code: data.code });
  return data;
}
export const api = (path, method = 'GET', body) => fetch('/api' + path, { method, credentials: 'same-origin',
  headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }).then(parse);
export const upload = (path, blob, headers = {}) => fetch('/api' + path, { method: 'POST', credentials: 'same-origin', headers, body: blob }).then(parse);

export function toast(text) {
  const t = el('div', { class: 'toast align-items-center', role: 'status', 'aria-live': 'polite' },
    el('div', { class: 'd-flex' }, el('div', { class: 'toast-body', text }),
      el('button', { type: 'button', class: 'btn-close me-2 m-auto', 'data-bs-dismiss': 'toast', 'aria-label': 'Fechar' })));
  $('#toasts').append(t);
  t.addEventListener('hidden.bs.toast', () => t.remove());
  new Toast(t, { delay: 3500 }).show();
}

export function avatar(name, color, opts = {}) {
  const bg = safeColor(color) || `hsl(${hueOf(name)} 60% 70%)`;
  const img = Number.isInteger(opts.img) ? el('img', { class: 'avatar-img', src: `/api/files/${opts.img}`, alt: '', loading: 'lazy',
    onerror: e => e.target.remove() }) : null;
  return el('div', { class: 'avatar', style: { background: bg }, 'aria-hidden': 'true' }, name.charAt(0).toUpperCase(), img,
    opts.presence != null ? el('span', { class: 'presence' + (opts.presence ? ' on' : '') }) : null);
}

export function pwField(label, autocomplete, { min = 8 } = {}) {
  const input = el('input', { class: 'form-control', type: 'password', required: true, minlength: min, maxlength: 72, autocomplete, 'aria-label': label });
  const btn = el('button', { type: 'button', class: 'btn btn-outline-secondary pw-toggle', title: 'Mostrar password', 'aria-label': 'Mostrar password', 'aria-pressed': 'false', text: '👁' });
  btn.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? '🙈' : '👁';
    btn.title = btn.ariaLabel = show ? 'Esconder password' : 'Mostrar password';
    btn.setAttribute('aria-pressed', String(show));
  });
  return { input, node: el('div', { class: 'mb-3' }, el('label', { class: 'form-label', text: label }), el('div', { class: 'input-group' }, input, btn)) };
}
