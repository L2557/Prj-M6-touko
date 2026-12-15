'use strict';
process.env.PRESENCE_GRACE_MS = '100'; process.env.REGISTER_LIMIT = '200'; process.env.APP_URL = 'https://touko.exemplo.pt';
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { start, server, io } = require('../server');
const mail = require('../src/mail');

const wait = (s, ev, ms = 3000) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('timeout à espera de ' + ev)), ms); s.once(ev, d => { clearTimeout(t); ok(d); }); });
const never = (s, ev, ms = 400) => new Promise((ok, no) => { const f = () => no(new Error('recebeu ' + ev + ' indevido')); s.once(ev, f); setTimeout(() => { s.off(ev, f); ok(); }, ms); });
const emit = (s, ev, d) => new Promise(ok => s.emit(ev, d, ok));
const step = n => console.log('  ✓', n);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

(async () => {
  await start(0);
  const base = `http://localhost:${server.address().port}`;
  const call = async (path, method = 'GET', body, cookie, extra = {}) => {
    const isRaw = Buffer.isBuffer(body);
    const r = await fetch(base + '/api' + path, { method, headers: { ...(isRaw ? {} : { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...extra }, body: isRaw ? body : body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'), ct = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json().catch(() => ({})) : Buffer.from(await r.arrayBuffer()), cookie: sc && sc.split(';')[0] };
  };
  const sock = cookie => { const s = connect(base, { extraHeaders: { Cookie: cookie }, transports: ['websocket'] }); return new Promise((ok, no) => { s.on('connect', () => ok(s)); s.on('connect_error', no); }); };
  const sent = []; mail.setTransport(async m => { sent.push(m); });
  const reg = async n => { const r = await call('/auth/register', 'POST', { email: `${n}@t.pt`, username: n, password: 'password123' }); assert.equal(r.status, 201); return { ...r, id: r.body.user.id, n }; };
  const [own, adm, mem, out] = [await reg('dono'), await reg('admin1'), await reg('membro'), await reg('fora')];
  const sv = (await call('/servers', 'POST', { name: 'Clube' }, own.cookie)).body;
  const sid = sv.server.id, general = sv.channels[0], vch = sv.channels[1], code = sv.server.invite_code;
  await call('/servers/join', 'POST', { code }, adm.cookie); await call('/servers/join', 'POST', { code }, mem.cookie);
  const so = await sock(own.cookie), sa = await sock(adm.cookie), sm = await sock(mem.cookie), sx = await sock(out.cookie);

  console.log('Cargos');
  assert.equal((await call(`/servers/${sid}/members/${adm.id}`, 'PATCH', { role: 'admin' }, mem.cookie)).status, 403); step('membro não promove ninguém');
  const roleEv = wait(sm, 'member:role');
  assert.equal((await call(`/servers/${sid}/members/${adm.id}`, 'PATCH', { role: 'admin' }, own.cookie)).status, 200);
  assert.equal((await roleEv).role, 'admin'); step('dono promove a administrador (tempo real)');
  assert.equal((await call(`/servers/${sid}/channels`, 'POST', { name: 'regras' }, adm.cookie)).status, 201);
  assert.equal((await call(`/servers/${sid}/channels`, 'POST', { name: 'nao' }, mem.cookie)).status, 403); step('admin cria canais; membro não');
  assert.equal((await call(`/servers/${sid}/members/${own.id}`, 'DELETE', null, adm.cookie)).status, 403);
  assert.equal((await call(`/servers/${sid}/bans/${own.id}`, 'POST', null, adm.cookie)).status, 403);
  assert.equal((await call(`/servers/${sid}/members/${adm.id}`, 'DELETE', null, adm.cookie)).status, 400);
  assert.equal((await call(`/servers/${sid}/members/${adm.id}`, 'DELETE', null, mem.cookie)).status, 403); step('ninguém expulsa/bane quem tem cargo igual ou superior');
  assert.equal((await call(`/servers/${sid}/members/${out.id}`, 'DELETE', null, adm.cookie)).status, 404); step('não se expulsa quem não está no servidor');

  console.log('Menções');
  const men = wait(sm, 'message:new');
  await emit(so, 'message:send', { channelId: general.id, content: 'olá @MEMBRO e @fora e @ninguem' });
  const mm = await men; assert.deepEqual(mm.mentions, [mem.id]); step('menção identifica só membros do canal (sem sensibilidade a maiúsculas)');

  console.log('Anexos e perfil');
  const up = await call(`/channels/${general.id}/files`, 'POST', PNG, own.cookie, { 'X-Filename': encodeURIComponent('foto ../../x.png') });
  assert.equal(up.status, 201); assert.equal(up.body.mime, 'image/png'); assert.ok(!/[\/\\]/.test(up.body.name)); step('upload de PNG aceite (nome sanitizado)');
  const gotAtt = wait(sm, 'message:new');
  assert.equal((await emit(so, 'message:send', { channelId: general.id, content: '', attachmentId: up.body.id })).ok, true);
  const am = await gotAtt; assert.equal(am.attachment.id, up.body.id); assert.equal(am.content, ''); step('mensagem só com anexo');
  const dl = await call(`/files/${up.body.id}`, 'GET', null, mem.cookie);
  assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), 'image/png'); assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
  assert.match(dl.headers.get('content-security-policy'), /sandbox/); assert.deepEqual(dl.body, PNG); step('membro descarrega com cabeçalhos seguros (nosniff + CSP sandbox)');
  assert.equal((await call(`/files/${up.body.id}`, 'GET', null, out.cookie)).status, 404); step('quem não é membro não vê o anexo');
  assert.equal((await emit(so, 'message:send', { channelId: general.id, content: 'x', attachmentId: up.body.id })).ok, false); step('anexo não se reutiliza');
  const up2 = await call(`/channels/${general.id}/files`, 'POST', PNG, mem.cookie);
  assert.equal((await emit(so, 'message:send', { channelId: general.id, content: 'roubo', attachmentId: up2.body.id })).ok, false); step('anexo de outra pessoa não se reclama');
  assert.equal((await call(`/files/${up2.body.id}`, 'GET', null, own.cookie)).status, 404); step('anexo ainda não enviado só o dono vê');
  const dmCh = (await call('/dm', 'POST', { username: 'membro' }, own.cookie)).body;
  assert.equal((await emit(sm, 'message:send', { channelId: dmCh.id, content: 'x', attachmentId: up2.body.id })).ok, false); step('anexo de um canal não vale noutro');
  for (const [nome, corpo] of [['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')], ['html', Buffer.from('<html><script>alert(1)</script></html>')],
    ['exe', Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0])], ['png falso', Buffer.from([0x69,0x73,0x74,0x6f,0x00,0x01,0x02,0x03,0x04])]]) {
    assert.equal((await call(`/channels/${general.id}/files`, 'POST', corpo, own.cookie, { 'X-Filename': 'a.png' })).status, 415, nome);
  }
  step('svg, html, executáveis e ficheiros falsificados rejeitados (tipo verificado pelos bytes)');
  assert.equal((await call(`/channels/${general.id}/files`, 'POST', Buffer.from('olá, ficheiro de texto'), own.cookie, { 'X-Filename': 'nota' })).status, 201); step('texto simples aceite');
  assert.equal((await call(`/channels/${general.id}/files`, 'POST', Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]), own.cookie)).status, 413); step('ficheiro acima de 5 MB rejeitado');
  assert.equal((await call(`/channels/${vch.id}/files`, 'POST', PNG, own.cookie)).status, 403);
  assert.equal((await call(`/channels/${general.id}/files`, 'POST', PNG, out.cookie)).status, 403); step('sem anexos em canais de voz nem fora do servidor');
  const del = wait(sm, 'message:deleted'); await emit(so, 'message:delete', { id: am.id }); await del;
  assert.equal((await call(`/files/${up.body.id}`, 'GET', null, mem.cookie)).status, 404); step('apagar a mensagem apaga o anexo');

  const prof = wait(sm, 'profile:updated');
  const av = await call('/me/avatar', 'POST', PNG, own.cookie);
  assert.equal(av.status, 200); const pe = await prof; assert.equal(pe.avatar_id, av.body.avatar_id); step('avatar enviado; outros membros recebem a atualização');
  assert.equal((await call(`/files/${av.body.avatar_id}`, 'GET', null, out.cookie)).status, 200); step('avatares são visíveis para utilizadores com sessão');
  assert.equal((await call('/me/avatar', 'POST', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), own.cookie)).status, 400); step('avatar SVG rejeitado');
  assert.equal((await call('/me', 'PATCH', { username: 'admin1' }, own.cookie)).status, 409);
  assert.equal((await call('/me', 'PATCH', { bio: '\u200B\u200C' }, own.cookie)).status, 400);
  assert.equal((await call('/me', 'PATCH', { bio: 'x'.repeat(201) }, own.cookie)).status, 400);
  const up3 = await call('/me', 'PATCH', { username: 'DonoNovo', bio: 'Olá! 👨‍👩‍👧' }, own.cookie); assert.equal(up3.body.user.username, 'DonoNovo');
  assert.equal((await call(`/servers/${sid}/members`, 'GET', null, mem.cookie)).body.find(m => m.id === own.id).username, 'DonoNovo'); step('perfil: nome único, bio validada, alterações visíveis a todos');

  console.log('Voz + expulsão');
  await emit(sm, 'voice:join', { channelId: vch.id }); await emit(so, 'voice:join', { channelId: vch.id });
  const gone = wait(so, 'voice:peer-left'); const removed = wait(sm, 'server:removed'); const left = wait(so, 'member:left');
  assert.equal((await call(`/servers/${sid}/members/${mem.id}`, 'DELETE', null, adm.cookie)).status, 200);
  assert.equal((await removed).reason, 'kicked'); assert.equal((await left).userId, mem.id); assert.equal((await gone).userId, mem.id); step('expulso: sai da chamada, recebe aviso e o servidor é informado');
  const silent = never(sm, 'message:new'); await emit(so, 'message:send', { channelId: general.id, content: 'já não vês isto' }); await silent;
  assert.equal((await emit(sm, 'message:send', { channelId: general.id, content: 'x' })).ok, false);
  assert.equal((await call(`/channels/${general.id}/messages`, 'GET', null, mem.cookie)).status, 403);
  assert.equal((await emit(sm, 'voice:join', { channelId: vch.id })).ok, false); step('expulso deixa de receber/enviar mensagens, ler histórico e entrar em voz');
  assert.equal((await call('/servers/join', 'POST', { code }, mem.cookie)).status, 200); step('pode voltar a entrar com o convite (foi só expulso)');

  console.log('Bans');
  const banned = wait(sm, 'server:removed');
  assert.equal((await call(`/servers/${sid}/bans/${mem.id}`, 'POST', null, adm.cookie)).status, 200); assert.equal((await banned).reason, 'banned');
  const rj = await call('/servers/join', 'POST', { code }, mem.cookie); assert.equal(rj.status, 403); assert.match(rj.body.error, /banido/); step('banido não volta a entrar');
  assert.equal((await call(`/servers/${sid}/bans`, 'GET', null, mem.cookie)).status, 403);
  assert.deepEqual((await call(`/servers/${sid}/bans`, 'GET', null, adm.cookie)).body.map(u => u.username), ['membro']); step('só moderadores veem a lista de bans');
  assert.equal((await call(`/servers/${sid}/bans/${mem.id}`, 'DELETE', null, adm.cookie)).status, 200);
  assert.equal((await call('/servers/join', 'POST', { code }, mem.cookie)).status, 200); step('desbanir permite voltar');

  console.log('Sair e apagar servidor');
  assert.equal((await call(`/servers/${sid}/leave`, 'POST', null, own.cookie)).status, 403); step('o dono não pode sair');
  const lv = wait(sm, 'server:removed'); assert.equal((await call(`/servers/${sid}/leave`, 'POST', null, mem.cookie)).status, 200); assert.equal((await lv).reason, 'left'); step('membro sai do servidor');
  assert.equal((await call(`/servers/${sid}`, 'DELETE', null, adm.cookie)).status, 403); step('só o dono apaga o servidor');
  const dead = wait(sa, 'server:removed');
  assert.equal((await call(`/servers/${sid}`, 'DELETE', null, own.cookie)).status, 200); assert.equal((await dead).reason, 'deleted');
  assert.equal((await call(`/channels/${general.id}/messages`, 'GET', null, adm.cookie)).status, 403);
  assert.equal((await call('/me', 'GET', null, adm.cookie)).body.servers.length, 0); step('servidor apagado: todos são avisados e os dados desaparecem');

  console.log('Password e emails');
  assert.match(sent.find(m => m.to === 'dono@t.pt').text, /https:\/\/touko\.exemplo\.pt\/\?verify=[a-f0-9]{64}/); step('registo envia email de confirmação (link com APP_URL, não com o Host)');
  const tok = sent.find(m => m.to === 'dono@t.pt').text.match(/verify=([a-f0-9]{64})/)[1];
  assert.equal((await call('/auth/verify', 'POST', { token: 'a'.repeat(64) })).status, 400);
  assert.equal((await call('/auth/verify', 'POST', { token: tok })).status, 200);
  assert.equal((await call('/me', 'GET', null, own.cookie)).body.user.email_verified, true);
  assert.equal((await call('/auth/verify', 'POST', { token: tok })).status, 400); step('verificação de email: token válido uma só vez');

  const before = sent.length;
  assert.equal((await call('/auth/forgot', 'POST', { email: 'nao-existe@t.pt' })).status, 200); assert.equal(sent.length, before); step('recuperação: resposta igual para emails que não existem (sem enviar nada)');
  assert.equal((await call('/auth/forgot', 'POST', { email: 'MEMBRO@t.pt' })).status, 200); await new Promise(r => setTimeout(r, 100));
  const rt = sent.at(-1).text.match(/reset=([a-f0-9]{64})/)[1]; assert.equal(sent.at(-1).to, 'membro@t.pt');
  assert.equal((await call('/auth/reset', 'POST', { token: rt, password: 'curta' })).status, 400);
  const sMem = await sock(mem.cookie); const dc = new Promise(ok => sMem.on('disconnect', ok));
  assert.equal((await call('/auth/reset', 'POST', { token: rt, password: 'nova-password-1' })).status, 200); await dc; step('reset: password fraca rejeitada sem gastar o token; reset válido corta ligações abertas');
  assert.equal((await call('/auth/reset', 'POST', { token: rt, password: 'outra-password-2' })).status, 400); step('token de reset só funciona uma vez');
  assert.equal((await call('/me', 'GET', null, mem.cookie)).status, 401); await assert.rejects(sock(mem.cookie)); step('sessões antigas deixam de valer após o reset');
  assert.equal((await call('/auth/login', 'POST', { email: 'membro@t.pt', password: 'password123' })).status, 401);
  const nl = await call('/auth/login', 'POST', { email: 'membro@t.pt', password: 'nova-password-1' }); assert.equal(nl.status, 200); step('login com a password nova');

  assert.equal((await call('/me/password', 'POST', { current: 'errada', next: 'qualquer-coisa-1' }, nl.cookie)).status, 403);
  const cp = await call('/me/password', 'POST', { current: 'nova-password-1', next: 'terceira-password-3' }, nl.cookie); assert.equal(cp.status, 200);
  assert.equal((await call('/me', 'GET', null, nl.cookie)).status, 401);
  assert.equal((await call('/me', 'GET', null, cp.cookie)).status, 200); step('mudar password: pede a atual; invalida as outras sessões e mantém esta');

  process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
  const nu = await call('/auth/register', 'POST', { email: 'novo@t.pt', username: 'novo', password: 'password123' });
  assert.equal(nu.body.needsVerification, true); assert.ok(!nu.cookie);
  const lg = await call('/auth/login', 'POST', { email: 'novo@t.pt', password: 'password123' }); assert.equal(lg.status, 403); assert.equal(lg.body.code, 'unverified');
  const vt = sent.filter(m => m.to === 'novo@t.pt').at(-1).text.match(/verify=([a-f0-9]{64})/)[1];
  await call('/auth/verify', 'POST', { token: vt });
  assert.equal((await call('/auth/login', 'POST', { email: 'novo@t.pt', password: 'password123' })).status, 200); step('modo "exigir email verificado": bloqueia o login até confirmar');
  delete process.env.REQUIRE_EMAIL_VERIFICATION;

  [so, sa, sm, sx].forEach(s => s.close()); io.close(); server.close();
  console.log('\nTodos os testes de funcionalidades passaram ✅'); process.exit(0);
})().catch(e => { console.error('\n❌ FALHOU:', e); process.exit(1); });
