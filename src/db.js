'use strict';
const crypto = require('crypto');
let pool;
const REAL = !!process.env.DATABASE_URL;
if (REAL) {
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 8,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
    ssl: process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false },
  });
  pool.on('error', e => console.error('[db] erro numa ligação inativa:', e.message));
} else {
  console.warn('[db] DATABASE_URL não definido -> base de dados EM MEMÓRIA (os dados perdem-se ao reiniciar).');
  const { newDb } = require('pg-mem');
  const { Pool } = newDb().adapters.createPg();
  pool = new Pool();
}

const q = async (text, params = []) => (await pool.query(text, params)).rows;
const one = async (text, params = []) => (await q(text, params))[0] || null;
const inList = (arr, start = 1) => arr.map((_, i) => `$${i + start}`).join(',');
const sha = t => crypto.createHash('sha256').update(t).digest('hex');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, username TEXT UNIQUE NOT NULL,
     pass_hash TEXT NOT NULL, color TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', avatar_id INTEGER,
     email_verified BOOLEAN NOT NULL DEFAULT false, token_version INTEGER NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS servers (
     id SERIAL PRIMARY KEY, name TEXT NOT NULL, invite_code TEXT UNIQUE NOT NULL,
     owner_id INTEGER NOT NULL REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS members (
     server_id INTEGER NOT NULL REFERENCES servers(id), user_id INTEGER NOT NULL REFERENCES users(id),
     role TEXT NOT NULL DEFAULT 'member', PRIMARY KEY (server_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS channels (
     id SERIAL PRIMARY KEY, server_id INTEGER REFERENCES servers(id), name TEXT NOT NULL,
     kind TEXT NOT NULL DEFAULT 'text', dm_key TEXT UNIQUE)`,
  `CREATE TABLE IF NOT EXISTS dm_members (
     channel_id INTEGER NOT NULL REFERENCES channels(id), user_id INTEGER NOT NULL REFERENCES users(id),
     PRIMARY KEY (channel_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS messages (
     id SERIAL PRIMARY KEY, channel_id INTEGER NOT NULL REFERENCES channels(id),
     user_id INTEGER NOT NULL REFERENCES users(id), content TEXT NOT NULL, attachment_id INTEGER,
     created_at TIMESTAMPTZ DEFAULT now(), edited_at TIMESTAMPTZ)`,
  `CREATE TABLE IF NOT EXISTS reactions (
     message_id INTEGER NOT NULL REFERENCES messages(id), user_id INTEGER NOT NULL REFERENCES users(id),
     emoji TEXT NOT NULL, PRIMARY KEY (message_id, user_id, emoji))`,
  `CREATE TABLE IF NOT EXISTS bans (
     server_id INTEGER NOT NULL REFERENCES servers(id), user_id INTEGER NOT NULL REFERENCES users(id),
     banned_by INTEGER NOT NULL, created_at TIMESTAMPTZ DEFAULT now(), PRIMARY KEY (server_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS files (
     id SERIAL PRIMARY KEY, owner_id INTEGER NOT NULL, channel_id INTEGER, kind TEXT NOT NULL,
     name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL,
     used BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS email_tokens (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL,
     expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages (channel_id, id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_channels_server_name ON channels (server_id, name)`,
];
const TABLES = ['users', 'servers', 'members', 'channels', 'dm_members', 'messages', 'reactions', 'bans', 'files', 'email_tokens'];
const MIGRATE = [
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_id INTEGER',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_id INTEGER',
  'ALTER TABLE channels ADD COLUMN IF NOT EXISTS dm_key TEXT UNIQUE',
];
const HARDEN = [
  ...TABLES.map(t => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`),
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_users_username_lower ON users (lower(username))`,
  `DO $$ BEGIN
     IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
       REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
       REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
     END IF;
   END $$`,
];
const init = async () => {
  for (const s of SCHEMA) await pool.query(s);
  if (REAL) { for (const s of MIGRATE) await pool.query(s); for (const s of HARDEN) await pool.query(s); }
};
const ping = () => pool.query('SELECT 1');

const USER = 'id, email, username, color, bio, avatar_id, email_verified, token_version';
const getUser = id => one(`SELECT ${USER} FROM users WHERE id = $1`, [id]);
const getUserByEmail = email => one('SELECT * FROM users WHERE email = $1', [email]);
const getUserByUsername = name => one(`SELECT ${USER} FROM users WHERE lower(username) = lower($1)`, [name]);
const createUser = ({ email, username, hash, color }) =>
  one(`INSERT INTO users (email, username, pass_hash, color) VALUES ($1,$2,$3,$4) RETURNING ${USER}`, [email, username, hash, color]);
const updateProfile = (id, { username, bio }) =>
  one(`UPDATE users SET username = $1, bio = $2 WHERE id = $3 RETURNING ${USER}`, [username, bio, id]);
const setPassword = async (id, hash) =>
  (await one('UPDATE users SET pass_hash = $1, token_version = token_version + 1 WHERE id = $2 RETURNING token_version', [hash, id])).token_version;
const getPassHash = async id => (await one('SELECT pass_hash FROM users WHERE id = $1', [id]))?.pass_hash;
const markVerified = id => q('UPDATE users SET email_verified = true WHERE id = $1', [id]);
const publicUser = u => ({ id: u.id, email: u.email, username: u.username, color: u.color, bio: u.bio, avatar_id: u.avatar_id, email_verified: u.email_verified });

async function createEmailToken(userId, kind, ttlMs) {
  const raw = crypto.randomBytes(32).toString('hex');
  await q('DELETE FROM email_tokens WHERE user_id = $1 AND kind = $2 AND used_at IS NULL', [userId, kind]);
  await q('INSERT INTO email_tokens (user_id, kind, token_hash, expires_at) VALUES ($1,$2,$3,$4)', [userId, kind, sha(raw), new Date(Date.now() + ttlMs)]);
  return raw;
}
async function consumeEmailToken(raw, kind) {
  if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) return null;
  const r = await q('UPDATE email_tokens SET used_at = now() WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now() RETURNING user_id', [sha(raw), kind]);
  return r[0]?.user_id ?? null;
}

const insertFile = async f => (await one(
  'INSERT INTO files (owner_id, channel_id, kind, name, mime, size, data) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
  [f.ownerId, f.channelId ?? null, f.kind, f.name, f.mime, f.size, f.b64])).id;
const getFile = id => one('SELECT id, owner_id, channel_id, kind, name, mime, size, data, used FROM files WHERE id = $1', [id]);
const deleteFile = id => id ? q('DELETE FROM files WHERE id = $1', [id]) : null;
const fileBytes = async uid => Number((await one('SELECT COALESCE(SUM(size), 0) AS n FROM files WHERE owner_id = $1', [uid])).n);
const claimFile = async (id, ownerId, channelId) =>
  one("UPDATE files SET used = true WHERE id = $1 AND owner_id = $2 AND channel_id = $3 AND kind = 'attachment' AND used = false RETURNING id, name, mime, size", [id, ownerId, channelId]);
const sweepFiles = () => q("DELETE FROM files WHERE kind = 'attachment' AND used = false AND created_at < $1", [new Date(Date.now() - 3600_000)]);
async function setAvatar(uid, fileId) {
  const old = (await one('SELECT avatar_id FROM users WHERE id = $1', [uid]))?.avatar_id;
  await q('UPDATE users SET avatar_id = $1 WHERE id = $2', [fileId, uid]);
  await deleteFile(old);
}

const memberRole = async (serverId, userId) =>
  (await one('SELECT role FROM members WHERE server_id = $1 AND user_id = $2', [serverId, userId]))?.role || null;
const serverChannels = serverId => q('SELECT id, server_id, name, kind FROM channels WHERE server_id = $1 ORDER BY id', [serverId]);
const getServerByCode = code => one('SELECT id, name, invite_code, owner_id FROM servers WHERE invite_code = $1', [code]);
const getServer = id => one('SELECT id, name, invite_code, owner_id FROM servers WHERE id = $1', [id]);
const addMember = async (serverId, userId) =>
  (await q("INSERT INTO members (server_id, user_id, role) VALUES ($1,$2,'member') ON CONFLICT DO NOTHING RETURNING user_id", [serverId, userId])).length > 0;
const removeMember = (serverId, userId) => q('DELETE FROM members WHERE server_id = $1 AND user_id = $2', [serverId, userId]);
const setRole = (serverId, userId, role) => q('UPDATE members SET role = $1 WHERE server_id = $2 AND user_id = $3', [role, serverId, userId]);
const countOf = async (sql, params) => Number((await one(sql, params)).n);
const countOwned = uid => countOf("SELECT count(*) AS n FROM members WHERE user_id = $1 AND role = 'owner'", [uid]);
const countMemberships = uid => countOf('SELECT count(*) AS n FROM members WHERE user_id = $1', [uid]);
const countChannels = sid => countOf('SELECT count(*) AS n FROM channels WHERE server_id = $1', [sid]);
const countDms = uid => countOf('SELECT count(*) AS n FROM dm_members WHERE user_id = $1', [uid]);
const serverMembers = serverId =>
  q('SELECT u.id, u.username, u.color, u.avatar_id, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.server_id = $1 ORDER BY u.username', [serverId]);
const channelExists = async (serverId, name) => !!(await one('SELECT id FROM channels WHERE server_id = $1 AND name = $2', [serverId, name]));
const createChannel = (serverId, name, kind = 'text') =>
  one('INSERT INTO channels (server_id, name, kind) VALUES ($1,$2,$3) RETURNING id, server_id, name, kind', [serverId, name, kind]);

const addBan = (serverId, userId, by) => q('INSERT INTO bans (server_id, user_id, banned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [serverId, userId, by]);
const removeBan = (serverId, userId) => q('DELETE FROM bans WHERE server_id = $1 AND user_id = $2', [serverId, userId]);
const isBanned = async (serverId, userId) => !!(await one('SELECT 1 AS x FROM bans WHERE server_id = $1 AND user_id = $2', [serverId, userId]));
const listBans = serverId => q('SELECT u.id, u.username, u.color, u.avatar_id FROM bans b JOIN users u ON u.id = b.user_id WHERE b.server_id = $1 ORDER BY u.username', [serverId]);

async function createServer(ownerId, name, inviteCode) {
  const server = await one('INSERT INTO servers (name, invite_code, owner_id) VALUES ($1,$2,$3) RETURNING id, name, invite_code, owner_id', [name, inviteCode, ownerId]);
  await q("INSERT INTO members (server_id, user_id, role) VALUES ($1,$2,'owner')", [server.id, ownerId]);
  const channel = await createChannel(server.id, 'geral');
  const voice = await createChannel(server.id, 'voz', 'voice');
  return { server, channel, voice };
}
async function deleteServer(serverId) {
  const chans = `(SELECT id FROM channels WHERE server_id = $1)`;
  await q(`DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE channel_id IN ${chans})`, [serverId]);
  await q(`DELETE FROM messages WHERE channel_id IN ${chans}`, [serverId]);
  await q(`DELETE FROM files WHERE channel_id IN ${chans}`, [serverId]);
  await q('DELETE FROM channels WHERE server_id = $1', [serverId]);
  await q('DELETE FROM bans WHERE server_id = $1', [serverId]);
  await q('DELETE FROM members WHERE server_id = $1', [serverId]);
  await q('DELETE FROM servers WHERE id = $1', [serverId]);
}

async function listState(uid) {
  const servers = await q(
    'SELECT s.id, s.name, s.invite_code, s.owner_id, m.role FROM servers s JOIN members m ON m.server_id = s.id WHERE m.user_id = $1 ORDER BY s.id', [uid]);
  const ids = servers.map(s => s.id);
  const channels = ids.length ? await q(`SELECT id, server_id, name, kind FROM channels WHERE server_id IN (${inList(ids)}) ORDER BY id`, ids) : [];
  const dms = await q(
    `SELECT c.id, u.id AS user_id, u.username, u.color, u.avatar_id FROM channels c
       JOIN dm_members me ON me.channel_id = c.id
       JOIN dm_members o ON o.channel_id = c.id
       JOIN users u ON u.id = o.user_id
      WHERE c.kind = 'dm' AND me.user_id = $1 AND o.user_id <> $1 ORDER BY c.id`, [uid]);
  return { servers, channels, dms };
}

async function roomsFor(uid) {
  const serverIds = (await q('SELECT server_id FROM members WHERE user_id = $1', [uid])).map(r => r.server_id);
  const chans = serverIds.length ? (await q(`SELECT id FROM channels WHERE kind = 'text' AND server_id IN (${inList(serverIds)})`, serverIds)).map(r => r.id) : [];
  const dmIds = (await q('SELECT channel_id FROM dm_members WHERE user_id = $1', [uid])).map(r => r.channel_id);
  return { serverIds, dmIds, channelIds: [...chans, ...dmIds] };
}
const textChannelIds = async serverId => (await q("SELECT id FROM channels WHERE server_id = $1 AND kind = 'text'", [serverId])).map(r => r.id);

async function channelAccess(uid, channelId) {
  const ch = await one('SELECT id, server_id, name, kind FROM channels WHERE id = $1', [channelId]);
  if (!ch) return null;
  if (ch.server_id) {
    const role = await memberRole(ch.server_id, uid);
    return role ? { ...ch, role } : null;
  }
  const m = await one('SELECT user_id FROM dm_members WHERE channel_id = $1 AND user_id = $2', [channelId, uid]);
  return m ? { ...ch, role: 'member' } : null;
}
async function mentionedIds(channel, names) {
  const lower = [...new Set(names.map(n => n.toLowerCase()))].slice(0, 10);
  if (!lower.length) return [];
  const rows = channel.server_id
    ? await q(`SELECT u.id FROM members m JOIN users u ON u.id = m.user_id WHERE m.server_id = $1 AND lower(u.username) IN (${inList(lower, 2)})`, [channel.server_id, ...lower])
    : await q(`SELECT u.id FROM dm_members d JOIN users u ON u.id = d.user_id WHERE d.channel_id = $1 AND lower(u.username) IN (${inList(lower, 2)})`, [channel.id, ...lower]);
  return rows.map(r => r.id);
}

async function getOrCreateDm(a, b) {
  const key = a < b ? `${a}:${b}` : `${b}:${a}`;
  const ins = await q("INSERT INTO channels (server_id, name, kind, dm_key) VALUES (NULL, 'dm', 'dm', $1) ON CONFLICT (dm_key) DO NOTHING RETURNING id", [key]);
  if (!ins.length) return { id: (await one('SELECT id FROM channels WHERE dm_key = $1', [key])).id, created: false };
  for (const u of [a, b]) await q('INSERT INTO dm_members (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [ins[0].id, u]);
  return { id: ins[0].id, created: true };
}

const MSG = `SELECT m.id, m.channel_id, m.content, m.created_at, m.edited_at, m.user_id, u.username, u.color, u.avatar_id,
                    f.id AS att_id, f.name AS att_name, f.mime AS att_mime, f.size AS att_size
               FROM messages m JOIN users u ON u.id = m.user_id LEFT JOIN files f ON f.id = m.attachment_id`;
function shape(m) {
  m.attachment = m.att_id ? { id: m.att_id, name: m.att_name, mime: m.att_mime, size: m.att_size } : null;
  delete m.att_id; delete m.att_name; delete m.att_mime; delete m.att_size;
  return m;
}
async function attachReactions(msgs) {
  if (!msgs.length) return msgs;
  const ids = msgs.map(m => m.id);
  const rows = await q(`SELECT message_id, emoji, user_id FROM reactions WHERE message_id IN (${inList(ids)}) ORDER BY user_id`, ids);
  const by = {};
  for (const r of rows) ((by[r.message_id] ||= {})[r.emoji] ||= []).push(r.user_id);
  for (const m of msgs) m.reactions = by[m.id] || {};
  return msgs;
}
async function getMessages(channelId, before) {
  const rows = before
    ? await q(`${MSG} WHERE m.channel_id = $1 AND m.id < $2 ORDER BY m.id DESC LIMIT 50`, [channelId, before])
    : await q(`${MSG} WHERE m.channel_id = $1 ORDER BY m.id DESC LIMIT 50`, [channelId]);
  return attachReactions(rows.reverse().map(shape));
}
async function insertMessage(channelId, userId, content, attachmentId = null) {
  const { id } = await one('INSERT INTO messages (channel_id, user_id, content, attachment_id) VALUES ($1,$2,$3,$4) RETURNING id', [channelId, userId, content, attachmentId]);
  const [msg] = await attachReactions([shape(await one(`${MSG} WHERE m.id = $1`, [id]))]);
  return msg;
}
const getMessageRaw = id => one('SELECT id, channel_id, user_id, attachment_id FROM messages WHERE id = $1', [id]);
async function editMessage(id, content) {
  await q('UPDATE messages SET content = $1, edited_at = now() WHERE id = $2', [content, id]);
  return (await one('SELECT edited_at FROM messages WHERE id = $1', [id])).edited_at;
}
async function deleteMessage(id) {
  const m = await getMessageRaw(id);
  await q('DELETE FROM reactions WHERE message_id = $1', [id]);
  await q('DELETE FROM messages WHERE id = $1', [id]);
  if (m?.attachment_id) await deleteFile(m.attachment_id);
}
async function toggleReaction(messageId, userId, emoji) {
  const ins = await q('INSERT INTO reactions (message_id, user_id, emoji) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING emoji', [messageId, userId, emoji]);
  if (!ins.length) await q('DELETE FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3', [messageId, userId, emoji]);
  return (await attachReactions([{ id: messageId }]))[0].reactions;
}

module.exports = {
  init, ping, getUser, getUserByEmail, getUserByUsername, createUser, updateProfile, setPassword, getPassHash, markVerified, publicUser,
  createEmailToken, consumeEmailToken, insertFile, getFile, deleteFile, fileBytes, claimFile, sweepFiles, setAvatar,
  memberRole, serverChannels, getServerByCode, getServer, addMember, removeMember, setRole, serverMembers, channelExists, createChannel,
  addBan, removeBan, isBanned, listBans, createServer, deleteServer, listState, roomsFor, textChannelIds, channelAccess, mentionedIds,
  countOwned, countMemberships, countChannels, countDms, getOrCreateDm, getMessages, insertMessage, getMessageRaw, editMessage,
  deleteMessage, toggleReaction,
};
