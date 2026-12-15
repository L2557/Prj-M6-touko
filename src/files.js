'use strict';
const isUtf8Text = buf => {
  if (buf.length > 1_000_000 || buf.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return true; } catch { return false; }
};
const at = (buf, off, str) => buf.length >= off + str.length && buf.toString('latin1', off, off + str.length) === str;

function sniff(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (buf.length > 8 && buf[0] === 0x89 && at(buf, 1, 'PNG\r\n\x1a\n')) return { mime: 'image/png', ext: 'png', image: true };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg', image: true };
  if (at(buf, 0, 'GIF87a') || at(buf, 0, 'GIF89a')) return { mime: 'image/gif', ext: 'gif', image: true };
  if (at(buf, 0, 'RIFF') && at(buf, 8, 'WEBP')) return { mime: 'image/webp', ext: 'webp', image: true };
  if (at(buf, 0, '%PDF-')) return { mime: 'application/pdf', ext: 'pdf', image: false };
  if (isUtf8Text(buf) && !/^\s*<(!doctype|html|svg|\?xml|script)/i.test(buf.toString('utf8', 0, 200))) return { mime: 'text/plain; charset=utf-8', ext: 'txt', image: false };
  return null;
}

function safeName(raw, ext) {
  let n = '';
  try { n = decodeURIComponent(String(raw || '')); } catch { n = String(raw || ''); }
  n = n.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').replace(/^\.+/, '').replace(/\s+/g, ' ').trim();
  if ([...n].length > 80) n = [...n].slice(0, 80).join('');
  if (!n) n = 'ficheiro';
  return /\.[a-z0-9]{2,5}$/i.test(n) ? n : `${n}.${ext}`;
}
const formatSize = b => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);

module.exports = { sniff, safeName, formatSize, MAX_ATTACHMENT: 5 * 1024 * 1024, MAX_AVATAR: 400 * 1024, MAX_TOTAL_PER_USER: 100 * 1024 * 1024 };
