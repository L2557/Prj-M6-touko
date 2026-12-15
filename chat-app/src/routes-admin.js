'use strict';
const db = require('./db');
const v = require('./validate');
const voice = require('./voice');
const games = require('./games');

const RANK = { owner: 3, admin: 2, member: 1 };

module.exports = function adminRoutes(r, { io, bad, perUser, L, MODS }) {
  const lim = perUser(L.admin);

  async function evict(sid, uid, reason) {
    const chans = await db.textChannelIds(sid);
    await db.removeMember(sid, uid);
    voice.kickFromServer(io, uid, sid);
    games.evictFromServer(uid, sid);
    io.in('u:' + uid).socketsLeave(['srv:' + sid, ...chans.map(c => 'ch:' + c)]);
    io.to('u:' + uid).emit('server:removed', { serverId: sid, reason });
    io.to('srv:' + sid).emit('member:left', { serverId: sid, userId: uid });
  }
  async function target(req, res, { needTarget = true, minRank = 'admin' } = {}) {
    const sid = v.id(req.params.id), tid = needTarget ? v.id(req.params.uid) : null;
    const mine = sid && await db.memberRole(sid, req.uid);
    if (!mine || RANK[mine] < RANK[minRank]) { bad(res, 'Não tens permissão para isto.', 403); return null; }
    if (!needTarget) return { sid, mine };
    const theirs = tid && await db.memberRole(sid, tid);
    if (!theirs) { bad(res, 'Esse utilizador não está no servidor.', 404); return null; }
    if (tid === req.uid) { bad(res, 'Não podes fazer isto a ti próprio.'); return null; }
    if (RANK[theirs] >= RANK[mine]) { bad(res, 'Só podes atuar sobre quem tem um cargo inferior ao teu.', 403); return null; }
    return { sid, tid, mine, theirs };
  }

  r.patch('/servers/:id/members/:uid', lim, async (req, res) => {
    const t = await target(req, res, { minRank: 'owner' });
    if (!t) return;
    const role = req.body?.role;
    if (role !== 'admin' && role !== 'member') return bad(res, 'Cargo inválido.');
    await db.setRole(t.sid, t.tid, role);
    io.to('srv:' + t.sid).emit('member:role', { serverId: t.sid, userId: t.tid, role });
    res.json({ ok: true });
  });

  r.delete('/servers/:id/members/:uid', lim, async (req, res) => {
    const t = await target(req, res);
    if (!t) return;
    await evict(t.sid, t.tid, 'kicked');
    res.json({ ok: true });
  });

  r.post('/servers/:id/bans/:uid', lim, async (req, res) => {
    const t = await target(req, res);
    if (!t) return;
    await db.addBan(t.sid, t.tid, req.uid);
    await evict(t.sid, t.tid, 'banned');
    res.json({ ok: true });
  });
  r.get('/servers/:id/bans', lim, async (req, res) => {
    const t = await target(req, res, { needTarget: false });
    if (t) res.json(await db.listBans(t.sid));
  });
  r.delete('/servers/:id/bans/:uid', lim, async (req, res) => {
    const sid = v.id(req.params.id), tid = v.id(req.params.uid);
    if (!sid || !tid || !MODS.includes(await db.memberRole(sid, req.uid))) return bad(res, 'Não tens permissão para isto.', 403);
    await db.removeBan(sid, tid);
    res.json({ ok: true });
  });

  r.post('/servers/:id/leave', lim, async (req, res) => {
    const sid = v.id(req.params.id), role = sid && await db.memberRole(sid, req.uid);
    if (!role) return bad(res, 'Não estás neste servidor.', 404);
    if (role === 'owner') return bad(res, 'O dono não pode sair: apaga o servidor ou passa-o a outra pessoa.', 403);
    await evict(sid, req.uid, 'left');
    res.json({ ok: true });
  });

  r.delete('/servers/:id', lim, async (req, res) => {
    const t = await target(req, res, { needTarget: false, minRank: 'owner' });
    if (!t) return;
    const chans = await db.textChannelIds(t.sid);
    voice.purgeServer(io, t.sid);
    games.purgeServer(t.sid);
    await db.deleteServer(t.sid);
    io.to('srv:' + t.sid).emit('server:removed', { serverId: t.sid, reason: 'deleted' });
    io.in('srv:' + t.sid).socketsLeave(['srv:' + t.sid, ...chans.map(c => 'ch:' + c)]);
    res.json({ ok: true });
  });
};
