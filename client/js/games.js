import Modal from 'bootstrap/js/dist/modal';

export const CATALOG = [
  { id: 'galo', title: 'Jogo do Galo', icon: '❌', desc: '3 em linha contra alguém do canal' },
  { id: 'memoria', title: 'Jogo da Memória', icon: '🃏', desc: 'Encontra mais pares do que o adversário' },
  { id: 'xadrez', title: 'Xadrez', icon: '♟️', desc: 'Todas as regras, contra alguém do canal' },
  { id: 'sudoku', title: 'Sudoku', icon: '🔢', desc: 'Corrida: quem completar primeiro ganha' },
  { id: 'minhoca', title: 'Minhoca', icon: '🐍', desc: 'Come 10 frutos antes do adversário (setas ou WASD)' },
  { id: 'tenis', title: 'Ténis 2D', icon: '🎾', desc: 'Primeiro a 5 pontos (W/S, setas ou rato/dedo)' },
];
const def = id => CATALOG.find(g => g.id === id);
const PIECES = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const TEXT = '\uFE0E';

export function createGames({ S, el, $, toast, avatar }) {
  const G = { lobbies: new Map(), cur: null, ctl: null, leaving: false, dismissed: new Set() };
  let lastCh = null;
  const modalEl = $('#gameModal');
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const move = payload => S.socket.emit('game:move', { gameId: G.cur.gameId, ...payload }, ack => { if (ack?.ok === false && ack.error) toast(ack.error); });
  const iAmTurn = (p, turnIdx) => p.status === 'playing' && turnIdx === p.you;

  const R = {
    galo(p) {
      const cells = Array.from({ length: 9 }, (_, i) => el('button', { type: 'button', class: 'ttt-cell', 'aria-label': `Casa ${i + 1}`, onclick: () => move({ cell: i }) }));
      const root = el('div', { class: 'ttt' }, ...cells);
      return { el: root, update(p) {
        const v = p.view;
        cells.forEach((c, i) => {
          c.textContent = v.board[i] === 0 ? '✕' : v.board[i] === 1 ? '◯' : '';
          c.className = 'ttt-cell' + (v.board[i] !== null ? ' p' + v.board[i] : '') + (v.line?.includes(i) ? ' win' : '');
          c.disabled = !iAmTurn(p, v.turn) || v.board[i] !== null;
        });
        return iAmTurn(p, v.turn) ? `A tua vez (${p.you === 0 ? '✕' : '◯'})` : `Vez de ${p.players[v.turn].username}`;
      } };
    },

    memoria(p) {
      const cards = Array.from({ length: 16 }, (_, i) => el('button', { type: 'button', class: 'mem-card', 'aria-label': `Carta ${i + 1}`, onclick: () => move({ card: i }) }));
      return { el: el('div', { class: 'mem' }, ...cards), update(p) {
        const v = p.view;
        cards.forEach((c, i) => {
          c.textContent = v.board[i] ?? '';
          c.className = 'mem-card' + (v.board[i] !== null ? ' up' : '') + (v.owner[i] >= 0 ? (v.owner[i] === p.you ? ' mine' : ' theirs') : '');
          c.disabled = !iAmTurn(p, v.turn) || v.busy || v.board[i] !== null;
        });
        return iAmTurn(p, v.turn) ? 'A tua vez: vira duas cartas' : `Vez de ${p.players[v.turn].username}`;
      } };
    },

    xadrez(p) {
      const ctl = { sel: null, view: null, promo: null };
      const board = el('div', { class: 'chess' }), msg = el('div', { class: 'chess-moves' }), promo = el('div', { class: 'chess-promo d-none' });
      const parse = fen => fen.split(' ')[0].split('/').map(r => [...r].flatMap(ch => (/\d/.test(ch) ? Array(+ch).fill(null) : [ch])));
      function draw(p) {
        const v = ctl.view = p.view, mine = v.white === p.you ? 'w' : 'b', grid = parse(v.fen), myTurn = iAmTurn(p, v.turn === mine ? p.you : -1);
        if (!myTurn) ctl.sel = null;
        const ranks = mine === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0], files = mine === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
        const targets = new Set(ctl.sel ? v.legal[ctl.sel] || [] : []);
        const kingSq = v.check ? grid.flatMap((row, r) => row.map((pc, f) => (pc === (v.turn === 'w' ? 'K' : 'k') ? 'abcdefgh'[f] + (8 - r) : null))).find(Boolean) : null;
        board.replaceChildren(...ranks.flatMap(r => files.map(f => {
          const sq = 'abcdefgh'[f] + (8 - r), pc = grid[r][f], light = (r + f) % 2 === 0;
          const b = el('button', { type: 'button', class: 'sq ' + (light ? 'light' : 'dark') + (ctl.sel === sq ? ' sel' : '') + (targets.has(sq) ? (pc ? ' cap' : ' tgt') : '')
            + (v.last && (v.last.from === sq || v.last.to === sq) ? ' last' : '') + (kingSq === sq ? ' check' : ''),
            'aria-label': sq + (pc ? ' ' + pc : ''), onclick: () => click(sq) });
          if (pc) b.append(el('span', { class: 'pc ' + (pc === pc.toUpperCase() ? 'w' : 'b'), text: PIECES[pc.toLowerCase()] + TEXT }));
          return b;
        })));
        msg.textContent = v.history.length ? 'Últimas: ' + v.history.join(' · ') : 'Brancas começam.';
        promo.classList.toggle('d-none', !ctl.promo);
        return myTurn ? `A tua vez (${mine === 'w' ? 'brancas' : 'pretas'})${v.check ? ' — xeque!' : ''}` : `Vez de ${p.players[v.turn === mine ? p.you : 1 - p.you].username}${v.check ? ' — xeque!' : ''}`;
      }
      function click(sq) {
        const v = ctl.view, p = G.cur;
        if (ctl.sel && v.legal[ctl.sel]?.includes(sq)) {
          if (v.promo[ctl.sel + sq]) { ctl.promo = { from: ctl.sel, to: sq }; promo.replaceChildren(el('span', { text: 'Promover a: ' }), ...['q', 'r', 'b', 'n'].map(k =>
            el('button', { type: 'button', class: 'btn btn-sm btn-outline-accent', text: PIECES[k] + TEXT, 'aria-label': k, onclick: () => { move({ ...ctl.promo, promotion: k }); ctl.promo = null; ctl.sel = null; promo.classList.add('d-none'); } }))); promo.classList.remove('d-none'); return; }
          move({ from: ctl.sel, to: sq }); ctl.sel = null; return;
        }
        ctl.sel = v.legal[sq] ? sq : null; ctl.promo = null; ctl.status = draw(p); setStatus(ctl.status);
      }
      return { el: el('div', {}, board, promo, msg), update: p => (ctl.status = draw(p)) };
    },

    sudoku(p) {
      const ctl = { sel: null, v: null };
      const cells = Array.from({ length: 81 }, (_, i) => el('button', { type: 'button', class: 'su-cell', 'aria-label': `Casa ${i + 1}`, onclick: () => { ctl.sel = i; paint(); } }));
      const bar = (id) => el('div', { class: 'su-prog' }, el('span', { class: 'lbl' }), el('div', { class: 'track' }, el('i')));
      const mineBar = bar(), oppBar = bar(), info = el('div', { class: 'su-info' });
      oppBar.classList.add('opp');
      const send = value => { if (ctl.sel !== null && !ctl.v.puzzle[ctl.sel]) move({ cell: ctl.sel, value }); };
      const pad = el('div', { class: 'su-pad' }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => el('button', { type: 'button', class: 'btn btn-outline-accent', text: String(n), onclick: () => send(n) })),
        el('button', { type: 'button', class: 'btn btn-outline-secondary', text: '⌫', 'aria-label': 'Apagar', onclick: () => send(0) }));
      const onKey = e => {
        if (G.cur?.status !== 'playing' || /input|textarea|select/i.test(e.target.tagName)) return;
        if (/^[1-9]$/.test(e.key)) send(+e.key); else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') send(0);
        else if (ctl.sel !== null && e.key.startsWith('Arrow')) { e.preventDefault(); const d = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 }[e.key], n = ctl.sel + d; if (n >= 0 && n < 81 && !(Math.abs(d) === 1 && ((n / 9) | 0) !== ((ctl.sel / 9) | 0))) { ctl.sel = n; paint(); } }
      };
      document.addEventListener('keydown', onKey);
      function paint() {
        const v = ctl.v, selVal = ctl.sel !== null ? v.grid[ctl.sel] : 0;
        cells.forEach((c, i) => {
          const r = (i / 9) | 0, k = i % 9;
          c.textContent = v.grid[i] || '';
          c.className = 'su-cell' + (v.puzzle[i] ? ' given' : v.grid[i] ? ' own' : '') + (ctl.sel === i ? ' sel' : '') + (selVal && v.grid[i] === selVal && ctl.sel !== i ? ' same' : '')
            + (k % 3 === 2 && k < 8 ? ' br' : '') + (r % 3 === 2 && r < 8 ? ' bb' : '');
        });
        mineBar.firstChild.textContent = `Tu: ${v.mineDone}/${v.total}`; mineBar.querySelector('i').style.width = (100 * v.mineDone / v.total) + '%';
        oppBar.firstChild.textContent = `Adversário: ${v.opp}/${v.total}`; oppBar.querySelector('i').style.width = (100 * v.opp / v.total) + '%';
        info.textContent = `Erros: ${v.mine}/${v.max}`;
      }
      return { el: el('div', {}, el('div', { class: 'su' }, ...cells), pad, mineBar, oppBar, info), destroy: () => document.removeEventListener('keydown', onKey),
        update(p) { ctl.v = p.view; paint(); return 'Escolhe uma casa e um número. Ganha quem completar primeiro.'; } };
    },

    minhoca(p) {
      const cv = el('canvas', { class: 'game-canvas', width: 528, height: 352, role: 'img', 'aria-label': 'Campo da minhoca' }), ctx = cv.getContext('2d');
      let last = null;
      const send = dir => { if (dir !== last && G.cur?.status === 'playing') { last = dir; move({ dir }); } };
      const KEYS = { ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down', ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right' };
      const onKey = e => { if (KEYS[e.key] && G.cur?.type === 'minhoca' && !/input|textarea|select/i.test(e.target.tagName)) { e.preventDefault(); send(KEYS[e.key]); } };
      document.addEventListener('keydown', onKey);
      const pad = el('div', { class: 'dpad' }, ...[['up', '▲'], ['left', '◀'], ['down', '▼'], ['right', '▶']].map(([d, t]) => el('button', { type: 'button', class: 'btn btn-outline-accent ' + d, text: t, 'aria-label': d, onclick: () => send(d) })));
      return { el: el('div', {}, cv, pad), destroy: () => document.removeEventListener('keydown', onKey), update(p) {
        const v = p.view, c = 22, mine = css('--accent-primary'), opp = css('--status-online');
        ctx.fillStyle = css('--bg-surface'); ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.fillStyle = css('--border-subtle'); for (let x = 0; x < v.w; x++) for (let y = 0; y < v.h; y++) if ((x + y) % 2) ctx.fillRect(x * c, y * c, c, c);
        if (v.food) { ctx.fillStyle = css('--badge-unread'); ctx.beginPath(); ctx.arc(v.food.x * c + c / 2, v.food.y * c + c / 2, c / 2 - 3, 0, 7); ctx.fill(); }
        v.snakes.forEach((sn, i) => sn.body.forEach((seg, k) => {
          ctx.fillStyle = i === p.you ? mine : opp; ctx.globalAlpha = k === 0 ? 1 : 0.82;
          ctx.fillRect(seg.x * c + 1, seg.y * c + 1, c - 2, c - 2);
          if (k === 0) { ctx.globalAlpha = 1; ctx.fillStyle = css('--bg-base'); ctx.fillRect(seg.x * c + 7, seg.y * c + 7, 6, 6); }
        }));
        ctx.globalAlpha = 1;
        if (v.countdown) { ctx.fillStyle = css('--accent-primary'); ctx.font = '700 90px Georgia, serif'; ctx.textAlign = 'center'; ctx.fillText(String(v.countdown), cv.width / 2, cv.height / 2 + 30); }
        if (v.countdown) return 'Prepara-te… escolhe a direção com as setas (ou WASD)';
        return `Tu: ${v.snakes[p.you].score}/${v.win}  ·  ${p.players[1 - p.you].username}: ${v.snakes[1 - p.you].score}/${v.win}  ·  ${v.left}s`;
      } };
    },

    tenis(p) {
      const cv = el('canvas', { class: 'game-canvas', width: 800, height: 500, role: 'img', 'aria-label': 'Campo de ténis' }), ctx = cv.getContext('2d');
      const down = new Set(); let lastDir = 0, lastT = 0;
      const dirNow = () => (down.has('up') ? -1 : 0) + (down.has('down') ? 1 : 0);
      const sync = () => { const d = dirNow(); if (d !== lastDir) { lastDir = d; move({ dir: d }); } };
      const MAP = { ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down' };
      const onDown = e => { if (MAP[e.key] && G.cur?.type === 'tenis' && !/input|textarea|select/i.test(e.target.tagName)) { e.preventDefault(); down.add(MAP[e.key]); sync(); } };
      const onUp = e => { if (MAP[e.key]) { down.delete(MAP[e.key]); sync(); } };
      document.addEventListener('keydown', onDown); document.addEventListener('keyup', onUp);
      cv.addEventListener('pointermove', e => { const now = Date.now(); if (now - lastT < 30 || G.cur?.status !== 'playing') return; lastT = now; const r = cv.getBoundingClientRect(); lastDir = 0; move({ target: (e.clientY - r.top) / r.height }); });
      cv.style.touchAction = 'none';
      return { el: cv, destroy() { document.removeEventListener('keydown', onDown); document.removeEventListener('keyup', onUp); }, update(p) {
        const v = p.view, mine = css('--accent-primary'), opp = css('--status-online');
        ctx.fillStyle = css('--bg-surface'); ctx.fillRect(0, 0, v.w, v.h);
        ctx.strokeStyle = css('--border-subtle'); ctx.setLineDash([10, 12]); ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(v.w / 2, 0); ctx.lineTo(v.w / 2, v.h); ctx.stroke(); ctx.setLineDash([]);
        v.paddles.forEach((y, i) => { ctx.fillStyle = i === p.you ? mine : opp; ctx.fillRect(v.px[i], y, v.pw, v.ph); });
        ctx.fillStyle = css('--text-primary'); ctx.beginPath(); ctx.arc(v.ball.x, v.ball.y, v.r, 0, 7); ctx.fill();
        ctx.font = '700 54px Georgia, serif'; ctx.textAlign = 'center'; ctx.fillStyle = css('--text-secondary');
        ctx.fillText(v.score[0], v.w / 2 - 70, 70); ctx.fillText(v.score[1], v.w / 2 + 70, 70);
        if (v.countdown) { ctx.fillStyle = css('--accent-primary'); ctx.font = '700 70px Georgia, serif'; ctx.fillText(String(v.countdown), v.w / 2, v.h / 2 + 24); }
        return `Tu: ${p.you === 0 ? 'esquerda' : 'direita'}  ·  ${v.score[p.you]} – ${v.score[1 - p.you]}  ·  primeiro a ${v.win}`;
      } };
    },
  };

  const setStatus = t => { $('#game-status').textContent = t; };
  function infoOf(p, i) {
    const v = p.view; if (!v) return '';
    return { galo: () => (i === 0 ? '✕' : '◯'), memoria: () => `${v.scores[i]} pares`, xadrez: () => ((v.white === i ? '♔ brancas' : '♚ pretas')),
      minhoca: () => `${v.snakes[i].score}/${v.win}`, tenis: () => String(v.score[i]), sudoku: () => (i === p.you ? `${v.mineDone}/${v.total}` : `${v.opp}/${v.total}`) }[p.type]?.() || '';
  }
  function turnIdx(p) { const v = p.view; if (!v || p.status !== 'playing') return -1; return p.type === 'xadrez' ? (v.turn === 'w' ? v.white : 1 - v.white) : (p.type === 'galo' || p.type === 'memoria') ? v.turn : -1; }
  function players(p) {
    const t = turnIdx(p), win = p.result?.winner;
    $('#game-players').replaceChildren(...[0, 1].map(i => {
      const pl = p.players[i];
      return el('div', { class: 'gp' + (t === i ? ' turn' : '') + (win === i ? ' won' : '') + (!pl ? ' empty' : '') },
        pl ? avatar(pl.username, pl.color, { img: pl.avatar_id }) : el('div', { class: 'avatar ghost', text: '?' }),
        el('div', {}, el('strong', { text: pl ? (i === p.you ? `${pl.username} (tu)` : pl.username) : 'À espera…' }), el('small', { text: pl ? infoOf(p, i) : '' })));
    }));
  }
  function actions(p) {
    const box = $('#game-actions');
    box.replaceChildren(p.status === 'over'
      ? el('button', { class: 'btn btn-accent', type: 'button', text: 'Fechar', onclick: () => { G.leaving = true; Modal.getOrCreateInstance(modalEl).hide(); } })
      : el('button', { class: 'btn btn-outline-danger', type: 'button', text: p.status === 'lobby' ? 'Cancelar' : 'Desistir', onclick: () => requestClose() }));
  }
  function requestClose() {
    const p = G.cur;
    if (!p || p.status === 'over') { G.leaving = true; return Modal.getOrCreateInstance(modalEl).hide(); }
    if (p.status === 'playing' && !confirm('Desistir da partida? O adversário ganha.')) return;
    S.socket.emit('game:leave', { gameId: p.gameId }, () => {});
    G.leaving = true; Modal.getOrCreateInstance(modalEl).hide();
  }
  function show(p) {
    if (G.dismissed.has(p.gameId)) return;
    const fresh = !G.cur || G.cur.gameId !== p.gameId;
    G.cur = p;
    if (fresh) {
      G.ctl?.destroy?.(); G.ctl = null; G.leaving = false;
      $('#game-title').textContent = `${def(p.type).icon} ${def(p.type).title}`;
      $('#game-board').replaceChildren();
    }
    if (p.status === 'lobby') { $('#game-board').replaceChildren(el('p', { class: 'text-secondary text-center my-4', text: 'À espera de um adversário do canal… (aparece o convite no canal)' })); G.ctl = null; }
    else {
      if (!G.ctl) { G.ctl = R[p.type](p); $('#game-board').replaceChildren(G.ctl.el); }
      const st = G.ctl.update(p);
      setStatus(p.status === 'over' ? resultText(p) : st);
    }
    if (p.status !== 'playing') setStatus(p.status === 'over' ? resultText(p) : 'À espera de um adversário…');
    players(p); actions(p);
    modalEl.classList.toggle('over', p.status === 'over');
    Modal.getOrCreateInstance(modalEl).show();
  }
  const resultText = p => { const r = p.result; return r.winner === null ? `🤝 Empate — ${r.reason}` : r.winner === p.you ? `🏆 Ganhaste! — ${r.reason}` : `Perdeste — ${r.reason}`; };

  modalEl.addEventListener('hide.bs.modal', e => { if (G.leaving || !G.cur || G.cur.status === 'over') return; e.preventDefault(); requestClose(); });
  modalEl.addEventListener('hidden.bs.modal', () => { if (G.cur) G.dismissed.add(G.cur.gameId); G.ctl?.destroy?.(); G.ctl = null; G.cur = null; G.leaving = false; refreshBar(); });

  function refreshBar() {
    const bar = $('#games-bar'), list = [...G.lobbies.values()].filter(g => g.channelId === S.current.channelId);
    bar.classList.toggle('d-none', !list.length);
    bar.replaceChildren(...list.map(g => {
      const d = def(g.type), mine = g.players.some(p => p.id === S.me.id), names = g.players.map(p => p.username).join(' vs ');
      return el('div', { class: 'game-chip' }, el('span', { class: 'grow', text: g.status === 'lobby' ? `${d.icon} ${d.title} — ${g.players[0].username} procura adversário` : `${d.icon} ${d.title}: ${names}` }),
        g.status === 'lobby' && !mine ? el('button', { type: 'button', class: 'btn btn-sm btn-accent', text: 'Entrar', onclick: () => S.socket.emit('game:join', { gameId: g.gameId }, ack => { if (ack?.ok === false) toast(ack.error); }) }) : null,
        mine ? el('span', { class: 'small text-secondary', text: 'estás neste jogo' }) : null);
    }));
  }
  function openPicker() {
    const ch = S.channels.find(c => c.id === S.current.channelId);
    if (!S.current.channelId || ch?.kind === 'voice') return toast('Escolhe um canal de texto ou uma conversa para jogar.');
    const box = $('#games-list');
    box.replaceChildren(...CATALOG.map(g => el('button', { type: 'button', class: 'game-card', onclick: () => {
      S.socket.emit('game:create', { channelId: S.current.channelId, type: g.id }, ack => { if (ack?.ok === false) toast(ack.error); });
      Modal.getOrCreateInstance($('#gamePickerModal')).hide();
    } }, el('span', { class: 'ico', text: g.icon }), el('span', { class: 'grow' }, el('strong', { text: g.title }), el('small', { text: g.desc })))));
    Modal.getOrCreateInstance($('#gamePickerModal')).show();
  }
  function sync() {
    const cid = S.current.channelId, ch = S.channels.find(c => c.id === cid);
    if (!cid || ch?.kind === 'voice') { G.lobbies.clear(); lastCh = null; return refreshBar(); }
    if (cid === lastCh) return;
    lastCh = cid; G.lobbies.clear(); refreshBar();
    S.socket?.emit('game:list', { channelId: cid }, ack => {
      if (ack?.ok && S.current.channelId === cid) { ack.games.forEach(g => G.lobbies.set(g.gameId, g)); refreshBar(); }
    });
  }
  function bind(s) {
    s.on('game:lobby', g => { if (g.status === 'lobby' || g.status === 'playing') G.lobbies.set(g.gameId, g); else G.lobbies.delete(g.gameId); refreshBar(); });
    s.on('game:state', show);
    s.on('game:closed', ({ gameId }) => { G.dismissed.add(gameId); if (G.cur?.gameId === gameId) { G.leaving = true; Modal.getOrCreateInstance(modalEl).hide(); } });
    s.on('connect', () => { lastCh = null; sync(); });
    s.on('disconnect', () => { if (G.cur && G.cur.status !== 'over') { G.leaving = true; Modal.getOrCreateInstance(modalEl).hide(); toast('Ligação perdida: o jogo foi terminado.'); } });
  }
  return { bind, sync, openPicker };
}
