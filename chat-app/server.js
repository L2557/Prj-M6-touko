'use strict';
const path = require('path');
const http = require('http');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');
const db = require('./src/db');
const attachSockets = require('./src/sockets');
const routes = require('./src/routes');

const crashes = [];
function survive(kind, err) {
  console.error(`[${kind}]`, err);
  const now = Date.now();
  crashes.push(now);
  while (crashes.length && now - crashes[0] > 60_000) crashes.shift();
  if (crashes.length > 20) { console.error('Demasiados erros seguidos; a reiniciar.'); process.exit(1); }
}
process.on('uncaughtException', e => survive('uncaughtException', e));
process.on('unhandledRejection', e => survive('unhandledRejection', e));

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, {
  serveClient: true,
  maxHttpBufferSize: 100_000,
  pingTimeout: 20_000,
  allowRequest: (req, cb) => {
    const origin = req.headers.origin;
    if (!origin) return cb(null, true);
    try { cb(null, new URL(origin).host === req.headers.host); } catch { cb(null, false); }
  },
});
const presence = attachSockets(io);

app.use(helmet({
  contentSecurityPolicy: { useDefaults: true, directives: {
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'media-src': ["'self'", 'blob:'],
    'connect-src': ["'self'", req => `wss://${req.headers.host}`, req => `ws://${req.headers.host}`],
    'upgrade-insecure-requests': null,
  } },
  referrerPolicy: { policy: 'no-referrer' },
}));
app.use((_req, res, next) => { res.set('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=()'); next(); });
app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) return res.status(403).json({ error: 'Origem não permitida' }); } catch { return res.status(403).json({ error: 'Origem não permitida' }); } }
  next();
});

app.get('/health', async (_req, res) => {
  try { await db.ping(); res.type('text').send('ok'); } catch { res.status(503).type('text').send('db down'); }
});
app.use('/api', routes(io, presence));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Não encontrado' }));
if (require.main === module) setInterval(() => db.sweepFiles().catch(() => {}), 10 * 60_000).unref();
app.use('/vendor/bootstrap', express.static(path.join(path.dirname(require.resolve('bootstrap/package.json')), 'dist')));
app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'ignore', index: 'index.html' }));

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Pedido demasiado grande' });
  if (err.code === '23505') return res.status(409).json({ error: 'Esse registo já existe.' });
  console.error('[erro]', err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});
server.on('clientError', (_e, socket) => socket.destroy());

async function start(port = process.env.PORT || 3000) {
  await db.init();
  await new Promise(ok => server.listen(port, ok));
  console.log(`TOUKO a correr em http://localhost:${server.address().port}`);
  return server;
}
if (require.main === module) {
  start().catch(e => { console.error(e); process.exit(1); });
  const shutdown = () => { io.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGTERM', shutdown);
}

module.exports = { start, server, io };
