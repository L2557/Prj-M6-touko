import Modal from 'bootstrap/js/dist/modal';
import { $, el, toast, api, avatar } from './ui.js';

const RANK = { owner: 3, admin: 2, member: 1 };
const ROLE = { owner: 'dono', admin: 'admin' };

export async function openServerSettings({ S, serverById, refresh }) {
  const s = serverById(S.current.serverId);
  if (!s) return;
  const body = $('#srvSettingsBody'), mod = RANK[s.role] >= RANK.admin;
  const act = async (fn, ok) => { try { await fn(); if (ok) toast(ok); await render(); refresh(); } catch (ex) { toast(ex.message); } };

  async function render() {
    let bans = [];
    if (mod) { try { bans = await api(`/servers/${s.id}/bans`); } catch {} }
    const row = m => {
      const canAct = m.id !== S.me.id && RANK[s.role] > RANK[m.role];
      return el('div', { class: 'adm-row' }, avatar(m.username, m.color, { img: m.avatar_id }),
        el('span', { class: 'grow' }, m.username, ROLE[m.role] ? el('span', { class: 'tag ms-2', text: ROLE[m.role] }) : null),
        s.role === 'owner' && canAct ? el('button', { class: 'btn btn-sm btn-outline-secondary', type: 'button', text: m.role === 'admin' ? 'Tirar admin' : 'Tornar admin',
          onclick: () => act(async () => { const role = m.role === 'admin' ? 'member' : 'admin'; await api(`/servers/${s.id}/members/${m.id}`, 'PATCH', { role }); m.role = role; }, 'Cargo atualizado.') }) : null,
        canAct ? el('button', { class: 'btn btn-sm btn-outline-warning', type: 'button', text: 'Expulsar',
          onclick: () => confirm(`Expulsar ${m.username}? Pode voltar a entrar com o convite.`) && act(async () => { await api(`/servers/${s.id}/members/${m.id}`, 'DELETE'); S.members = S.members.filter(x => x.id !== m.id); }, `${m.username} foi expulso.`) }) : null,
        canAct ? el('button', { class: 'btn btn-sm btn-outline-danger', type: 'button', text: 'Banir',
          onclick: () => confirm(`Banir ${m.username}? Não poderá voltar a entrar.`) && act(async () => { await api(`/servers/${s.id}/bans/${m.id}`, 'POST'); S.members = S.members.filter(x => x.id !== m.id); }, `${m.username} foi banido.`) }) : null);
    };
    body.replaceChildren(
      el('h3', { class: 'fs-5 mb-3', text: s.name }),
      el('div', { class: 'mb-4' }, el('div', { class: 'form-label', text: 'Código de convite' }),
        el('div', { class: 'input-group' }, el('input', { class: 'form-control', readonly: true, value: s.invite_code, 'aria-label': 'Código de convite' }),
          el('button', { class: 'btn btn-outline-accent', type: 'button', text: 'Copiar', onclick: async () => {
            try { await navigator.clipboard.writeText(s.invite_code); toast('Código copiado.'); } catch { toast(`Código: ${s.invite_code}`); } } }))),
      el('h4', { class: 'fs-6', text: `Membros (${S.members.length})` }), ...S.members.map(row),
      mod ? el('h4', { class: 'fs-6 mt-4', text: `Banidos (${bans.length})` }) : null,
      ...bans.map(b => el('div', { class: 'adm-row' }, avatar(b.username, b.color, { img: b.avatar_id }), el('span', { class: 'grow', text: b.username }),
        el('button', { class: 'btn btn-sm btn-outline-accent', type: 'button', text: 'Desbanir', onclick: () => act(() => api(`/servers/${s.id}/bans/${b.id}`, 'DELETE'), `${b.username} foi desbanido.`) }))),
      el('div', { class: 'danger-zone' },
        s.role === 'owner'
          ? el('button', { class: 'btn btn-outline-danger', type: 'button', text: 'Apagar servidor', onclick: async () => {
              if (prompt(`Isto apaga TUDO (mensagens, canais, anexos) e não se pode desfazer.\nEscreve o nome do servidor para confirmar:`) !== s.name) return;
              try { await api(`/servers/${s.id}`, 'DELETE'); } catch (ex) { toast(ex.message); } } })
          : el('button', { class: 'btn btn-outline-danger', type: 'button', text: 'Sair do servidor', onclick: async () => {
              if (!confirm(`Sair de ${s.name}?`)) return;
              try { await api(`/servers/${s.id}/leave`, 'POST'); } catch (ex) { toast(ex.message); } } })));
  }
  await render();
  Modal.getOrCreateInstance($('#srvSettingsModal')).show();
}
