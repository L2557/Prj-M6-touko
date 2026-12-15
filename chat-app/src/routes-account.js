'use strict';
const express = require('express');
const db = require('./db');
const auth = require('./auth');
const v = require('./validate');
const files = require('./files');

module.exports = function accountRoutes(r, { io, bad, perUser, L, validPassword, USERNAME }) {
  async function broadcastProfile(u) {
    const rooms = await db.roomsFor(u.id);
    io.to(['u:' + u.id, ...rooms.serverIds.map(i => 'srv:' + i), ...rooms.dmIds.map(i => 'dm:' + i)])
      .emit('profile:updated', { userId: u.id, username: u.username, bio: u.bio, avatar_id: u.avatar_id, color: u.color });
    for (const s of await io.in('u:' + u.id).fetchSockets()) s.data.user = u;
  }

  r.patch('/me', perUser(L.profile, 'Alteraste o perfil vezes de mais. Tenta mais tarde.'), async (req, res) => {
    const b = v.isObj(req.body) ? req.body : {};
    const username = b.username === undefined ? req.user.username : v.str(b.username, 40)?.trim();
    if (!username || !USERNAME.test(username)) return bad(res, 'O nome de utilizador deve ter 3–20 caracteres (letras, números, _ . -).');
    let bio = req.user.bio;
    if (b.bio !== undefined) {
      if (b.bio === '') bio = '';
      else { bio = v.text(b.bio, 200); if (bio === null) return bad(res, 'A bio deve ter até 200 caracteres.'); }
    }
    const other = await db.getUserByUsername(username);
    if (other && other.id !== req.uid) return bad(res, 'Esse nome de utilizador já está a ser usado.', 409);
    const user = await db.updateProfile(req.uid, { username, bio });
    await broadcastProfile(user);
    res.json({ user: db.publicUser(user) });
  });

  r.post('/me/password', perUser(L.password, 'Demasiadas tentativas. Tenta mais tarde.'), async (req, res) => {
    const b = v.isObj(req.body) ? req.body : {};
    const current = v.str(b.current, 200), next = v.str(b.next, 200);
    if (!current || !(await auth.checkPassword(current, { pass_hash: await db.getPassHash(req.uid) }))) return bad(res, 'A password atual está incorreta.', 403);
    if (!validPassword(next)) return bad(res, 'A nova password deve ter entre 8 caracteres e 72 bytes.');
    const tv = await db.setPassword(req.uid, await auth.hashPassword(next));
    auth.setSession(req, res, { ...req.user, token_version: tv });
    res.json({ ok: true });
  });

  const rawBody = limit => express.raw({ type: () => true, limit });

  r.post('/me/avatar', perUser(L.profile, 'Alteraste o perfil vezes de mais. Tenta mais tarde.'), rawBody(files.MAX_AVATAR), async (req, res) => {
    const t = files.sniff(req.body);
    if (!t?.image) return bad(res, 'Imagem inválida (PNG, JPEG, WebP ou GIF, até 400 KB).');
    const id = await db.insertFile({ ownerId: req.uid, kind: 'avatar', name: 'avatar', mime: t.mime, size: req.body.length, b64: req.body.toString('base64') });
    await db.setAvatar(req.uid, id);
    await broadcastProfile(await db.getUser(req.uid));
    res.json({ avatar_id: id });
  });
  r.delete('/me/avatar', perUser(L.profile), async (req, res) => {
    await db.setAvatar(req.uid, null);
    await broadcastProfile(await db.getUser(req.uid));
    res.json({ avatar_id: null });
  });

  r.post('/channels/:id/files', perUser(L.upload, 'Estás a enviar ficheiros depressa demais.'), rawBody(files.MAX_ATTACHMENT), async (req, res) => {
    const cid = v.id(req.params.id), access = cid && await db.channelAccess(req.uid, cid);
    if (!access || access.kind === 'voice') return bad(res, 'Sem acesso a este canal.', 403);
    const t = files.sniff(req.body);
    if (!t) return bad(res, 'Tipo de ficheiro não permitido (só imagens, PDF e texto).', 415);
    if ((await db.fileBytes(req.uid)) + req.body.length > files.MAX_TOTAL_PER_USER) return bad(res, 'Esgotaste o espaço de anexos da tua conta.', 403);
    const name = files.safeName(req.get('x-filename'), t.ext);
    const id = await db.insertFile({ ownerId: req.uid, channelId: cid, kind: 'attachment', name, mime: t.mime, size: req.body.length, b64: req.body.toString('base64') });
    res.status(201).json({ id, name, mime: t.mime, size: req.body.length });
  });

  r.get('/files/:id', perUser(L.upload), async (req, res) => {
    const id = v.id(req.params.id), f = id && await db.getFile(id);
    if (!f) return bad(res, 'Não encontrado.', 404);
    if (f.kind === 'attachment') {
      if (!f.used && f.owner_id !== req.uid) return bad(res, 'Não encontrado.', 404);
      if (!(await db.channelAccess(req.uid, f.channel_id))) return bad(res, 'Não encontrado.', 404);
    }
    const image = f.mime.startsWith('image/');
    res.set({
      'Content-Type': f.mime,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Disposition': `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'private, max-age=3600',
    });
    res.send(Buffer.from(f.data, 'base64'));
  });
};
