(() => {
  const socket = io();
  const app = document.getElementById('app');

  const store = {
    get(key) {
      try { return localStorage.getItem(key); } catch { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); } catch { /* private mode */ }
    },
    del(key) {
      try { localStorage.removeItem(key); } catch { /* private mode */ }
    },
  };

  let token = store.get('mj-token');
  if (!token) {
    token = (crypto.randomUUID && crypto.randomUUID()) || `mj-${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    store.set('mj-token', token);
  }

  let state = null;
  let name = store.get('mj-name') || '';
  let ips = [];
  let port = location.port || '3000';
  let selectedId = null;
  let toast = '';
  let toastTimer = 0;
  let rulesOpen = false;
  let joinOpen = false;
  let hintsOn = store.get('mj-hints') !== '0';
  let soundOn = store.get('mj-sound') !== '0';
  let wantLaizi = store.get('mj-laizi') === '1';
  let tracks = [];
  let trackName = store.get('mj-music') || '';
  let musicVolume = storedVolume();
  let musicOpen = false;
  let musicEl = null;
  let chatOpen = false;
  let chatDraft = '';
  let chatSeen = 0;
  let chatFocus = false;
  let chatStick = true;
  let suppress = false;
  let heard = false;
  let audioCtx = null;
  const speechQueue = [];
  let speechBusy = false;

  const NUM = '一二三四五六七八九';
  const HONOR = {
    1: ['东', '#c0392b'],
    2: ['南', '#1d6fb8'],
    3: ['西', '#1e8a43'],
    4: ['北', '#222222'],
    5: ['中', '#d01414'],
    6: ['發', '#178a45'],
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function showToast(message) {
    toast = message;
    clearTimeout(toastTimer);
    render();
    toastTimer = setTimeout(() => {
      toast = '';
      const node = document.querySelector('.toast');
      if (node) node.remove();
    }, 2400);
  }

  function audioContext() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function tone(freq, dur, type = 'sine', gain = 0.04) {
    if (!soundOn) return;
    try {
      const ctx = audioContext();
      if (!ctx) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      amp.gain.setValueAtTime(gain, t);
      amp.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(amp).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur);
    } catch { /* audio is optional */ }
  }

  function chineseVoice() {
    const voices = window.speechSynthesis?.getVoices?.() || [];
    return voices.find((voice) => voice.lang === 'zh-CN')
      || voices.find((voice) => /^zh/i.test(voice.lang))
      || null;
  }

  function spokenTile(tile) {
    if (!tile) return '';
    if (tile.suit === 'z') {
      return ['东风', '南风', '西风', '北风', '红中', '发财', '白板'][tile.rank - 1] || tile.name || '';
    }
    return tile.name || '';
  }

  function pumpSpeech() {
    if (speechBusy || !speechQueue.length || !window.speechSynthesis) return;
    const utter = new SpeechSynthesisUtterance(speechQueue.shift());
    utter.lang = 'zh-CN';
    utter.rate = 1.05;
    const voice = chineseVoice();
    if (voice) utter.voice = voice;
    speechBusy = true;
    setMusicDuck(true);
    utter.onend = () => {
      speechBusy = false;
      if (!speechQueue.length) setMusicDuck(false);
      pumpSpeech();
    };
    utter.onerror = () => {
      speechBusy = false;
      if (!speechQueue.length) setMusicDuck(false);
      pumpSpeech();
    };
    try { window.speechSynthesis.resume(); } catch { /* iOS can pause speech */ }
    window.speechSynthesis.speak(utter);
  }

  function speakText(text) {
    if (!soundOn || !text || !window.speechSynthesis) return;
    speechQueue.push(text);
    if (speechQueue.length > 4) speechQueue.splice(0, speechQueue.length - 1);
    pumpSpeech();
  }

  function speakTile(tile) {
    speakText(spokenTile(tile));
  }

  function stopSpeech() {
    speechQueue.length = 0;
    speechBusy = false;
    setMusicDuck(false);
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  }

  function storedVolume() {
    const saved = store.get('mj-music-volume');
    if (saved == null || saved === '') return 30;
    const raw = Number(saved);
    if (!Number.isFinite(raw)) return 30;
    return Math.min(100, Math.max(0, Math.round(raw)));
  }

  function applyMusicVolume() {
    if (!musicEl) return;
    const level = musicVolume / 100;
    musicEl.volume = speechBusy ? level * 0.25 : level;
  }

  function setMusicDuck() {
    applyMusicVolume();
  }

  function ensureMusicEl() {
    if (musicEl) return musicEl;
    musicEl = document.createElement('video');
    musicEl.loop = true;
    musicEl.playsInline = true;
    musicEl.setAttribute('playsinline', '');
    musicEl.setAttribute('webkit-playsinline', 'true');
    musicEl.preload = 'auto';
    musicEl.setAttribute('aria-hidden', 'true');
    musicEl.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(musicEl);
    return musicEl;
  }

  function playCurrent() {
    if (!soundOn || !trackName) {
      if (musicEl) musicEl.pause();
      return;
    }
    const player = ensureMusicEl();
    applyMusicVolume();
    if (player.dataset.file !== trackName) {
      player.dataset.file = trackName;
      player.src = `/music/${encodeURIComponent(trackName)}`;
    }
    const attempt = player.play();
    if (attempt && attempt.catch) attempt.catch(() => {});
  }

  function refreshMusic() {
    return fetch('/api/music')
      .then((res) => res.json())
      .then((data) => {
        tracks = data.tracks || [];
        if (trackName && !tracks.some((track) => track.name === trackName)) {
          trackName = '';
          store.del('mj-music');
        }
        if (!trackName && tracks.length) {
          trackName = tracks[0].name;
          store.set('mj-music', trackName);
        }
        startMusicIfReady();
      })
      .catch(() => {});
  }

  function startMusicIfReady() {
    if (!musicArmed || !soundOn || !trackName) return;
    if (!musicEl || musicEl.paused) playCurrent();
  }

  function chooseTrack(name) {
    trackName = name;
    store.set('mj-music', name);
    musicOpen = false;
    if (!soundOn) {
      soundOn = true;
      store.set('mj-sound', '1');
    }
    playCurrent();
    render();
  }

  let musicArmed = false;
  let audioUnlocked = false;

  function unlockAudio() {
    musicArmed = true;
    try {
      const ctx = audioContext();
      if (ctx) {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
      }
    } catch { /* audio is optional */ }
    if (!audioUnlocked && window.speechSynthesis) {
      audioUnlocked = true;
      try {
        const warm = new SpeechSynthesisUtterance(' ');
        warm.volume = 0;
        warm.lang = 'zh-CN';
        window.speechSynthesis.speak(warm);
      } catch { /* speech is optional */ }
    } else {
      audioUnlocked = true;
    }
    startMusicIfReady();
  }

  document.addEventListener('pointerdown', unlockAudio, true);
  document.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
  document.addEventListener('keydown', unlockAudio, true);

  refreshMusic();

  if (window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
    window.speechSynthesis.getVoices();
  }

  function noteSounds(prev, next) {
    if (!heard) {
      heard = true;
      return;
    }
    if (!prev) return;
    const prevDiscard = prev.lastDiscard?.tile?.id;
    const nextDiscard = next.lastDiscard?.tile?.id;
    if (nextDiscard && nextDiscard !== prevDiscard) speakTile(next.lastDiscard.tile);
    for (const player of next.players || []) {
      const before = (prev.players || []).find((item) => item.seat === player.seat);
      const melds = player.melds || [];
      if (melds.length <= (before?.melds?.length || 0)) continue;
      const meld = melds[melds.length - 1];
      const tile = (meld.tiles || []).find((item) => item && item.called) || (meld.tiles || []).find(Boolean);
      if (meld.type === 'chi' || meld.type === 'pong') {
        speakText(`${meld.type === 'chi' ? '吃' : '碰'}${spokenTile(tile)}`);
      } else if (meld.type === 'mingkong' || meld.type === 'ankong') {
        speakText(tile ? `杠${spokenTile(tile)}` : '杠');
      }
    }
    const prevLog = prev.log?.[prev.log.length - 1]?.text || '';
    const nextLog = next.log?.[next.log.length - 1]?.text || '';
    const added = nextLog !== prevLog ? /补杠\s*(\S+)/.exec(nextLog) : null;
    if (added) {
      const honor = { 东: '东风', 南: '南风', 西: '西风', 北: '北风', 中: '红中', 發: '发财', 白: '白板' };
      speakText(`杠${honor[added[1]] || added[1]}`);
    }
    if (nextLog && nextLog !== prevLog) {
      if (/胡|自摸/.test(nextLog)) {
        [523, 659, 784, 1046].forEach((freq, i) => setTimeout(() => tone(freq, 0.18, 'sine', 0.05), i * 90));
      } else if (/吃|碰|杠/.test(nextLog)) {
        tone(220, 0.07, 'square', 0.025);
        setTimeout(() => tone(180, 0.08, 'square', 0.02), 60);
      } else {
        tone(150, 0.045, 'triangle', 0.03);
      }
    } else if (!prev.yourTurn && next.yourTurn) {
      tone(523, 0.08, 'sine', 0.04);
      setTimeout(() => tone(659, 0.1, 'sine', 0.035), 90);
    }
  }

  function sideOf(seat) {
    return ['self', 'right', 'top', 'left'][(seat - state.yourSeat + 4) % 4];
  }

  function me() {
    return state.players.find((player) => player.seat === state.yourSeat);
  }

  function urls() {
    const hostPort = port && String(port) !== '80' ? `:${port}` : '';
    if (ips.length) return ips.map((ip) => `http://${ip}${hostPort}`);
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') return [];
    return [`${location.protocol}//${location.host}`];
  }

  socket.on('hello', (info) => {
    ips = info.ips || [];
    port = info.port || port;
    if (!state) render();
  });

  socket.on('connect', () => {
    const code = store.get('mj-room');
    if (!code) {
      if (!state) render();
      return;
    }
    socket.emit('joinRoom', { code, name: store.get('mj-name') || name || '玩家', token }, (res) => {
      if (!res?.ok) {
        store.del('mj-room');
        if (!state) render();
      }
    });
  });

  socket.on('disconnect', () => {
    if (state) showToast('连接断开，正在重连…');
  });

  socket.on('state', (next) => {
    if (suppress) return;
    const prev = state;
    if (state && next.code === state.code && next.subphase === state.subphase && next.claim?.tile?.id !== state.claim?.tile?.id) {
      selectedId = null;
    }
    state = next;
    if (next.code) store.set('mj-room', next.code);
    document.title = `麻将 · ${next.code}`;
    if (chatOpen) markChatSeen();
    noteSounds(prev, next);
    render();
  });

  function send(event, data, onError) {
    if (!socket.connected) {
      showToast('还没连上，请稍等');
      return;
    }
    socket.emit(event, data, (res) => {
      if (res && res.ok === false) showToast(res.error || '没有完成');
      if (onError) onError(res);
    });
  }

  function rememberName(value) {
    name = value.trim().slice(0, 12);
    store.set('mj-name', name);
    return name || '玩家';
  }

  function playerName() {
    const input = document.querySelector('#player-name');
    return rememberName(input ? input.value : name);
  }

  function createRoom() {
    send('createRoom', { name: playerName(), token, laizi: wantLaizi });
  }

  function quickStart() {
    send('quickStart', { name: playerName(), token, laizi: wantLaizi });
  }

  function joinRoom() {
    const code = (document.querySelector('#room-code')?.value || '').trim().toUpperCase();
    if (code.length < 4) {
      showToast('请输入四位房间号');
      return;
    }
    send('joinRoom', { code, name: playerName(), token });
  }

  function leaveRoom() {
    suppress = true;
    socket.emit('leaveRoom', {}, () => {
      state = null;
      chatOpen = false;
      chatDraft = '';
      chatSeen = 0;
      chatFocus = false;
      store.del('mj-room');
      document.title = '麻将 · Mahjong';
      render();
      setTimeout(() => { suppress = false; }, 600);
    });
  }

  function markChatSeen() {
    const list = state?.chat || [];
    if (list.length) chatSeen = list[list.length - 1].id;
  }

  function chatUnread() {
    if (!state || chatOpen) return 0;
    return (state.chat || []).filter((msg) => msg.id > chatSeen && msg.seat !== state.yourSeat).length;
  }

  function captureChatUi() {
    if (!chatOpen) return;
    const input = document.querySelector('#chat-text');
    const list = document.querySelector('.chat-list');
    if (input) {
      chatDraft = input.value;
      chatFocus = document.activeElement === input;
    }
    if (list) chatStick = list.scrollHeight - list.scrollTop - list.clientHeight < 28;
  }

  function restoreChatUi() {
    if (!chatOpen) return;
    const input = document.querySelector('#chat-text');
    const list = document.querySelector('.chat-list');
    if (input) {
      input.value = chatDraft;
      if (chatFocus) {
        input.focus();
        const end = chatDraft.length;
        input.setSelectionRange(end, end);
      }
    }
    if (list && chatStick) list.scrollTop = list.scrollHeight;
  }

  function sendChat() {
    const text = chatDraft.trim();
    if (!text) return;
    send('chat', { text }, (res) => {
      if (res?.ok) {
        chatDraft = '';
        const input = document.querySelector('#chat-text');
        if (input) input.value = '';
        chatFocus = true;
        chatStick = true;
        render();
      }
    });
  }

  function chatPanel() {
    const panel = el('div', 'chat-pop');
    const list = el('div', 'chat-list');
    for (const msg of state.chat || []) {
      const line = el('div', `chat-line${msg.seat === state.yourSeat ? ' mine' : ''}`);
      line.append(el('b', null, msg.name));
      line.append(el('span', null, msg.text));
      list.append(line);
    }
    panel.append(list);
    const form = el('form', 'chat-form');
    const input = el('input');
    input.id = 'chat-text';
    input.maxLength = 40;
    input.placeholder = '说一句';
    input.autocomplete = 'off';
    input.value = chatDraft;
    input.addEventListener('input', () => { chatDraft = input.value; });
    const go = el('button', 'primary', '发送');
    go.type = 'submit';
    form.append(input, go);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      chatDraft = input.value;
      sendChat();
    });
    panel.append(form);
    panel.addEventListener('pointerdown', (event) => event.stopPropagation());
    return panel;
  }

  function chooseTile(tile) {
    if (!state.yourTurn) return;
    if (selectedId !== tile.id) {
      selectedId = tile.id;
      render();
      return;
    }
    selectedId = null;
    send('discard', { tileId: tile.id });
  }

  function pip(x, y, r, color) {
    const ring = (r * 0.58).toFixed(2);
    const core = (r * 0.3).toFixed(2);
    return `<g>
      <circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>
      <circle cx="${x}" cy="${y}" r="${ring}" fill="#fffaf2"/>
      <circle cx="${x}" cy="${y}" r="${core}" fill="${color}"/>
      <circle cx="${(x - r * 0.28).toFixed(2)}" cy="${(y - r * 0.32).toFixed(2)}" r="${(r * 0.16).toFixed(2)}" fill="rgba(255,255,255,0.75)"/>
    </g>`;
  }

  function dotsSVG(rank) {
    const blue = '#1d5eae';
    const red = '#d01818';
    const spots = {
      1: [[20, 28, 9, red]],
      2: [[20, 15, 4.6, blue], [20, 41, 4.6, blue]],
      3: [[28, 13, 4.2, blue], [20, 28, 4.4, red], [12, 43, 4.2, blue]],
      4: [[12, 15, 4.2, blue], [28, 15, 4.2, blue], [12, 41, 4.2, blue], [28, 41, 4.2, blue]],
      5: [[12, 13, 3.8, blue], [28, 13, 3.8, blue], [20, 28, 4.2, red], [12, 43, 3.8, blue], [28, 43, 3.8, blue]],
      6: [[13, 12, 3.6, blue], [27, 12, 3.6, blue], [13, 28, 3.6, blue], [27, 28, 3.6, blue], [13, 44, 3.6, blue], [27, 44, 3.6, blue]],
      7: [[13, 11, 3.3, blue], [27, 11, 3.3, blue], [13, 23, 3.3, blue], [27, 23, 3.3, blue], [20, 34, 3.6, red], [13, 45, 3.3, blue], [27, 45, 3.3, blue]],
      8: [[13, 10, 3.15, blue], [27, 10, 3.15, blue], [13, 22, 3.15, blue], [27, 22, 3.15, blue], [13, 34, 3.15, blue], [27, 34, 3.15, blue], [13, 46, 3.15, blue], [27, 46, 3.15, blue]],
      9: [[12, 11, 3.05, blue], [20, 11, 3.05, red], [28, 11, 3.05, blue], [12, 28, 3.05, blue], [20, 28, 3.25, red], [28, 28, 3.05, blue], [12, 45, 3.05, blue], [20, 45, 3.05, red], [28, 45, 3.05, blue]],
    };
    const body = spots[rank].map(([x, y, r, fill]) => pip(x, y, r, fill)).join('');
    return `<svg viewBox="0 0 40 56">${body}</svg>`;
  }

  function stick(x, y, w, h) {
    const cap = Math.max(1.5, Math.min(2.6, h * 0.1));
    const seams = h >= 22 ? [0.34, 0.66] : [0.5];
    const joints = seams.map((t) => {
      const jy = (y + h * t - 0.7).toFixed(2);
      return `<rect x="${(x - 0.35).toFixed(2)}" y="${jy}" width="${(w + 0.7).toFixed(2)}" height="1.6" rx="0.5" fill="#084422"/>
        <rect x="${(x + 0.35).toFixed(2)}" y="${(Number(jy) + 0.4).toFixed(2)}" width="${Math.max(0.4, w - 0.7).toFixed(2)}" height="0.5" fill="#f3ffe6"/>`;
    }).join('');
    return `<g>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${(w / 2).toFixed(2)}" fill="#17843c"/>
      <rect x="${(x + w * 0.58).toFixed(2)}" y="${y + 1}" width="${Math.max(0.6, w * 0.2).toFixed(2)}" height="${Math.max(0, h - 2)}" fill="#0c5a28" opacity="0.45"/>
      <rect x="${(x + w * 0.14).toFixed(2)}" y="${y + 1.1}" width="${Math.max(0.5, w * 0.24).toFixed(2)}" height="${Math.max(0, h - 2.2)}" rx="0.6" fill="#c6f59a"/>
      <rect x="${(x - 0.25).toFixed(2)}" y="${y}" width="${(w + 0.5).toFixed(2)}" height="${cap}" rx="0.6" fill="#d41818"/>
      <rect x="${(x - 0.25).toFixed(2)}" y="${(y + h - cap).toFixed(2)}" width="${(w + 0.5).toFixed(2)}" height="${cap}" rx="0.6" fill="#d41818"/>
      ${joints}
    </g>`;
  }

  function bambooSVG(rank) {
    if (rank === 1) {
      return `<svg viewBox="0 0 40 56">
        ${stick(4, 7, 7.2, 42)}
        <path d="M18 38 C16 30 22 24 28 26 C34 28 36 34 32 40 C28 46 20 46 18 38 Z" fill="#17843c"/>
        <circle cx="30" cy="24" r="4.4" fill="#17843c"/>
        <polygon points="33.4,23.2 39,21.2 33.6,26.6" fill="#e6b02a"/>
        <circle cx="31.3" cy="23.1" r="0.85" fill="#1b1b1b"/>
        <ellipse cx="24" cy="34" rx="3.4" ry="2.1" fill="#b6ee86" transform="rotate(-24 24 34)"/>
        <path d="M19 33 C14 26 16 22 12 18" fill="none" stroke="#0c5a28" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M19 36 C13 40 12 46 8 48" fill="none" stroke="#0c5a28" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M25 43 L23 48 M25 43 L27 48" fill="none" stroke="#c4892a" stroke-width="1.1" stroke-linecap="round"/>
      </svg>`;
    }
    const parts = {
      2: [stick(12, 10, 5, 36), stick(23, 10, 5, 36)],
      3: [stick(8, 10, 4.5, 36), stick(17.5, 10, 4.5, 36), stick(27, 10, 4.5, 36)],
      4: [stick(10, 8, 5, 16), stick(24, 8, 5, 16), stick(10, 30, 5, 16), stick(24, 30, 5, 16)],
      5: [stick(10, 6, 4.5, 12), stick(24, 6, 4.5, 12), stick(17, 22, 6, 12), stick(10, 38, 4.5, 12), stick(24, 38, 4.5, 12)],
      6: [stick(8, 7, 4, 16), stick(17, 7, 4, 16), stick(26, 7, 4, 16), stick(8, 32, 4, 16), stick(17, 32, 4, 16), stick(26, 32, 4, 16)],
      7: [stick(8, 5, 4, 12), stick(17, 5, 4, 12), stick(26, 5, 4, 12), stick(17, 22, 5, 12), stick(8, 38, 4, 12), stick(17, 38, 4, 12), stick(26, 38, 4, 12)],
      8: [stick(8, 5, 3.6, 10), stick(16, 5, 3.6, 10), stick(24, 5, 3.6, 10), stick(12, 22, 3.6, 10), stick(22, 22, 3.6, 10), stick(8, 40, 3.6, 10), stick(16, 40, 3.6, 10), stick(24, 40, 3.6, 10)],
      9: [stick(7, 5, 3.4, 10), stick(15, 5, 3.4, 10), stick(23, 5, 3.4, 10), stick(7, 22, 3.4, 10), stick(15, 22, 3.4, 10), stick(23, 22, 3.4, 10), stick(7, 40, 3.4, 10), stick(15, 40, 3.4, 10), stick(23, 40, 3.4, 10)],
    };
    return `<svg viewBox="0 0 40 56">${parts[rank].join('')}</svg>`;
  }

  function face(tile) {
    const node = el('div', 'face');
    if (tile.suit === 'm') {
      node.classList.add('char');
      node.style.color = tile.rank === 1 || tile.rank === 9 ? '#c5161d' : '#1c1c1c';
      node.append(el('span', 'num', NUM[tile.rank - 1]), el('span', 'suit', '萬'));
      return node;
    }
    if (tile.suit === 'z' && tile.rank === 7) {
      node.innerHTML = `<svg viewBox="0 0 40 56">
        <rect x="7" y="10" width="26" height="36" rx="2.5" fill="#f4f8ff" stroke="#1d4f9e" stroke-width="2.4"/>
        <rect x="11.5" y="14.5" width="17" height="27" rx="1.5" fill="none" stroke="#1d4f9e" stroke-width="1.3"/>
      </svg>`;
      return node;
    }
    if (tile.suit === 'z') {
      const [glyph, color] = HONOR[tile.rank];
      node.classList.add('char', 'seal');
      node.style.color = color;
      node.append(el('span', 'honor', glyph));
      return node;
    }
    node.innerHTML = tile.suit === 'p' ? dotsSVG(tile.rank) : bambooSVG(tile.rank);
    return node;
  }

  function tileNode(tile, options = {}) {
    const node = el(options.playable ? 'button' : 'div', 'tile');
    if (options.playable) node.type = 'button';
    if (options.small) node.classList.add('small');
    if (options.discard) node.classList.add('discard');
    if (options.hero) node.classList.add('hero');
    if (!tile || options.back) {
      node.classList.add('back');
      return node;
    }
    node.dataset.id = tile.id;
    node.title = tile.name || '';
    node.setAttribute('aria-label', tile.name || '牌');
    node.append(face(tile));
    if (options.called) node.classList.add('called');
    if (options.fresh) node.classList.add('fresh');
    if (options.winner) node.classList.add('winner');
    if (options.playable) {
      node.classList.add('playable');
      if (selectedId === tile.id) node.classList.add('selected');
      node.addEventListener('click', () => chooseTile(tile));
    }
    if (options.chiPick) node.classList.add('chi-pick');
    if (state?.laizi && tile.index === 31) node.classList.add('laizi');
    if (options.hint?.best && hintsOn) node.classList.add('best');
    if (options.hint?.waits?.length && hintsOn) node.append(el('i', 'ting-mark', '听'));
    return node;
  }

  function tileFromIndex(index, name) {
    let suit;
    let rank;
    if (index < 9) {
      suit = 'm';
      rank = index + 1;
    } else if (index < 18) {
      suit = 's';
      rank = index - 8;
    } else if (index < 27) {
      suit = 'p';
      rank = index - 17;
    } else {
      suit = 'z';
      rank = index - 26;
    }
    return { id: `opt-${index}`, suit, rank, index, name: name || '' };
  }

  function chiPickIndexes() {
    const chi = (state.yourActions || []).find((action) => action.type === 'chi');
    if (!chi || chi.options.length < 2) return null;
    const claimed = state.claim?.tile?.index;
    const picked = new Set();
    for (const option of chi.options) {
      for (const index of option.indices) {
        if (index !== claimed) picked.add(index);
      }
    }
    return picked;
  }

  function hintFor(tileId) {
    if (!hintsOn || !state.hints) return null;
    return state.hints.find((hint) => hint.tileId === tileId) || null;
  }

  function meldNodes(melds) {
    const row = el('div', 'melds');
    for (const meld of melds || []) {
      const group = el('div', 'meld');
      for (const tile of meld.tiles) {
        const win = state.result?.winTile && tile && tile.id === state.result.winTile.id;
        group.append(tileNode(tile, { small: true, back: !tile, called: tile?.called, winner: win }));
      }
      row.append(group);
    }
    return row;
  }

  function plate(player) {
    const active = state.phase === 'playing' && player.seat === state.current;
    const node = el('div', `plate${active ? ' active' : ''}`);
    node.append(el('span', 'wind', player.wind));
    node.append(el('span', 'pname', player.name));
    if (player.dealer) node.append(el('span', 'badge dealer', '庄'));
    if (player.isBot) node.append(el('span', 'badge bot', '电脑'));
    if (!player.connected && !player.isBot) node.append(el('span', 'badge', '离线'));
    node.append(el('span', 'score', String(player.score)));
    return node;
  }

  function concealed(player, small) {
    if (player.hand) {
      const row = el('div', small ? 'faces' : 'self-hand');
      const winId = state.result?.winTile?.id;
      for (const tile of player.hand) {
        row.append(tileNode(tile, {
          small,
          playable: !small && state.yourTurn,
          hint: !small ? hintFor(tile.id) : null,
          winner: tile.id === winId,
          chiPick: !small && chiPickIndexes()?.has(tile.index),
        }));
      }
      if (!small && player.drawn) {
        const gap = el('div', 'drawn-gap');
        gap.append(tileNode(player.drawn, {
          playable: state.yourTurn,
          hint: hintFor(player.drawn.id),
          fresh: true,
          winner: player.drawn.id === winId,
        }));
        row.append(gap);
      } else if (small && player.drawn) {
        row.append(tileNode(player.drawn, { small: true, winner: player.drawn.id === winId }));
      }
      return row;
    }
    const backs = el('div', 'backs compact');
    const count = Math.min(player.handCount || 0, 14);
    for (let i = 0; i < count; i += 1) backs.append(tileNode(null, { back: true, small: true }));
    return backs;
  }

  function discardPile(player, side) {
    const pile = el('div', `pile ${side === 'self' ? 'bottom' : side}`);
    const lastId = state.lastDiscard?.tile?.id;
    for (const tile of player.discards) {
      pile.append(tileNode(tile, { discard: true, fresh: tile.id === lastId }));
    }
    return pile;
  }

  function actions() {
    const bar = el('div', 'actions');
    for (const action of state.yourActions || []) {
      if (action.type === 'hu') {
        const button = el('button', 'hu', action.win === 'zimo' ? '自摸' : '胡');
        button.title = 'Win';
        button.addEventListener('click', () => send('action', { type: 'hu' }));
        bar.append(button);
      } else if (action.type === 'anKong' || action.type === 'buGang' || action.type === 'mingKong') {
        const button = el('button', 'kong', action.type === 'buGang'
          ? (action.name ? `补杠 ${action.name}` : '补杠')
          : (action.name ? `杠 ${action.name}` : '杠'));
        button.title = 'Kong';
        button.addEventListener('click', () => send('action', action.type === 'mingKong'
          ? { type: 'mingKong' }
          : { type: action.type, index: action.index }));
        bar.append(button);
      } else if (action.type === 'pong') {
        const button = el('button', 'pong', '碰');
        button.title = 'Pong';
        button.addEventListener('click', () => send('action', { type: 'pong' }));
        bar.append(button);
      } else if (action.type === 'chi') {
        const many = action.options.length > 1;
        const claimed = state.claim?.tile?.index;
        for (const option of action.options) {
          const button = el('button', many ? 'chi chi-set' : 'chi', many ? null : '吃');
          button.title = 'Chi';
          if (many) {
            button.setAttribute('aria-label', option.names.join(''));
            option.indices.forEach((index, i) => {
              button.append(tileNode(tileFromIndex(index, option.names[i]), {
                small: true,
                called: index === claimed,
                fresh: index === claimed,
              }));
            });
          }
          button.addEventListener('click', () => send('action', { type: 'chi', indices: option.indices }));
          bar.append(button);
        }
      } else if (action.type === 'pass') {
        const button = el('button', 'pass', '过');
        button.title = 'Pass';
        button.addEventListener('click', () => send('action', { type: 'pass' }));
        bar.append(button);
      }
    }
    return bar;
  }

  function waitLine() {
    const line = el('div', 'waits');
    if (!state.yourTurn) {
      if (state.claim && state.yourActions?.length) line.append(el('span', null, '请选择吃、碰、杠、胡，或过'));
      else if (state.phase === 'playing') {
        const current = state.players.find((player) => player.seat === state.current);
        line.append(el('span', null, state.subphase === 'discard' ? `等待 ${current?.name || ''} 出牌` : '等待其他玩家'));
      }
      return line;
    }
    line.append(el('span', null, '点一下选牌，再点一次打出'));
    if (hintsOn && selectedId && state.hints) {
      const hint = state.hints.find((item) => item.tileId === selectedId);
      if (hint?.waits?.length) {
        line.append(el('span', 'ting', '听'));
        if (hint.waits.length > 8) line.append(el('span', null, '很多'));
        else for (const wait of hint.waits) line.append(el('span', null, `${wait.name} ×${wait.left}`));
      } else if (hint) {
        line.append(el('span', null, hint.shanten <= 0 ? '打出后听牌' : `打出后还差 ${hint.shanten} 步`));
      }
    }
    return line;
  }

  function chatDock() {
    const dock = el('div', 'chat-dock');
    const unread = chatUnread();
    const chatBtn = el('button', chatOpen || unread ? 'on' : '', '说话');
    if (unread) chatBtn.append(el('span', 'chat-badge', String(unread)));
    chatBtn.addEventListener('click', () => {
      chatOpen = !chatOpen;
      musicOpen = false;
      if (chatOpen) {
        markChatSeen();
        chatFocus = true;
        chatStick = true;
      } else {
        chatFocus = false;
      }
      render();
    });
    dock.append(chatBtn);
    if (chatOpen && !phoneLayout()) dock.append(chatPanel());
    return dock;
  }

  function phoneLayout() {
    return window.matchMedia('(max-width: 720px)').matches;
  }

  function topbar() {
    const bar = el('header', 'topbar');
    if (state) bar.append(chatDock());
    const brand = el('div', 'brand');
    brand.append(el('strong', null, '麻将'));
    brand.append(el('span', null, 'Mahjong'));
    bar.append(brand);
    const meta = el('div', 'top-meta');
    if (state?.phase === 'playing' || state?.phase === 'roundEnd') {
      const turn = state.players.find((player) => player.seat === state.current);
      meta.append(el('span', null, `房间 ${state.code} · 第 ${state.round} 局 · 余 ${state.live}`));
      if (state.phase === 'playing' && turn) {
        meta.append(document.createTextNode(' · '));
        meta.append(el('b', null, state.yourTurn ? '轮到你' : `${turn.name} 出牌`));
      }
    } else if (state?.phase === 'lobby') {
      meta.append(el('span', null, `房间 ${state.code}`));
    }
    bar.append(meta);
    const tools = el('div', 'tools');
    if (state) {
      const hintBtn = el('button', hintsOn ? 'on' : '', '提示');
      hintBtn.addEventListener('click', () => {
        hintsOn = !hintsOn;
        store.set('mj-hints', hintsOn ? '1' : '0');
        render();
      });
      tools.append(hintBtn);
    }
    const soundBtn = el('button', soundOn ? 'on' : '', soundOn ? '声音' : '静音');
    soundBtn.addEventListener('click', () => {
      soundOn = !soundOn;
      store.set('mj-sound', soundOn ? '1' : '0');
      if (soundOn) {
        tone(523, 0.08);
        playCurrent();
      } else {
        stopSpeech();
        if (musicEl) musicEl.pause();
      }
      render();
    });
    const musicBtn = el('button', musicOpen || trackName ? 'on' : '', '音乐');
    musicBtn.addEventListener('click', () => {
      musicOpen = !musicOpen;
      chatOpen = false;
      refreshMusic().then(() => render());
    });
    tools.append(musicBtn);
    const rulesBtn = el('button', null, '规则');
    rulesBtn.addEventListener('click', () => {
      rulesOpen = true;
      chatOpen = false;
      render();
    });
    tools.append(soundBtn, rulesBtn);
    if (musicOpen) tools.append(musicMenu());
    if (state) {
      const leave = el('button', null, '离开');
      leave.addEventListener('click', leaveRoom);
      tools.append(leave);
    }
    bar.append(tools);
    return bar;
  }

  function musicMenu() {
    const menu = el('div', 'music-pop');
    const volume = el('label', 'music-volume');
    volume.append(el('span', null, '小'));
    const slider = el('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.value = String(musicVolume);
    slider.setAttribute('aria-label', '音量');
    slider.addEventListener('input', () => {
      musicVolume = Number(slider.value);
      store.set('mj-music-volume', String(musicVolume));
      applyMusicVolume();
      if (soundOn && trackName && (!musicEl || musicEl.paused)) playCurrent();
    });
    volume.append(slider);
    volume.append(el('span', null, '大'));
    menu.append(volume);
    if (!tracks.length) {
      menu.append(el('div', 'help', '还没有曲子'));
      return menu;
    }
    for (const track of tracks) {
      const button = el('button', track.name === trackName ? 'on' : '', track.label || track.name);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        chooseTrack(track.name);
      });
      menu.append(button);
    }
    return menu;
  }

  function laiziPicker({ on, canEdit, pick }) {
    const box = el('div', 'laizi-pick');
    const off = el('button', on ? '' : 'on', '无赖子');
    const yes = el('button', on ? 'on' : '');
    yes.append(el('span', null, '有赖子'));
    const face = tileNode(tileFromIndex(31, '中'), { small: true });
    face.classList.add('laizi');
    yes.append(face);
    if (canEdit) {
      off.addEventListener('click', () => pick(false));
      yes.addEventListener('click', () => pick(true));
    } else {
      off.disabled = true;
      yes.disabled = true;
    }
    box.append(off, yes);
    return box;
  }

  function renderGate() {
    const page = el('div', 'page');
    page.append(topbar());
    const stage = el('main', 'stage');
    const plaque = el('section', 'plaque');
    plaque.append(el('h1', null, '麻将'));
    plaque.append(el('div', 'sub', '推倒胡  ·  局域网对战'));
    const field = el('label', 'field');
    field.append(el('span', null, '你的名字 Your name'));
    const input = el('input');
    input.id = 'player-name';
    input.maxLength = 12;
    input.placeholder = '玩家';
    input.value = name;
    input.addEventListener('change', () => { name = input.value; });
    field.append(input);
    plaque.append(field);
    plaque.append(laiziPicker({
      on: wantLaizi,
      canEdit: true,
      pick(on) {
        wantLaizi = on;
        store.set('mj-laizi', on ? '1' : '0');
        render();
      },
    }));
    const row = el('div', 'row');
    const create = el('button', 'primary', '创建房间');
    create.append(el('span', 'btn-note', 'Create a room'));
    create.addEventListener('click', createRoom);
    const practice = el('button', 'secondary', '单人练习');
    practice.append(el('span', 'btn-note', 'Play vs computer'));
    practice.addEventListener('click', quickStart);
    row.append(create, practice);
    plaque.append(row);
    const join = el('button', 'ghost', joinOpen ? '收起' : '加入房间 Join with a code');
    join.style.marginTop = '14px';
    join.addEventListener('click', () => {
      joinOpen = !joinOpen;
      render();
    });
    plaque.append(join);
    if (joinOpen) {
      const codeField = el('label', 'field');
      codeField.style.marginTop = '12px';
      codeField.append(el('span', null, '房间号 Room code'));
      const code = el('input');
      code.id = 'room-code';
      code.maxLength = 4;
      code.placeholder = '例如 AB3K';
      code.autocomplete = 'off';
      code.addEventListener('input', () => { code.value = code.value.toUpperCase(); });
      code.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') joinRoom();
      });
      codeField.append(code);
      plaque.append(codeField);
      const go = el('button', 'primary', '加入');
      go.addEventListener('click', joinRoom);
      plaque.append(go);
    }
    stage.append(plaque);
    stage.style.alignItems = 'center';
    stage.style.justifyContent = 'center';
    page.append(stage);
    return page;
  }

  function renderLobby() {
    const page = el('div', 'page');
    page.append(topbar());
    const stage = el('main', 'stage');
    stage.style.alignItems = 'center';
    stage.style.justifyContent = 'center';
    const card = el('section', 'card');
    card.append(el('div', 'help', '把下面的地址发给同一 Wi-Fi 里的朋友，再告诉他们房间号。'));
    card.append(el('div', 'help', 'Share this address with people on the same Wi-Fi, then give them the room code.'));
    const list = el('div', 'url-box');
    const addresses = urls();
    if (!addresses.length) {
      list.append(el('div', 'help', '没有发现局域网地址。这台电脑连上 Wi-Fi 后，其他人才能加入。'));
    }
    for (const url of addresses) {
      const box = el('input');
      box.readOnly = true;
      box.value = url;
      box.addEventListener('focus', () => box.select());
      list.append(box);
    }
    card.append(list);
    card.append(el('div', 'code', state.code));
    const seats = el('div', 'seats');
    for (let i = 0; i < 4; i += 1) {
      const player = state.players[i];
      const seat = el('div', `seat${player ? ' filled' : ''}`);
      if (!player) {
        seat.append(el('div', 'who', '空位'));
        seat.append(el('div', 'meta', 'Waiting'));
      } else {
        seat.append(el('div', 'who', player.name));
        const bits = [player.isHost ? '房主' : '玩家', player.isBot ? '电脑' : '真人'];
        if (!player.connected && !player.isBot) bits.push('离线');
        if (player.score) bits.push(`${player.score} 分`);
        seat.append(el('div', 'meta', bits.join(' · ')));
      }
      seats.append(seat);
    }
    card.append(seats);
    const host = state.players.some((player) => player.seat === state.yourSeat && player.isHost);
    card.append(laiziPicker({
      on: !!state.laizi,
      canEdit: host,
      pick(on) { send('setLaizi', { on }); },
    }));
    const row = el('div', 'row');
    const add = el('button', 'secondary', '添加电脑');
    add.append(el('span', 'btn-note', 'Fill an empty seat'));
    add.disabled = state.players.length >= 4;
    add.addEventListener('click', () => send('addBot', {}));
    const start = el('button', 'primary', '开始');
    start.append(el('span', 'btn-note', 'Start the round'));
    start.disabled = state.players.length < 4;
    start.addEventListener('click', () => send('start', {}));
    row.append(add, start);
    card.append(row);
    stage.append(card);
    page.append(stage);
    return page;
  }

  function renderTable() {
    const page = el('div', 'page');
    page.append(topbar());
    const stage = el('main', 'stage');
    const felt = el('div', 'felt');
    const center = el('div', 'center');
    const compass = el('div', 'compass');
    const windSide = { self: 's', right: 'e', top: 'n', left: 'w' };
    for (const player of state.players) {
      const spot = el('span', windSide[sideOf(player.seat)] || '', player.wind);
      if (player.seat === state.current && state.phase === 'playing') spot.classList.add('hot');
      compass.append(spot);
    }
    center.append(compass);
    if (state.laizi) {
      const mark = el('div', 'laizi-mark');
      const face = tileNode(tileFromIndex(31, '中'), { small: true });
      face.classList.add('laizi');
      mark.append(face);
      mark.append(el('span', null, '赖'));
      center.append(mark);
    }
    center.append(el('div', 'wall-count', state.live == null ? '' : `余 ${state.live}`));
    if (state.lastDiscard) {
      const from = state.players.find((player) => player.seat === state.lastDiscard.seat);
      const call = el('div', 'last-call');
      call.append(el('div', 'who', `${from?.name || ''} 打出`));
      call.append(tileNode(state.lastDiscard.tile, { hero: true, fresh: true }));
      center.append(call);
    }
    for (const player of state.players) center.append(discardPile(player, sideOf(player.seat)));
    felt.append(center);

    for (const player of state.players) {
      const side = sideOf(player.seat);
      if (side === 'self') continue;
      const seat = el('div', `opp ${side}`);
      seat.append(plate(player));
      seat.append(concealed(player, true));
      if (player.melds?.length) seat.append(meldNodes(player.melds));
      felt.append(seat);
    }

    const log = el('div', 'log');
    for (const line of (state.log || []).slice(-6)) log.append(el('div', null, line.text));
    felt.append(log);

    const self = el('div', 'self');
    const mine = me();
    self.append(plate(mine));
    if (mine.melds?.length) self.append(meldNodes(mine.melds));
    self.append(concealed(mine, false));
    self.append(waitLine());
    if (state.claimDeadline && state.yourActions?.length) {
      const timer = el('div', 'timer');
      const span = el('span');
      const left = Math.max(0, state.claimDeadline - Date.now());
      span.style.transform = `scaleX(${Math.min(1, left / (state.claimMs || 45000))})`;
      timer.append(span);
      self.append(timer);
    }
    self.append(actions());
    felt.append(self);
    stage.append(felt);
    page.append(stage);
    return page;
  }

  function resultCard() {
    const result = state.result;
    if (!result) return null;
    const back = el('div', 'overlay');
    const card = el('section', 'card');
    if (result.draw) {
      card.append(el('h2', null, '流局'));
      card.append(el('p', 'help', '牌墙摸完了，这一局不计分。庄家继续坐庄。'));
    } else {
      const verb = result.winType === 'zimo' ? '自摸' : result.winType === 'qianggang' ? '抢杠' : '胡了';
      card.append(el('h2', null, `${result.winnerName} ${verb}`));
      if (result.winType !== 'zimo') {
        card.append(el('p', 'help', `${result.fromName} 点炮 · ${result.winTile?.name || ''}`));
      } else if (result.winTile) {
        card.append(el('p', 'help', result.winTile.name));
      }
      const fans = el('div', 'fan-list');
      for (const fan of result.fans || []) fans.append(el('span', null, `${fan.name} ${fan.value}番`));
      card.append(fans);
      const total = result.limited ? `${result.fan}番，按 ${result.capped}番封顶` : `${result.capped}番`;
      const pay = result.winType === 'zimo' ? '另外三家各付' : `${result.fromName} 付`;
      card.append(el('p', 'help', `${total} · ${pay} ${result.points} 分`));
    }
    const scores = el('ul', 'pay-list');
    for (const player of state.players) {
      const item = el('li');
      item.append(el('span', null, `${player.wind} ${player.name}`));
      const delta = result.deltas?.[player.seat] || 0;
      const mark = delta > 0 ? `+${delta}` : String(delta);
      item.append(el('span', delta > 0 ? 'delta-pos' : delta < 0 ? 'delta-neg' : '', `${mark} → ${player.score}`));
      scores.append(item);
    }
    card.append(scores);
    const row = el('div', 'row');
    const next = el('button', 'primary');
    next.append(el('span', null, '下一局'));
    const note = el('span', 'btn-note');
    note.dataset.nextLeft = '1';
    if (state.nextDeadline) {
      note.textContent = `自动开始 ${Math.max(0, Math.ceil((state.nextDeadline - Date.now()) / 1000))}s`;
    }
    next.append(note);
    next.addEventListener('click', () => send('nextRound', {}));
    const backBtn = el('button', 'secondary', '返回大厅');
    backBtn.addEventListener('click', () => send('backToLobby', {}));
    row.append(next, backBtn);
    card.append(row);
    back.append(card);
    back.addEventListener('click', (event) => {
      if (event.target === back) back.remove();
    });
    return back;
  }

  function rulesCard() {
    const back = el('div', 'overlay');
    const card = el('section', 'card');
    card.append(el('h2', null, '规则'));
    const help = el('div', 'help');
    help.append(el('p', null, 'Four-player push-and-win mahjong. Make four sets and a pair. You sit at the bottom. Click a tile once to choose it, and again to discard. Chi only from the player on your left. A win beats a pong, and a pong beats a chi. Self-draw is paid by the other three; a thrown tile is paid by the thrower. Tips use only tiles you can already see.'));
    help.append(el('h3', null, '怎么胡'));
    help.append(el('p', null, '普通胡牌是四组（顺子或刻子）加一对。也可以七对，或十三幺（一九万、一九条、一九筒、东南西北中發白，再加其中一张做将）。'));
    help.append(el('h3', null, '操作'));
    help.append(el('p', null, '吃只能吃上家。碰、杠可以吃任何一家打出的牌。已经碰过的牌，只有自己拿到第四张才能补杠，别人打出来的不能杠。杠之后从牌墙末尾补一张。补杠时别人可以抢杠胡。'));
    help.append(el('p', null, '开局前可以选赖子。选了以后，红中能当成任何牌来胡。红中不能拿去吃、碰、杠。'));
    help.append(el('h3', null, '番数'));
    const table = el('table', 'fans');
    const rows = [
      ['平胡 1', '自摸 1', '门清 1'],
      ['断幺 1', '碰碰胡 2', '七对 2'],
      ['混一色 2', '一条龙 3', '清一色 4'],
      ['豪华七对 4', '小三元 / 小四喜 4', '字一色 6'],
      ['天胡 / 地胡 6', '十三幺 / 大三元 / 大四喜 8', '封顶 6番'],
    ];
    for (const cells of rows) {
      const tr = el('tr');
      for (const cell of cells) tr.append(el('td', null, cell));
      table.append(tr);
    }
    help.append(table);
    help.append(el('p', null, '1番 8分，每多一番翻倍。自摸三家付，点炮一家付。庄家胡牌或流局时连庄。'));
    card.append(help);
    const close = el('button', 'primary', '知道了');
    close.addEventListener('click', () => {
      rulesOpen = false;
      render();
    });
    card.append(close);
    back.append(card);
    back.addEventListener('click', (event) => {
      if (event.target === back) {
        rulesOpen = false;
        render();
      }
    });
    return back;
  }

  function fitHand() {
    const row = document.querySelector('.self-hand');
    if (!row) return;
    row.style.transform = '';
    const available = row.parentElement.clientWidth - 8;
    if (row.scrollWidth > available) {
      row.style.transform = `scale(${available / row.scrollWidth})`;
    }
  }

  function render() {
    captureChatUi();
    const page = !state ? renderGate() : state.phase === 'lobby' ? renderLobby() : renderTable();
    app.replaceChildren(page);
    if (state && chatOpen && phoneLayout()) {
      const bar = page.querySelector('.topbar');
      if (bar) bar.after(chatPanel());
    }
    if (rulesOpen) app.append(rulesCard());
    else if (state?.phase === 'roundEnd') {
      const card = resultCard();
      if (card) app.append(card);
    }
    if (toast) app.append(el('div', 'toast', toast));
    restoreChatUi();
    requestAnimationFrame(fitHand);
  }

  setInterval(() => {
    if (!state) return;
    if (state.claimDeadline) {
      const bar = document.querySelector('.timer > span');
      if (bar) {
        const left = Math.max(0, state.claimDeadline - Date.now());
        bar.style.transform = `scaleX(${Math.min(1, left / (state.claimMs || 45000))})`;
      }
    }
    const note = document.querySelector('[data-next-left]');
    if (note && state.nextDeadline) {
      const left = Math.max(0, Math.ceil((state.nextDeadline - Date.now()) / 1000));
      note.textContent = `自动开始 ${left}s`;
    }
  }, 250);

  setInterval(() => {
    if (!speechBusy || !window.speechSynthesis) return;
    try { window.speechSynthesis.resume(); } catch { /* iOS can pause speech */ }
  }, 5000);

  window.addEventListener('resize', () => {
    if (state) render();
  });

  render();
})();
