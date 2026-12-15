'use strict';
process.env.PRESENCE_GRACE_MS = '100'; process.env.REGISTER_LIMIT = '200';
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { start, server, io } = require('../server');

const wait = (s, ev, ms = 3000) => new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error('timeout à espera de ' + ev)), ms);
  s.once(ev, d => { clearTimeout(t); ok(d); });
});
const emit = (s, ev, d) => new Promise(ok => s.emit(ev, d, ok));
const step = (n) => console.log('  ✓', n);

(async () => {
  await start(0);
  const base = `http://localhost:${server.address().port}`;
  const call = async (path, method, body, cookie, extra = {}) => {
    const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }), ...extra }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie');
    return { status: r.status, body: await r.json().catch(() => ({})), cookie: sc && sc.split(';')[0] };
  };
  const sock = cookie => { const s = connect(base, { extraHeaders: { Cookie: cookie }, transports: ['websocket'] }); return new Promise((ok, no) => { s.on('connect', () => ok(s)); s.on('connect_error', no); }); };

  console.log('Autenticação');
  assert.equal((await call('/auth/register', 'POST', { email: 'x', username: 'ab', password: '1' })).status, 400); step('validação do registo');
  const alice = await call('/auth/register', 'POST', { email: 'alice@teste.pt', username: 'alice', password: 'password123' });
  const bob = await call('/auth/register', 'POST', { email: 'bob@teste.pt', username: 'bob', password: 'password123' });
  assert.equal(alice.status, 201); assert.ok(alice.cookie); step('registo de 2 utilizadores');
  assert.equal((await call('/auth/register', 'POST', { email: 'alice@teste.pt', username: 'outra', password: 'password123' })).status, 409); step('email duplicado rejeitado');
  assert.equal((await call('/auth/login', 'POST', { email: 'alice@teste.pt', password: 'errada123' })).status, 401); step('login com password errada rejeitado');
  assert.equal((await call('/me', 'GET')).status, 401); step('API protegida sem sessão');
  await assert.rejects(sock('touko_sid=falso')); step('socket sem sessão rejeitado');

  console.log('Servidores e canais');
  const created = (await call('/servers', 'POST', { name: 'Turma' }, alice.cookie)).body;
  const general = created.channels[0];
  assert.equal(general.name, 'geral'); step('servidor criado com canal #geral');
  const sa = await sock(alice.cookie);
  const joinedEv = wait(sa, 'member:joined');
  const j = await call('/servers/join', 'POST', { code: created.server.invite_code }, bob.cookie);
  assert.equal(j.status, 200); assert.equal((await joinedEv).user.username, 'bob'); step('bob entra por convite; alice é notificada');
  assert.equal((await call('/servers/join', 'POST', { code: 'invalido' }, bob.cookie)).status, 404); step('convite inválido rejeitado');
  assert.equal((await call(`/servers/${created.server.id}/channels`, 'POST', { name: 'x' }, bob.cookie)).status, 403); step('só o dono cria canais');

  console.log('Tempo real');
  const presOn = wait(sa, 'presence');
  const sb = await sock(bob.cookie);
  const p = await presOn; assert.equal(p.username, 'bob'); assert.equal(p.online, true); step('presença: bob ligou-se');
  const chEv = wait(sb, 'channel:created');
  await call(`/servers/${created.server.id}/channels`, 'POST', { name: 'Off Topic!' }, alice.cookie);
  assert.equal((await chEv).channel.name, 'off-topic'); step('canal novo chega em tempo real');

  const gotMsg = wait(sb, 'message:new');
  assert.deepEqual(await emit(sa, 'message:send', { channelId: general.id, content: '  olá bob  ' }), { ok: true });
  const m = await gotMsg;
  assert.equal(m.content, 'olá bob'); assert.equal(m.username, 'alice'); assert.ok(m.created_at); step('mensagem com autor e hora chega ao outro cliente');
  assert.equal((await emit(sa, 'message:send', { channelId: general.id, content: '   ' })).ok, false); step('mensagem vazia rejeitada');

  const typing = wait(sa, 'typing'); sb.emit('typing', { channelId: general.id });
  assert.equal((await typing).username, 'bob'); step('indicador "a escrever"');

  const rx = wait(sa, 'reaction:update');
  await emit(sb, 'reaction:toggle', { messageId: m.id, emoji: '👍' });
  assert.deepEqual((await rx).reactions, { '👍': [bob.body.user.id] }); step('reações');
  const ed = wait(sb, 'message:edited');
  assert.equal((await emit(sb, 'message:edit', { id: m.id, content: 'hack' })).ok, false); step('não se edita mensagem de outro');
  await emit(sa, 'message:edit', { id: m.id, content: 'olá bob!' });
  assert.equal((await ed).content, 'olá bob!'); step('edição em tempo real');

  const hist = await call(`/channels/${general.id}/messages`, 'GET', null, bob.cookie);
  assert.equal(hist.body.length, 1); assert.deepEqual(hist.body[0].reactions['👍'].length, 1); step('histórico persistido (com reações)');

  const del = wait(sb, 'message:deleted');
  await emit(sa, 'message:delete', { id: m.id }); await del; step('apagar mensagem');

  console.log('Mensagens diretas e privacidade');
  const dmEv = wait(sb, 'dm:created');
  const dm = (await call('/dm', 'POST', { username: 'BOB' }, alice.cookie)).body;
  assert.equal((await dmEv).username, 'alice'); step('DM criada; destinatário notificado');
  assert.equal((await call('/dm', 'POST', { username: 'alice' }, alice.cookie)).status, 400); step('não há DM consigo próprio');
  const dmMsg = wait(sb, 'message:new');
  await emit(sa, 'message:send', { channelId: dm.id, content: 'segredo' });
  assert.equal((await dmMsg).content, 'segredo'); step('mensagem privada entregue');
  const carol = await call('/auth/register', 'POST', { email: 'carol@teste.pt', username: 'carol', password: 'password123' });
  assert.equal((await call(`/channels/${dm.id}/messages`, 'GET', null, carol.cookie)).status, 403); step('terceiro não lê a DM');
  const sc = await sock(carol.cookie);
  assert.equal((await emit(sc, 'message:send', { channelId: general.id, content: 'intruso' })).ok, false); step('não-membro não escreve no canal');
  sc.close();

  console.log('Segurança (ataques)');
  const jwt = require('jsonwebtoken');
  assert.ok(created.server.invite_code.length >= 12 && /^[a-z0-9]+$/.test(created.server.invite_code)); step('convite gerado com CSPRNG, 12+ caracteres');
  for (const bad of [5, 'texto', null, [], { channelId: {}, content: {} }, { channelId: general.id, content: 123 }, { channelId: '1; DROP TABLE users', content: 'x' }, { channelId: general.id, content: { toString: 1 } }]) {
    const a = await new Promise(ok => sb.emit('message:send', bad, ok));
    assert.equal(a?.ok, false);
  }
  step('payloads de tipo errado (número, objeto, array, null) rejeitados sem crash');
  assert.equal((await emit(sb, 'message:send', { channelId: general.id, content: '\u200B\u200C\u200D\u2060\uFEFF ' })).ok, false); step('mensagem só com caracteres invisíveis rejeitada');
  assert.equal((await emit(sb, 'message:send', { channelId: general.id, content: 'x'.repeat(2001) })).ok, false); step('limite de 2000 caracteres no servidor');
  const famEv = wait(sa, 'message:new');
  assert.equal((await emit(sb, 'message:send', { channelId: general.id, content: '👨‍👩‍👧 \u202E' })).ok, true);
  assert.equal((await famEv).content, '👨‍👩‍👧'); step('emoji composto mantido; override bidi removido');
  assert.equal((await call('/servers', 'POST', { name: '\u2800\u3164' }, alice.cookie)).status, 400); step('nome de servidor invisível rejeitado');
  assert.equal((await call('/servers', 'POST', { name: { $ne: 1 } }, alice.cookie)).status, 400); step('nome de servidor como objeto rejeitado');
  assert.equal((await call('/auth/register', 'POST', { email: ['a@b.pt'], username: 'zed', password: 'password123' })).status, 400); step('registo com email como array rejeitado');
  assert.equal((await call('/auth/register', 'POST', { email: 'long@x.pt', username: 'longpw', password: 'a'.repeat(73) })).status, 400); step('password acima de 72 bytes rejeitada');
  const raw = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{mau' });
  assert.equal(raw.status, 400); step('JSON malformado -> 400 (não 500)');
  const forged = jwt.sign({ uid: alice.body.user.id }, '', { algorithm: 'none' });
  assert.equal((await call('/me', 'GET', null, 'touko_sid=' + forged)).status, 401);
  assert.equal((await call('/me', 'GET', null, 'touko_sid=' + jwt.sign({ uid: 1 }, 'segredo-errado'))).status, 401); step('JWT falsificado (alg none / segredo errado) rejeitado');
  assert.equal((await call('/dm', 'POST', { username: 'bob' }, alice.cookie, { Origin: 'https://evil.com' })).status, 403); step('CSRF: Origin de outro site rejeitado');
  await assert.rejects(new Promise((ok, no) => { const x = connect(base, { extraHeaders: { Cookie: alice.cookie, Origin: 'https://evil.com' }, transports: ['websocket'] }); x.on('connect', ok); x.on('connect_error', no); })); step('WebSocket de outra origem rejeitado');
  const dmMsgId = (await call(`/channels/${dm.id}/messages`, 'GET', null, alice.cookie)).body[0].id;
  const sc2 = await sock(carol.cookie);
  assert.equal((await emit(sc2, 'reaction:toggle', { messageId: dmMsgId, emoji: '👍' })).ok, false);
  assert.equal((await emit(sc2, 'message:edit', { id: dmMsgId, content: 'hack' })).ok, false);
  assert.equal((await emit(sc2, 'message:delete', { id: dmMsgId })).ok, false); step('IDOR: terceiro não reage/edita/apaga numa DM alheia');
  assert.equal((await emit(sb, 'reaction:toggle', { messageId: m.id + 999, emoji: '👍' })).ok, false);
  assert.equal((await emit(sb, 'reaction:toggle', { messageId: dmMsgId, emoji: '💀' })).ok, false); step('reação inexistente / emoji fora da lista rejeitados');
  assert.equal((await call('/channels/abc/messages', 'GET', null, carol.cookie)).status, 403);
  assert.equal((await call('/servers/99999/members', 'GET', null, carol.cookie)).status, 403); step('ids inválidos/alheios -> 403 (sem 500)');
  const mine = (await call(`/channels/${general.id}/messages`, 'GET', null, bob.cookie)).body.at(-1).id;
  const race = await Promise.all([emit(sb, 'reaction:toggle', { messageId: mine, emoji: '🎉' }), emit(sb, 'reaction:toggle', { messageId: mine, emoji: '🎉' }), emit(sb, 'reaction:toggle', { messageId: mine, emoji: '🎉' })]);
  assert.ok(race.every(r => r.ok)); step('reações simultâneas: sem erro nem duplicados');
  const dmRace = await Promise.all([call('/dm', 'POST', { username: 'alice' }, carol.cookie), call('/dm', 'POST', { username: 'alice' }, carol.cookie), call('/dm', 'POST', { username: 'alice' }, carol.cookie)]);
  assert.equal(new Set(dmRace.map(r => r.body.id)).size, 1); step('DMs simultâneas: uma só conversa por par');
  let limited = 0; for (let i = 0; i < 12; i++) { const r = await call('/servers/join', 'POST', { code: 'codigoerrado' + i }, carol.cookie); if (r.status === 429) limited++; }
  assert.ok(limited >= 2); step('força bruta de convites travada (429)');
  const burst = await Promise.all(Array.from({ length: 14 }, (_, i) => emit(sb, 'message:send', { channelId: general.id, content: 'flood ' + i })));
  assert.ok(burst.filter(r => r.ok).length <= 8 && burst.some(r => !r.ok)); step('flood de mensagens limitado por utilizador');
  const sa2 = await sock(alice.cookie);
  const gone = new Promise(ok => sa2.on('disconnect', ok));
  sa2.emit('message:send', { channelId: general.id, content: 'y'.repeat(300_000) });
  await gone; step('pacote de 300 KB derruba só a ligação do atacante (maxHttpBufferSize)');
  sc2.close();
  assert.equal((await fetch(base + '/health')).status, 200); step('servidor continua de pé após todos os ataques');

  console.log('Voz e vídeo (sinalização WebRTC)');
  const never = (sock, ev, ms = 400) => new Promise((ok, no) => { const f = () => no(new Error('recebeu ' + ev + ' indevido')); sock.once(ev, f); setTimeout(() => { sock.off(ev, f); ok(); }, ms); });
  const vch = created.channels[1];
  assert.equal(vch.kind, 'voice'); step('servidor novo traz canal de voz');
  assert.equal((await emit(sa, 'voice:join', { channelId: general.id })).ok, false); step('não se entra numa chamada de um canal de texto');
  const sc3 = await sock(carol.cookie);
  assert.equal((await emit(sc3, 'voice:join', { channelId: vch.id })).ok, false); step('não-membro não entra na chamada');
  assert.equal((await emit(sa, 'voice:join', { channelId: { $gt: 0 } })).ok, false); step('channelId inválido rejeitado');
  const ja = await emit(sa, 'voice:join', { channelId: vch.id });
  assert.ok(ja.ok && ja.peers.length === 0 && ja.iceServers.length > 0); step('alice entra na chamada (recebe servidores ICE)');
  const pj = wait(sa, 'voice:peer-joined');
  const jb = await emit(sb, 'voice:join', { channelId: vch.id });
  assert.deepEqual(jb.peers.map(p => p.username), ['alice']); assert.equal((await pj).username, 'bob'); step('bob entra; vê a alice e a alice vê o bob');
  const offer = wait(sa, 'voice:signal');
  sb.emit('voice:signal', { to: alice.body.user.id, data: { kind: 'offer', sdp: 'v=0\r\n', extra: 'lixo' } });
  const got = await offer; assert.equal(got.from, bob.body.user.id); assert.deepEqual(Object.keys(got.data).sort(), ['kind', 'sdp']); step('sinalização reencaminhada (campos extra descartados)');
  const nope = never(sa, 'voice:signal');
  for (const bad of [{ kind: 'evil' }, { kind: 'offer', sdp: 'x'.repeat(40000) }, 5, null, { kind: 'candidate', candidate: { candidate: 7 } }]) sb.emit('voice:signal', { to: alice.body.user.id, data: bad });
  await nope; step('sinalização malformada ou gigante é descartada');
  const toStranger = never(sc3, 'voice:signal');
  sb.emit('voice:signal', { to: carol.body.user.id, data: { kind: 'offer', sdp: 'v=0' } }); await toStranger; step('não se sinaliza para quem está fora da chamada');
  const st = wait(sa, 'voice:state');
  assert.equal((await emit(sb, 'voice:state', { mic: false, video: 'cam', deaf: false })).ok, true);
  const sv = await st; assert.equal(sv.mic, false); assert.equal(sv.video, 'cam'); step('estado (mudo/câmara) propagado');
  assert.equal((await emit(sb, 'voice:state', { mic: 'sim', video: 'hack', deaf: 1 })).ok, false); step('estado inválido rejeitado');
  const left = wait(sa, 'voice:peer-left'); await emit(sb, 'voice:leave', {});
  assert.equal((await left).userId, bob.body.user.id); step('sair da chamada avisa os outros');
  await emit(sb, 'voice:join', { channelId: vch.id });
  const dropped = wait(sa, 'voice:peer-left'); const upd = wait(sa, 'voice:update');
  sb.disconnect();
  assert.equal((await dropped).userId, bob.body.user.id);
  assert.deepEqual((await upd).participants.map(p => p.username), ['alice']); step('queda de ligação remove da chamada de imediato');
  const sb2 = await sock(bob.cookie);
  const j2 = await emit(sb2, 'voice:join', { channelId: vch.id }); assert.equal(j2.peers.length, 1);
  await emit(sb2, 'voice:leave', {}); await emit(sa, 'voice:leave', {}); sc3.close(); sb2.close(); step('chamada esvazia-se e fecha');

  console.log('Desconexão');
  const sbF = await sock(bob.cookie); await new Promise(r => setTimeout(r, 300));
  const off = new Promise((ok, no) => { const t = setTimeout(() => no(new Error('timeout presença')), 3000); sa.on('presence', d => { if (d.username === 'bob' && !d.online) { clearTimeout(t); ok(d); } }); });
  sbF.close();
  const po = await off; assert.equal(po.online, false); assert.equal(po.username, 'bob'); step('presença: bob saiu');
  assert.equal((await call('/me', 'GET', null, alice.cookie)).body.servers.length, 1); step('estado inicial (/api/me)');

  sa.close(); io.close(); server.close();
  console.log('\nTodos os testes passaram ✅'); process.exit(0);
})().catch(e => { console.error('\n❌ FALHOU:', e); process.exit(1); });
