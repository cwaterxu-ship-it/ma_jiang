const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Room } = require('./room');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function lanAddresses() {
  const ips = [];
  let nets = {};
  try {
    nets = os.networkInterfaces() || {};
  } catch {
    return ips;
  }
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      const v4 = net.family === 'IPv4' || net.family === 4;
      if (v4 && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

function cleanName(name) {
  const text = String(name || '').replace(/[<>&]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
  return text || '玩家';
}

function makeCode(rooms) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = '';
    for (let i = 0; i < 4; i += 1) code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('Could not allocate a room code');
}

const MUSIC_EXT = new Set(['.mp3', '.m4a', '.mp4', '.wav', '.ogg', '.aac', '.flac', '.webm']);
const MUSIC_RANK = { '.m4a': 0, '.mp3': 1, '.aac': 2, '.wav': 3, '.ogg': 4, '.flac': 5, '.webm': 6, '.mp4': 7 };

function listMusic(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const best = new Map();
  for (const name of names) {
    if (!name || name.startsWith('.')) continue;
    if (name.includes('/') || name.includes('\\')) continue;
    const ext = path.extname(name).toLowerCase();
    if (!MUSIC_EXT.has(ext)) continue;
    const label = path.basename(name, path.extname(name));
    const prev = best.get(label);
    if (!prev || (MUSIC_RANK[ext] ?? 9) < (MUSIC_RANK[path.extname(prev).toLowerCase()] ?? 9)) {
      best.set(label, name);
    }
  }
  return [...best.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'zh'))
    .map(([label, name]) => ({ name, label }));
}

function createApp(opts = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: false } });
  const rooms = new Map();
  const sockets = new Map();
  const roomOpts = {
    autoNextMs: opts.autoNextMs ?? 22000,
    botDelay: opts.botDelay ?? 1800,
    claimMs: opts.claimMs ?? 45000,
  };
  const configuredPort = opts.port || Number(process.env.PORT) || 3000;
  const maxRooms = opts.maxRooms ?? 8;

  const musicDir = path.join(__dirname, '../music');
  app.use(express.static(path.join(__dirname, '../public')));
  app.use('/music', express.static(musicDir));
  app.get('/api/music', (_req, res) => {
    res.json({ tracks: listMusic(musicDir) });
  });
  app.get('/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  function currentPort() {
    const addr = server.address();
    return addr && typeof addr === 'object' ? addr.port : configuredPort;
  }

  function broadcast(room) {
    for (const player of room.players) {
      if (player.isBot) continue;
      const socket = sockets.get(player.id);
      if (socket) socket.emit('state', room.snapshot(player.id));
    }
  }

  function openRoom(code) {
    const room = new Room(code, roomOpts);
    room.onUpdate = () => broadcast(room);
    rooms.set(code, room);
    return room;
  }

  function detach(token, exceptCode) {
    for (const room of [...rooms.values()]) {
      if (room.code === exceptCode) continue;
      const player = room.players.find((item) => item.token === token);
      if (!player) continue;
      sockets.delete(player.id);
      if (room.phase === 'lobby') room.removeFromLobby(player.id);
      else {
        player.connected = false;
        player.left = true;
        room.pushLog(`${player.name} 离开了，电脑代打`);
        room.maybeAuto(player);
        room.onUpdate();
      }
      if (room.humans().length === 0) {
        room.cancelTimers();
        rooms.delete(room.code);
      }
    }
  }

  function reply(ack, payload) {
    if (typeof ack === 'function') ack(payload);
  }

  io.on('connection', (socket) => {
    socket.emit('hello', { ips: lanAddresses(), port: currentPort() });

    socket.on('createRoom', (data = {}, ack) => {
      try {
        const token = String(data.token || '');
        if (!token) return reply(ack, { ok: false, error: '缺少身份' });
        detach(token);
        if (rooms.size >= maxRooms) return reply(ack, { ok: false, error: '桌子满了' });
        const room = openRoom(makeCode(rooms));
        const name = cleanName(data.name);
        const joined = room.connectPlayer({ id: token, token, name, isBot: false });
        if (data.laizi) room.laizi = true;
        sockets.set(token, socket);
        socket.data.playerId = token;
        socket.data.roomCode = room.code;
        reply(ack, { ok: true, code: room.code, ips: lanAddresses(), port: currentPort() });
        socket.emit('state', room.snapshot(joined.player.id));
      } catch (err) {
        console.error(err);
        reply(ack, { ok: false, error: '创建房间失败' });
      }
    });

    socket.on('joinRoom', (data = {}, ack) => {
      try {
        const token = String(data.token || '');
        const code = String(data.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!token) return reply(ack, { ok: false, error: '缺少身份' });
        if (!room) return reply(ack, { ok: false, error: '找不到这个房间' });
        const joined = room.connectPlayer({
          id: token,
          token,
          name: cleanName(data.name),
          isBot: false,
        });
        if (!joined.ok) return reply(ack, joined);
        detach(token, code);
        sockets.set(token, socket);
        socket.data.playerId = token;
        socket.data.roomCode = room.code;
        reply(ack, { ok: true, code: room.code, ips: lanAddresses(), port: currentPort() });
        broadcast(room);
      } catch (err) {
        console.error(err);
        reply(ack, { ok: false, error: '加入失败' });
      }
    });

    socket.on('quickStart', (data = {}, ack) => {
      try {
        const token = String(data.token || '');
        if (!token) return reply(ack, { ok: false, error: '缺少身份' });
        detach(token);
        if (rooms.size >= maxRooms) return reply(ack, { ok: false, error: '桌子满了' });
        const room = openRoom(makeCode(rooms));
        room.connectPlayer({ id: token, token, name: cleanName(data.name), isBot: false });
        room.addBot();
        room.addBot();
        room.addBot();
        room.laizi = !!data.laizi;
        sockets.set(token, socket);
        socket.data.playerId = token;
        socket.data.roomCode = room.code;
        const started = room.start();
        reply(ack, started.ok ? { ok: true, code: room.code } : started);
      } catch (err) {
        console.error(err);
        reply(ack, { ok: false, error: '开局失败' });
      }
    });

    function roomOf() {
      return rooms.get(socket.data.roomCode) || null;
    }

    socket.on('addBot', (_data, ack) => {
      const room = roomOf();
      if (!room) return reply(ack, { ok: false, error: '不在房间里' });
      reply(ack, room.addBot());
    });

    socket.on('setLaizi', (data = {}, ack) => {
      const room = roomOf();
      if (!room) return reply(ack, { ok: false, error: '不在房间里' });
      reply(ack, room.setLaizi(!!data.on, socket.data.playerId));
    });

    socket.on('start', (_data, ack) => {
      const room = roomOf();
      if (!room) return reply(ack, { ok: false, error: '不在房间里' });
      reply(ack, room.start());
    });

    socket.on('discard', (data = {}, ack) => {
      const room = roomOf();
      if (!room) return reply(ack, { ok: false, error: '不在房间里' });
      try {
        reply(ack, room.discard(socket.data.playerId, data.tileId));
      } catch (err) {
        console.error(err);
        reply(ack, { ok: false, error: '出牌失败' });
      }
    });

    socket.on('action', (data = {}, ack) => {
      const room = roomOf();
      if (!room) return reply(ack, { ok: false, error: '不在房间里' });
      try {
        reply(ack, room.action(socket.data.playerId, data));
      } catch (err) {
        console.error(err);
        reply(ack, { ok: false, error: '操作失败' });
      }
    });

    socket.on('nextRound', (_data, ack) => {
      const room = roomOf();
      if (!room) return reply(ack, { ok: false, error: '不在房间里' });
      reply(ack, room.nextRound());
    });

    socket.on('backToLobby', (_data, ack) => {
      const room = roomOf();
      if (!room) return reply(ack, { ok: false, error: '不在房间里' });
      reply(ack, room.backToLobby());
    });

    socket.on('chat', (data = {}, ack) => {
      const room = roomOf();
      if (!room) return reply(ack, { ok: false, error: '不在房间里' });
      try {
        reply(ack, room.say(socket.data.playerId, data.text));
      } catch (err) {
        console.error(err);
        reply(ack, { ok: false, error: '没有发出' });
      }
    });

    socket.on('leaveRoom', (_data, ack) => {
      const room = roomOf();
      const id = socket.data.playerId;
      if (room && id) {
        sockets.delete(id);
        if (room.phase === 'lobby') room.removeFromLobby(id);
        else room.leave(id);
        if (room.humans().filter((player) => player.connected || !player.left).length === 0) {
          room.cancelTimers();
          rooms.delete(room.code);
        }
      }
      socket.data.roomCode = null;
      socket.data.playerId = null;
      reply(ack, { ok: true });
    });

    socket.on('disconnect', () => {
      const room = rooms.get(socket.data.roomCode);
      const id = socket.data.playerId;
      if (!room || !id) return;
      if (sockets.get(id) !== socket) return;
      sockets.delete(id);
      room.disconnect(id);
      if (room.phase !== 'lobby') return;
      const hold = setTimeout(() => {
        if (!rooms.has(room.code) || room.phase !== 'lobby') return;
        const player = room.players.find((item) => item.id === id);
        if (!player || player.connected) return;
        room.removeFromLobby(id);
        if (room.humans().length === 0) {
          room.cancelTimers();
          rooms.delete(room.code);
        }
      }, 8000);
      hold.unref();
    });
  });

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      const online = room.humans().some((player) => player.connected);
      if (online) {
        room.emptySince = null;
        continue;
      }
      if (!room.emptySince) room.emptySince = now;
      else if (now - room.emptySince > 30 * 60 * 1000) {
        room.cancelTimers();
        rooms.delete(room.code);
      }
    }
  }, 60 * 1000);
  sweep.unref();

  return { app, server, io, port: configuredPort, rooms };
}

function main() {
  const { server, port } = createApp();
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Close the other app, or run PORT=3001 npm start.`);
      process.exit(1);
    }
    throw err;
  });
  server.listen(port, '0.0.0.0', () => {
    console.log('麻将 Mahjong is ready.');
    console.log(`  This computer:  http://localhost:${port}`);
    const ips = lanAddresses();
    if (ips.length === 0) {
      console.log('  No Wi-Fi address found. Other devices can join after this Mac is on a network.');
    }
    for (const ip of ips) console.log(`  Same Wi-Fi:     http://${ip}:${port}`);
    console.log('If macOS asks to allow incoming connections, choose Allow.');
  });
}

if (require.main === module) main();

module.exports = { createApp, lanAddresses };
