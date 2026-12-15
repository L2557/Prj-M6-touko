'use strict';
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const db = require('./db');
const auth = require('./auth');
const mail = require('./mail');
const v = require('./validate');
const voice = require('./voice');
const { limiter } = require('./limits');

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const USERNAME = /^[\w.-]{3,20}$/;
const MAX = { ownedServers: 10, memberships: 50, channels: 50, dms: 200 };
const MODS = ['owner', 'admin'];
const MAIN_CODE = 'salageral';
const validPassword = p => typeof p === 'string' && p.length >= 8 && Buffer.byteLength(p) <= 72;

module.exports = function routes(io, presence) {
  const r = express.Router();
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
  const ipLimit = (limit, windowMs, message) => rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, message: { error: message } });
  const perUser = (lim, msg = 'Demasiados pedidos. Abranda um pouco.') => (req, res, next) => lim.allow(req.uid) ? next() : bad(res, msg, 429);
  const L = {
    createServer: limiter(5, 3600_000), join: limiter(10, 600_000), channel: limiter(20, 3600_000),
    dm: limiter(20, 600_000), read: limiter(240, 60_000), email: limiter(20, 900_000), forgot: limiter(3, 3600_000),
    profile: limiter(10, 3600_000), password: limiter(5, 900_000), upload: limiter(12, 60_000), admin: limiter(40, 60_000),
  };
  const ctx = { io, presence, bad, perUser, ipLimit, L, MAX, MODS, validPassword, USERNAME };

  r.use(ipLimit(600, 60_000, 'Demasiados pedidos deste IP.'));

  async function joinMainServer(user) {
    let server = await db.getServerByCode(MAIN_CODE);
    if (!server) {
      try { await db.createServer(user.id, 'Sala Geral', MAIN_CODE); return; }
      catch { server = await db.getServerByCode(MAIN_CODE); }
    }
    if (!(await db.addMember(server.id, user.id))) return;
    io.to('srv:' + server.id).emit('member:joined', { serverId: server.id, user: { id: user.id, username: user.username, color: user.color, avatar_id: null, role: 'member' } });
  }

  r.post('/auth/register', ipLimit(Number(process.env.REGISTER_LIMIT || 10), 3600_000, 'Demasiados registos deste IP. Tenta mais tarde.'), async (req, res) => {
    const b = v.isObj(req.body) ? req.body : {};
    const email = v.str(b.email, 120)?.trim().toLowerCase(), username = v.str(b.username, 40)?.trim(), password = v.str(b.password, 200);
    if (!email || !EMAIL.test(email)) return bad(res, 'Email inválido.');
    if (!username || !USERNAME.test(username)) return bad(res, 'O nome de utilizador deve ter 3–20 caracteres (letras, números, _ . -).');
    if (!validPassword(password)) return bad(res, 'A password deve ter entre 8 caracteres e 72 bytes.');
    if (await db.getUserByEmail(email)) return bad(res, 'Já existe uma conta com esse email.', 409);
    if (await db.getUserByUsername(username)) return bad(res, 'Esse nome de utilizador já está a ser usado.', 409);
    const user = await db.createUser({ email, username, hash: await auth.hashPassword(password), color: auth.randomColor() });
    await joinMainServer(user);
    mail.sendVerification(user).catch(e => console.error('[mail]', e.message));
    if (process.env.REQUIRE_EMAIL_VERIFICATION === 'true') return res.status(201).json({ needsVerification: true });
    auth.setSession(req, res, user);
    res.status(201).json({ user: db.publicUser(user) });
  });

  r.post('/auth/login', ipLimit(30, 900_000, 'Demasiadas tentativas. Tenta novamente daqui a uns minutos.'), async (req, res) => {
    const b = v.isObj(req.body) ? req.body : {};
    const email = v.str(b.email, 120)?.trim().toLowerCase(), password = v.str(b.password, 200);
    if (!email || !password) return bad(res, 'Email ou password incorretos.', 401);
    if (!L.email.allow(email)) return bad(res, 'Demasiadas tentativas para esta conta. Tenta mais tarde.', 429);
    const user = await db.getUserByEmail(email);
    if (!(await auth.checkPassword(password, user))) return bad(res, 'Email ou password incorretos.', 401);
    if (process.env.REQUIRE_EMAIL_VERIFICATION === 'true' && !user.email_verified)
      return res.status(403).json({ error: 'Confirma o teu email antes de entrar. Vê a tua caixa de correio.', code: 'unverified' });
    auth.setSession(req, res, user);
    res.json({ user: db.publicUser(user) });
  });

  r.post('/auth/logout', (req, res) => { auth.clearSession(res); res.status(204).end(); });

  r.post('/auth/verify', ipLimit(30, 3600_000, 'Demasiados pedidos.'), async (req, res) => {
    const uid = await db.consumeEmailToken(req.body?.token, 'verify');
    if (!uid) return bad(res, 'Link inválido ou expirado. Pede um novo email de confirmação.');
    await db.markVerified(uid);
    res.json({ ok: true });
  });

  r.post('/auth/resend-verification', ipLimit(5, 3600_000, 'Demasiados pedidos. Tenta mais tarde.'), async (req, res) => {
    const email = v.str(req.body?.email, 120)?.trim().toLowerCase();
    const user = email && L.forgot.allow('v:' + email) ? await db.getUserByEmail(email) : null;
    if (user && !user.email_verified) mail.sendVerification(user).catch(e => console.error('[mail]', e.message));
    res.json({ ok: true });
  });
  r.post('/auth/forgot', ipLimit(5, 3600_000, 'Demasiados pedidos. Tenta mais tarde.'), async (req, res) => {
    const email = v.str(req.body?.email, 120)?.trim().toLowerCase();
    const user = email && L.forgot.allow('r:' + email) ? await db.getUserByEmail(email) : null;
    if (user) mail.sendReset(user).catch(e => console.error('[mail]', e.message));
    res.json({ ok: true });
  });
  r.post('/auth/reset', ipLimit(10, 3600_000, 'Demasiadas tentativas. Tenta mais tarde.'), async (req, res) => {
    const password = v.str(req.body?.password, 200);
    if (!validPassword(password)) return bad(res, 'A password deve ter entre 8 caracteres e 72 bytes.');
    const uid = await db.consumeEmailToken(req.body?.token, 'reset');
    if (!uid) return bad(res, 'Link inválido ou expirado. Pede um novo.');
    await db.setPassword(uid, await auth.hashPassword(password));
    await db.markVerified(uid);
    io.in('u:' + uid).disconnectSockets(true);
    res.json({ ok: true });
  });

  r.use(auth.requireAuth);

  r.get('/me', perUser(L.read), async (req, res) => {
    const st = await db.listState(req.uid);
    st.dms = st.dms.map(d => ({ ...d, online: presence.isOnline(d.user_id) }));
    res.json({ user: db.publicUser(req.user), ...st });
  });

  r.post('/servers', perUser(L.createServer, 'Criaste servidores a mais. Tenta mais tarde.'), async (req, res) => {
    const name = v.name(req.body?.name, 2, 40);
    if (!name) return bad(res, 'O nome do servidor deve ter entre 2 e 40 caracteres visíveis.');
    if ((await db.countOwned(req.uid)) >= MAX.ownedServers) return bad(res, `Máximo de ${MAX.ownedServers} servidores criados por conta.`, 403);
    if ((await db.countMemberships(req.uid)) >= MAX.memberships) return bad(res, `Máximo de ${MAX.memberships} servidores por conta.`, 403);
    const { server, channel, voice: vch } = await db.createServer(req.uid, name, v.inviteCode());
    io.in('u:' + req.uid).socketsJoin(['srv:' + server.id, 'ch:' + channel.id]);
    res.status(201).json({ server: { ...server, role: 'owner' }, channels: [channel, vch] });
  });

  r.post('/servers/join', perUser(L.join, 'Demasiadas tentativas de convite. Tenta mais tarde.'), async (req, res) => {
    const code = v.validInviteCode(req.body?.code);
    const server = code && await db.getServerByCode(code);
    if (!server) return bad(res, 'Código de convite inválido.', 404);
    if (await db.isBanned(server.id, req.uid)) return bad(res, 'Estás banido deste servidor.', 403);
    if (!(await db.memberRole(server.id, req.uid)) && (await db.countMemberships(req.uid)) >= MAX.memberships)
      return bad(res, `Máximo de ${MAX.memberships} servidores por conta.`, 403);
    const isNew = await db.addMember(server.id, req.uid);
    const role = await db.memberRole(server.id, req.uid);
    const channels = await db.serverChannels(server.id);
    io.in('u:' + req.uid).socketsJoin(['srv:' + server.id, ...channels.filter(c => c.kind === 'text').map(c => 'ch:' + c.id)]);
    for (const c of voice.snapshot([server.id])) io.to('u:' + req.uid).emit('voice:update', c);
    if (isNew) {
      const u = req.user;
      io.to('srv:' + server.id).emit('member:joined', { serverId: server.id, user: { id: u.id, username: u.username, color: u.color, avatar_id: u.avatar_id, role } });
    }
    res.json({ server: { ...server, role }, channels });
  });

  r.get('/servers/:id/members', perUser(L.read), async (req, res) => {
    const sid = v.id(req.params.id);
    if (!sid || !(await db.memberRole(sid, req.uid))) return bad(res, 'Sem acesso a este servidor.', 403);
    const members = await db.serverMembers(sid);
    res.json(members.map(m => ({ ...m, online: presence.isOnline(m.id) })));
  });

  r.post('/servers/:id/channels', perUser(L.channel, 'Criaste canais a mais. Tenta mais tarde.'), async (req, res) => {
    const sid = v.id(req.params.id);
    if (!sid || !MODS.includes(await db.memberRole(sid, req.uid))) return bad(res, 'Só o dono e os administradores podem criar canais.', 403);
    const name = v.channelSlug(req.body?.name);
    const kind = req.body?.kind ?? 'text';
    if (kind !== 'text' && kind !== 'voice') return bad(res, 'Tipo de canal inválido.');
    if (!name) return bad(res, 'Nome de canal inválido (usa letras, números e hífenes).');
    if ((await db.countChannels(sid)) >= MAX.channels) return bad(res, `Máximo de ${MAX.channels} canais por servidor.`, 403);
    if (await db.channelExists(sid, name)) return bad(res, 'Já existe um canal com esse nome.', 409);
    const channel = await db.createChannel(sid, name, kind);
    if (kind === 'text') io.in('srv:' + sid).socketsJoin('ch:' + channel.id);
    io.to('srv:' + sid).emit('channel:created', { serverId: sid, channel });
    res.status(201).json(channel);
  });

  r.get('/channels/:id/messages', perUser(L.read), async (req, res) => {
    const cid = v.id(req.params.id);
    if (!cid || !(await db.channelAccess(req.uid, cid))) return bad(res, 'Sem acesso a este canal.', 403);
    res.json(await db.getMessages(cid, v.id(req.query.before)));
  });

  r.post('/dm', perUser(L.dm, 'Demasiados pedidos de mensagem direta. Tenta mais tarde.'), async (req, res) => {
    const username = v.str(req.body?.username, 40)?.trim();
    const target = username && USERNAME.test(username) ? await db.getUserByUsername(username) : null;
    if (!target) return bad(res, 'Utilizador não encontrado.', 404);
    if (target.id === req.uid) return bad(res, 'Não podes enviar mensagens a ti próprio.');
    const { id, created } = await db.getOrCreateDm(req.uid, target.id);
    if (created && (await db.countDms(req.uid)) > MAX.dms) return bad(res, 'Demasiadas conversas privadas abertas.', 403);
    io.in(['u:' + req.uid, 'u:' + target.id]).socketsJoin(['ch:' + id, 'dm:' + id]);
    if (created) {
      const me = req.user;
      io.to('u:' + target.id).emit('dm:created', { id, user_id: me.id, username: me.username, color: me.color, avatar_id: me.avatar_id, online: true });
    }
    res.json({ id, user_id: target.id, username: target.username, color: target.color, avatar_id: target.avatar_id, online: presence.isOnline(target.id) });
  });

  require('./routes-account')(r, ctx);
  require('./routes-admin')(r, ctx);
  return r;
};
