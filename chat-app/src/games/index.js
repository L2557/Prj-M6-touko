'use strict';
const crypto = require('crypto');
const db = require('../db');
const { limiter } = require('../limits');

const MODULES = Object.fromEntries(['galo', 'memoria', 'xadrez', 'sudoku', 'minhoca', 'tenis'].map(id => [id, require('./' + id)]));
const MAX_GAMES = 60, MAX_REALTIME = 24, LOBBY_TTL = 10 * 60_000, IDLE_TTL = 30 * 60_000;
const L = { create: limiter(Number(process.env.GAME_CREATE_LIMIT || 8), 60_000), input: limiter(150, 1000), join: limiter(20, 60_000) };

const games = new Map();
const byUser = new Map();
let io = null;

const who = p => ({ id: p.id, username: p.username, color: p.color, avatar_id: p.avatar_id ?? null });
const lobbyInfo = g => ({ gameId: g.id, type: g.type, channelId: g.channelId, status: g.status, players: g.players.map(who) });
const statePayload = (g, i) => ({ gameId: g.id, type: g.type, status: g.status, you: i, players: g.players.map(who),
  view: g.state ? MODULES[g.type].view(g.state, i) : null, result: g.result || null });
const broadcast = g => g.players.forEach((p, i) => io.to('u:' + p.id).emit('game:state', statePayload(g, i)));
const announce = (g, status) => io.to('ch:' + g.channelId).emit('game:lobby', { ...lobbyInfo(g), ...(status && { status }) });

function end(g, over) {
  if (g.status === 'over') return;
  clearInterval(g.timer);
  g.status = 'over'; g.result = over;
  g.players.forEach(p => byUser.get(p.id) === g.id && byUser.delete(p.id));
  broadcast(g);
  announce(g, 'over');
  setTimeout(() => games.delete(g.id), 60_000).unref();
}
function start(g) {
  const mod = MODULES[g.type];
  g.status = 'playing'; g.state = mod.create(g.players); g.touched = Date.now();
  if (mod.tick) g.timer = setInterval(() => {
    try {
      const r = mod.tick(g.state);
      if (r?.over) end(g, r.over); else if (r?.changed !== false) broadcast(g);
    } catch (e) { console.error('[jogo]', g.type, e.message); end(g, { winner: null, reason: 'Erro no jogo' }); }
  }, mod.tickMs);
  broadcast(g);
  announce(g);
}
function leave(gameId, userId, reason, draw = false) {
  const g = typeof gameId === 'string' ? games.get(gameId) : null, i = g ? g.players.findIndex(p => p.id === userId) : -1;
  if (!g || i < 0 || g.status === 'over') return;
  if (g.status === 'lobby') {
    g.players.forEach(p => byUser.delete(p.id)); games.delete(g.id);
    io.to('u:' + userId).emit('game:closed', { gameId: g.id });
    return announce(g, 'closed');
  }
  end(g, { winner: draw ? null : 1 - i, reason });
}

function register({ socket, user, on }) {
  on('game:list', ({ channelId }, ack) => {
    const cid = Number(channelId);
    if (!Number.isInteger(cid) || !socket.rooms.has('ch:' + cid)) return ack({ ok: false });
    ack({ ok: true, games: [...games.values()].filter(g => g.channelId === cid && g.status !== 'over').map(lobbyInfo) });
  });

  on('game:create', async ({ channelId, type }, ack) => {
    const cid = Number(channelId);
    if (!Number.isInteger(cid) || typeof type !== 'string' || !Object.hasOwn(MODULES, type)) return ack({ ok: false, error: 'Jogo inválido.' });
    if (!socket.rooms.has('ch:' + cid)) return ack({ ok: false, error: 'Sem acesso a este canal.' });
    if (!L.create.allow(user.id)) return ack({ ok: false, error: 'Estás a criar jogos depressa demais.' });
    if (byUser.has(user.id)) return ack({ ok: false, error: 'Já estás num jogo. Termina-o primeiro.' });
    if (games.size >= MAX_GAMES) return ack({ ok: false, error: 'Há demasiados jogos a decorrer. Tenta daqui a pouco.' });
    if (MODULES[type].tick && [...games.values()].filter(g => g.timer).length >= MAX_REALTIME) return ack({ ok: false, error: 'Há demasiados jogos em tempo real. Tenta daqui a pouco.' });
    const access = await db.channelAccess(user.id, cid);
    if (!access || access.kind === 'voice') return ack({ ok: false, error: 'Sem acesso a este canal.' });
    if (byUser.has(user.id)) return ack({ ok: false, error: 'Já estás num jogo. Termina-o primeiro.' });
    const me = socket.data.user;
    const g = { id: crypto.randomBytes(8).toString('hex'), type, channelId: cid, serverId: access.server_id ?? null, status: 'lobby',
      players: [{ id: user.id, username: me.username, color: me.color, avatar_id: me.avatar_id }], state: null, result: null, timer: null, touched: Date.now() };
    games.set(g.id, g); byUser.set(user.id, g.id);
    announce(g);
    broadcast(g);
    ack({ ok: true, gameId: g.id });
  });

  on('game:join', ({ gameId }, ack) => {
    const g = typeof gameId === 'string' ? games.get(gameId) : null;
    if (!g || g.status !== 'lobby') return ack({ ok: false, error: 'Esse jogo já não está disponível.' });
    if (!socket.rooms.has('ch:' + g.channelId)) return ack({ ok: false, error: 'Sem acesso a este canal.' });
    if (!L.join.allow(user.id)) return ack({ ok: false, error: 'Abranda um pouco.' });
    if (byUser.has(user.id)) return ack({ ok: false, error: 'Já estás num jogo. Termina-o primeiro.' });
    const me = socket.data.user;
    g.players.push({ id: user.id, username: me.username, color: me.color, avatar_id: me.avatar_id });
    byUser.set(user.id, g.id);
    start(g);
    ack({ ok: true });
  });

  on('game:move', ({ gameId, ...payload }, ack) => {
    const g = typeof gameId === 'string' ? games.get(gameId) : null, i = g ? g.players.findIndex(p => p.id === user.id) : -1;
    if (!g || i < 0 || g.status !== 'playing') return ack({ ok: false, error: 'Esse jogo já terminou.' });
    if (!L.input.allow(user.id)) return ack({ ok: false });
    const mod = MODULES[g.type];
    const r = mod.move(g.state, i, payload);
    g.touched = Date.now();
    if (r.over) end(g, r.over);
    else if (!mod.realtime && (!r.error || r.changed)) broadcast(g);
    ack(r.error ? { ok: false, error: r.error } : { ok: true });
  });

  on('game:leave', ({ gameId }, ack) => { leave(gameId, user.id, 'Desistiu'); ack({ ok: true }); });
}

module.exports = {
  init: server => { io = server; },
  register,
  userGone: userId => leave(byUser.get(userId), userId, 'O adversário saiu'),
  evictFromServer(userId, serverId) { const g = games.get(byUser.get(userId)); if (g && g.serverId === serverId) leave(g.id, userId, 'O adversário saiu do servidor'); },
  purgeServer(serverId) { for (const g of [...games.values()]) if (g.serverId === serverId) leave(g.id, g.players[0].id, 'O servidor foi apagado', true); },
  games,
};
setInterval(() => {
  const now = Date.now();
  for (const g of [...games.values()]) if (g.status !== 'over' && now - g.touched > (g.status === 'lobby' ? LOBBY_TTL : IDLE_TTL)) leave(g.id, g.players[0].id, 'Inatividade', true);
}, 60_000).unref();
