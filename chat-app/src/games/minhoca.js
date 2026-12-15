'use strict';
const crypto = require('crypto');
const W = 24, H = 16, WIN_SCORE = 10, MAX_MS = 120_000, COUNTDOWN_MS = 3000;
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const key = (x, y) => y * W + x;

function spawnFood(s) {
  const taken = new Set(s.snakes.flatMap(sn => sn.body.map(p => key(p.x, p.y))));
  for (let tries = 0; tries < 200; tries++) {
    const x = crypto.randomInt(W), y = crypto.randomInt(H);
    if (!taken.has(key(x, y))) return { x, y };
  }
  return null;
}

module.exports = {
  id: 'minhoca', title: 'Minhoca', icon: '🐍', desc: 'Come 10 frutos antes do adversário (setas ou WASD)', realtime: true, tickMs: 140,
  create() {
    const s = { snakes: [
      { body: [{ x: 5, y: 4 }, { x: 4, y: 4 }, { x: 3, y: 4 }], dir: 'right', next: 'right', score: 0 },
      { body: [{ x: 18, y: 11 }, { x: 19, y: 11 }, { x: 20, y: 11 }], dir: 'left', next: 'left', score: 0 },
    ], food: null, startAt: Date.now() + COUNTDOWN_MS };
    s.food = spawnFood(s);
    return s;
  },
  view: s => ({ w: W, h: H, snakes: s.snakes.map(sn => ({ body: sn.body, score: sn.score })), food: s.food, win: WIN_SCORE,
    countdown: Math.max(0, Math.ceil((s.startAt - Date.now()) / 1000)), left: Math.max(0, Math.ceil((MAX_MS - Math.max(0, Date.now() - s.startAt)) / 1000)) }),
  move(s, idx, { dir }) {
    if (typeof dir !== 'string' || !Object.hasOwn(DIRS, dir)) return { error: 'Direção inválida.' };
    const sn = s.snakes[idx], [dx, dy] = DIRS[dir], [cx, cy] = DIRS[sn.dir];
    if (dx === -cx && dy === -cy) return {};
    sn.next = dir;
    return {};
  },
  tick(s) {
    if (Date.now() < s.startAt) return { changed: true };
    const heads = s.snakes.map(sn => { const [dx, dy] = DIRS[sn.next]; sn.dir = sn.next; return { x: sn.body[0].x + dx, y: sn.body[0].y + dy }; });
    const eats = heads.map(h => s.food && h.x === s.food.x && h.y === s.food.y);
    const bodies = s.snakes.map((sn, i) => [heads[i], ...(eats[i] ? sn.body : sn.body.slice(0, -1))]);
    const dead = heads.map((h, i) => {
      if (h.x < 0 || h.y < 0 || h.x >= W || h.y >= H) return true;
      if (bodies[i].slice(1).some(p => p.x === h.x && p.y === h.y)) return true;
      return bodies[1 - i].some(p => p.x === h.x && p.y === h.y);
    });
    if (dead[0] || dead[1]) {
      if (dead[0] && dead[1]) return { over: { winner: null, reason: 'Colisão dupla' } };
      return { over: { winner: dead[0] ? 1 : 0, reason: 'O adversário bateu' } };
    }
    s.snakes.forEach((sn, i) => { sn.body = bodies[i]; if (eats[i]) sn.score++; });
    if (eats[0] || eats[1]) s.food = spawnFood(s);
    const [a, b] = [s.snakes[0].score, s.snakes[1].score];
    if (a >= WIN_SCORE || b >= WIN_SCORE) return { over: { winner: a === b ? null : a > b ? 0 : 1, reason: `${WIN_SCORE} frutos` } };
    if (Date.now() - s.startAt > MAX_MS) return { over: { winner: a === b ? null : a > b ? 0 : 1, reason: 'Tempo esgotado' } };
    return { changed: true };
  },
};
