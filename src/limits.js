'use strict';
const all = new Set();

function limiter(limit, windowMs) {
  const hits = new Map();
  const l = {
    allow(key) {
      const now = Date.now();
      const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
      if (arr.length >= limit) { hits.set(key, arr); return false; }
      arr.push(now); hits.set(key, arr); return true;
    },
    sweep() { const now = Date.now(); for (const [k, a] of hits) if (!a.length || now - a[a.length - 1] > windowMs) hits.delete(k); },
  };
  all.add(l);
  return l;
}
setInterval(() => all.forEach(l => l.sweep()), 60_000).unref();

const socketIp = socket => {
  const xff = socket.handshake.headers['x-forwarded-for'];
  return (xff ? String(xff).split(',').pop().trim() : socket.handshake.address) || 'unknown';
};

module.exports = { limiter, socketIp };
