import Modal from 'bootstrap/js/dist/modal';
import { $, el, toast, api, upload, avatar, pwField } from './ui.js';

const KEY = 'touko_settings';
export const THEMES = {
  dark: { label: 'Atelier (escuro)', base: 'dark', desc: 'O tema principal: carvão, marfim e dourado âmbar.', sw: ['#121417', '#D9A762'] },
  light: { label: 'Papel Antigo (claro)', base: 'light', desc: 'Pergaminho quente com tinta escura e bronze.', sw: ['#F4EFE6', '#A6722E'] },
  oceano: { label: 'Oceano', base: 'dark', desc: 'Azul profundo com brilho ciano.', sw: ['#0a1224', '#4cc9f0'] },
  floresta: { label: 'Floresta', base: 'dark', desc: 'Verdes escuros e calmos.', sw: ['#0d1a12', '#7ee787'] },
  'por-do-sol': { label: 'Pôr do sol', base: 'dark', desc: 'Roxos quentes com laranja.', sw: ['#1a0f1f', '#ff9f68'] },
  sakura: { label: 'Sakura', base: 'light', desc: 'Rosa suave, claro e delicado.', sw: ['#fdf2f5', '#c2255c'] },
};
const DEFAULTS = { theme: 'dark', micId: '', outId: '', soundKind: 'sonar', soundVol: 60, callVol: 100, notifDm: true, notifMention: true };
let cfg = { ...DEFAULTS };
try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
if (cfg.theme === 'escuro') cfg.theme = 'dark';
if (cfg.theme === 'claro') cfg.theme = 'light';
if (!THEMES[cfg.theme]) cfg.theme = 'dark';

export const get = () => cfg;
export function set(patch) { cfg = { ...cfg, ...patch }; try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch {} }
export function applyTheme(name = cfg.theme) {
  const t = THEMES[name] || THEMES.dark;
  document.documentElement.setAttribute('data-bs-theme', t.base);
  document.documentElement.setAttribute('data-theme', name);
}
applyTheme();

let ac;
function tone(notes, type, vol) {
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
    let t = ac.currentTime;
    for (const [f, d] of notes) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + 0.03);
      t += d * 0.9;
    }
  } catch {}
}
const SOUNDS = {
  sonar: { label: 'Sonar', type: 'sine', join: [[660, .14], [990, .2]], leave: [[990, .14], [660, .2]] },
  bip: { label: 'Bip', type: 'square', join: [[880, .07], [1175, .09]], leave: [[587, .12]] },
  suave: { label: 'Suave', type: 'triangle', join: [[523, .14], [659, .14], [784, .22]], leave: [[784, .14], [523, .24]] },
};
export function playSound(kind, override) {
  const k = override || cfg.soundKind;
  if (k === 'nenhum') return;
  const def = SOUNDS[k] || SOUNDS.sonar;
  tone(kind === 'dm' ? [[740, .09], [988, .14]] : def[kind], def.type, (cfg.soundVol / 100) * 0.25);
}
export function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  try { new Notification(title, { body, icon: '/favicon.svg' }); } catch {}
}

async function squareImage(file, size = 256) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(bmp.width, bmp.height), c = document.createElement('canvas');
  c.width = c.height = size;
  c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  const blob = await new Promise(res => c.toBlob(res, 'image/webp', 0.85));
  return blob && blob.type === 'image/webp' ? blob : new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
}
const slider = (value, onInput) => el('input', { type: 'range', class: 'form-range', min: 0, max: 100, value, oninput: e => onInput(Number(e.target.value)) });
const check = (label, checked, onChange) => el('label', { class: 'form-check d-flex gap-2 align-items-center mb-2' },
  el('input', { type: 'checkbox', class: 'form-check-input mt-0', checked, onchange: e => onChange(e.target.checked) }), el('span', { text: label }));

export function openSettings(ctx) {
  const { S, logout, applyAudio } = ctx;
  let tab = 'conta';
  const pane = el('div', { class: 'settings-pane' });
  const nav = el('div', { class: 'tabs', role: 'tablist' });

  const PANES = {
    conta() {
      const me = S.me;
      const file = el('input', { type: 'file', class: 'd-none', accept: 'image/png,image/jpeg,image/webp,image/gif', onchange: async e => {
        const f = e.target.files[0]; e.target.value = '';
        if (!f) return;
        try { await upload('/me/avatar', await squareImage(f)); toast('Foto atualizada.'); }
        catch (ex) { toast(ex.message || 'Não foi possível usar essa imagem.'); }
      } });
      const username = el('input', { class: 'form-control', value: me.username, maxlength: 20, minlength: 3, required: true, 'aria-label': 'Nome de utilizador' });
      const bio = el('textarea', { class: 'form-control', rows: 3, maxlength: 200, placeholder: 'Escreve algo sobre ti…', 'aria-label': 'Bio' }); bio.value = me.bio || '';
      const cur = pwField('Password atual', 'current-password'), nxt = pwField('Nova password', 'new-password');
      return [
        el('div', { class: 'prof-head' }, avatar(me.username, me.color, { img: me.avatar_id }),
          el('div', {}, el('div', { class: 'fw-semibold', text: me.username }), el('div', { class: 'text-secondary small', text: me.email }),
            el('div', { class: 'small ' + (me.email_verified ? 'text-success' : 'text-warning'), text: me.email_verified ? '✔ Email confirmado' : '⚠ Email por confirmar' })),
          el('div', { class: 'prof-btns' }, el('button', { class: 'btn btn-sm btn-outline-accent', type: 'button', text: 'Alterar foto', onclick: () => file.click() }), file,
            me.avatar_id ? el('button', { class: 'btn btn-sm btn-outline-secondary', type: 'button', text: 'Remover', onclick: async () => { try { await api('/me/avatar', 'DELETE'); } catch (ex) { toast(ex.message); } } }) : null)),
        !me.email_verified ? el('button', { class: 'btn btn-sm btn-outline-accent mb-3', type: 'button', text: 'Reenviar email de confirmação',
          onclick: async () => { try { await api('/auth/resend-verification', 'POST', { email: me.email }); toast('Email enviado (vê também o spam).'); } catch (ex) { toast(ex.message); } } }) : null,
        el('form', { class: 'mb-4', onsubmit: async e => {
          e.preventDefault();
          try { const { user } = await api('/me', 'PATCH', { username: username.value, bio: bio.value }); Object.assign(S.me, user); toast('Perfil guardado.'); }
          catch (ex) { toast(ex.message); } } },
          el('label', { class: 'form-label', text: 'Nome de utilizador' }), el('div', { class: 'mb-3' }, username),
          el('label', { class: 'form-label', text: 'Bio' }), el('div', { class: 'mb-3' }, bio),
          el('button', { class: 'btn btn-accent', text: 'Guardar perfil' })),
        el('h3', { class: 'fs-6', text: 'Mudar password' }),
        el('form', { class: 'mb-4', onsubmit: async e => {
          e.preventDefault();
          try { await api('/me/password', 'POST', { current: cur.input.value, next: nxt.input.value }); cur.input.value = nxt.input.value = ''; toast('Password alterada. As outras sessões foram terminadas.'); }
          catch (ex) { toast(ex.message); } } }, cur.node, nxt.node, el('button', { class: 'btn btn-outline-accent', text: 'Alterar password' })),
        el('button', { class: 'btn btn-outline-danger', type: 'button', text: 'Terminar sessão', onclick: logout }),
      ];
    },
    voz() {
      const micSel = el('select', { class: 'form-select', 'aria-label': 'Microfone', onchange: e => set({ micId: e.target.value }) });
      const outSel = el('select', { class: 'form-select', 'aria-label': 'Saída de áudio', onchange: e => { set({ outId: e.target.value }); applyAudio(); } });
      const note = el('div', { class: 'form-text' });
      const canSink = 'setSinkId' in HTMLMediaElement.prototype;
      async function fill() {
        try {
          const devs = await navigator.mediaDevices.enumerateDevices();
          const opts = (kind, sel, cur) => {
            sel.replaceChildren(el('option', { value: '', text: 'Predefinido do sistema' }));
            devs.filter(d => d.kind === kind).forEach((d, i) => sel.append(el('option', { value: d.deviceId, text: d.label || `Dispositivo ${i + 1}` })));
            sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';
          };
          opts('audioinput', micSel, cfg.micId); opts('audiooutput', outSel, cfg.outId);
          note.textContent = devs.some(d => d.kind === 'audioinput' && d.label) ? 'O microfone aplica-se na próxima vez que entrares numa chamada.' : '';
          if (note.textContent === '') note.append(el('button', { class: 'btn btn-link p-0', type: 'button', text: 'Permitir acesso para ver os nomes dos dispositivos', onclick: async () => {
            try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); fill(); } catch { toast('Sem permissão para o microfone.'); } } }));
        } catch { note.textContent = 'Este browser não permite listar dispositivos.'; }
      }
      if (!canSink) outSel.disabled = true;
      fill();
      const soundSel = el('select', { class: 'form-select', 'aria-label': 'Som ao entrar e sair', onchange: e => set({ soundKind: e.target.value }) },
        ...Object.entries(SOUNDS).map(([k, s]) => el('option', { value: k, text: s.label })), el('option', { value: 'nenhum', text: 'Nenhum' }));
      soundSel.value = cfg.soundKind;
      return [
        el('label', { class: 'form-label', text: 'Microfone' }), micSel, note,
        el('label', { class: 'form-label mt-3', text: 'Saída de áudio' }), outSel,
        canSink ? null : el('div', { class: 'form-text', text: 'Este browser não permite escolher a saída de áudio.' }),
        el('label', { class: 'form-label mt-3', text: `Volume das chamadas` }), slider(cfg.callVol, v => { set({ callVol: v }); applyAudio(); }),
        el('label', { class: 'form-label mt-3', text: 'Som ao entrar e sair da chamada' }), soundSel,
        el('div', { class: 'd-flex gap-2 mt-2' },
          el('button', { class: 'btn btn-sm btn-outline-accent', type: 'button', text: '▶ Ouvir entrar', onclick: () => playSound('join', soundSel.value) }),
          el('button', { class: 'btn btn-sm btn-outline-accent', type: 'button', text: '▶ Ouvir sair', onclick: () => playSound('leave', soundSel.value) })),
        el('label', { class: 'form-label mt-3', text: 'Volume dos sons' }), slider(cfg.soundVol, v => set({ soundVol: v })),
        el('div', { class: 'form-text', text: 'Ouves este som quando tu ou outra pessoa entra ou sai da chamada. Só muda para ti.' }),
      ];
    },
    notif() {
      const supported = 'Notification' in window;
      const status = el('div', { class: 'form-text mb-3', text: !supported ? 'Este browser não suporta notificações.' : Notification.permission === 'granted' ? 'Ativadas.' : Notification.permission === 'denied' ? 'Bloqueadas no browser (altera nas permissões do site).' : 'Ainda não ativadas.' });
      return [
        el('button', { class: 'btn btn-accent mb-1', type: 'button', text: 'Ativar notificações do sistema', disabled: !supported,
          onclick: async () => { try { await Notification.requestPermission(); } catch {} show('notif'); } }), status,
        check('Mostrar aviso quando recebo uma mensagem privada', cfg.notifDm, v => set({ notifDm: v })),
        check('Mostrar aviso quando alguém me menciona', cfg.notifMention, v => set({ notifMention: v })),
        el('div', { class: 'form-text', text: 'Os avisos do sistema só aparecem quando o TOUKO está em segundo plano. Os sons usam o volume definido em "Voz e áudio".' }),
      ];
    },
    aspeto() {
      return Object.entries(THEMES).map(([k, t]) => el('button', { type: 'button', class: 'theme-card' + (cfg.theme === k ? ' active' : ''),
        onclick: () => { set({ theme: k }); applyTheme(k); show('aspeto'); } },
        el('span', { class: 'swatch' }, el('i', { style: { background: t.sw[0] } }), el('i', { style: { background: t.sw[1] } })),
        el('span', { class: 'grow' }, el('strong', { text: t.label }), el('small', { text: t.desc }))));
    },
  };
  const LABELS = [['conta', 'Conta'], ['voz', 'Voz e áudio'], ['notif', 'Notificações'], ['aspeto', 'Aparência']];
  function show(t) {
    tab = t;
    nav.replaceChildren(...LABELS.map(([k, l]) => el('button', { type: 'button', role: 'tab', class: 'tab' + (k === t ? ' active' : ''), 'aria-selected': String(k === t), text: l, onclick: () => show(k) })));
    pane.replaceChildren(...PANES[t]().filter(Boolean));
  }
  document.addEventListener('touko:profile', () => { if ($('#settingsModal').classList.contains('show') && tab === 'conta') show('conta'); });
  $('#settings-body').replaceChildren(nav, pane);
  show('conta');
  Modal.getOrCreateInstance($('#settingsModal')).show();
}
