'use strict';
const db = require('./db');

async function defaultTransport({ to, subject, text }) {
  const from = process.env.MAIL_FROM;
  if (process.env.BREVO_API_KEY && from) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: 'TOUKO', email: from }, to: [{ email: to }], subject, textContent: text }) });
    if (!r.ok) throw new Error('Brevo respondeu ' + r.status);
    return;
  }
  if (process.env.RESEND_API_KEY && from) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }) });
    if (!r.ok) throw new Error('Resend respondeu ' + r.status);
    return;
  }
  if (process.env.NODE_ENV === 'production') console.warn('[mail] nenhum fornecedor configurado: email NÃO enviado para', to);
  else console.log(`\n──── [email simulado] ────\nPara: ${to}\nAssunto: ${subject}\n\n${text}\n──────────────────────────\n`);
}
let transport = defaultTransport;
const setTransport = fn => { transport = fn || defaultTransport; };

const appUrl = () => (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');

async function sendVerification(user) {
  const t = await db.createEmailToken(user.id, 'verify', 24 * 3600_000);
  await transport({ to: user.email, subject: 'Confirma o teu email — TOUKO',
    text: `Olá ${user.username}!\n\nConfirma o teu email neste link:\n${appUrl()}/?verify=${t}\n\nO link vale 24 horas. Se não criaste uma conta no TOUKO, ignora este email.` });
}
async function sendReset(user) {
  const t = await db.createEmailToken(user.id, 'reset', 3600_000);
  await transport({ to: user.email, subject: 'Recuperar a password — TOUKO',
    text: `Olá ${user.username}!\n\nPara escolheres uma nova password, abre este link:\n${appUrl()}/?reset=${t}\n\nO link vale 1 hora e só pode ser usado uma vez. Se não pediste isto, ignora este email: a tua password não muda.` });
}
module.exports = { sendVerification, sendReset, setTransport };
