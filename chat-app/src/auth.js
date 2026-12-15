'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { parseCookie } = require('cookie');
const db = require('./db');

const COOKIE = 'touko_sid';
const PROD = process.env.NODE_ENV === 'production';
const SECRET = process.env.JWT_SECRET || (() => {
  if (PROD) throw new Error('JWT_SECRET é obrigatório em produção (usa uma frase aleatória com 32+ caracteres).');
  console.warn('[auth] JWT_SECRET não definido -> segredo aleatório (as sessões perdem-se ao reiniciar).');
  return crypto.randomBytes(32).toString('hex');
})();
if (PROD && SECRET.length < 32) throw new Error('JWT_SECRET demasiado curto (mínimo 32 caracteres).');
const DUMMY_HASH = bcrypt.hashSync('MELHOR GRUPO', 10);
const COLORS = ['#D9A762', '#C98B6B', '#B5646B', '#9DB38E', '#8FA3B0', '#C9B28A', '#B08968', '#A98EA0'];

const hashPassword = pw => bcrypt.hash(pw, 10);
const checkPassword = (pw, user) => bcrypt.compare(pw, user ? user.pass_hash : DUMMY_HASH).then(ok => ok && !!user);
const randomColor = () => COLORS[crypto.randomInt(COLORS.length)];

function setSession(req, res, user) {
  const token = jwt.sign({ uid: user.id, tv: user.token_version || 0 }, SECRET, { algorithm: 'HS256', expiresIn: '7d' });
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 7 * 24 * 3600 * 1000 });
}
const clearSession = res => res.clearCookie(COOKIE);
const parseToken = t => {
  if (typeof t !== 'string' || t.length > 1000) return null;
  try { const p = jwt.verify(t, SECRET, { algorithms: ['HS256'] }); return Number.isSafeInteger(p.uid) ? { uid: p.uid, tv: p.tv | 0 } : null; } catch { return null; }
};

async function requireAuth(req, res, next) {
  const p = parseToken(req.cookies?.[COOKIE]);
  const user = p && await db.getUser(p.uid);
  if (!user || user.token_version !== p.tv) return res.status(401).json({ error: 'Sessão inválida. Faz login outra vez.' });
  req.uid = user.id; req.user = user;
  next();
}
const payloadFromSocket = socket => parseToken(parseCookie(socket.handshake.headers.cookie || '')[COOKIE]);

module.exports = { hashPassword, checkPassword, randomColor, setSession, clearSession, requireAuth, payloadFromSocket };
