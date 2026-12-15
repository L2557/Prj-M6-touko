'use strict';
const crypto = require('crypto');
const MAX_MISTAKES = 5, CLUES_TARGET = 36;

const BIT = d => 1 << d;
const rowOf = i => (i / 9) | 0, colOf = i => i % 9, boxOf = i => ((rowOf(i) / 3) | 0) * 3 + ((colOf(i) / 3) | 0);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function solve(grid, limit = 2, random = false) {
  const g = Int8Array.from(grid), rows = Array(9).fill(0), cols = Array(9).fill(0), boxes = Array(9).fill(0);
  g.forEach((d, i) => { if (d) { rows[rowOf(i)] |= BIT(d); cols[colOf(i)] |= BIT(d); boxes[boxOf(i)] |= BIT(d); } });
  let count = 0, first = null;
  (function go() {
    let best = -1, bestMask = 0, bestN = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const mask = ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]) & 0x3fe;
      let n = 0; for (let m = mask; m; m &= m - 1) n++;
      if (n < bestN) { best = i; bestMask = mask; bestN = n; if (n <= 1) break; }
    }
    if (best === -1) { count++; first ||= Int8Array.from(g); return; }
    if (bestN === 0) return;
    const ds = []; for (let d = 1; d <= 9; d++) if (bestMask & BIT(d)) ds.push(d);
    if (random) shuffle(ds);
    for (const d of ds) {
      g[best] = d; rows[rowOf(best)] |= BIT(d); cols[colOf(best)] |= BIT(d); boxes[boxOf(best)] |= BIT(d);
      go();
      g[best] = 0; rows[rowOf(best)] &= ~BIT(d); cols[colOf(best)] &= ~BIT(d); boxes[boxOf(best)] &= ~BIT(d);
      if (count >= limit || (random && first)) return;
    }
  })();
  return { count, first };
}

function generate() {
  const solution = solve(new Int8Array(81), 1, true).first;
  const puzzle = Int8Array.from(solution);
  let clues = 81;
  for (const i of shuffle([...Array(81).keys()])) {
    if (clues <= CLUES_TARGET) break;
    const keep = puzzle[i]; puzzle[i] = 0;
    if (solve(puzzle, 2).count !== 1) puzzle[i] = keep; else clues--;
  }
  return { solution: [...solution], puzzle: [...puzzle] };
}

module.exports = {
  id: 'sudoku', title: 'Sudoku', icon: '🔢', desc: 'Corrida: quem completar primeiro ganha',
  generate, solve,
  create() {
    const { solution, puzzle } = generate();
    return { solution, puzzle, grids: [[...puzzle], [...puzzle]], mistakes: [0, 0] };
  },
  view: (s, idx) => ({ puzzle: s.puzzle, grid: s.grids[idx], mine: s.mistakes[idx], max: MAX_MISTAKES,
    opp: s.grids[1 - idx].filter((d, i) => d && !s.puzzle[i]).length, total: s.puzzle.filter(d => !d).length,
    mineDone: s.grids[idx].filter((d, i) => d && !s.puzzle[i]).length }),
  move(s, idx, { cell, value }) {
    if (!Number.isInteger(cell) || cell < 0 || cell > 80) return { error: 'Casa inválida.' };
    if (!Number.isInteger(value) || value < 0 || value > 9) return { error: 'Número inválido.' };
    if (s.puzzle[cell]) return { error: 'Essa casa é fixa.' };
    const g = s.grids[idx];
    if (value === 0) { g[cell] = 0; return {}; }
    if (value !== s.solution[cell]) {
      s.mistakes[idx]++;
      if (s.mistakes[idx] >= MAX_MISTAKES) return { error: 'Esse número não está certo.', changed: true, over: { winner: 1 - idx, reason: `${MAX_MISTAKES} erros` } };
      return { error: 'Esse número não está certo.', changed: true };
    }
    g[cell] = value;
    if (g.every((d, i) => d === s.solution[i])) return { over: { winner: idx, reason: 'Completou o sudoku' } };
    return {};
  },
};
