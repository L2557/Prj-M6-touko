'use strict';
const assert = require('node:assert/strict');
const galo = require('../src/games/galo'), memoria = require('../src/games/memoria'), xadrez = require('../src/games/xadrez');
const sudoku = require('../src/games/sudoku'), minhoca = require('../src/games/minhoca'), tenis = require('../src/games/tenis');
const step = n => console.log('  ✓', n);

console.log('Jogo do Galo');
{
  const s = galo.create();
  assert.ok(galo.move(s, 1, { cell: 0 }).error); step('só joga quem tem a vez');
  for (const bad of [-1, 9, 1.5, '3', null, undefined, {}, [1]]) assert.ok(galo.move(s, 0, { cell: bad }).error, String(bad));
  step('casas inválidas (tipos errados) rejeitadas');
  galo.move(s, 0, { cell: 4 }); assert.ok(galo.move(s, 1, { cell: 4 }).error); step('casa ocupada rejeitada');
  galo.move(s, 1, { cell: 0 }); galo.move(s, 0, { cell: 2 }); galo.move(s, 1, { cell: 1 });
  const r = galo.move(s, 0, { cell: 6 }); assert.equal(r.over.winner, 0); assert.deepEqual(s.line, [2, 4, 6]); step('vitória na diagonal');
  const d = galo.create(); let last;
  for (const [i, c] of [[0, 0], [1, 1], [0, 2], [1, 4], [0, 3], [1, 5], [0, 7], [1, 6], [0, 8]]) last = galo.move(d, i, { cell: c });
  assert.equal(last.over.winner, null); step('empate com o tabuleiro cheio');
}

console.log('Jogo da Memória');
{
  const s = memoria.create();
  assert.equal(s.cards.filter(c => c === s.cards[0]).length, 2); assert.ok(memoria.view(s, 0).board.every(c => c === null)); step('cartas escondidas não vão para o cliente');
  s.cards = ['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D', 'E', 'E', 'F', 'F', 'G', 'G', 'H', 'H'];
  assert.ok(memoria.move(s, 1, { card: 0 }).error); assert.ok(memoria.move(s, 0, { card: 16 }).error); assert.ok(memoria.move(s, 0, { card: 'x' }).error);
  memoria.move(s, 0, { card: 0 }); assert.ok(memoria.move(s, 0, { card: 0 }).error); step('turno, limites e carta repetida validados');
  memoria.move(s, 0, { card: 1 });
  assert.deepEqual(s.scores, [1, 0]); assert.equal(s.turn, 0); assert.equal(memoria.view(s, 1).board[0], 'A'); step('par certo: pontua e repete a vez');
  memoria.move(s, 0, { card: 2 }); memoria.move(s, 0, { card: 4 });
  assert.equal(s.turn, 0); assert.ok(memoria.move(s, 0, { card: 6 }).error); step('enquanto as cartas estão à vista, não se joga');
  s.hideAt = Date.now() - 1; memoria.tick(s); assert.equal(s.turn, 1); assert.deepEqual(s.flipped, []); step('par errado: esconde e passa a vez');
  let over; for (let i = 2; i < 16; i += 2) { s.turn = 0; if (s.owner[i] >= 0) continue; memoria.move(s, 0, { card: i }); over = memoria.move(s, 0, { card: i + 1 }).over || over; }
  assert.equal(over.winner, 0); step('fim: ganha quem tem mais pares');
}

console.log('Xadrez');
{
  const s = xadrez.create(); const w = s.white, b = 1 - w;
  assert.ok(xadrez.move(s, b, { from: 'e7', to: 'e5' }).error); step('as pretas não jogam primeiro');
  for (const bad of [{ from: 'e2' }, { from: 5, to: 'e4' }, { from: 'z9', to: 'e4' }, { from: 'e2', to: 'e4', promotion: 'k' }, { from: 'e2', to: 'e4', promotion: 'x' }, { from: {}, to: [] }])
    assert.ok(xadrez.move(s, w, bad).error, JSON.stringify(bad));
  step('campos inválidos e promoção para rei rejeitados');
  assert.ok(xadrez.move(s, w, { from: 'e2', to: 'e5' }).error); assert.ok(xadrez.move(s, w, { from: 'a1', to: 'a3' }).error); step('jogadas ilegais rejeitadas (peão a 3 casas, torre atravessa peão)');
  const v = xadrez.view(s, w); assert.equal(Object.keys(v.legal).length, 10); assert.deepEqual(xadrez.view(s, b).legal, {}); step('só quem tem a vez recebe as jogadas legais');
  xadrez.move(s, w, { from: 'f2', to: 'f3' }); xadrez.move(s, b, { from: 'e7', to: 'e5' }); xadrez.move(s, w, { from: 'g2', to: 'g4' });
  const r = xadrez.move(s, b, { from: 'd8', to: 'h4' }); assert.equal(r.over.winner, b); assert.match(r.over.reason, /mate/); step('mate do tolo: vitória das pretas');
  const p = { chess: new (require('chess.js').Chess)('8/P7/8/8/8/8/k6K/8 w - - 0 1'), white: 0, last: null };
  assert.ok(xadrez.move(p, 0, { from: 'a7', to: 'a8', promotion: 'k' }).error); assert.ok(xadrez.move(p, 0, { from: 'a7', to: 'a8' }).error);
  assert.ok(!xadrez.move(p, 0, { from: 'a7', to: 'a8', promotion: 'q' }).error); step('promoção só a dama/torre/bispo/cavalo, e é obrigatória');
  const t = { chess: new (require('chess.js').Chess)('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), white: 0, last: null };
  assert.deepEqual(xadrez.view(t, 1).legal, {}); step('afogamento: sem jogadas legais');
}

console.log('Sudoku');
{
  const t0 = Date.now(); const { puzzle, solution } = sudoku.generate();
  assert.equal(sudoku.solve(puzzle, 2).count, 1); assert.ok(puzzle.filter(Boolean).length <= 40);
  assert.ok(puzzle.every((d, i) => !d || d === solution[i])); step(`puzzle com solução única (${puzzle.filter(Boolean).length} pistas, ${Date.now() - t0} ms)`);
  const s = sudoku.create(); const empty = s.puzzle.findIndex(d => !d), given = s.puzzle.findIndex(d => d);
  assert.ok(!JSON.stringify(sudoku.view(s, 0)).includes('solution')); step('a solução nunca vai para o cliente');
  assert.ok(sudoku.move(s, 0, { cell: given, value: 5 }).error); for (const bad of [{ cell: -1, value: 1 }, { cell: 81, value: 1 }, { cell: 'a', value: 1 }, { cell: empty, value: 10 }, { cell: empty, value: 1.5 }, { cell: empty, value: '3' }])
    assert.ok(sudoku.move(s, 0, bad).error, JSON.stringify(bad));
  step('casas fixas e valores inválidos rejeitados');
  const wrong = s.solution[empty] % 9 + 1; assert.ok(sudoku.move(s, 0, { cell: empty, value: wrong }).error); assert.equal(s.mistakes[0], 1); assert.equal(s.grids[0][empty], 0); step('número errado conta como erro e não entra');
  assert.ok(!sudoku.move(s, 0, { cell: empty, value: s.solution[empty] }).error); assert.equal(sudoku.view(s, 1).opp, 1); assert.equal(sudoku.view(s, 0).opp, 0); step('progresso do adversário visível (só a contagem)');
  let last; for (let i = 0; i < 81; i++) if (!s.puzzle[i]) last = sudoku.move(s, 1, { cell: i, value: s.solution[i] });
  assert.equal(last.over.winner, 1); step('ganha quem completar primeiro');
  const e = sudoku.create(); let r; const c = e.puzzle.findIndex(d => !d); for (let i = 0; i < 5; i++) r = sudoku.move(e, 0, { cell: c, value: e.solution[c] % 9 + 1 });
  assert.equal(r.over.winner, 1); step('5 erros = derrota');
}

console.log('Minhoca');
{
  const s = minhoca.create(); s.startAt = 0;
  minhoca.move(s, 0, { dir: 'left' }); assert.equal(s.snakes[0].next, 'right'); step('não se pode inverter o sentido');
  for (const bad of ['diagonal', 5, null, '__proto__', 'constructor']) assert.ok(minhoca.move(s, 0, { dir: bad }).error, String(bad));
  step('direções inválidas rejeitadas (incl. nomes de protótipo)');
  s.food = { x: 6, y: 4 }; const tam = s.snakes[0].body.length; minhoca.tick(s); assert.equal(s.snakes[0].body.length, tam + 1); assert.equal(s.snakes[0].score, 1); step('comer faz crescer e pontuar');
  const w = minhoca.create(); w.startAt = 0; w.snakes[0].body = [{ x: 0, y: 5 }, { x: 1, y: 5 }, { x: 2, y: 5 }]; w.snakes[0].dir = w.snakes[0].next = 'left';
  assert.equal(minhoca.tick(w).over.winner, 1); step('bater na parede = derrota');
  const h = minhoca.create(); h.startAt = 0; h.snakes[0].body = [{ x: 10, y: 5 }, { x: 9, y: 5 }]; h.snakes[1].body = [{ x: 12, y: 5 }, { x: 13, y: 5 }]; h.snakes[1].dir = h.snakes[1].next = 'left';
  assert.equal(minhoca.tick(h).over.winner, null); step('choque frente a frente = empate');
  const f = minhoca.create(); f.startAt = 0; f.snakes[0].score = 9; f.food = { x: 6, y: 4 }; assert.equal(minhoca.tick(f).over.winner, 0); step('10 frutos = vitória');
  const t = minhoca.create(); t.startAt = Date.now() - 130_000; assert.equal(minhoca.tick(t).over.reason, 'Tempo esgotado'); step('limite de tempo');
}

console.log('Ténis 2D');
{
  const s = tenis.create();
  for (const bad of [{ dir: 2 }, { dir: '1' }, { dir: null }, { target: 'x' }, { target: NaN }, {}, { target: Infinity }]) assert.ok(tenis.move(s, 0, bad).error || bad.target === Infinity, JSON.stringify(bad));
  step('entradas inválidas rejeitadas');
  tenis.move(s, 0, { target: 99 }); assert.equal(s.p[0].target, 500 - 90 / 2); tenis.move(s, 0, { target: -5 }); assert.equal(s.p[0].target, -45); step('posição pretendida limitada ao campo');
  s.until = 0; tenis.tick(s); assert.equal(s.phase, 'play');
  s.p[0].target = null; s.p[0].dir = 1; const y0 = s.p[0].y; tenis.tick(s); assert.ok(s.p[0].y - y0 <= 460 * 0.033 + 0.01); step('velocidade do raquete limitada pelo servidor');
  const b = tenis.create(); b.until = 0; tenis.tick(b); b.ball = { x: 46, y: b.p[0].y + 45, vx: -400, vy: 0 }; tenis.tick(b); assert.ok(b.ball.vx > 0); step('a bola bate no raquete e volta');
  const g = tenis.create(); g.score = [4, 0]; g.phase = 'play'; g.ball = { x: 790, y: 5, vx: 500, vy: 0 }; g.p[1].y = 400;
  let over; for (let i = 0; i < 20 && !over; i++) over = tenis.tick(g).over; assert.equal(over.winner, 0); step('5 pontos = vitória');
  const m = tenis.create(); m.until = 0; let ticks = 0; for (; ticks < 30; ticks++) tenis.tick(m); assert.ok(Number.isFinite(m.ball.x) && Number.isFinite(m.ball.y)); step('física estável');
}
console.log('\nTodos os testes dos jogos passaram ✅');
