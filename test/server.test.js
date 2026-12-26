const test = require('node:test');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { createApp } = require('../src/server');

test('a ninth room is refused when eight tables are open', async () => {
  const { server, io: serverIo } = createApp({ botDelay: 15, claimMs: 500, autoNextMs: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const sockets = [];
  function connect() {
    const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
    sockets.push(socket);
    return new Promise((resolve) => socket.on('connect', () => resolve(socket)));
  }
  function ask(socket, event, data) {
    return new Promise((resolve) => socket.emit(event, data, resolve));
  }
  try {
    const hosts = [];
    for (let i = 0; i < 8; i += 1) {
      const socket = await connect();
      const created = await ask(socket, 'createRoom', { name: `桌${i}`, token: `cap-${i}` });
      assert.equal(created.ok, true);
      hosts.push(created.code);
    }
    const extra = await connect();
    const blocked = await ask(extra, 'quickStart', { name: '后来', token: 'cap-extra' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error, '桌子满了');
    const joined = await ask(extra, 'joinRoom', { name: '后来', token: 'cap-extra', code: hosts[0] });
    assert.equal(joined.ok, true);
  } finally {
    for (const socket of sockets) socket.close();
    serverIo.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('chat stays inside the same room', async () => {
  const { server, io: serverIo } = createApp({ botDelay: 15, claimMs: 500, autoNextMs: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const sockets = [];
  function connect() {
    const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
    sockets.push(socket);
    return new Promise((resolve) => socket.on('connect', () => resolve(socket)));
  }
  function ask(socket, event, data) {
    return new Promise((resolve) => socket.emit(event, data, resolve));
  }
  function nextChat(socket, text) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`did not see chat: ${text}`)), 2000);
      const onState = (snapshot) => {
        if (!(snapshot.chat || []).some((msg) => msg.text === text)) return;
        clearTimeout(timer);
        socket.off('state', onState);
        resolve(snapshot);
      };
      socket.on('state', onState);
    });
  }
  try {
    const host = await connect();
    const guest = await connect();
    const other = await connect();
    const created = await ask(host, 'createRoom', { name: '房主', token: 'chat-host' });
    assert.equal(created.ok, true);
    const joined = await ask(guest, 'joinRoom', { name: '客人', token: 'chat-guest', code: created.code });
    assert.equal(joined.ok, true);
    const elsewhere = await ask(other, 'createRoom', { name: '别桌', token: 'chat-other' });
    assert.equal(elsewhere.ok, true);

    const outsider = await ask(other, 'chat', { text: '不该串桌' });
    assert.equal(outsider.ok, true);
    const guestSaw = nextChat(guest, '你好 桌');
    const sent = await ask(host, 'chat', { text: '  你好  <桌>  ' });
    assert.equal(sent.ok, true);
    const heard = await guestSaw;
    assert.equal(heard.chat.at(-1).text, '你好 桌');
    assert.equal(heard.chat.at(-1).name, '房主');
    assert.equal(heard.chat.some((msg) => msg.text === '不该串桌'), false);

    const otherState = await new Promise((resolve) => {
      other.once('state', resolve);
      other.emit('setLaizi', { on: false });
    });
    assert.equal((otherState.chat || []).some((msg) => msg.text === '你好 桌'), false);
    assert.equal((otherState.chat || []).some((msg) => msg.text === '不该串桌'), true);

    const blank = await ask(guest, 'chat', { text: '   ' });
    assert.equal(blank.ok, false);
    const stranger = await connect();
    const blocked = await ask(stranger, 'chat', { text: '路过' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error, '不在房间里');
  } finally {
    for (const socket of sockets) socket.close();
    serverIo.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('music folder is listed for the player', async () => {
  const { server, io: serverIo } = createApp({ botDelay: 15, claimMs: 500, autoNextMs: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/music`);
    const body = await res.json();
    assert.ok(body.tracks.some((track) => track.label === 'happy' && /\.(m4a|mp4)$/.test(track.name)));
  } finally {
    serverIo.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('players on the local server can finish a round', async () => {
  const { server, io: serverIo } = createApp({ botDelay: 15, claimMs: 500, autoNextMs: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });

  try {
    const end = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the round did not finish')), 20000);
      let last = '';
      let sawHand = false;
      socket.on('connect', () => {
        socket.emit('quickStart', { name: '测试', token: 'player-test-1' }, (res) => {
          if (!res?.ok) reject(new Error(res?.error || 'quick start failed'));
        });
      });
      socket.on('state', (snapshot) => {
        if (snapshot.phase === 'lobby') return;
        const self = snapshot.players.find((player) => player.seat === snapshot.yourSeat);
        if (self?.hand) {
          sawHand = true;
          assert.equal(self.hand.length + (self.drawn ? 1 : 0), self.handCount);
          for (const other of snapshot.players) {
            if (other.seat !== snapshot.yourSeat && snapshot.phase === 'playing') {
              assert.equal(other.hand, null);
            }
          }
        }
        if (snapshot.phase === 'roundEnd') {
          clearTimeout(timer);
          assert.equal(sawHand, true);
          resolve(snapshot);
          return;
        }
        const key = [
          snapshot.subphase,
          snapshot.current,
          self?.drawn?.id,
          (self?.hand || []).map((tile) => tile.id).join(','),
          (snapshot.yourActions || []).map((action) => action.type).join(','),
        ].join('|');
        if (key === last) return;
        last = key;
        if ((snapshot.yourActions || []).some((action) => action.type === 'hu')) {
          socket.emit('action', { type: 'hu' });
          return;
        }
        if (!snapshot.yourTurn && (snapshot.yourActions || []).some((action) => action.type === 'pass')) {
          socket.emit('action', { type: 'pass' });
          return;
        }
        if (snapshot.yourTurn) {
          const tileId = self?.drawn?.id || self?.hand?.[0]?.id;
          if (tileId) socket.emit('discard', { tileId });
        }
      });
    });
    assert.equal(end.players.length, 4);
    assert.equal(end.players.reduce((sum, player) => sum + player.score, 0), 0);
    assert.ok(end.result.draw || end.result.winnerName);
  } finally {
    socket.close();
    serverIo.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
