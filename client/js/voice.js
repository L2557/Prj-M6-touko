export function createVoice({ S, el, $, toast, avatar, onChange, settings }) {
  const V = { channelId: null, serverId: null, peers: new Map(), roster: new Map(), iceServers: [],
    viewing: null, micTrack: null, micOn: true, deaf: false, video: 'none', videoTrack: null, joining: false, ctx: null, meters: new Map(), timer: null };
  const tiles = new Map();
  const canScreen = !!navigator.mediaDevices?.getDisplayMedia;
  const ask = (ev, data) => new Promise(res => S.socket.emit(ev, data, res));
  const signal = (to, data) => S.socket.emit('voice:signal', { to, data });
  const myMic = () => V.micOn && !V.deaf && !!V.micTrack;
  const me = () => S.me.id;

  async function getMicStream() {
    const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, id = settings.get().micId;
    try { return await navigator.mediaDevices.getUserMedia({ audio: id ? { ...base, deviceId: { exact: id } } : base }); }
    catch (e) {
      if (id && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) return navigator.mediaDevices.getUserMedia({ audio: base });
      throw e;
    }
  }
  function applyTileAudio(video, mine) {
    if (mine) return;
    const c = settings.get();
    video.volume = Math.min(1, c.callVol / 100);
    if (c.outId && video.setSinkId) video.setSinkId(c.outId).catch(() => {});
  }
  const applyAudio = () => { for (const [id, t] of tiles) if (id !== me()) applyTileAudio(t.video, false); };

  const stateOf = id => id === me() ? { mic: myMic(), video: V.video, deaf: V.deaf } : (V.roster.get(id) || { mic: true, video: 'none', deaf: false });
  function sendState() {
    if (V.micTrack) V.micTrack.enabled = myMic();
    S.socket.emit('voice:state', { mic: myMic(), video: V.video, deaf: V.deaf }, () => {});
    updateTile(me()); renderControls();
  }

  function ensureTile(info) {
    let t = tiles.get(info.userId);
    if (t) return t;
    const mine = info.userId === me();
    const video = el('video', { autoplay: true, playsinline: true });
    video.muted = mine || V.deaf;
    applyTileAudio(video, mine);
    const badges = el('span', { class: 'tile-badges' });
    const root = el('div', { class: 'tile' + (mine ? ' me' : '') }, video,
      el('div', { class: 'tile-face' }, avatar(info.username, info.color, { img: info.avatar_id })),
      el('div', { class: 'tile-label' }, el('span', { text: mine ? `${info.username} (tu)` : info.username }), badges));
    $('#tiles').append(root);
    t = { root, video, badges }; tiles.set(info.userId, t);
    updateTile(info.userId);
    return t;
  }
  function updateTile(id) {
    const t = tiles.get(id); if (!t) return;
    const st = stateOf(id);
    t.root.classList.toggle('has-video', st.video !== 'none');
    t.root.classList.toggle('screen', st.video === 'screen');
    t.root.classList.toggle('cam', st.video === 'cam');
    t.badges.replaceChildren(...[!st.mic ? el('span', { title: 'Microfone desligado', text: '🔇' }) : null,
      st.deaf ? el('span', { title: 'Áudio desligado', text: '🔕' }) : null,
      st.video === 'screen' ? el('span', { title: 'A partilhar o ecrã', text: '🖥️' }) : null].filter(Boolean));
  }
  const removeTile = id => { tiles.get(id)?.root.remove(); tiles.delete(id); V.meters.delete(id); };

  function watch(id, track) {
    try {
      V.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
      const an = V.ctx.createAnalyser(); an.fftSize = 512;
      V.ctx.createMediaStreamSource(new MediaStream([track])).connect(an);
      V.meters.set(id, { an, buf: new Uint8Array(an.fftSize) });
      V.timer ||= setInterval(() => {
        for (const [uid, m] of V.meters) {
          m.an.getByteTimeDomainData(m.buf);
          let sum = 0; for (const x of m.buf) sum += ((x - 128) / 128) ** 2;
          const on = Math.sqrt(sum / m.buf.length) > 0.04 && (uid !== me() || myMic());
          tiles.get(uid)?.root.classList.toggle('speaking', on);
        }
      }, 150);
    } catch {}
  }

  const currentVideoTrack = () => (V.video === 'none' ? null : V.videoTrack);
  function makePeer(info) {
    const pc = new RTCPeerConnection({ iceServers: V.iceServers });
    const peer = { id: info.userId, pc, stream: new MediaStream(), pendingIce: [], audioSender: null, videoSender: null };
    V.peers.set(info.userId, peer);
    const t = ensureTile(info);
    t.video.srcObject = peer.stream;
    pc.onicecandidate = e => { if (e.candidate) signal(info.userId, { kind: 'candidate', candidate: e.candidate.toJSON() }); };
    pc.ontrack = e => {
      if (!peer.stream.getTracks().includes(e.track)) peer.stream.addTrack(e.track);
      if (e.track.kind === 'audio') watch(info.userId, e.track);
      t.video.play?.().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') { toast(`A ligação com ${info.username || 'um participante'} falhou.`); closePeer(info.userId); }
    };
    return peer;
  }
  function closePeer(id) {
    const p = V.peers.get(id); if (!p) return;
    p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = null;
    try { p.pc.close(); } catch {}
    V.peers.delete(id);
  }
  async function attachTracks(peer) {
    for (const t of peer.pc.getTransceivers()) {
      const audio = t.receiver.track.kind === 'audio';
      if (audio) peer.audioSender = t.sender; else peer.videoSender = t.sender;
      const track = audio ? V.micTrack : currentVideoTrack();
      if (track) await t.sender.replaceTrack(track);
      t.direction = 'sendrecv';
    }
  }
  async function offerTo(info) {
    const peer = makePeer(info), pc = peer.pc;
    pc.addTransceiver('audio', { direction: 'sendrecv' });
    pc.addTransceiver('video', { direction: 'sendrecv' });
    await attachTracks(peer);
    await pc.setLocalDescription(await pc.createOffer());
    signal(info.userId, { kind: 'offer', sdp: pc.localDescription.sdp });
  }
  async function flushIce(peer) { for (const c of peer.pendingIce.splice(0)) { try { await peer.pc.addIceCandidate(c); } catch {} } }
  async function onSignal({ from, data }) {
    if (!V.channelId || !data) return;
    try {
      let peer = V.peers.get(from);
      if (data.kind === 'offer') {
        peer ||= makePeer(V.roster.get(from) || { userId: from, username: 'Utilizador', color: null });
        await peer.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        await attachTracks(peer);
        await peer.pc.setLocalDescription(await peer.pc.createAnswer());
        signal(from, { kind: 'answer', sdp: peer.pc.localDescription.sdp });
        await flushIce(peer);
      } else if (data.kind === 'answer' && peer) {
        await peer.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
        await flushIce(peer);
      } else if (data.kind === 'candidate' && peer && data.candidate) {
        peer.pc.remoteDescription ? await peer.pc.addIceCandidate(data.candidate).catch(() => {}) : peer.pendingIce.push(data.candidate);
      }
    } catch (e) { console.error('[voz] sinalização', e); }
  }

  async function join(channelId, serverId) {
    if (V.joining || V.channelId === channelId) return;
    if (!navigator.mediaDevices || !window.RTCPeerConnection) { toast('Este browser não suporta chamadas (ou o site não está em HTTPS).'); return; }
    V.joining = true;
    try {
      if (V.channelId) await leave();
      try {
        const st = await getMicStream();
        V.micTrack = st.getAudioTracks()[0]; V.micOn = true;
      } catch { V.micTrack = null; V.micOn = false; toast('Sem acesso ao microfone: entras só a ouvir.'); }
      const ack = await ask('voice:join', { channelId });
      if (!ack?.ok) { stopMic(); toast(ack?.error || 'Não foi possível entrar na chamada.'); return; }
      Object.assign(V, { channelId, serverId, iceServers: ack.iceServers || [], video: 'none', deaf: false, videoTrack: null });
      ensureTile({ userId: me(), username: S.me.username, color: S.me.color, avatar_id: S.me.avatar_id });
      settings.playSound('join');
      if (V.micTrack) watch(me(), V.micTrack);
      for (const p of ack.peers) { V.roster.set(p.userId, p); ensureTile(p); }
      for (const p of ack.peers) offerTo(p).catch(e => console.error('[voz] oferta', e));
      sendState();
    } finally { V.joining = false; onChange(); }
  }
  function stopMic() { V.micTrack?.stop(); V.micTrack = null; }
  function teardown() {
    for (const id of [...V.peers.keys()]) closePeer(id);
    stopMic(); V.videoTrack?.stop();
    clearInterval(V.timer); V.timer = null; V.meters.clear();
    try { V.ctx?.close(); } catch {}
    $('#tiles').replaceChildren(); tiles.clear();
    Object.assign(V, { channelId: null, serverId: null, roster: new Map(), videoTrack: null, video: 'none', deaf: false, micOn: true, ctx: null });
    onChange();
  }
  async function leave() {
    if (!V.channelId) return;
    S.socket?.emit('voice:leave', {}, () => {});
    teardown();
  }

  async function toggleMic() {
    if (!V.micTrack) {
      try {
        const st = await getMicStream();
        V.micTrack = st.getAudioTracks()[0]; V.micOn = true; watch(me(), V.micTrack);
        for (const p of V.peers.values()) await p.audioSender?.replaceTrack(V.micTrack);
      } catch { toast('Não foi possível aceder ao microfone.'); return; }
    } else V.micOn = !V.micOn;
    if (V.deaf && V.micOn) V.deaf = false, applyDeaf();
    sendState();
  }
  function applyDeaf() { for (const [id, t] of tiles) if (id !== me()) t.video.muted = V.deaf; }
  function toggleDeaf() { V.deaf = !V.deaf; applyDeaf(); sendState(); }
  async function setVideo(track, mode) {
    const old = V.videoTrack;
    V.videoTrack = track; V.video = mode;
    if (old && old !== track) old.stop();
    for (const p of V.peers.values()) await p.videoSender?.replaceTrack(track);
    const t = tiles.get(me());
    if (t) { t.video.srcObject = track ? new MediaStream([track]) : null; t.video.play?.().catch(() => {}); }
    if (track) track.onended = () => { if (V.videoTrack === track) setVideo(null, 'none'); };
    sendState();
  }
  async function toggleCam() {
    if (V.video === 'cam') return setVideo(null, 'none');
    try {
      const st = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
      const tr = st.getVideoTracks()[0]; tr.contentHint = 'motion';
      await setVideo(tr, 'cam');
    } catch { toast('Não foi possível aceder à câmara.'); }
  }
  async function toggleScreen() {
    if (V.video === 'screen') return setVideo(null, 'none');
    try {
      const st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: false });
      const tr = st.getVideoTracks()[0]; tr.contentHint = 'detail';
      await setVideo(tr, 'screen');
    } catch (e) { if (e?.name !== 'NotAllowedError') toast('Não foi possível partilhar o ecrã.'); }
  }

  const ctl = (cls, text, title, onclick, pressed) => el('button', { type: 'button', class: 'ctl ' + cls, title, 'aria-label': title, 'aria-pressed': pressed, text, onclick });
  const chan = id => S.channels.find(c => c.id === id);
  function buttons(compact) {
    const st = stateOf(me());
    return [
      ctl(st.mic ? '' : 'off', st.mic ? '🎤' : '🔇', st.mic ? 'Desligar microfone' : 'Ligar microfone', toggleMic, String(!st.mic)),
      ctl(V.deaf ? 'off' : '', V.deaf ? '🔕' : '🎧', V.deaf ? 'Ligar áudio' : 'Desligar áudio', toggleDeaf, String(V.deaf)),
      compact ? null : ctl(V.video === 'cam' ? 'active' : '', '📷', V.video === 'cam' ? 'Desligar câmara' : 'Ligar câmara', toggleCam, String(V.video === 'cam')),
      compact || !canScreen ? null : ctl(V.video === 'screen' ? 'active' : '', '🖥️', V.video === 'screen' ? 'Parar partilha de ecrã' : 'Partilhar ecrã', toggleScreen, String(V.video === 'screen')),
      ctl('leave', '📞', 'Sair da chamada', leave),
    ].filter(Boolean);
  }
  function renderControls() { $('#call-controls').replaceChildren(...(V.channelId ? buttons(false) : [])); renderBar(); }
  function renderBar() {
    const bar = $('#call-bar'), ch = chan(V.channelId);
    const hide = !V.channelId || V.viewing === V.channelId;
    bar.classList.toggle('d-none', hide);
    if (hide) return bar.replaceChildren();
    bar.replaceChildren(el('div', { class: 'call-bar-title' }, el('strong', { text: '🔊 Em chamada' }), el('span', { text: ch ? `#${ch.name}` : '' })),
      el('div', { class: 'call-bar-btns' }, ...buttons(true)));
  }
  function render(ch) {
    V.viewing = ch?.id ?? null;
    const inThis = !!ch && V.channelId === ch.id;
    $('#tiles').classList.toggle('d-none', !inThis);
    $('#call-controls').classList.toggle('d-none', !inThis);
    const prompt = $('#call-prompt');
    prompt.classList.toggle('d-none', inThis || !ch);
    if (ch && !inThis) {
      const who = (S.voice[ch.id] || []).map(p => p.username);
      prompt.replaceChildren(el('h2', { text: `🔊 ${ch.name}` }),
        el('p', { text: who.length ? `Na chamada: ${who.join(', ')}` : 'Ninguém na chamada.' }),
        el('button', { class: 'btn btn-accent', type: 'button', text: V.channelId ? 'Mudar para esta chamada' : 'Entrar na chamada', onclick: () => join(ch.id, ch.server_id) }));
    }
    renderControls();
  }

  function bind(s) {
    s.on('voice:snapshot', list => { S.voice = {}; list.forEach(c => c.participants.length && (S.voice[c.channelId] = c.participants)); onChange(); });
    s.on('voice:update', ({ channelId, participants }) => { participants.length ? (S.voice[channelId] = participants) : delete S.voice[channelId]; onChange(); });
    s.on('voice:peer-joined', info => {
      if (info.channelId !== V.channelId) return;
      V.roster.set(info.userId, info); ensureTile(info);
      toast(`${info.username} entrou na chamada`); settings.playSound('join');
    });
    s.on('voice:peer-left', ({ channelId, userId }) => {
      if (channelId !== V.channelId) return;
      const name = V.roster.get(userId)?.username;
      closePeer(userId); removeTile(userId); V.roster.delete(userId);
      if (name) { toast(`${name} saiu da chamada`); settings.playSound('leave'); }
    });
    s.on('voice:state', st => {
      if (st.channelId !== V.channelId || st.userId === me()) return;
      V.roster.set(st.userId, { ...V.roster.get(st.userId), ...st }); updateTile(st.userId);
    });
    s.on('voice:signal', onSignal);
    s.on('disconnect', () => {
      if (V.channelId) { teardown(); toast('Ligação perdida: a chamada foi terminada.'); }
      S.voice = {}; onChange();
    });
  }

  return { bind, join, leave, render, renderBar, applyAudio, serverId: () => V.serverId, inCall: () => V.channelId };
}
