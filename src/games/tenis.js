'use strict';
const crypto = require('crypto');
const W = 800, H = 500, PW = 12, PH = 90, R = 8, PX = [24, W - 24 - PW], WIN = 5, TICK = 33;
const PADDLE_SPEED = 460, BASE_SPEED = 360, MAX_SPEED = 780;

function serve(s, towards) {
  const ang = (crypto.randomInt(61) - 30) * Math.PI / 180;
  s.ball = { x: W / 2, y: H / 2, vx: Math.cos(ang) * BASE_SPEED * (towards === 0 ? -1 : 1), vy: Math.sin(ang) * BASE_SPEED };
  s.phase = 'play';
}
const startCountdown = (s, towards) => { s.phase = 'countdown'; s.until = Date.now() + 1500; s.next = towards; s.ball = { x: W / 2, y: H / 2, vx: 0, vy: 0 }; };

module.exports = {
  id: 'tenis', title: 'Ténis 2D', icon: '🎾', desc: 'Primeiro a 5 pontos (W/S, setas ou arrastar)', realtime: true, tickMs: TICK,
  create() {
    const s = { p: [{ y: (H - PH) / 2, dir: 0, target: null }, { y: (H - PH) / 2, dir: 0, target: null }], score: [0, 0], ball: null };
    startCountdown(s, crypto.randomInt(2));
    return s;
  },
  view: s => ({ w: W, h: H, pw: PW, ph: PH, px: PX, r: R, win: WIN, ball: { x: Math.round(s.ball.x), y: Math.round(s.ball.y) },
    paddles: s.p.map(p => Math.round(p.y)), score: s.score, countdown: s.phase === 'countdown' ? Math.max(1, Math.ceil((s.until - Date.now()) / 500)) : 0 }),
  move(s, idx, { dir, target }) {
    const p = s.p[idx];
    if (dir !== undefined) {
      if (dir !== -1 && dir !== 0 && dir !== 1) return { error: 'Direção inválida.' };
      p.dir = dir; p.target = null;
    } else if (typeof target === 'number' && Number.isFinite(target)) {
      p.target = Math.min(1, Math.max(0, target)) * H - PH / 2; p.dir = 0;
    } else return { error: 'Pedido inválido.' };
    return { changed: false };
  },
  tick(s) {
    const dt = TICK / 1000;
    for (const p of s.p) {
      if (p.target !== null) p.y += Math.max(-PADDLE_SPEED * dt, Math.min(PADDLE_SPEED * dt, p.target - p.y));
      else p.y += p.dir * PADDLE_SPEED * dt;
      p.y = Math.min(H - PH, Math.max(0, p.y));
    }
    if (s.phase === 'countdown') { if (Date.now() >= s.until) serve(s, s.next); return { changed: true }; }
    const b = s.ball;
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.y < R) { b.y = R; b.vy = Math.abs(b.vy); }
    if (b.y > H - R) { b.y = H - R; b.vy = -Math.abs(b.vy); }
    for (const i of [0, 1]) {
      const p = s.p[i], x0 = PX[i], hitting = i === 0 ? b.vx < 0 && b.x - R <= x0 + PW && b.x + R >= x0 : b.vx > 0 && b.x + R >= x0 && b.x - R <= x0 + PW;
      if (hitting && b.y >= p.y - R && b.y <= p.y + PH + R) {
        const off = Math.max(-1, Math.min(1, (b.y - (p.y + PH / 2)) / (PH / 2))), ang = off * 55 * Math.PI / 180;
        const sp = Math.min(MAX_SPEED, Math.hypot(b.vx, b.vy) * 1.07);
        b.vx = Math.cos(ang) * sp * (i === 0 ? 1 : -1); b.vy = Math.sin(ang) * sp;
        b.x = i === 0 ? x0 + PW + R : x0 - R;
      }
    }
    if (b.x < -R || b.x > W + R) {
      const scorer = b.x < 0 ? 1 : 0;
      s.score[scorer]++;
      if (s.score[scorer] >= WIN) return { over: { winner: scorer, reason: `${s.score[0]} – ${s.score[1]}` } };
      startCountdown(s, 1 - scorer);
    }
    return { changed: true };
  },
};
