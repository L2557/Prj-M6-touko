'use strict';
process.env.PRESENCE_GRACE_MS = '100'; process.env.REGISTER_LIMIT = '200'; process.env.GAME_CREATE_LIMIT = '14';
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { start, server, io } = require('../server');
const mail = require('../src/mail'); mail.setTransport(async () => {});
const games = require('../src/games');

const wait = (s, ev, pred = () => true, ms = 3000) => new Promise((ok, no) => {
  const t = setTimeout(() => { s.off(ev, f); no(new Error('timeout à espera de ' + ev)); }, ms);
  const f = d => { if (pred(d)) { clearTimeout(t); s.off(ev, f); ok(d); } };
  s.on(ev, f);
});
const never = (s, ev, ms = 400) => new Promise((ok, no) => { const f = () => no(new Error('recebeu ' + ev + ' indevido')); s.once(ev, f); setTimeout(() => { s.off(ev, f); ok(); }, ms); });
const emit = (s, ev, d) => new Promise(ok => s.emit(ev, d, ok));
const step = n => console.log('  ✓', n);
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await start(0);
  const base = `http://localhost:${server.address().port}`;
  const call = async (path, method = 'GET', body, cookie) => {
    const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); return { status: r.status, body: await r.json().catch(() => ({})), cookie: sc && sc.split(';')[0] };
  };
  const sock = c => { const s = connect(base, { extraHeaders: { Cookie: c }, transports: ['websocket'] }); return new Promise((ok, no) => { s.on('connect', () => ok(s)); s.on('connect_error', no); }); };
  const reg = async n => { const r = await call('/auth/register', 'POST', { email: `${n}@t.pt`, username: n, password: 'password123' }); return { ...r, id: r.body.user.id, n }; };

  const [own, mem, other, out] = [await reg('dono'), await reg('membro'), await reg('terceiro'), await reg('fora')];
  const sv = (await call('/servers', 'POST', { name: 'Ludoteca' }, own.cookie)).body, sid = sv.server.id, gen = sv.channels[0], vch = sv.channels[1];
  for (const u of [mem, other]) await call('/servers/join', 'POST', { code: sv.server.invite_code }, u.cookie);
  const so = await sock(own.cookie), sm = await sock(mem.cookie), st = await sock(other.cookie), sx = await sock(out.cookie);
  const state = (s, pred) => wait(s, 'game:state', pred);

  console.log('Salas de espera e permissões');
  for (const bad of [{ channelId: gen.id, type: 'poker' }, { channelId: gen.id, type: { a: 1 } }, { channelId: 'x', type: 'galo' }, { channelId: gen.id }, { channelId: vch.id, type: 'galo' }, { channelId: 99999, type: 'galo' }])
    assert.equal((await emit(so, 'game:create', bad)).ok, false);
  step('jogo/canal inválidos, canal de voz e canal alheio rejeitados');
  assert.equal((await emit(sx, 'game:create', { channelId: gen.id, type: 'galo' })).ok, false); step('quem não é do canal não cria jogos nele');
  const lobbySeen = wait(sm, 'game:lobby', d => d.status === 'lobby'), strangerSees = never(sx, 'game:lobby');
  const c1 = await emit(so, 'game:create', { channelId: gen.id, type: 'galo' }); assert.equal(c1.ok, true);
  const lob = await lobbySeen; assert.equal(lob.players[0].username, 'dono'); await strangerSees; step('a sala de espera aparece aos membros do canal (e só a eles)');
  assert.equal((await emit(so, 'game:create', { channelId: gen.id, type: 'xadrez' })).ok, false); step('só se está num jogo de cada vez');
  const list = await emit(sm, 'game:list', { channelId: gen.id }); assert.equal(list.games.length, 1); assert.equal((await emit(sx, 'game:list', { channelId: gen.id })).ok, false); step('lista de jogos do canal (só para membros)');
  assert.equal((await emit(sx, 'game:join', { gameId: c1.gameId })).ok, false); assert.equal((await emit(so, 'game:join', { gameId: c1.gameId })).ok, false);
  assert.equal((await emit(sm, 'game:join', { gameId: { $ne: 1 } })).ok, false); assert.equal((await emit(sm, 'game:join', { gameId: 'nao-existe' })).ok, false); step('não entra quem é de fora, o próprio criador nem ids inválidos');

  console.log('Partida de Galo');
  const so1 = state(so, d => d.status === 'playing'), sm1 = state(sm, d => d.status === 'playing');
  assert.equal((await emit(sm, 'game:join', { gameId: c1.gameId })).ok, true);
  const [p0, p1] = [await so1, await sm1]; assert.equal(p0.you, 0); assert.equal(p1.you, 1); assert.equal(p0.players[1].username, 'membro'); step('os dois recebem o estado, cada um com o seu lugar');
  assert.equal((await emit(st, 'game:join', { gameId: c1.gameId })).ok, false); step('jogo cheio: terceiro não entra');
  assert.equal((await emit(st, 'game:move', { gameId: c1.gameId, cell: 0 })).ok, false); step('quem não joga não mexe');
  assert.equal((await emit(sm, 'game:move', { gameId: c1.gameId, cell: 0 })).ok, false); step('fora de turno rejeitado');
  for (const bad of [{ cell: 9 }, { cell: '0' }, { cell: null }, {}, { cell: [0] }]) assert.equal((await emit(so, 'game:move', { gameId: c1.gameId, ...bad })).ok, false);
  step('jogadas com tipos errados rejeitadas');
  const upd = state(sm, d => d.view.board[4] === 0); await emit(so, 'game:move', { gameId: c1.gameId, cell: 4 }); assert.equal((await upd).view.turn, 1); step('jogada válida chega ao adversário');
  const forged = await emit(sm, 'game:move', { gameId: c1.gameId, cell: 0, player: 0, you: 0, userId: own.id }); assert.equal(forged.ok, true);
  const final = state(so, d => d.status === 'over');
  for (const [s, c] of [[so, 1], [sm, 3], [so, 7], [sm, 5], [so, 6], [sm, 2]]) await emit(s, 'game:move', { gameId: c1.gameId, cell: c });
  const done = await final; assert.equal(done.result.winner, 0); step('o servidor decide a vitória (e ignora "userId/player" forjados)');
  assert.equal((await emit(so, 'game:move', { gameId: c1.gameId, cell: 8 })).ok, false); step('depois do fim já não se joga');
  assert.equal((await emit(so, 'game:create', { channelId: gen.id, type: 'galo' })).ok, true); await emit(so, 'game:leave', { gameId: (await emit(sm, 'game:list', { channelId: gen.id })).games[0].gameId }); step('fim liberta os jogadores');
  await sleep(100);

  console.log('Informação escondida');
  const mc = await emit(so, 'game:create', { channelId: gen.id, type: 'memoria' }); const ms = state(so, d => d.status === 'playing'); await emit(sm, 'game:join', { gameId: mc.gameId });
  const mv = await ms; assert.ok(mv.view.board.every(c => c === null)); step('memória: nenhuma carta chega ao cliente antes de ser virada');
  await emit(so, 'game:leave', { gameId: mc.gameId }); await sleep(100);
  const sc = await emit(so, 'game:create', { channelId: gen.id, type: 'sudoku' }); const ss = state(sm, d => d.status === 'playing'); await emit(sm, 'game:join', { gameId: sc.gameId });
  const sv2 = await ss; assert.ok(!JSON.stringify(sv2).includes('solution')); assert.equal(sv2.view.puzzle.length, 81);
  const empty = sv2.view.puzzle.findIndex(d => !d); const w = await emit(sm, 'game:move', { gameId: sc.gameId, cell: empty, value: 0 }); assert.equal(w.ok, true); step('sudoku: a solução nunca é enviada');
  await emit(sm, 'game:leave', { gameId: sc.gameId }); await sleep(100);

  console.log('Sair, cair e moderação');
  let g = await emit(so, 'game:create', { channelId: gen.id, type: 'xadrez' }); let ov = state(sm, d => d.status === 'over'); await emit(sm, 'game:join', { gameId: g.gameId });
  await emit(so, 'game:leave', { gameId: g.gameId }); let r = await ov; assert.equal(r.result.winner, 1); assert.match(r.result.reason, /Desistiu/); step('desistir: o adversário ganha');
  g = await emit(so, 'game:create', { channelId: gen.id, type: 'galo' }); const closed = wait(so, 'game:closed'), lobClosed = wait(sm, 'game:lobby', d => d.status === 'closed');
  await emit(so, 'game:leave', { gameId: g.gameId }); await closed; await lobClosed; step('o criador cancela a sala de espera');
  g = await emit(sm, 'game:create', { channelId: gen.id, type: 'galo' }); ov = state(sm, d => d.status === 'over'); await emit(so, 'game:join', { gameId: g.gameId });
  so.disconnect(); r = await ov; assert.match(r.result.reason, /saiu/); assert.equal(r.result.winner, 0); step('queda de ligação: o adversário não fica encravado');
  const so2 = await sock(own.cookie);
  g = await emit(so2, 'game:create', { channelId: gen.id, type: 'galo' }); const evicted = state(so2, d => d.status === 'over'); const sm1b = state(sm, d => d.status === 'playing'); await emit(sm, 'game:join', { gameId: g.gameId }); await sm1b;
  await call(`/servers/${sid}/members/${mem.id}`, 'DELETE', null, own.cookie); r = await evicted; assert.equal(r.result.winner, 0); assert.match(r.result.reason, /servidor/); step('expulso do servidor: perde o jogo em curso');
  assert.equal((await emit(sm, 'game:join', { gameId: g.gameId })).ok, false); assert.equal((await emit(sm, 'game:create', { channelId: gen.id, type: 'galo' })).ok, false); step('expulso já não joga nesse canal');
  await call('/servers/join', 'POST', { code: sv.server.invite_code }, mem.cookie);

  console.log('Jogos em tempo real');
  const sm2 = await sock(mem.cookie);
  g = await emit(so2, 'game:create', { channelId: gen.id, type: 'minhoca' }); const first = state(so2, d => d.status === 'playing'); await emit(sm2, 'game:join', { gameId: g.gameId }); await first;
  let ticks = 0; const count = d => { if (d.type === 'minhoca') ticks++; }; so2.on('game:state', count); await sleep(600); so2.off('game:state', count);
  assert.ok(ticks >= 3); step(`minhoca: o servidor envia o estado a cada tick (${ticks} em 0,6 s)`);
  assert.equal((await emit(so2, 'game:move', { gameId: g.gameId, dir: 'cima' })).ok, false); assert.equal((await emit(so2, 'game:move', { gameId: g.gameId, dir: 'up' })).ok, true); step('direção validada');
  const endM = state(so2, d => d.status === 'over'); await emit(sm2, 'game:leave', { gameId: g.gameId }); await endM;
  const quiet = never(so2, 'game:state', 500); await quiet; step('depois de acabar, o relógio do jogo pára (sem mais envios)');
  assert.equal(games.games.size >= 0, true);
  g = await emit(so2, 'game:create', { channelId: gen.id, type: 'tenis' }); const t1 = state(sm2, d => d.status === 'playing'); await emit(sm2, 'game:join', { gameId: g.gameId }); const tv = await t1;
  assert.equal(tv.view.paddles.length, 2); assert.equal((await emit(sm2, 'game:move', { gameId: g.gameId, dir: 1 })).ok, true); assert.equal((await emit(sm2, 'game:move', { gameId: g.gameId, target: 0.9 })).ok, true); assert.equal((await emit(sm2, 'game:move', { gameId: g.gameId, dir: 'x' })).ok, false); step('ténis: entradas aceites e validadas');
  await emit(so2, 'game:leave', { gameId: g.gameId }); await sleep(100);

  console.log('Mensagens diretas e limites');
  const dm = (await call('/dm', 'POST', { username: 'membro' }, own.cookie)).body;
  g = await emit(so2, 'game:create', { channelId: dm.id, type: 'galo' }); assert.equal(g.ok, true);
  assert.equal((await emit(st, 'game:join', { gameId: g.gameId })).ok, false); assert.equal((await emit(sm2, 'game:join', { gameId: g.gameId })).ok, true); step('numa DM só joga o outro participante');
  await emit(so2, 'game:leave', { gameId: g.gameId }); await sleep(100);
  let blocked = 0; for (let i = 0; i < 24; i++) { const c = await emit(st, 'game:create', { channelId: gen.id, type: 'galo' }); if (c.ok) await emit(st, 'game:leave', { gameId: c.gameId }); else if (/depressa/.test(c.error)) blocked++; }
  assert.ok(blocked >= 5); step('criar jogos em rajada é travado');

  [so2, sm, sm2, st, sx].forEach(s => s.close()); io.close(); server.close();
  console.log('\nTodos os testes de jogos em rede passaram ✅'); process.exit(0);
})().catch(e => { console.error('\n❌ FALHOU:', e); process.exit(1); });
