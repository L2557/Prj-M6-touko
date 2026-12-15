'use strict';
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

module.exports = {
  id: 'galo', title: 'Jogo do Galo', icon: '❌', desc: '3 em linha contra alguém do canal',
  create: () => ({ board: Array(9).fill(null), turn: 0, line: null }),
  view: s => ({ board: s.board, turn: s.turn, line: s.line }),
  move(s, idx, { cell }) {
    if (s.turn !== idx) return { error: 'Não é a tua vez.' };
    if (!Number.isInteger(cell) || cell < 0 || cell > 8) return { error: 'Casa inválida.' };
    if (s.board[cell] !== null) return { error: 'Essa casa já está ocupada.' };
    s.board[cell] = idx;
    const line = LINES.find(l => l.every(i => s.board[i] === idx));
    if (line) { s.line = line; return { over: { winner: idx, reason: '3 em linha' } }; }
    if (s.board.every(c => c !== null)) return { over: { winner: null, reason: 'Tabuleiro cheio' } };
    s.turn = 1 - idx;
    return {};
  },
};
