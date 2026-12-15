import { io } from 'socket.io-client';
import Modal from 'bootstrap/js/dist/modal';
import Offcanvas from 'bootstrap/js/dist/offcanvas';
import { $, el, fmtTime, fmtDay, fmtSize, safeUrl, safeColor, api, upload, toast, avatar } from './ui.js';
import { createVoice } from './voice.js';
import * as settings from './settings.js';
import { openServerSettings } from './admin.js';
import { createGames } from './games.js';

const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🎉'];
const MODS = ['owner', 'admin'];

const S = {
  me: null, servers: [], channels: [], dms: [], members: [], online: new Set(),
  current: { kind: 'home', serverId: null, channelId: null },
  msgs: [], hasMore: false, unread: {}, typing: {}, socket: null, voice: {},
};
const serverById = id => S.servers.find(s => s.id === id);
const channelsOf = sid => S.channels.filter(c => c.server_id === sid);
const dmById = id => S.dms.find(d => d.id === id);
const chanById = id => S.channels.find(c => c.id === id);
const isVoice = ch => ch?.kind === 'voice';
const myRole = () => (S.current.kind === 'server' ? serverById(S.current.serverId)?.role : null);
const closeNav = () => { Offcanvas.getInstance($('#navPanel'))?.hide(); };

const games = createGames({ S, el, $, toast, avatar });
const voice = createVoice({ S, el, $, toast, avatar, settings, onChange: () => { renderSide(); renderCallView(); } });

const MODES = {
  login: { submit: 'Entrar', fields: ['email', 'password'], text: 'Ainda não tens conta?', btn: 'Criar conta', next: 'register' },
  register: { submit: 'Criar conta', fields: ['username', 'email', 'password'], text: 'Já tens conta?', btn: 'Entrar', next: 'login' },
  forgot: { submit: 'Enviar link de recuperação', fields: ['email'], text: 'Lembraste-te da password?', btn: 'Voltar a entrar', next: 'login' },
  reset: { submit: 'Guardar nova password', fields: ['password'], text: '', btn: 'Cancelar', next: 'login' },
};
let mode = 'login', resetToken = null;
const authMsg = (kind, text) => {
  $('#auth-error').classList.toggle('d-none', kind !== 'error'); $('#auth-info').classList.toggle('d-none', kind !== 'info');
  if (kind) $(kind === 'error' ? '#auth-error' : '#auth-info').textContent = text;
};
function setMode(m) {
  mode = m;
  const cfg = MODES[m];
  for (const f of ['username', 'email', 'password']) {
    const on = cfg.fields.includes(f);
    $(`#f-${f}`).classList.toggle('d-none', !on);
    $(`#${f}`).required = on; $(`#${f}`).disabled = !on;
  }
  $('#password').autocomplete = m === 'login' ? 'current-password' : 'new-password';
  $('#pw-label').textContent = m === 'reset' ? 'Nova password' : 'Password';
  $('#pw-hint').classList.toggle('d-none', m !== 'register' && m !== 'reset');
  $('#auth-submit').textContent = cfg.submit;
  $('#auth-switch').textContent = cfg.btn; $('#auth-switch-text').textContent = cfg.text;
  $('#forgot-link').classList.toggle('d-none', m !== 'login');
  $('#resend-link').classList.add('d-none');
  authMsg(null);
}
$('#auth-switch').addEventListener('click', () => { resetToken = null; setMode(MODES[mode].next); });
$('#forgot-link').addEventListener('click', () => setMode('forgot'));
$('#pw-toggle').addEventListener('click', () => {
  const pw = $('#password'), show = pw.type === 'password';
  pw.type = show ? 'text' : 'password';
  $('#pw-toggle').textContent = show ? '🙈' : '👁';
  $('#pw-toggle').title = $('#pw-toggle').ariaLabel = show ? 'Esconder password' : 'Mostrar password';
  $('#pw-toggle').setAttribute('aria-pressed', String(show));
});
$('#resend-link').addEventListener('click', async () => {
  try { await api('/auth/resend-verification', 'POST', { email: $('#email').value }); authMsg('info', 'Se a conta existir e ainda não estiver confirmada, enviámos um novo email.'); }
  catch (ex) { authMsg('error', ex.message); }
});
$('#auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#auth-submit'), email = $('#email').value, password = $('#password').value;
  authMsg(null); btn.disabled = true;
  try {
    if (mode === 'forgot') {
      await api('/auth/forgot', 'POST', { email });
      authMsg('info', 'Se existir uma conta com esse email, enviámos um link para escolheres uma nova password (vale 1 hora).');
    } else if (mode === 'reset') {
      await api('/auth/reset', 'POST', { token: resetToken, password });
      resetToken = null; setMode('login'); $('#password').value = '';
      authMsg('info', 'Password alterada! Já podes entrar com a nova password.');
    } else {
      const res = await api('/auth/' + mode, 'POST', { email, username: $('#username').value, password });
      $('#password').value = '';
      if (res.needsVerification) { setMode('login'); authMsg('info', 'Conta criada! Enviámos um email de confirmação: abre o link e depois entra.'); }
      else await boot();
    }
  } catch (ex) {
    authMsg('error', ex.message);
    if (ex.code === 'unverified') $('#resend-link').classList.remove('d-none');
  } finally { btn.disabled = false; }
});

async function logout() {
  try { await api('/auth/logout', 'POST'); } catch {}
  await voice.leave();
  S.socket?.disconnect();
  location.reload();
}

const showAuth = () => { $('#auth-view').classList.remove('d-none'); $('#app-view').classList.add('d-none'); };
async function boot() {
  let st;
  try { st = await api('/me'); } catch { showAuth(); return; }
  Object.assign(S, { me: st.user, servers: st.servers, channels: st.channels, dms: st.dms });
  S.dms.forEach(d => d.online && S.online.add(d.user_id));
  $('#auth-view').classList.add('d-none');
  $('#app-view').classList.remove('d-none');
  connect();
  S.servers.length ? selectServer(S.servers[0].id) : selectHome();
  if (!S.me.email_verified) toast('Confirma o teu email: enviámos-te uma mensagem (Definições → Conta).');
}
async function handleEmailLinks() {
  const qs = new URLSearchParams(location.search), verify = qs.get('verify'), reset = qs.get('reset');
  if (!verify && !reset) return false;
  history.replaceState(null, '', location.pathname);
  if (verify) {
    try { await api('/auth/verify', 'POST', { token: verify }); toast('Email confirmado! ✔'); } catch (ex) { toast(ex.message); }
    return false;
  }
  resetToken = reset; showAuth(); setMode('reset');
  return true;
}

function connect() {
  const s = io({ withCredentials: true });
  S.socket = s;
  voice.bind(s);
  games.bind(s);
  let first = true;
  s.on('connect', () => {
    $('#conn').classList.add('d-none');
    if (!first && S.current.channelId) loadMessages();
    first = false;
  });
  s.on('disconnect', () => $('#conn').classList.remove('d-none'));
  s.on('connect_error', e => { if (e.message === 'unauthorized') location.reload(); });

  s.on('message:new', m => {
    const here = m.channel_id === S.current.channelId, theirs = m.user_id !== S.me.id;
    if (here) { S.msgs.push(m); renderMessages(); delete S.typing[m.user_id]; renderTyping(); }
    if (theirs && (!here || document.hidden)) {
      S.unread[m.channel_id] = (S.unread[m.channel_id] || 0) + 1;
      renderRail(); renderSide();
    }
    if (m.user_id === S.me.id) return;
    const dm = dmById(m.channel_id), mention = m.mentions?.includes(S.me.id), cfg = settings.get();
    const wants = (dm && cfg.notifDm) || (mention && cfg.notifMention);
    if (!wants) return;
    const what = m.content || (m.attachment ? `📎 ${m.attachment.name}` : '');
    if (!here || document.hidden) { settings.playSound('dm'); settings.notify(dm ? `Mensagem de ${m.username}` : `${m.username} mencionou-te`, what); }
    if (!here) toast(dm ? `Nova mensagem de ${m.username}` : `${m.username} mencionou-te`);
  });
  s.on('message:edited', ({ id, channelId, content, edited_at }) => {
    if (channelId !== S.current.channelId) return;
    const m = S.msgs.find(x => x.id === id);
    if (m) { m.content = content; m.edited_at = edited_at; renderMessages(); }
  });
  s.on('message:deleted', ({ id, channelId }) => {
    if (channelId !== S.current.channelId) return;
    S.msgs = S.msgs.filter(x => x.id !== id); renderMessages();
  });
  s.on('reaction:update', ({ messageId, channelId, reactions }) => {
    if (channelId !== S.current.channelId) return;
    const m = S.msgs.find(x => x.id === messageId);
    if (m) { m.reactions = reactions; renderMessages(); }
  });
  s.on('typing', ({ channelId, userId, username }) => {
    if (channelId !== S.current.channelId) return;
    clearTimeout(S.typing[userId]?.t);
    S.typing[userId] = { username, t: setTimeout(() => { delete S.typing[userId]; renderTyping(); }, 3000) };
    renderTyping();
  });
  s.on('presence', ({ userId, username, online }) => {
    online ? S.online.add(userId) : S.online.delete(userId);
    const d = dmById(S.current.channelId);
    const relevant = S.members.some(m => m.id === userId) || d?.user_id === userId;
    if (relevant && userId !== S.me.id) {
      const txt = `${username} ${online ? 'entrou no chat' : 'saiu do chat'}`;
      sysLine(txt); toast(txt);
    }
    renderMembers(); renderSide();
  });
  s.on('channel:created', ({ serverId, channel }) => {
    if (!S.channels.some(c => c.id === channel.id)) S.channels.push(channel);
    if (S.current.serverId === serverId) renderSide();
  });
  s.on('member:joined', ({ serverId, user }) => {
    if (S.current.serverId !== serverId || S.members.some(m => m.id === user.id)) return;
    S.members.push({ ...user, online: true }); S.online.add(user.id);
    if (user.id !== S.me.id) { sysLine(`${user.username} juntou-se ao servidor`); toast(`${user.username} juntou-se ao servidor`); }
    renderMembers();
  });
  s.on('member:left', ({ serverId, userId }) => {
    if (S.current.serverId !== serverId) return;
    const m = S.members.find(x => x.id === userId);
    S.members = S.members.filter(x => x.id !== userId);
    if (m && userId !== S.me.id) sysLine(`${m.username} saiu do servidor`);
    renderMembers();
  });
  s.on('member:role', ({ serverId, userId, role }) => {
    if (userId === S.me.id) { const sv = serverById(serverId); if (sv) { sv.role = role; toast(role === 'admin' ? 'Foste promovido/a a administrador.' : 'Já não és administrador.'); } }
    if (S.current.serverId === serverId) { const m = S.members.find(x => x.id === userId); if (m) m.role = role; renderMembers(); }
    renderSide(); renderMessages();
  });
  s.on('server:removed', ({ serverId, reason }) => {
    const name = serverById(serverId)?.name || 'o servidor';
    S.servers = S.servers.filter(x => x.id !== serverId);
    S.channels = S.channels.filter(c => c.server_id !== serverId);
    if (voice.serverId() === serverId) voice.leave();
    Modal.getInstance($('#srvSettingsModal'))?.hide();
    if (S.current.serverId === serverId) S.servers.length ? selectServer(S.servers[0].id) : selectHome(); else renderRail();
    toast({ kicked: `Foste expulso/a de ${name}.`, banned: `Foste banido/a de ${name}.`, deleted: `${name} foi apagado.`, left: `Saíste de ${name}.` }[reason] || `Já não estás em ${name}.`);
  });
  s.on('profile:updated', u => {
    if (u.userId === S.me.id) Object.assign(S.me, { username: u.username, bio: u.bio, avatar_id: u.avatar_id });
    for (const list of [S.members, S.msgs.filter(m => !m.sys)]) list.forEach(x => { if ((x.user_id ?? x.id) === u.userId) Object.assign(x, { username: u.username, avatar_id: u.avatar_id }); });
    S.dms.forEach(d => { if (d.user_id === u.userId) Object.assign(d, { username: u.username, avatar_id: u.avatar_id }); });
    renderSide(); renderMembers(); renderMessages(); renderHeader();
    document.dispatchEvent(new Event('touko:profile'));
  });
  s.on('dm:created', dm => {
    if (!dmById(dm.id)) S.dms.push(dm);
    S.online.add(dm.user_id); renderSide();
  });
}

function resetView() { S.msgs = []; S.hasMore = false; S.typing = {}; $('#mention-box').classList.add('d-none'); }
function selectHome() {
  S.current = { kind: 'home', serverId: null, channelId: null };
  S.members = []; resetView(); renderAll(); closeNav();
}
async function selectServer(id, channelId) {
  const chans = channelsOf(id);
  const ch = chans.find(c => c.id === channelId) || chans.find(c => !isVoice(c));
  S.current = { kind: 'server', serverId: id, channelId: ch?.id ?? null };
  resetView(); S.members = []; renderAll(); closeNav();
  const [members] = await Promise.all([api(`/servers/${id}/members`), ch && !isVoice(ch) ? loadMessages() : null]);
  if (ch && isVoice(ch) && S.current.channelId === ch.id) voice.join(ch.id, id);
  if (S.current.serverId !== id) return;
  S.members = members; members.forEach(m => m.online && S.online.add(m.id));
  renderMembers(); renderMessages();
}
function selectChannel(id) { selectServer(S.current.serverId, id); }
function selectDm(id) {
  const d = dmById(id);
  S.current = { kind: 'dm', serverId: null, channelId: id };
  resetView();
  S.members = [{ id: S.me.id, username: S.me.username, color: S.me.color, avatar_id: S.me.avatar_id },
    { id: d.user_id, username: d.username, color: d.color, avatar_id: d.avatar_id }];
  renderAll(); closeNav(); loadMessages();
}
async function openDm(username) {
  try {
    const dm = await api('/dm', 'POST', { username });
    if (!dmById(dm.id)) S.dms.push(dm);
    selectDm(dm.id);
  } catch (e) { toast(e.message); }
}

async function loadMessages() {
  const id = S.current.channelId;
  if (!id || isVoice(chanById(id))) return;
  try {
    const list = await api(`/channels/${id}/messages`);
    if (S.current.channelId !== id) return;
    S.msgs = list; S.hasMore = list.length >= 50; S.unread[id] = 0;
    renderMessages(true); renderSide(); renderRail();
  } catch (e) { toast(e.message); }
}
async function loadOlder() {
  const first = S.msgs.find(m => !m.sys);
  if (!first) return;
  const box = $('#messages'), prev = box.scrollHeight;
  const older = await api(`/channels/${S.current.channelId}/messages?before=${first.id}`);
  S.hasMore = older.length >= 50; S.msgs = [...older, ...S.msgs];
  renderMessages(false); box.scrollTop = box.scrollHeight - prev;
}
let sysId = 0;
function sysLine(text) { if (!S.current.channelId) return; S.msgs.push({ sys: true, id: 's' + ++sysId, text }); renderMessages(); }

const emit = (ev, data) => S.socket.emit(ev, data, ack => { if (ack && ack.ok === false && ack.error) toast(ack.error); });
function startEdit(m, textEl) {
  const input = el('input', { class: 'form-control form-control-sm', value: m.content, maxlength: 2000, 'aria-label': 'Editar mensagem' });
  textEl.replaceChildren(input); input.focus();
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') renderMessages();
    if (e.key === 'Enter') {
      const v = input.value.trim();
      v && v !== m.content ? emit('message:edit', { id: m.id, content: v }) : renderMessages();
    }
  });
}

function renderAll() { renderRail(); renderSide(); renderHeader(); renderMembers(); renderMessages(true); renderTyping(); renderCallView(); games.sync(); }

function renderCallView() {
  const ch = chanById(S.current.channelId), inVoice = S.current.kind === 'server' && isVoice(ch);
  $('#messages').classList.toggle('d-none', inVoice);
  $('#typing').classList.toggle('d-none', inVoice);
  $('#composer').classList.toggle('d-none', inVoice || !S.current.channelId);
  $('#call').classList.toggle('d-none', !inVoice);
  voice.render(inVoice ? ch : null);
}

function renderRail() {
  const rail = $('#rail'), c = S.current;
  const hasUnread = pred => Object.entries(S.unread).some(([id, n]) => n > 0 && pred(Number(id)));
  rail.replaceChildren(
    el('button', { class: 'rail-btn home' + (c.kind !== 'server' ? ' active' : '') + (hasUnread(id => !!dmById(id)) ? ' dot' : ''),
      title: 'Início e mensagens diretas', 'aria-label': 'Início e mensagens diretas', onclick: selectHome },
      el('img', { src: '/images/logo-touko.jpeg', alt: '' })),
    el('div', { class: 'rail-sep' }),
    ...S.servers.map(s => el('button', {
      class: 'rail-btn' + (c.kind === 'server' && c.serverId === s.id ? ' active' : '') + (hasUnread(id => channelsOf(s.id).some(x => x.id === id)) ? ' dot' : ''),
      title: s.name, 'aria-label': s.name, text: s.name.slice(0, 2), onclick: () => selectServer(s.id) })),
    el('button', { class: 'rail-btn', title: 'Criar ou entrar num servidor', 'aria-label': 'Criar ou entrar num servidor', text: '+',
      onclick: () => { $('#srv-error').classList.add('d-none'); Modal.getOrCreateInstance($('#srvModal')).show(); } }));
  syncUnreadIndicators();
}

const FAVICON = { default: '/images/favicon-default.jpeg', unread: '/images/favicon-unread.jpeg' };
let faviconState = null;
function syncUnreadIndicators() {
  const total = Object.values(S.unread).reduce((a, b) => a + b, 0), state = total > 0 ? 'unread' : 'default';
  document.title = total > 0 ? `(${total > 99 ? '99+' : total}) TOUKO` : 'TOUKO';
  if (state === faviconState) return;
  faviconState = state;
  const old = $('#favicon'), link = old.cloneNode();
  link.href = FAVICON[state];
  old.replaceWith(link);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !S.me || !S.current.channelId || !S.unread[S.current.channelId]) return;
  S.unread[S.current.channelId] = 0; renderRail(); renderSide();
});

function renderSide() {
  const head = $('#side-head'), body = $('#side-body'), c = S.current;
  body.replaceChildren();
  if (c.kind === 'server' && serverById(c.serverId)) {
    const s = serverById(c.serverId);
    head.replaceChildren(el('strong', { text: s.name }), el('span', { class: 'head-btns' },
      el('button', { class: 'btn btn-sm btn-outline-accent', text: 'Convidar', title: 'Copiar código de convite', onclick: async () => {
        try { await navigator.clipboard.writeText(s.invite_code); toast(`Código copiado: ${s.invite_code}`); }
        catch { toast(`Código de convite: ${s.invite_code}`); } } }),
      el('button', { class: 'btn-icon', title: 'Definições do servidor', 'aria-label': 'Definições do servidor', text: '⚙️',
        onclick: () => openServerSettings({ S, serverById, refresh: () => { renderMembers(); renderSide(); } }) })));
    const form = el('form', { class: 'mini-form d-none', onsubmit: async e => {
      e.preventDefault();
      const input = $('input', form);
      try { const ch = await api(`/servers/${s.id}/channels`, 'POST', { name: input.value, kind: $('select', form).value });
        if (!S.channels.some(x => x.id === ch.id)) S.channels.push(ch);
        input.value = ''; form.classList.add('d-none'); selectChannel(ch.id);
      } catch (ex) { toast(ex.message); } } },
      el('input', { class: 'form-control', placeholder: 'novo-canal', maxlength: 24, required: true, 'aria-label': 'Nome do canal' }),
      el('select', { class: 'form-select form-select-sm', 'aria-label': 'Tipo de canal' },
        el('option', { value: 'text', text: 'Texto' }), el('option', { value: 'voice', text: 'Voz' })),
      el('button', { class: 'btn btn-sm btn-accent', text: 'Criar' }));
    const chans = channelsOf(s.id);
    body.append(el('div', { class: 'group-label' }, el('span', { text: 'Canais de texto' }),
      MODS.includes(s.role) ? el('button', { class: 'act', text: '+', title: 'Criar canal', 'aria-label': 'Criar canal',
        onclick: () => { form.classList.toggle('d-none'); $('input', form).focus(); } }) : null), form,
      ...chans.filter(ch => !isVoice(ch)).map(ch => el('button', { class: 'item' + (ch.id === c.channelId ? ' active' : ''), onclick: () => selectChannel(ch.id) },
        el('span', { text: '#' }), el('span', { class: 'grow', text: ch.name }),
        S.unread[ch.id] ? el('span', { class: 'count', text: S.unread[ch.id] }) : null)),
      el('div', { class: 'group-label' }, el('span', { text: 'Canais de voz' })),
      ...chans.filter(isVoice).map(ch => el('div', {},
        el('button', { class: 'item' + (ch.id === c.channelId ? ' active' : ''), onclick: () => selectChannel(ch.id) },
          el('span', { text: '🔊' }), el('span', { class: 'grow', text: ch.name })),
        ...(S.voice[ch.id] || []).map(p => el('div', { class: 'vc-user' }, avatar(p.username, p.color, { img: p.avatar_id }), el('span', { class: 'grow', text: p.username }),
          !p.mic ? el('span', { text: '🔇' }) : null, p.video === 'screen' ? el('span', { text: '🖥️' }) : p.video === 'cam' ? el('span', { text: '📷' }) : null)))));
  } else {
    head.replaceChildren(el('strong', { text: 'Mensagens diretas' }));
    const form = el('form', { class: 'mini-form', onsubmit: e => { e.preventDefault(); const i = $('input', form); const v = i.value.trim(); i.value = ''; if (v) openDm(v); } },
      el('input', { class: 'form-control', placeholder: 'Nome de utilizador', maxlength: 20, required: true, 'aria-label': 'Nome de utilizador' }),
      el('button', { class: 'btn btn-sm btn-accent', text: 'Abrir' }));
    body.append(form,
      S.dms.length ? null : el('p', { class: 'text-secondary small px-2', text: 'Escreve o nome de alguém para começar uma conversa privada.' }),
      ...S.dms.map(d => el('button', { class: 'item' + (d.id === c.channelId ? ' active' : ''), onclick: () => selectDm(d.id) },
        avatar(d.username, d.color, { presence: S.online.has(d.user_id), img: d.avatar_id }), el('span', { class: 'grow', text: d.username }),
        S.unread[d.id] ? el('span', { class: 'count', text: S.unread[d.id] }) : null)));
  }
  $('#user-panel').replaceChildren(avatar(S.me.username, S.me.color, { presence: true, img: S.me.avatar_id }),
    el('div', { class: 'who' }, el('div', { class: 'text-truncate fw-semibold', text: S.me.username }), el('small', { text: 'online' })),
    el('button', { class: 'btn-icon', title: 'Definições', 'aria-label': 'Definições', text: '⚙️',
      onclick: () => settings.openSettings({ S, logout, applyAudio: voice.applyAudio }) }));
}

function renderHeader() {
  const c = S.current, title = $('#title'), sub = $('#subtitle');
  if (c.kind === 'server' && c.channelId) {
    const ch = chanById(c.channelId);
    title.textContent = (isVoice(ch) ? '🔊 ' : '# ') + ch?.name;
    sub.textContent = serverById(c.serverId)?.name || '';
  } else if (c.kind === 'dm') { title.textContent = '@ ' + dmById(c.channelId).username; sub.textContent = 'Mensagem direta'; }
  else { title.textContent = c.kind === 'server' ? serverById(c.serverId)?.name || 'TOUKO' : 'TOUKO'; sub.textContent = ''; }
  if (c.channelId) $('#msg-input').placeholder = c.kind === 'dm' ? 'Escreve uma mensagem privada…' : 'Escreve uma mensagem…';
}

function renderMembers() {
  const box = $('#members');
  if (!S.members.length) { box.replaceChildren(el('p', { class: 'text-secondary small', text: 'Sem lista de membros nesta vista.' })); return; }
  const isOn = m => S.online.has(m.id) || m.id === S.me.id;
  const on = S.members.filter(isOn), off = S.members.filter(m => !isOn(m));
  const tag = { owner: 'dono', admin: 'admin' };
  const row = m => el('button', { class: 'item' + (isOn(m) ? '' : ' off'), title: m.id === S.me.id ? 'Tu' : `Enviar mensagem a ${m.username}`,
    onclick: () => m.id !== S.me.id && openDm(m.username) },
    avatar(m.username, m.color, { presence: isOn(m), img: m.avatar_id }), el('span', { class: 'grow', text: m.username }),
    tag[m.role] ? el('span', { class: 'tag', text: tag[m.role] }) : null);
  box.replaceChildren(el('div', { class: 'group-label', text: `Online — ${on.length}` }), ...on.map(row),
    el('div', { class: 'group-label', text: `Offline — ${off.length}` }), ...off.map(row));
}

function renderTyping() {
  const names = Object.values(S.typing).map(t => t.username);
  $('#typing').textContent = !names.length ? '' : names.length === 1 ? `${names[0]} está a escrever…` : `${names.join(', ')} estão a escrever…`;
}

function renderText(text) {
  const out = [], names = new Set(S.members.map(m => m.username.toLowerCase())); let last = 0;
  for (const m of text.matchAll(/(https?:\/\/[^\s<]+)|@([\w.-]{3,20})/g)) {
    out.push(text.slice(last, m.index));
    if (m[1]) { const href = safeUrl(m[1]); out.push(href ? el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: m[1] }) : m[1]); }
    else if (names.has(m[2].toLowerCase())) out.push(el('span', { class: 'mention' + (m[2].toLowerCase() === S.me.username.toLowerCase() ? ' me' : ''), text: '@' + m[2] }));
    else out.push(m[0]);
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}
function attachmentNode(a) {
  const url = `/api/files/${a.id}`;
  return a.mime.startsWith('image/')
    ? el('a', { class: 'att-img', href: url, target: '_blank', rel: 'noopener noreferrer' }, el('img', { src: url, alt: a.name, loading: 'lazy' }))
    : el('a', { class: 'att-file', href: url, download: a.name }, el('span', { text: '📎' }), el('span', { class: 'grow', text: a.name }), el('small', { text: fmtSize(a.size) }));
}

function msgNode(m, prev) {
  const mine = m.user_id === S.me.id;
  const grouped = prev && !prev.sys && prev.user_id === m.user_id && new Date(m.created_at) - new Date(prev.created_at) < 5 * 60 * 1000;
  const text = el('div', { class: 'text' }, ...renderText(m.content));
  const mentioned = !mine && new RegExp('@' + S.me.username.replace(/[.-]/g, '\\$&') + '(?![\\w.-])', 'i').test(m.content);
  const reacts = Object.entries(m.reactions || {}).filter(([, u]) => u.length);
  const picker = el('span', { class: 'd-none' }, EMOJIS.map(e => el('button', { class: 'act', text: e, 'aria-label': 'Reagir com ' + e, onclick: () => emit('reaction:toggle', { messageId: m.id, emoji: e }) })));
  const canDelete = mine || MODS.includes(myRole());
  const row = el('div', { class: 'msg' + (mine ? ' mine' : '') },
    grouped ? el('div', { class: 'spacer' }) : avatar(m.username, m.color, { img: m.avatar_id }),
    el('div', { class: 'bubble' + (mentioned ? ' mentioned' : '') },
      !mine && !grouped ? el('div', { class: 'author', style: { color: safeColor(m.color) || undefined }, text: m.username }) : null,
      m.content ? text : null, m.attachment ? attachmentNode(m.attachment) : null,
      reacts.length ? el('div', { class: 'chips' }, reacts.map(([e, u]) => el('button', { class: 'chip' + (u.includes(S.me.id) ? ' on' : ''),
        text: `${e} ${u.length}`, onclick: () => emit('reaction:toggle', { messageId: m.id, emoji: e }) }))) : null,
      el('div', { class: 'foot' }, m.edited_at ? el('span', { text: 'editada' }) : null, el('time', { datetime: m.created_at, text: fmtTime(m.created_at) }))),
    el('div', { class: 'actions' }, picker,
      el('button', { class: 'act', text: '😊', title: 'Reagir', 'aria-label': 'Reagir', onclick: () => picker.classList.toggle('d-none') }),
      mine && m.content ? el('button', { class: 'act', text: '✏️', title: 'Editar', 'aria-label': 'Editar', onclick: () => startEdit(m, text) }) : null,
      canDelete ? el('button', { class: 'act', text: '🗑️', title: 'Apagar', 'aria-label': 'Apagar', onclick: () => confirm('Apagar esta mensagem?') && emit('message:delete', { id: m.id }) }) : null));
  row.addEventListener('click', e => { if (!e.target.closest('.actions, a, .chip')) { const on = row.classList.contains('tapped'); document.querySelectorAll('.msg.tapped').forEach(n => n.classList.remove('tapped')); if (!on) row.classList.add('tapped'); } });
  return row;
}

function renderMessages(stick) {
  const box = $('#messages'), c = S.current;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  if (isVoice(chanById(c.channelId))) return;
  if (!c.channelId) {
    box.replaceChildren(el('div', { class: 'empty' }, c.kind === 'server' ? null : el('img', { class: 'empty-logo', src: '/images/logo-touko.jpeg', alt: '' }),
      el('h2', { text: c.kind === 'server' ? 'Este servidor ainda não tem canais' : 'Bem-vindo ao TOUKO' }),
      el('p', { text: c.kind === 'server' ? '' : S.servers.length ? 'Escolhe um servidor ou abre uma conversa privada.' : 'Cria um servidor com o botão + ou entra com um código de convite.' })));
    return;
  }
  const frag = document.createDocumentFragment();
  if (S.hasMore) frag.append(el('button', { class: 'btn btn-sm btn-outline-accent d-block mx-auto mb-3', text: 'Carregar mensagens anteriores', onclick: loadOlder }));
  if (!S.msgs.length) frag.append(el('div', { class: 'empty' }, el('h2', { text: 'Ainda não há mensagens' }), el('p', { text: 'Sê a primeira pessoa a escrever aqui.' })));
  let prev = null, day = null;
  for (const m of S.msgs) {
    if (m.sys) { frag.append(el('div', { class: 'sys', text: m.text })); prev = null; continue; }
    const dk = new Date(m.created_at).toDateString();
    if (dk !== day) { day = dk; frag.append(el('div', { class: 'day', text: fmtDay(m.created_at) })); prev = null; }
    frag.append(msgNode(m, prev)); prev = m;
  }
  box.replaceChildren(frag);
  if (stick || nearBottom) box.scrollTop = box.scrollHeight;
}

const mbox = $('#mention-box'), input = $('#msg-input');
function updateMentionBox() {
  const m = /(^|\s)@([\w.-]{0,20})$/.exec(input.value.slice(0, input.selectionStart ?? input.value.length));
  const list = m && S.members.filter(x => x.id !== S.me.id && x.username.toLowerCase().startsWith(m[2].toLowerCase())).slice(0, 5);
  if (!list?.length) { mbox.classList.add('d-none'); return; }
  mbox.replaceChildren(...list.map(u => el('button', { type: 'button', class: 'item', onclick: () => insertMention(u.username) },
    avatar(u.username, u.color, { img: u.avatar_id }), el('span', { class: 'grow', text: u.username }))));
  mbox.classList.remove('d-none');
}
function insertMention(name) {
  const pos = input.selectionStart ?? input.value.length;
  input.value = input.value.slice(0, pos).replace(/@([\w.-]{0,20})$/, '@' + name + ' ') + input.value.slice(pos);
  mbox.classList.add('d-none'); input.focus();
}
let lastTyping = 0;
input.addEventListener('input', () => {
  updateMentionBox();
  if (!S.current.channelId || Date.now() - lastTyping < 2000) return;
  lastTyping = Date.now(); S.socket.emit('typing', { channelId: S.current.channelId });
});
input.addEventListener('keydown', e => {
  if (mbox.classList.contains('d-none')) return;
  if (e.key === 'Escape') mbox.classList.add('d-none');
  if (e.key === 'Tab') { e.preventDefault(); mbox.querySelector('button')?.click(); }
});
$('#composer').addEventListener('submit', e => {
  e.preventDefault();
  const content = input.value.trim();
  if (!content || !S.current.channelId) return;
  input.value = ''; lastTyping = 0; mbox.classList.add('d-none');
  S.socket.emit('message:send', { channelId: S.current.channelId, content }, ack => {
    if (!ack?.ok) { toast(ack?.error || 'Não foi possível enviar.'); input.value = content; }
  });
});
$('#attach').addEventListener('click', () => $('#file-input').click());
$('#games-btn').addEventListener('click', () => games.openPicker());
$('#file-input').addEventListener('change', async e => {
  const f = e.target.files[0], cid = S.current.channelId;
  e.target.value = '';
  if (!f || !cid) return;
  if (f.size > 5 * 1024 * 1024) return toast('O ficheiro é demasiado grande (máximo 5 MB).');
  const btn = $('#attach'); btn.disabled = true;
  try {
    const up = await upload(`/channels/${cid}/files`, f, { 'X-Filename': encodeURIComponent(f.name) });
    const content = input.value.trim(); input.value = '';
    S.socket.emit('message:send', { channelId: cid, content, attachmentId: up.id }, ack => {
      if (!ack?.ok) { toast(ack?.error || 'Não foi possível enviar.'); input.value = content; }
    });
  } catch (ex) { toast(ex.message); }
  finally { btn.disabled = false; }
});

const modalError = msg => { const e = $('#srv-error'); e.textContent = msg; e.classList.remove('d-none'); };
$('#form-create').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const { server, channels } = await api('/servers', 'POST', { name: $('#srv-name').value });
    S.servers.push(server); S.channels.push(...channels);
    $('#srv-name').value = ''; Modal.getOrCreateInstance($('#srvModal')).hide(); selectServer(server.id);
  } catch (ex) { modalError(ex.message); }
});
$('#form-join').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const { server, channels } = await api('/servers/join', 'POST', { code: $('#srv-code').value });
    if (!serverById(server.id)) S.servers.push(server);
    channels.forEach(c => { if (!S.channels.some(x => x.id === c.id)) S.channels.push(c); });
    $('#srv-code').value = ''; Modal.getOrCreateInstance($('#srvModal')).hide(); selectServer(server.id);
  } catch (ex) { modalError(ex.message); }
});

setMode('login');
handleEmailLinks().then(handled => { if (!handled) boot(); });
