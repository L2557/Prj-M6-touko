'use strict';
const crypto = require('crypto');
const { Chess } = require('chess.js');

const SQUARE = /^[a-h][1-8]$/;
const REASONS = { checkmate: 'Xeque-mate', stalemate: 'Afogamento (empate)', threefold: 'Repetição tripla (empate)', material: 'Material insuficiente (empate)', draw: 'Empate' };

function finish(chess, idxOfColor) {
  if (chess.isCheckmate()) return { winner: idxOfColor[chess.turn() === 'w' ? 'b' : 'w'], reason: REASONS.checkmate };
  if (!chess.isGameOver()) return null;
  const reason = chess.isStalemate() ? REASONS.stalemate : chess.isThreefoldRepetition() ? REASONS.threefold : chess.isInsufficientMaterial() ? REASONS.material : REASONS.draw;
  return { winner: null, reason };
}

module.exports = {
  id: 'xadrez', title: 'Xadrez', icon: '♟️', desc: 'Todas as regras, contra alguém do canal',
  create: () => ({ chess: new Chess(), white: crypto.randomInt(2), last: null }),
  view(s, idx) {
    const chess = s.chess, mine = (chess.turn() === 'w') === (s.white === idx);
    const legal = {}, promo = {};
    if (mine && !chess.isGameOver()) for (const m of chess.moves({ verbose: true })) { (legal[m.from] ||= []).push(m.to); if (m.promotion) promo[m.from + m.to] = true; }
    return { fen: chess.fen(), turn: chess.turn(), white: s.white, last: s.last, check: chess.inCheck(), legal, promo,
      history: chess.history().slice(-16) };
  },
  move(s, idx, { from, to, promotion }) {
    const chess = s.chess, color = s.white === idx ? 'w' : 'b';
    if (chess.turn() !== color) return { error: 'Não é a tua vez.' };
    if (typeof from !== 'string' || typeof to !== 'string' || !SQUARE.test(from) || !SQUARE.test(to)) return { error: 'Jogada inválida.' };
    if (promotion !== undefined && !['q', 'r', 'b', 'n'].includes(promotion)) return { error: 'Promoção inválida.' };
    try { chess.move({ from, to, promotion }); } catch { return { error: 'Jogada ilegal.' }; }
    s.last = { from, to };
    const over = finish(chess, { w: s.white, b: 1 - s.white });
    return over ? { over } : {};
  },
};
