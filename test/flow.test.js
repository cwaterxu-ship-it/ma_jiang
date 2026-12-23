const test = require('node:test');
const assert = require('node:assert/strict');
const { makeTile, isWinning } = require('../src/mahjong');
const { Room } = require('../src/room');

function buildPreset(hands, wall = '', dead = 0) {
  const used = new Array(34).fill(0);
  const take = (str) => {
    const tiles = [];
    const re = /(\d+)([mpsz])/g;
    let match = re.exec(str);
    while (match) {
      for (const digit of match[1]) {
        const rank = Number(digit);
        const suit = match[2];
        let index;
        if (suit === 'm') index = rank - 1;
        else if (suit === 's') index = 8 + rank;
        else if (suit === 'p') index = 17 + rank;
        else index = 26 + rank;
        const copy = used[index];
        used[index] += 1;
        if (copy > 3) throw new Error(`fifth copy of ${suit}${rank}`);
        tiles.push(makeTile(index, copy));
      }
      match = re.exec(str);
    }
    return tiles;
  };
  return { hands: hands.map(take), wall: take(wall), dead };
}

function addHumans(room, n = 4) {
  for (let i = 0; i < n; i += 1) {
    room.connectPlayer({ id: `p${i}`, token: `p${i}`, name: `玩家${i + 1}` });
  }
}

function addBots(room) {
  for (let i = 0; i < 4; i += 1) room.addBot();
}

function scoreSum(room) {
  return room.players.reduce((sum, player) => sum + player.score, 0);
}

test('only the host can turn laizi on before the deal', () => {
  const room = new Room('OPT', { instant: true });
  addHumans(room);
  assert.equal(room.setLaizi(true, 'p1').ok, false);
  assert.equal(room.laizi, false);
  assert.equal(room.setLaizi(true, 'p0').ok, true);
  assert.equal(room.snapshot('p1').laizi, true);
  room.start(buildPreset([
    '135m246s135p1234z9s',
    '2233445566778m',
    '1113334445556s',
    '2223334445556p',
  ]));
  assert.equal(room.phase, 'playing');
  assert.equal(room.setLaizi(false, 'p0').ok, false);
  assert.equal(room.laizi, true);
});

test('a red dragon completes the dealer hand only when laizi is on', () => {
  const hands = [
    '123m456m789m111p2s5z',
    '2233445566778m',
    '1113334445556s',
    '2223334445556p',
  ];
  const off = new Room('NOL', { instant: true });
  addHumans(off);
  off.start(buildPreset(hands));
  assert.equal(off.phase, 'playing');
  assert.ok(!off.snapshot('p0').yourActions.some((action) => action.type === 'hu'));

  const on = new Room('LAI', { instant: true });
  on.laizi = true;
  addBots(on);
  on.start(buildPreset(hands));
  assert.equal(on.phase, 'roundEnd');
  assert.equal(on.result.winType, 'zimo');
  assert.equal(on.result.winnerSeat, 0);
  assert.equal(scoreSum(on), 0);
});

test('dealer wins the dealt hand as 天胡', () => {
  const room = new Room('TIAN', { instant: true });
  addBots(room);
  const preset = buildPreset([
    '123m456m789m111p22s',
    '2233445566778m',
    '1113334445556s',
    '2223334445556p',
  ]);
  assert.equal(isWinning(preset.hands[0]), true);
  room.start(preset);
  assert.equal(room.phase, 'roundEnd');
  assert.equal(room.result.draw, false);
  assert.equal(room.result.winnerSeat, 0);
  assert.equal(room.result.winType, 'zimo');
  assert.ok(room.result.fans.some((fan) => fan.name === '天胡'));
  assert.equal(scoreSum(room), 0);
  assert.ok(room.result.deltas[0] > 0);
  assert.ok(room.result.deltas[1] < 0);
});

test('a farther hu beats a nearer pong', () => {
  const room = new Room('HU', { instant: true });
  addHumans(room);
  const preset = buildPreset([
    '135m246s135p1234z9s',
    '99s135m246m135p12z',
    '123m456m222p345s9s',
    '667788m667788s3z',
  ], '77z');
  room.start(preset);
  assert.equal(room.phase, 'playing');
  assert.equal(room.current, 0);
  const nine = room.players[0].hand.find((tile) => tile.index === 17);
  const discarded = room.discard('p0', nine.id);
  assert.equal(discarded.ok, true);
  assert.equal(room.subphase, 'claim');
  const seat2 = room.snapshot('p2');
  assert.ok(seat2.yourActions.some((action) => action.type === 'hu'));
  const seat1 = room.snapshot('p1');
  assert.ok(seat1.yourActions.some((action) => action.type === 'pong'));
  assert.ok(!seat1.yourActions.some((action) => action.type === 'hu'));
  const hu = room.action('p2', { type: 'hu' });
  assert.equal(hu.ok, true, hu.error);
  assert.equal(room.result.winnerSeat, 2);
  assert.equal(room.result.winType, 'dianpao');
  assert.equal(room.result.fromSeat, 0);
  assert.equal(scoreSum(room), 0);
  assert.ok(room.result.deltas[0] < 0);
  assert.equal(room.result.deltas[1], 0);
});

test('only the next player can chi, and the claimed tiles leave the hand', () => {
  const room = new Room('CHI', { instant: true });
  addHumans(room);
  const preset = buildPreset([
    '468m135s135p1234z9s',
    '23m469m78m222p34s9p',
    '11122255567m88s',
    '3334445556667p',
  ], '44z');
  room.start(preset);
  const four = room.players[0].hand.find((tile) => tile.index === 3);
  assert.equal(room.discard('p0', four.id).ok, true);
  assert.equal(room.subphase, 'claim');
  const next = room.snapshot('p1');
  assert.ok(next.yourActions.some((action) => action.type === 'chi'));
  const across = room.snapshot('p2');
  assert.ok(!(across.yourActions || []).some((action) => action.type === 'chi'));
  const option = next.yourActions.find((action) => action.type === 'chi').options[0];
  assert.equal(room.action('p1', { type: 'chi', indices: option.indices }).ok, true);
  assert.equal(room.current, 1);
  assert.equal(room.subphase, 'discard');
  assert.equal(room.discardOnly, true);
  assert.equal(room.players[1].melds.length, 1);
  assert.equal(room.players[1].melds[0].type, 'chi');
  assert.equal(room.players[1].hand.length, 11);
  assert.equal(room.action('p1', { type: 'anKong', index: 0 }).ok, false);
});

test('a pong can be extended from the hand, not from another player discard', () => {
  const room = new Room('BUGANG', { instant: true });
  addHumans(room);
  const preset = buildPreset([
    '135m246s135p234z1z9s',
    '111z456m789m456s2p',
    '2233445566778s',
    '2223334445556p',
  ], '9p4z', 0);
  room.start(preset);
  const east = room.players[0].hand.find((tile) => tile.index === 27);
  assert.equal(room.discard('p0', east.id).ok, true);
  const claim = room.snapshot('p1');
  assert.ok(claim.yourActions.some((action) => action.type === 'pong'));
  assert.equal(room.action('p1', { type: 'pong' }).ok, true);
  assert.equal(room.players[1].melds[0].type, 'pong');
  assert.equal(room.discardOnly, true);
  const held = room.snapshot('p1');
  assert.ok(held.yourActions.some((action) => action.type === 'buGang' && action.index === 27));
  assert.equal(room.action('p1', { type: 'buGang', index: 27 }).ok, true);
  assert.equal(room.players[1].melds[0].type, 'bugang');
  assert.equal(room.players[1].melds[0].tiles.length, 4);

  const again = new Room('ADDKONG', { instant: true });
  addHumans(again);
  const later = buildPreset([
    '135m246s135p234z1z9s',
    '11z456m789m456s88m',
    '1z223344556678s',
    '2223334445556p',
  ], '9p8m', 0);
  again.start(later);
  const thrown = again.players[0].hand.find((tile) => tile.index === 27);
  assert.equal(again.discard('p0', thrown.id).ok, true);
  assert.equal(again.action('p1', { type: 'pong' }).ok, true);
  const spare = again.players[1].hand.find((tile) => tile.index === 8);
  assert.equal(again.discard('p1', spare.id).ok, true);
  const fourth = again.players[2].hand.find((tile) => tile.index === 27);
  assert.equal(again.discard('p2', fourth.id).ok, true);
  const add = again.snapshot('p1');
  assert.ok(!(add.yourActions || []).some((action) => action.type === 'buGang' || action.type === 'pong'));
  assert.equal(again.action('p1', { type: 'buGang', index: 27 }).ok, false);
  assert.equal(again.players[1].melds[0].type, 'pong');
  assert.equal(again.players[1].melds[0].tiles.length, 3);
});

test('an empty live wall ends the round in a draw', () => {
  const room = new Room('DRAW', { instant: true });
  addHumans(room);
  const preset = buildPreset([
    '1358m2468s1358p12z',
    '2468m1357s2468p34z',
    '1357m2468s1357p56z',
    '2469m1358s2469p17z',
  ], '', 0);
  room.start(preset);
  const tile = room.players[0].hand[0];
  assert.equal(room.discard('p0', tile.id).ok, true);
  assert.equal(room.phase, 'roundEnd');
  assert.equal(room.result.draw, true);
  assert.equal(scoreSum(room), 0);
});

test('four computers finish several rounds with zero-sum scores', () => {
  const room = new Room('BOTS', { instant: true });
  addBots(room);
  room.start();
  for (let round = 0; round < 4; round += 1) {
    assert.equal(room.phase, 'roundEnd', `round ${round + 1} did not finish`);
    assert.equal(scoreSum(room), 0);
    assert.ok(room.result.draw || room.result.winnerSeat != null);
    if (round < 3) assert.equal(room.nextRound().ok, true);
  }
  const revealed = room.snapshot(room.players[0].id);
  assert.ok(revealed.players.every((player) => player.hand && player.hand.length > 0));
});

test('concealed kongs stay hidden until the round ends', () => {
  const room = new Room('KONG', { instant: true });
  addHumans(room);
  const preset = buildPreset([
    '1111m456m789m111s2p',
    '2233445566778m',
    '2223334445556s',
    '3334445556667p',
  ], '9999s2p', 0);
  // Replacement tile is the end of the wall because kongs draw from the back.
  preset.wall = preset.wall.slice();
  room.start(preset);
  const kong = room.action('p0', { type: 'anKong', index: 0 });
  assert.equal(kong.ok, true, kong.error);
  const other = room.snapshot('p1');
  const meld = other.players[0].melds[0];
  assert.equal(meld.concealed, true);
  assert.ok(meld.tiles.every((tile) => tile == null));
  const self = room.snapshot('p0');
  assert.ok(self.players[0].melds[0].tiles.every((tile) => tile && tile.suit === 'm'));
  assert.equal(self.players[0].drawn.name, '二筒');
});
