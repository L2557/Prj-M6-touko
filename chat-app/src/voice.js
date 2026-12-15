'use strict';
const db = require('./db');
const v = require('./validate');
const { limiter } = require('./limits');

const MAX_PEERS = 6;
const VIDEO = ['none', 'cam', 'screen'];
const calls = new Map();
const where = new Map();
const L = { join: limiter(10, 60_000), signal: limiter(400, 10_000), state: limiter(30, 10_000) };

function iceServers() {
  try { const j = JSON.parse(process.env.ICE_SERVERS || ''); if (Array.isArray(j)) return j; } catch {}
  return [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
}
const pub = (userId, u) => ({ userId, username: u.username, color: u.color, avatar_id: u.avatar_id ?? null, mic: u.mic, video: u.video, deaf: u.deaf });
const participants = call => [...call.users].map(([id, u]) => pub(id, u));
const broadcastUpdate = (io, channelId, call) =>
  io.to('srv:' + call.serverId).emit('voice:update', { serverId: call.serverId, channelId, participants: call ? participants(call) : [] });

function snapshot(serverIds) {
  const set = new Set(serverIds), out = [];
  for (const [channelId, call] of calls) if (set.has(call.serverId)) out.push({ serverId: call.serverId, channelId, participants: participants(call) });
  return out;
}

function leave(io, userId, socketId) {
  const cid = where.get(userId), call = cid && calls.get(cid), me = call?.users.get(userId);
  if (!me || (socketId && me.socketId !== socketId)) return;
  call.users.delete(userId); where.delete(userId);
  io.in(me.socketId).socketsLeave('vc:' + cid);
  io.to('vc:' + cid).emit('voice:peer-left', { channelId: cid, userId });
  if (call.users.size === 0) calls.delete(cid);
  io.to('srv:' + call.serverId).emit('voice:update', { serverId: call.serverId, channelId: cid, participants: participants(call) });
}

function cleanSignal(d) {
  if (!v.isObj(d)) return null;
  if (d.kind === 'offer' || d.kind === 'answer') return typeof d.sdp === 'string' && d.sdp.length <= 30_000 ? { kind: d.kind, sdp: d.sdp } : null;
  if (d.kind === 'candidate') {
    if (d.candidate === null) return { kind: 'candidate', candidate: null };
    const c = d.candidate;
    if (!v.isObj(c) || typeof c.candidate !== 'string' || c.candidate.length > 1000) return null;
    return { kind: 'candidate', candidate: { candidate: c.candidate,
      sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 20) : null,
      sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex < 10 ? c.sdpMLineIndex : 0 } };
  }
  return null;
}

function register({ io, socket, user, on }) {
  on('voice:join', async ({ channelId }, ack) => {
    const cid = v.id(channelId);
    if (!cid) return ack({ ok: false, error: 'Canal inválido' });
    if (!L.join.allow(user.id)) return ack({ ok: false, error: 'Estás a entrar e sair depressa demais' });
    const access = await db.channelAccess(user.id, cid);
    if (!access || access.kind !== 'voice') return ack({ ok: false, error: 'Canal de voz inválido' });
    if (where.get(user.id) === cid && calls.get(cid)?.users.get(user.id)?.socketId === socket.id)
      return ack({ ok: true, peers: participants(calls.get(cid)).filter(p => p.userId !== user.id), iceServers: iceServers() });
    leave(io, user.id);
    let call = calls.get(cid);
    if (!call) { call = { serverId: access.server_id, users: new Map() }; calls.set(cid, call); }
    if (call.users.size >= MAX_PEERS) return ack({ ok: false, error: `A chamada está cheia (máx. ${MAX_PEERS} pessoas)` });
    const peers = participants(call);
    const cur = socket.data.user;
    call.users.set(user.id, { socketId: socket.id, username: cur.username, color: cur.color, avatar_id: cur.avatar_id, mic: true, video: 'none', deaf: false });
    where.set(user.id, cid);
    await socket.join('vc:' + cid);
    socket.to('vc:' + cid).emit('voice:peer-joined', { channelId: cid, ...pub(user.id, call.users.get(user.id)) });
    broadcastUpdate(io, cid, call);
    ack({ ok: true, peers, iceServers: iceServers() });
  });

  on('voice:signal', ({ to, data }) => {
    const cid = where.get(user.id), call = cid && calls.get(cid), target = v.id(to);
    const me = call?.users.get(user.id), peer = target && call?.users.get(target);
    if (!me || me.socketId !== socket.id || !peer || target === user.id) return;
    if (!L.signal.allow(user.id)) return;
    const clean = cleanSignal(data);
    if (clean) io.to(peer.socketId).emit('voice:signal', { from: user.id, data: clean });
  });

  on('voice:state', ({ mic, video, deaf }, ack) => {
    const cid = where.get(user.id), call = cid && calls.get(cid), me = call?.users.get(user.id);
    if (!me || me.socketId !== socket.id) return ack({ ok: false });
    if (typeof mic !== 'boolean' || typeof deaf !== 'boolean' || !VIDEO.includes(video)) return ack({ ok: false });
    if (!L.state.allow(user.id)) return ack({ ok: false });
    Object.assign(me, { mic, video, deaf });
    io.to('vc:' + cid).emit('voice:state', { channelId: cid, ...pub(user.id, me) });
    broadcastUpdate(io, cid, call);
    ack({ ok: true });
  });

  on('voice:leave', (_d, ack) => { leave(io, user.id, socket.id); ack({ ok: true }); });
}

function kickFromServer(io, userId, serverId) {
  const cid = where.get(userId);
  if (cid && calls.get(cid)?.serverId === serverId) leave(io, userId);
}
function purgeServer(io, serverId) {
  for (const [, call] of [...calls]) if (call.serverId === serverId) for (const id of [...call.users.keys()]) leave(io, id);
}

module.exports = { register, leave, snapshot, kickFromServer, purgeServer, MAX_PEERS };
