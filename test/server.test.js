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

test('music folder is listed for the player', async () => {
  const { server, io: serverIo } = createApp({ botDelay: 15, claimMs: 500, autoNextMs: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/music`);
    const body = await res.json();
    assert.ok(body.tracks.some((track) => track.name === 'happy.mp4' && track.label === 'happy'));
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
