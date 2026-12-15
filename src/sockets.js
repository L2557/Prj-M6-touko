'use strict';
const db = require('./db');
const auth = require('./auth');
const v = require('./validate');
const voice = require('./voice');
const games = require('./games');
const { limiter, socketIp } = require('./limits');

const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🎉'];
const GRACE_MS = Number(process.env.PRESENCE_GRACE_MS ?? 4000);
const MAX_CONN_PER_IP = 20, MAX_CONN_PER_USER = 8;
const MODS = ['owner', 'admin'];

module.exports = function attachSockets(io) {
  games.init(io);
  const sockets = new Map();
  const pending = new Map();
  const ipConns = new Map();
  const connAttempts = limiter(40, 60_000);
  const L = {
    msg: limiter(8, 5000), msgIp: limiter(40, 10_000),
    react: limiter(20, 10_000), edit: limiter(10, 10_000), del: limiter(10, 10_000), typing: limiter(6, 5000),
  };
  const isOnline = id => (sockets.get(id)?.size > 0) || pending.has(id);
  const emitTo = (rooms, ev, data) => { if (rooms.length) io.to(rooms).emit(ev, data); };
  const presenceRooms = rooms => [...rooms].filter(r => r.startsWith('srv:') || r.startsWith('dm:'));

  io.use(async (socket, next) => {
    try {
      const ip = socketIp(socket);
      if (!connAttempts.allow(ip)) return next(new Error('rate_limited'));
      if ((ipConns.get(ip) || 0) >= MAX_CONN_PER_IP) return next(new Error('too_many_connections'));
      const p = auth.payloadFromSocket(socket);
      if (!p) return next(new Error('unauthorized'));
      if ((sockets.get(p.uid)?.size || 0) >= MAX_CONN_PER_USER) return next(new Error('too_many_connections'));
      const user = await db.getUser(p.uid);
      if (!user || user.token_version !== p.tv) return next(new Error('unauthorized'));
      socket.data.user = user; socket.data.ip = ip;
      next();
    } catch (e) { console.error('[socket:auth]', e.message); next(new Error('server_error')); }
  });

  io.on('connection', socket => {
    const { user, ip } = socket.data;
    ipConns.set(ip, (ipConns.get(ip) || 0) + 1);
    socket.on('error', () => {});
    const ready = (async () => {
      const r = await db.roomsFor(user.id);
      await socket.join(['u:' + user.id, ...r.serverIds.map(i => 'srv:' + i),
        ...r.channelIds.map(i => 'ch:' + i), ...r.dmIds.map(i => 'dm:' + i)]);
      const set = sockets.get(user.id) || new Set();
      set.add(socket.id);
      sockets.set(user.id, set);
      if (pending.has(user.id)) { clearTimeout(pending.get(user.id)); pending.delete(user.id); }
      else if (set.size === 1) emitTo(presenceRooms(socket.rooms), 'presence', { userId: user.id, username: user.username, online: true });
      socket.emit('voice:snapshot', voice.snapshot(r.serverIds));
    })();
    ready.catch(e => { console.error('[socket:ready]', e.message); socket.disconnect(true); });

    const on = (ev, fn) => socket.on(ev, async (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (!v.isObj(data)) return reply({ ok: false, error: 'Pedido inválido' });
        await ready;
        await fn(data, reply);
      } catch (e) { console.error('[socket]', ev, e.message); reply({ ok: false, error: 'Erro interno' }); }
    });
    const tooFast = (lim, extra) => !lim.allow(user.id) || (extra ? !extra.allow(ip) : false);

    on('message:send', async ({ channelId, content, attachmentId }, ack) => {
      const cid = v.id(channelId), aid = attachmentId == null ? null : v.id(attachmentId);
      if (!cid) return ack({ ok: false, error: 'Canal inválido' });
      if (attachmentId != null && !aid) return ack({ ok: false, error: 'Anexo inválido' });
      let text = v.text(content, 2000);
      if (text === null) {
        const blankOk = aid && (content == null || (typeof content === 'string' && [...content].length <= 2000));
        if (!blankOk) return ack({ ok: false, error: 'A mensagem está vazia ou é demasiado longa (máx. 2000 caracteres)' });
        text = '';
      }
      if (!socket.rooms.has('ch:' + cid)) return ack({ ok: false, error: 'Sem acesso a este canal' });
      if (tooFast(L.msg, L.msgIp)) return ack({ ok: false, error: 'Estás a enviar mensagens depressa demais' });
      const att = aid ? await db.claimFile(aid, user.id, cid) : null;
      if (aid && !att) return ack({ ok: false, error: 'Anexo inválido ou já utilizado' });
      let mentions = [];
      if (text.includes('@')) {
        const names = [...text.matchAll(/@([\w.-]{3,20})/g)].map(m => m[1]);
        const ch = await db.channelAccess(user.id, cid);
        if (ch) mentions = await db.mentionedIds(ch, names);
      }
      const msg = await db.insertMessage(cid, user.id, text, att?.id ?? null);
      io.to('ch:' + cid).emit('message:new', { ...msg, mentions });
      ack({ ok: true });
    });

    on('message:edit', async ({ id, content }, ack) => {
      const mid = v.id(id), text = v.text(content, 2000);
      if (!mid || !text) return ack({ ok: false, error: 'Texto inválido' });
      if (tooFast(L.edit)) return ack({ ok: false, error: 'Abranda um pouco' });
      const m = await db.getMessageRaw(mid);
      if (!m || m.user_id !== user.id || !socket.rooms.has('ch:' + m.channel_id)) return ack({ ok: false, error: 'Só podes editar as tuas mensagens' });
      const edited_at = await db.editMessage(m.id, text);
      io.to('ch:' + m.channel_id).emit('message:edited', { id: m.id, channelId: m.channel_id, content: text, edited_at });
      ack({ ok: true });
    });

    on('message:delete', async ({ id }, ack) => {
      const mid = v.id(id);
      if (!mid) return ack({ ok: false, error: 'Pedido inválido' });
      if (tooFast(L.del)) return ack({ ok: false, error: 'Abranda um pouco' });
      const m = await db.getMessageRaw(mid);
      const access = m && await db.channelAccess(user.id, m.channel_id);
      if (!access || (m.user_id !== user.id && !MODS.includes(access.role))) return ack({ ok: false, error: 'Sem permissão' });
      await db.deleteMessage(m.id);
      io.to('ch:' + m.channel_id).emit('message:deleted', { id: m.id, channelId: m.channel_id });
      ack({ ok: true });
    });

    on('reaction:toggle', async ({ messageId, emoji }, ack) => {
      const mid = v.id(messageId);
      if (!mid || typeof emoji !== 'string' || !EMOJIS.includes(emoji)) return ack({ ok: false });
      if (tooFast(L.react)) return ack({ ok: false, error: 'Abranda um pouco' });
      const m = await db.getMessageRaw(mid);
      if (!m || !socket.rooms.has('ch:' + m.channel_id) || !(await db.channelAccess(user.id, m.channel_id))) return ack({ ok: false });
      const reactions = await db.toggleReaction(m.id, user.id, emoji);
      io.to('ch:' + m.channel_id).emit('reaction:update', { messageId: m.id, channelId: m.channel_id, reactions });
      ack({ ok: true });
    });

    on('typing', ({ channelId }) => {
      const cid = v.id(channelId);
      if (cid && L.typing.allow(user.id) && socket.rooms.has('ch:' + cid))
        socket.to('ch:' + cid).emit('typing', { channelId: cid, userId: user.id, username: socket.data.user.username });
    });

    voice.register({ io, socket, user, on });
    games.register({ socket, user, on });

    socket.on('disconnecting', () => {
      voice.leave(io, user.id, socket.id);
      const n = (ipConns.get(ip) || 1) - 1;
      n > 0 ? ipConns.set(ip, n) : ipConns.delete(ip);
      const set = sockets.get(user.id);
      if (!set) return;
      set.delete(socket.id);
      if (set.size > 0) return;
      games.userGone(user.id);
      const rooms = presenceRooms(socket.rooms);
      pending.set(user.id, setTimeout(() => {
        pending.delete(user.id);
        if (sockets.get(user.id)?.size === 0) {
          sockets.delete(user.id);
          emitTo(rooms, 'presence', { userId: user.id, username: user.username, online: false });
        }
      }, GRACE_MS));
    });
  });

  return { isOnline };
};
module.exports.EMOJIS = EMOJIS;
