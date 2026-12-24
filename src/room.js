const {
  createWall,
  isWinning,
  chiOptions,
  scoreHand,
  publicTile,
  sortTiles,
  tileName,
  tilesToCounts,
  LAIZI_INDEX,
} = require('./mahjong');
const { chooseTurn, chooseClaim, analyzeDiscards } = require('./ai');

const DEAD_WALL = 14;
const WINDS = '东南西北';

class Room {
  constructor(code, opts = {}) {
    this.code = code;
    this.instant = !!opts.instant;
    this.botDelay = opts.botDelay ?? 1800;
    this.claimMs = opts.claimMs ?? 45000;
    this.autoNextMs = opts.autoNextMs ?? 0;
    this.players = [];
    this.hostId = null;
    this.phase = 'lobby';
    this.dealer = 0;
    this.round = 0;
    this.wall = [];
    this.dead = DEAD_WALL;
    this.current = 0;
    this.subphase = null;
    this.discardOnly = false;
    this.lastDiscard = null;
    this.claimTile = null;
    this.claimFrom = null;
    this.firstDiscardFlag = false;
    this.responses = {};
    this.allowed = {};
    this.gangShang = false;
    this.haiDiDraw = false;
    this.heDi = false;
    this.pristine = true;
    this.turnSerial = 0;
    this.result = null;
    this.log = [];
    this.timerGen = 0;
    this.timers = [];
    this.q = [];
    this.draining = false;
    this.steps = 0;
    this.nextDeadline = null;
    this.claimDeadline = null;
    this.pendingBu = null;
    this.laizi = false;
    this.chat = [];
    this.chatSeq = 0;
    this.onUpdate = () => {};
    this._hints = null;
    this._hintsTurn = -1;
  }

  say(playerId, text) {
    const player = this.players.find((item) => item.id === playerId);
    if (!player || player.isBot || !player.connected || player.left) {
      return { ok: false, error: '不在房间里' };
    }
    const cleaned = String(text || '')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[<>&]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    if (!cleaned) return { ok: false, error: '请写一句话' };
    const now = Date.now();
    if (player.lastChatAt && now - player.lastChatAt < 700) return { ok: false, error: '慢一点' };
    player.lastChatAt = now;
    this.chatSeq += 1;
    this.chat.push({
      id: this.chatSeq,
      seat: player.seat,
      name: player.name,
      text: cleaned,
    });
    if (this.chat.length > 40) this.chat.splice(0, this.chat.length - 40);
    this.onUpdate();
    return { ok: true };
  }

  connectPlayer({ id, token, name, isBot = false }) {
    const existing = token ? this.players.find((p) => p.token === token) : null;
    if (existing) {
      existing.connected = true;
      if (name) existing.name = name;
      existing.left = false;
      this.onUpdate();
      return { ok: true, player: existing, rejoined: true };
    }
    if (this.phase !== 'lobby') return { ok: false, error: '对局已开始' };
    if (this.players.length >= 4) return { ok: false, error: '房间已满' };
    const player = {
      id,
      token,
      name,
      isBot,
      connected: true,
      left: false,
      score: 0,
      seat: this.players.length,
      hand: [],
      melds: [],
      discards: [],
      drawnId: null,
    };
    this.players.push(player);
    if (!isBot && !this.hostId) this.hostId = id;
    this.onUpdate();
    return { ok: true, player };
  }

  setLaizi(on, playerId) {
    if (this.phase !== 'lobby') return { ok: false, error: '开局后不能改' };
    if (playerId && playerId !== this.hostId) return { ok: false, error: '只有房主能选' };
    this.laizi = !!on;
    this.onUpdate();
    return { ok: true };
  }

  wildIndex() {
    return this.laizi ? LAIZI_INDEX : null;
  }

  addBot() {
    if (this.phase !== 'lobby') return { ok: false, error: '对局已开始' };
    if (this.players.length >= 4) return { ok: false, error: '人已满' };
    const names = ['青竹', '红梅', '白露', '金风'];
    const used = new Set(this.players.map((p) => p.name));
    const name = names.find((n) => !used.has(n)) || `电脑${this.players.length + 1}`;
    const id = `bot-${this.code}-${this.players.length}-${Math.random().toString(36).slice(2, 7)}`;
    return this.connectPlayer({ id, token: id, name, isBot: true });
  }

  disconnect(id) {
    const player = this.players.find((p) => p.id === id);
    if (!player || player.isBot) return;
    player.connected = false;
    if (this.phase === 'lobby') {
      this.onUpdate();
      return;
    }
    this.pushLog(`${player.name} 断线，电脑暂代`);
    this.maybeAuto(player);
    this.onUpdate();
  }

  removeFromLobby(id) {
    if (this.phase !== 'lobby') return;
    this.players = this.players.filter((p) => p.id !== id);
    this.players.forEach((p, index) => { p.seat = index; });
    if (this.hostId === id) this.hostId = this.players.find((p) => !p.isBot)?.id || null;
    this.onUpdate();
  }

  leave(id) {
    const player = this.players.find((p) => p.id === id);
    if (!player) return { empty: this.humans().length === 0 };
    if (this.phase === 'lobby') {
      this.removeFromLobby(id);
      return { empty: this.humans().length === 0 };
    }
    player.connected = false;
    player.left = true;
    this.pushLog(`${player.name} 离开了，电脑代打`);
    this.maybeAuto(player);
    this.onUpdate();
    return { empty: this.humans().every((p) => !p.connected) };
  }

  humans() {
    return this.players.filter((p) => !p.isBot);
  }

  start(preset) {
    if (this.players.length !== 4) return { ok: false, error: '需要四位玩家，空位可以加电脑' };
    if (this.phase === 'playing') return { ok: false, error: '对局进行中' };
    for (const player of this.players) player.score = 0;
    this.dealer = 0;
    this.round = 1;
    this.log = [];
    this.startRound(preset);
    return { ok: true };
  }

  startRound(preset) {
    this.cancelTimers();
    this.steps = 0;
    this.phase = 'playing';
    this.result = null;
    this.nextDeadline = null;
    this.claimDeadline = null;
    this.subphase = 'discard';
    this.discardOnly = false;
    this.lastDiscard = null;
    this.claimTile = null;
    this.claimFrom = null;
    this.responses = {};
    this.allowed = {};
    this.gangShang = false;
    this.haiDiDraw = false;
    this.heDi = false;
    this.pristine = true;
    this.firstDiscardFlag = false;
    this.pendingBu = null;
    this.current = this.dealer;
    this._hints = null;

    if (preset) {
      this.wall = preset.wall.slice();
      this.dead = preset.dead != null ? preset.dead : Math.min(DEAD_WALL, this.wall.length);
      this.players.forEach((player, index) => {
        player.hand = sortTiles(preset.hands[index].slice());
        player.melds = (preset.melds?.[index] || []).map((meld) => ({
          ...meld,
          tiles: meld.tiles.slice(),
        }));
        player.discards = [];
        player.drawnId = preset.drawn?.[index] || null;
      });
      if (!preset.drawn) {
        const dealer = this.players[this.dealer];
        dealer.drawnId = dealer.hand[dealer.hand.length - 1]?.id || null;
      }
    } else {
      this.wall = createWall();
      this.dead = DEAD_WALL;
      for (const player of this.players) {
        player.hand = [];
        player.melds = [];
        player.discards = [];
        player.drawnId = null;
      }
      for (let n = 0; n < 13; n += 1) {
        for (let s = 0; s < 4; s += 1) {
          this.players[(this.dealer + s) % 4].hand.push(this.wall.shift());
        }
      }
      const extra = this.wall.shift();
      const dealer = this.players[this.dealer];
      dealer.hand.push(extra);
      dealer.hand = sortTiles(dealer.hand);
      dealer.drawnId = extra.id;
      for (const player of this.players) if (player.seat !== this.dealer) player.hand = sortTiles(player.hand);
      this.haiDiDraw = this.wall.length <= this.dead;
    }

    this.pushLog(`第 ${this.round} 局开始，${this.players[this.dealer].name} 坐庄`);
    this.beginDiscard();
  }

  beginDiscard() {
    this.cancelTimers();
    this.subphase = 'discard';
    this.turnSerial += 1;
    this._hints = null;
    this.responses = {};
    this.allowed = {};
    this.claimDeadline = null;
    this.claimTile = null;
    const player = this.players[this.current];
    this.maybeAuto(player);
    this.onUpdate();
  }

  maybeAuto(player) {
    if (this.phase !== 'playing' || !player) return;
    if (player.connected && !player.isBot) return;
    if (this.subphase === 'discard' && this.current === player.seat) {
      this.schedule(() => this.autoDiscard(player.seat), this.delayFor(player));
    } else if ((this.subphase === 'claim' || this.subphase === 'rob') && this.allowed[player.seat] && !this.responses[player.seat]) {
      this.schedule(() => this.autoRespond(player.seat), this.delayFor(player));
    }
  }

  delayFor(player) {
    if (this.instant) return 0;
    const base = player.isBot ? this.botDelay : 1400;
    const jitter = Math.min(420, Math.floor(base * 0.35));
    return base + Math.floor(Math.random() * (jitter + 1));
  }

  autoDiscard(seat) {
    if (this.phase !== 'playing' || this.subphase !== 'discard' || this.current !== seat) return;
    const player = this.players[seat];
    if (!player.isBot && player.connected) return;
    let decision;
    try {
      decision = chooseTurn({
        tiles: player.hand,
        melds: player.melds,
        visible: this.visibleCounts(seat),
        wildIndex: this.wildIndex(),
      });
    } catch (err) {
      const fallback = player.hand.find((t) => t.id === player.drawnId) || player.hand[0];
      if (fallback) this.performDiscard(player, fallback.id);
      else throw err;
      return;
    }
    if (decision.type === 'hu' && !this.discardOnly) {
      const tile = player.hand.find((t) => t.id === player.drawnId) || player.hand[player.hand.length - 1];
      this.win({ seat, winType: 'zimo', tile });
      return;
    }
    if (decision.type === 'anKong') {
      const kong = this.applyAnKong(player, decision.index);
      if (kong?.ok) return;
    }
    if (decision.type === 'buGang') {
      const kong = this.applyBuGang(player, decision.index);
      if (kong?.ok) return;
    }
    const tileId = decision.tileId || player.hand.find((t) => t.id === player.drawnId)?.id || player.hand[0]?.id;
    if (tileId) this.performDiscard(player, tileId);
  }

  discard(playerId, tileId) {
    if (this.phase !== 'playing' || this.subphase !== 'discard') return { ok: false, error: '现在不能出牌' };
    const player = this.players.find((p) => p.id === playerId);
    if (!player || player.seat !== this.current) return { ok: false, error: '还没轮到你' };
    if (!player.hand.some((t) => t.id === tileId)) return { ok: false, error: '没有这张牌' };
    this.performDiscard(player, tileId);
    return { ok: true };
  }

  performDiscard(player, tileId) {
    this.cancelTimers();
    const index = player.hand.findIndex((t) => t.id === tileId);
    if (index < 0) return;
    const tile = player.hand[index];
    player.hand.splice(index, 1);
    player.drawnId = null;
    player.discards.push(tile);
    this.lastDiscard = { tile, seat: player.seat };
    const wasFirst = this.pristine;
    this.pristine = false;
    this.heDi = this.haiDiDraw;
    this.gangShang = false;
    this.firstDiscardFlag = wasFirst;
    this.pushLog(`${player.name} 打出 ${tileName(tile.index)}`);
    this.openClaim(tile, player.seat);
  }

  openClaim(tile, from) {
    this.subphase = 'claim';
    this.claimTile = tile;
    this.claimFrom = from;
    this.responses = {};
    this.allowed = {};
    const next = (from + 1) % 4;
    for (let seat = 0; seat < 4; seat += 1) {
      if (seat === from) continue;
      const player = this.players[seat];
      const actions = [];
      if (isWinning(player.hand.concat([tile]), player.melds.length, this.wildIndex())) actions.push({ type: 'hu' });
      const counts = tilesToCounts(player.hand);
      if (counts[tile.index] >= 3) actions.push({ type: 'mingKong' });
      if (counts[tile.index] >= 2) actions.push({ type: 'pong' });
      if (seat === next) {
        const options = chiOptions(player.hand, tile);
        if (options.length) actions.push({ type: 'chi', options });
      }
      if (actions.length) {
        actions.push({ type: 'pass' });
        this.allowed[seat] = actions;
      } else {
        this.responses[seat] = { type: 'pass' };
      }
    }
    this.tryResolve();
    if (this.phase !== 'playing' || this.subphase !== 'claim') return;
    this.claimDeadline = Date.now() + this.claimMs;
    for (const seatText of Object.keys(this.allowed)) {
      const seat = Number(seatText);
      const player = this.players[seat];
      if (player.isBot || !player.connected) this.schedule(() => this.autoRespond(seat), this.delayFor(player));
    }
    if (!this.instant) this.schedule(() => this.timeoutClaims(), this.claimMs);
    this.onUpdate();
  }

  autoRespond(seat) {
    if (this.subphase !== 'claim' && this.subphase !== 'rob') return;
    if (this.responses[seat]) return;
    const player = this.players[seat];
    if (!player.isBot && player.connected) return;
    if (this.subphase === 'rob') {
      const actions = this.allowed[seat] || [];
      this.responses[seat] = actions.some((action) => action.type === 'hu') ? { type: 'hu' } : { type: 'pass' };
    } else {
      this.responses[seat] = chooseClaim({
        tiles: player.hand,
        melds: player.melds,
        tile: this.claimTile,
        actions: this.allowed[seat],
        wildIndex: this.wildIndex(),
      });
    }
    this.tryResolve();
  }

  timeoutClaims() {
    if (this.subphase !== 'claim' && this.subphase !== 'rob') return;
    for (const seatText of Object.keys(this.allowed)) {
      const seat = Number(seatText);
      if (!this.responses[seat]) this.responses[seat] = { type: 'pass' };
    }
    this.tryResolve();
  }

  action(playerId, act) {
    const player = this.players.find((p) => p.id === playerId);
    if (!player) return { ok: false, error: '不在房间里' };
    if (this.phase !== 'playing') return { ok: false, error: '现在不能操作' };

    if (this.subphase === 'discard' && this.current === player.seat) {
      if (!this.discardOnly && act.type === 'hu') {
        if (!isWinning(player.hand, player.melds.length, this.wildIndex())) return { ok: false, error: '还没胡' };
        const tile = player.hand.find((t) => t.id === player.drawnId) || player.hand[player.hand.length - 1];
        this.win({ seat: player.seat, winType: 'zimo', tile });
        return { ok: true };
      }
      if (act.type === 'anKong') return this.applyAnKong(player, act.index);
      if (act.type === 'buGang') return this.applyBuGang(player, act.index);
    }

    if (this.subphase !== 'claim' && this.subphase !== 'rob') return { ok: false, error: '现在不能吃碰杠' };
    if (!this.allowed[player.seat]) return { ok: false, error: '没有可操作的牌' };
    if (this.responses[player.seat]) return { ok: false, error: '已经操作过了' };
    const allowedTypes = this.allowed[player.seat].map((item) => item.type);
    if (!allowedTypes.includes(act.type)) return { ok: false, error: '不能这样操作' };
    if (act.type === 'chi') {
      const chi = this.allowed[player.seat].find((item) => item.type === 'chi');
      const key = (act.indices || []).join(',');
      if (!chi.options.some((opt) => opt.join(',') === key)) return { ok: false, error: '吃法不对' };
    }
    this.responses[player.seat] = act;
    this.tryResolve();
    return { ok: true };
  }

  tryResolve() {
    if (this.subphase === 'rob') {
      this.tryResolveRob();
      return;
    }
    if (this.subphase !== 'claim') return;
    const from = this.claimFrom;
    const order = [1, 2, 3].map((step) => (from + step) % 4);
    const can = (seat, type) => (this.allowed[seat] || []).some((action) => action.type === type);

    const huSeats = order.filter((seat) => can(seat, 'hu'));
    for (const seat of huSeats) {
      if (!this.responses[seat]) return;
      if (this.responses[seat].type === 'hu') {
        this.win({
          seat,
          winType: 'dianpao',
          tile: this.claimTile,
          from,
          diHu: this.firstDiscardFlag && from === this.dealer,
        });
        return;
      }
    }

    const claimSeats = order.filter((seat) => can(seat, 'pong') || can(seat, 'mingKong'));
    for (const seat of claimSeats) {
      if (!this.responses[seat]) return;
      const type = this.responses[seat].type;
      if (type === 'mingKong' || type === 'pong') {
        this.applyCall(seat, type);
        return;
      }
    }

    const chiSeats = order.filter((seat) => can(seat, 'chi'));
    for (const seat of chiSeats) {
      if (!this.responses[seat]) return;
      if (this.responses[seat].type === 'chi') {
        this.applyCall(seat, 'chi', this.responses[seat].indices);
        return;
      }
    }

    for (const seat of order) {
      if (this.allowed[seat] && !this.responses[seat]) return;
    }
    this.advance();
  }

  tryResolveRob() {
    if (this.subphase !== 'rob') return;
    const order = [1, 2, 3].map((step) => (this.claimFrom + step) % 4);
    for (const seat of order) {
      if (!this.allowed[seat]) continue;
      if (!this.responses[seat]) return;
      if (this.responses[seat].type === 'hu') {
        this.win({ seat, winType: 'qianggang', tile: this.pendingBu.tile, from: this.claimFrom });
        return;
      }
    }
    const pending = this.pendingBu;
    this.pendingBu = null;
    pending.meld.type = 'bugang';
    pending.meld.tiles.push(pending.tile);
    pending.meld.calledId = pending.tile.id;
    this.claimTile = null;
    this.current = pending.seat;
    this.discardOnly = false;
    this.drawReplacement(this.players[pending.seat]);
  }

  applyCall(seat, type, indices) {
    const player = this.players[seat];
    const tile = this.claimTile;
    const fromPlayer = this.players[this.claimFrom];
    const discardAt = fromPlayer.discards.findIndex((t) => t.id === tile.id);
    if (discardAt >= 0) fromPlayer.discards.splice(discardAt, 1);

    let taken = [];
    if (type === 'chi') {
      const need = indices.filter((index) => index !== tile.index);
      const got = this.takeIndices(player.hand, need);
      if (!got) return;
      player.hand = got.rest;
      taken = got.taken;
    } else {
      const got = this.takeIndex(player.hand, tile.index, type === 'mingKong' ? 3 : 2);
      if (!got) return;
      player.hand = got.rest;
      taken = got.taken;
    }

    player.melds.push({
      type: type === 'mingKong' ? 'mingkong' : type,
      open: true,
      tiles: taken.concat([tile]),
      calledId: tile.id,
      from: this.claimFrom,
      owner: seat,
    });
    const verb = type === 'chi' ? '吃' : type === 'pong' ? '碰' : '杠';
    this.pushLog(`${player.name} ${verb}`);
    this.lastDiscard = null;
    this.claimTile = null;
    this.current = seat;
    this.pristine = false;
    this.gangShang = false;
    this.haiDiDraw = false;
    this.heDi = false;
    player.drawnId = null;
    if (type === 'mingKong') {
      this.discardOnly = false;
      this.drawReplacement(player);
      return;
    }
    this.discardOnly = true;
    this.beginDiscard();
  }

  applyAnKong(player, index) {
    if (this.subphase !== 'discard' || this.current !== player.seat) {
      return { ok: false, error: '现在不能杠' };
    }
    const got = this.takeIndex(player.hand, index, 4);
    if (!got) return { ok: false, error: '暗杠的牌不够' };
    player.hand = got.rest;
    player.melds.push({
      type: 'ankong',
      open: false,
      tiles: got.taken,
      calledId: null,
      owner: player.seat,
    });
    this.pristine = false;
    this.pushLog(`${player.name} 暗杠`);
    this.discardOnly = false;
    this.drawReplacement(player);
    return { ok: true };
  }

  applyBuGang(player, index) {
    if (this.subphase !== 'discard' || this.current !== player.seat) {
      return { ok: false, error: '现在不能杠' };
    }
    const meld = player.melds.find((item) => item.type === 'pong' && item.tiles[0].index === index);
    if (!meld) return { ok: false, error: '没有可补的碰' };
    const got = this.takeIndex(player.hand, index, 1);
    if (!got) return { ok: false, error: '没有这张牌' };
    player.hand = got.rest;
    this.beginAddedKong(player, got.taken[0], meld);
    return { ok: true };
  }

  beginAddedKong(player, tile, meld) {
    player.drawnId = null;
    this.pendingBu = { seat: player.seat, tile, meld };
    this.pristine = false;
    this.current = player.seat;
    this.pushLog(`${player.name} 补杠 ${tileName(tile.index)}`);
    this.openRob(player.seat);
  }

  openRob(seat) {
    this.cancelTimers();
    this.subphase = 'rob';
    this.claimFrom = seat;
    this.claimTile = this.pendingBu.tile;
    this.responses = {};
    this.allowed = {};
    for (let other = 0; other < 4; other += 1) {
      if (other === seat) continue;
      const player = this.players[other];
      if (isWinning(player.hand.concat([this.claimTile]), player.melds.length, this.wildIndex())) {
        this.allowed[other] = [{ type: 'hu' }, { type: 'pass' }];
      } else {
        this.responses[other] = { type: 'pass' };
      }
    }
    this.tryResolveRob();
    if (this.phase !== 'playing' || this.subphase !== 'rob') return;
    this.claimDeadline = Date.now() + this.claimMs;
    for (const seatText of Object.keys(this.allowed)) {
      const other = Number(seatText);
      const player = this.players[other];
      if (player.isBot || !player.connected) this.schedule(() => this.autoRespond(other), this.delayFor(player));
    }
    if (!this.instant) this.schedule(() => this.timeoutClaims(), this.claimMs);
    this.onUpdate();
  }

  drawReplacement(player) {
    const tile = this.drawBack();
    if (!tile) {
      this.pushLog('杠后无牌可补');
      this.endDraw();
      return;
    }
    player.hand = sortTiles(player.hand.concat([tile]));
    player.drawnId = tile.id;
    this.gangShang = true;
    this.current = player.seat;
    this.discardOnly = false;
    this.beginDiscard();
  }

  advance() {
    if (this.heDi || this.liveLeft() <= 0) {
      this.endDraw();
      return;
    }
    this.current = (this.claimFrom + 1) % 4;
    const tile = this.drawFront();
    if (!tile) {
      this.endDraw();
      return;
    }
    const player = this.players[this.current];
    player.hand = sortTiles(player.hand.concat([tile]));
    player.drawnId = tile.id;
    this.gangShang = false;
    this.discardOnly = false;
    this.beginDiscard();
  }

  drawFront() {
    if (this.wall.length <= this.dead) return null;
    const tile = this.wall.shift();
    this.haiDiDraw = this.wall.length <= this.dead;
    return tile;
  }

  drawBack() {
    if (this.wall.length === 0) return null;
    if (this.dead > 0) this.dead -= 1;
    this.haiDiDraw = false;
    return this.wall.pop();
  }

  liveLeft() {
    return Math.max(0, this.wall.length - this.dead);
  }

  win({ seat, winType, tile, from = null, diHu = false }) {
    this.cancelTimers();
    const winner = this.players[seat];
    if (winType !== 'zimo') {
      if (winType === 'dianpao') {
        const fromPlayer = this.players[from];
        const at = fromPlayer.discards.findIndex((t) => t.id === tile.id);
        if (at >= 0) fromPlayer.discards.splice(at, 1);
      }
      winner.hand = sortTiles(winner.hand.concat([tile]));
    }
    const tianHu = winType === 'zimo' && this.pristine && seat === this.dealer;
    const score = scoreHand({
      concealed: winner.hand,
      melds: winner.melds,
      winType,
      laizi: this.laizi,
      flags: {
        tianHu,
        diHu: diHu && !tianHu,
        gangShang: winType === 'zimo' && this.gangShang,
        haiDi: winType === 'zimo' && this.haiDiDraw,
        heDi: winType !== 'zimo' && this.heDi,
      },
    });
    const deltas = [0, 0, 0, 0];
    if (winType === 'zimo') {
      for (const player of this.players) {
        if (player.seat === seat) continue;
        deltas[player.seat] -= score.points;
        deltas[seat] += score.points;
      }
    } else {
      deltas[from] -= score.points;
      deltas[seat] += score.points;
    }
    for (const player of this.players) player.score += deltas[player.seat];
    const verb = winType === 'zimo' ? '自摸' : winType === 'qianggang' ? '抢杠胡' : '点炮胡';
    const fanText = score.fans.map((fan) => fan.name).join(' ');
    this.pushLog(`${winner.name} ${verb} · ${fanText} · ${score.capped}番`);
    this.result = {
      draw: false,
      winnerSeat: seat,
      winnerName: winner.name,
      fromSeat: from,
      fromName: from == null ? null : this.players[from].name,
      winType,
      winTile: publicTile(tile),
      fans: score.fans,
      fan: score.fan,
      capped: score.capped,
      points: score.points,
      limited: score.limited,
      deltas,
    };
    this.finishRound();
  }

  endDraw() {
    this.cancelTimers();
    this.pushLog('流局');
    this.result = {
      draw: true,
      fans: [],
      fan: 0,
      capped: 0,
      points: 0,
      deltas: [0, 0, 0, 0],
      winnerSeat: null,
      winType: null,
    };
    this.finishRound();
  }

  finishRound() {
    this.phase = 'roundEnd';
    this.subphase = null;
    this.claimDeadline = null;
    this.pendingBu = null;
    if (this.autoNextMs) {
      this.nextDeadline = Date.now() + this.autoNextMs;
      this.schedule(() => {
        if (this.phase === 'roundEnd') this.nextRound();
      }, this.autoNextMs);
    }
    this.onUpdate();
  }

  nextRound() {
    if (this.phase !== 'roundEnd') return { ok: false, error: '这一局还没结束' };
    const dealerWon = this.result && !this.result.draw && this.result.winnerSeat === this.dealer;
    if (!(this.result?.draw || dealerWon)) this.dealer = (this.dealer + 1) % 4;
    this.round += 1;
    this.startRound();
    return { ok: true };
  }

  backToLobby() {
    this.cancelTimers();
    this.phase = 'lobby';
    this.result = null;
    this.subphase = null;
    this.log = [];
    this.nextDeadline = null;
    for (const player of this.players) {
      player.hand = [];
      player.melds = [];
      player.discards = [];
      player.drawnId = null;
    }
    this.onUpdate();
    return { ok: true };
  }

  takeIndex(hand, index, n) {
    const taken = [];
    const rest = [];
    for (const tile of hand) {
      if (tile.index === index && taken.length < n) taken.push(tile);
      else rest.push(tile);
    }
    if (taken.length < n) return null;
    return { taken, rest };
  }

  takeIndices(hand, indices) {
    const need = {};
    for (const index of indices) need[index] = (need[index] || 0) + 1;
    const taken = [];
    const rest = [];
    for (const tile of hand) {
      if (need[tile.index] > 0) {
        need[tile.index] -= 1;
        taken.push(tile);
      } else rest.push(tile);
    }
    if (Object.values(need).some((n) => n > 0)) return null;
    return { taken, rest };
  }

  visibleCounts(seat) {
    const counts = new Array(34).fill(0);
    for (const player of this.players) {
      for (const tile of player.discards) counts[tile.index] += 1;
      for (const meld of player.melds) {
        if (!meld.open && player.seat !== seat) continue;
        for (const tile of meld.tiles) counts[tile.index] += 1;
      }
      if (player.seat === seat) for (const tile of player.hand) counts[tile.index] += 1;
    }
    if (this.pendingBu && this.subphase === 'rob') counts[this.pendingBu.tile.index] += 1;
    return counts;
  }

  snapshot(viewerId) {
    const viewer = this.players.find((p) => p.id === viewerId) || null;
    const reveal = this.phase === 'roundEnd';
    let yourActions = [];
    if (viewer && this.phase === 'playing' && this.subphase === 'discard' && viewer.seat === this.current) {
      yourActions = this.selfActions(viewer, this.discardOnly);
    } else if (viewer && (this.subphase === 'claim' || this.subphase === 'rob') && this.allowed[viewer.seat] && !this.responses[viewer.seat]) {
      yourActions = this.allowed[viewer.seat].map((action) => this.publicAction(action));
    }
    return {
      code: this.code,
      phase: this.phase,
      round: this.round,
      dealer: this.dealer,
      current: this.current,
      subphase: this.subphase,
      discardOnly: this.discardOnly,
      hostId: this.hostId,
      laizi: this.laizi,
      live: this.phase === 'lobby' ? null : this.liveLeft(),
      yourSeat: viewer ? viewer.seat : null,
      yourTurn: !!(viewer && this.phase === 'playing' && this.subphase === 'discard' && viewer.seat === this.current),
      yourActions,
      hints: viewer ? this.hintsFor(viewer) : null,
      claimDeadline: this.claimDeadline,
      claimMs: this.claimMs,
      nextDeadline: this.nextDeadline,
      lastDiscard: this.lastDiscard ? { seat: this.lastDiscard.seat, tile: publicTile(this.lastDiscard.tile) } : null,
      claim: (this.subphase === 'claim' || this.subphase === 'rob') && this.claimTile ? {
        seat: this.claimFrom,
        tile: publicTile(this.claimTile),
        rob: this.subphase === 'rob',
      } : null,
      players: this.players.map((player) => this.snapshotPlayer(player, viewer, reveal)),
      log: this.log.slice(-16),
      chat: this.chat,
      result: this.result,
    };
  }

  selfActions(player, kongsOnly) {
    const actions = [];
    if (!kongsOnly && isWinning(player.hand, player.melds.length, this.wildIndex())) actions.push({ type: 'hu', win: 'zimo' });
    const counts = tilesToCounts(player.hand);
    for (let index = 0; index < 34; index += 1) {
      if (counts[index] >= 4) actions.push({ type: 'anKong', index, name: tileName(index) });
    }
    for (const meld of player.melds) {
      if (meld.type === 'pong' && counts[meld.tiles[0].index] >= 1) {
        const index = meld.tiles[0].index;
        actions.push({ type: 'buGang', index, name: tileName(index) });
      }
    }
    return actions;
  }

  hintsFor(viewer) {
    if (!viewer || viewer.isBot) return null;
    if (this.phase !== 'playing' || this.subphase !== 'discard' || viewer.seat !== this.current) return null;
    if (this._hints && this._hintsTurn === this.turnSerial) return this._hints;
    const visible = this.visibleCounts(viewer.seat);
    const analyzed = analyzeDiscards(viewer.hand, viewer.melds.length, visible, this.wildIndex());
    if (!analyzed.length) return null;
    const best = Math.min(...analyzed.map((hint) => hint.shanten));
    this._hints = analyzed.map((hint) => ({
      tileId: hint.tileId,
      shanten: hint.shanten,
      best: hint.shanten === best,
      waits: hint.waits.map((index) => ({
        index,
        name: tileName(index),
        left: Math.max(0, 4 - visible[index]),
      })),
    }));
    this._hintsTurn = this.turnSerial;
    return this._hints;
  }

  publicAction(action) {
    if (action.type !== 'chi') return action;
    return {
      type: 'chi',
      options: action.options.map((indices) => ({
        indices,
        names: indices.map((index) => tileName(index)),
      })),
    };
  }

  snapshotPlayer(player, viewer, reveal) {
    const show = reveal || (viewer && viewer.seat === player.seat);
    let hand = null;
    let drawn = null;
    if (show) {
      const tiles = sortTiles(player.hand).map((tile) => publicTile(tile));
      if (!reveal && player.drawnId) {
        drawn = tiles.find((tile) => tile.id === player.drawnId) || null;
        hand = tiles.filter((tile) => tile.id !== player.drawnId);
      } else {
        hand = tiles;
      }
    }
    return {
      id: player.id,
      name: player.name,
      seat: player.seat,
      wind: WINDS[(player.seat - this.dealer + 4) % 4],
      score: player.score,
      isBot: player.isBot,
      connected: player.connected,
      isHost: player.id === this.hostId,
      dealer: player.seat === this.dealer,
      handCount: player.hand.length,
      hand,
      drawn,
      melds: player.melds.map((meld) => this.publicMeld(meld, viewer, reveal)),
      discards: player.discards.map((tile) => publicTile(tile)),
    };
  }

  publicMeld(meld, viewer, reveal) {
    const ownerView = viewer && viewer.seat === meld.owner;
    if (meld.type === 'ankong' && !reveal && !ownerView) {
      return { type: 'ankong', open: false, concealed: true, tiles: [null, null, null, null] };
    }
    const tiles = meld.tiles
      .map((tile) => publicTile(tile, { called: tile.id === meld.calledId }))
      .sort((a, b) => a.index - b.index);
    return { type: meld.type, open: meld.open, concealed: meld.type === 'ankong', tiles };
  }

  pushLog(text) {
    this.log.push({ text, at: Date.now() });
    if (this.log.length > 50) this.log.shift();
  }

  schedule(fn, ms) {
    const gen = this.timerGen;
    const wrapped = () => {
      if (this.timerGen !== gen) return;
      this.steps += 1;
      if (this.steps > 4000) throw new Error('Game loop ran too long');
      fn();
    };
    if (this.instant) {
      this.q.push(wrapped);
      this.drain();
      return;
    }
    this.timers.push(setTimeout(wrapped, ms));
  }

  drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.q.length) {
        const fn = this.q.shift();
        fn();
      }
    } finally {
      this.draining = false;
    }
  }

  cancelTimers() {
    this.timerGen += 1;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.q.length = 0;
  }
}

module.exports = { Room, DEAD_WALL };
