'use strict';
const crypto = require('crypto');
const FACES = ['🦋', '🐚', '🌹', '🕯️', '📜', '🗝️', '🪶', '🎻'];
const SHOW_MS = 1100;

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

module.exports = {
  id: 'memoria', title: 'Jogo da Memória', icon: '🃏', desc: 'Encontra mais pares do que o adversário', tickMs: 150,
  create: () => ({ cards: shuffle([...FACES, ...FACES]), owner: Array(16).fill(-1), flipped: [], turn: 0, scores: [0, 0], hideAt: null }),
  view: s => ({
    board: s.cards.map((c, i) => (s.owner[i] >= 0 || s.flipped.includes(i) ? c : null)),
    owner: s.owner, turn: s.turn, scores: s.scores, busy: s.hideAt !== null,
  }),
  move(s, idx, { card }) {
    if (s.turn !== idx) return { error: 'Não é a tua vez.' };
    if (s.hideAt !== null) return { error: 'Espera um momento…' };
    if (!Number.isInteger(card) || card < 0 || card > 15) return { error: 'Carta inválida.' };
    if (s.owner[card] >= 0 || s.flipped.includes(card)) return { error: 'Essa carta já está virada.' };
    s.flipped.push(card);
    if (s.flipped.length < 2) return {};
    const [a, b] = s.flipped;
    if (s.cards[a] === s.cards[b]) {
      s.owner[a] = s.owner[b] = idx; s.scores[idx]++; s.flipped = [];
      if (s.owner.every(o => o >= 0)) {
        const [x, y] = s.scores;
        return { over: { winner: x === y ? null : x > y ? 0 : 1, reason: `${x} – ${y} pares` } };
      }
      return {};
    }
    s.hideAt = Date.now() + SHOW_MS;
    return {};
  },
  tick(s) {
    if (s.hideAt !== null && Date.now() >= s.hideAt) { s.flipped = []; s.hideAt = null; s.turn = 1 - s.turn; return { changed: true }; }
    return { changed: false };
  },
};
