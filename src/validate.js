'use strict';
const crypto = require('crypto');

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const BIDI = /[\u202A-\u202E\u2066-\u2069]/g;
const BLANKISH = /[\s\u200B-\u200D\u2060\uFEFF\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u2800\u3164\uFFA0]/g;
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u2800\u3164\uFFA0]/g;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const len = s => [...s].length;

function text(v, max) {
  if (typeof v !== 'string' || v.length > max * 4) return null;
  const s = v.normalize('NFC').replace(CONTROL, '').replace(BIDI, '').trim();
  if (s.replace(BLANKISH, '') === '' || len(s) > max) return null;
  return s;
}

function name(v, min, max) {
  if (typeof v !== 'string' || v.length > max * 4) return null;
  const s = v.normalize('NFC').replace(CONTROL, '').replace(BIDI, '').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  return len(s) >= min && len(s) <= max ? s : null;
}

const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);
const id = v => { const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : NaN; return Number.isSafeInteger(n) && n > 0 ? n : null; };
const channelSlug = v => (typeof v === 'string' ? v.normalize('NFC').toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 24) || null : null);

const INVITE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const inviteCode = () => Array.from({ length: 12 }, () => INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)]).join('');
const validInviteCode = v => typeof v === 'string' && /^[a-z0-9]{8,20}$/.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null;

const SAFE_EXT = /\.(png|jpe?g|webp|gif|pdf|txt|mp3|ogg|wav|mp4|webm)$/i;
function assetUrl(v, bucket, ownerId) {
  if (typeof v !== 'string' || v.length > 500 || !process.env.SUPABASE_URL) return null;
  let u, base;
  try { u = new URL(v); base = new URL(process.env.SUPABASE_URL); } catch { return null; }
  const prefix = `/storage/v1/object/public/${bucket}/${ownerId}/`;
  if (u.protocol !== 'https:' || u.host !== base.host || u.username || u.password || u.search || u.hash) return null;
  if (!u.pathname.startsWith(prefix) || u.pathname.includes('..') || !SAFE_EXT.test(u.pathname)) return null;
  return u.href;
}

module.exports = { isObj, text, name, str, id, channelSlug, inviteCode, validInviteCode, assetUrl };
