const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseHand,
  createWall,
  isWinning,
  winningTiles,
  shanten,
  chiOptions,
  scoreHand,
  tileName,
  makeTile,
} = require('../src/mahjong');

function tilesOf(str) {
  return parseHand(str);
}

test('wall has 136 unique tiles', () => {
  const wall = createWall(() => 0.5);
  assert.equal(wall.length, 136);
  assert.equal(new Set(wall.map((t) => t.id)).size, 136);
  assert.equal(tileName(0), '一万');
  assert.equal(tileName(8), '九万');
  assert.equal(tileName(9), '一条');
  assert.equal(tileName(18), '一筒');
  assert.equal(tileName(27), '东');
  assert.equal(tileName(31), '中');
  assert.equal(tileName(33), '白');
});

test('standard winning hands', () => {
  assert.equal(isWinning(tilesOf('123m456m789m111p22s')), true);
  assert.equal(isWinning(tilesOf('111m222m333m444m55s')), true);
  assert.equal(isWinning(tilesOf('123m456m789m123p45s')), false);
  assert.equal(isWinning(tilesOf('19m19s19p1234567z1m')), true);
  assert.equal(isWinning(tilesOf('11223344556677m')), true);
  assert.equal(isWinning(tilesOf('11112233445566m')), true);
  assert.equal(isWinning(tilesOf('135m135s135p1234z')), false);
});

test('winning with open melds counts the concealed tiles only', () => {
  const concealed = tilesOf('456m789m111p22s');
  assert.equal(concealed.length, 11);
  assert.equal(isWinning(concealed, 1), true);
  assert.equal(isWinning(tilesOf('456m789m111p2s'), 1), false);
  assert.equal(isWinning(tilesOf('22s'), 4), true);
});

test('waits and shanten agree on constructed tenpai hands', () => {
  const cases = [
    ['123m456m789m111p2s', [10]],
    ['123m456m789m123p4p', [18, 21]],
    ['13m456m789m111p99s', [1]],
    ['123m456m789m12p99s', [20]],
    ['1122334455667m', [0, 3, 6]],
  ];
  for (const [hand, expected] of cases) {
    const tiles = tilesOf(hand);
    assert.equal(tiles.length, 13, hand);
    assert.equal(shanten(tiles), 0, hand);
    assert.deepEqual(winningTiles(tiles), expected, hand);
    for (const index of expected) {
      const win = tiles.concat([makeTile(index, 3)]);
      assert.equal(isWinning(win), true, `${hand} + ${tileName(index)}`);
    }
  }
});

test('removing any tile from a complete hand leaves tenpai', () => {
  function randomComplete(rng) {
    const counts = new Array(34).fill(0);
    const melds = [];
    function canAdd(index, n) {
      return index >= 0 && index < 34 && counts[index] + n <= 4;
    }
    const pairAt = Math.floor(rng() * 34);
    counts[pairAt] += 2;
    let guard = 0;
    while (melds.length < 4 && guard < 200) {
      guard += 1;
      if (rng() < 0.55) {
        const index = Math.floor(rng() * 34);
        if (canAdd(index, 3)) {
          counts[index] += 3;
          melds.push(index);
        }
      } else {
        const suit = Math.floor(rng() * 3);
        const start = Math.floor(rng() * 7);
        const base = suit * 9 + start;
        if (canAdd(base, 1) && canAdd(base + 1, 1) && canAdd(base + 2, 1)) {
          counts[base] += 1;
          counts[base + 1] += 1;
          counts[base + 2] += 1;
          melds.push(base);
        }
      }
    }
    if (melds.length < 4) return null;
    const tiles = [];
    for (let i = 0; i < 34; i += 1) {
      for (let c = 0; c < counts[i]; c += 1) tiles.push(makeTile(i, c));
    }
    return tiles;
  }

  let seed = 42;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  let checked = 0;
  let attempts = 0;
  while (checked < 80 && attempts < 400) {
    attempts += 1;
    const hand = randomComplete(rng);
    if (!hand || !isWinning(hand)) continue;
    checked += 1;
    for (let i = 0; i < hand.length; i += 1) {
      const rest = hand.filter((_, idx) => idx !== i);
      const distance = shanten(rest);
      assert.ok(distance <= 0, `shanten ${distance} after removing ${hand[i].code}`);
      assert.ok(winningTiles(rest).includes(hand[i].index));
    }
  }
  assert.ok(checked >= 80, `only built ${checked} winning hands`);
});

test('shanten is positive when the hand cannot win on the next tile', () => {
  const hand = tilesOf('135m135s135p1234z');
  assert.equal(hand.length, 13);
  assert.ok(shanten(hand) > 0);
  assert.deepEqual(winningTiles(hand), []);
});

test('chi options stay inside the suit', () => {
  const hand = tilesOf('2334m79m456s111p2z');
  assert.equal(hand.length, 13);
  const discard = makeTile(0, 3);
  const opts = chiOptions(hand, discard).map((seq) => seq.map(tileName).join(''));
  assert.deepEqual(opts, ['一万二万三万']);
  assert.deepEqual(chiOptions(hand, makeTile(3, 3)).map((seq) => seq.map((i) => i % 9)), [[1, 2, 3]]);
  assert.deepEqual(chiOptions(hand, makeTile(27, 3)), []);
  assert.equal(chiOptions(tilesOf('89m123s456s111p22z'), makeTile(6, 3)).length, 1);
  assert.equal(chiOptions(tilesOf('89m123s456s111p22z'), makeTile(5, 3)).length, 0);
});

test('scoring stacks fans and caps payment', () => {
  const chicken = scoreHand({
    concealed: tilesOf('123m456s789p111m22s'),
    winType: 'dianpao',
  });
  assert.equal(chicken.fan, 2);
  assert.ok(chicken.fans.some((f) => f.name === '门清'));
  assert.equal(chicken.points, 16);

  const zimo = scoreHand({
    concealed: tilesOf('123m456s789p111m22s'),
    winType: 'zimo',
  });
  assert.ok(zimo.fans.some((f) => f.name === '自摸'));
  assert.equal(zimo.capped, 3);
  assert.equal(zimo.points, 32);

  const pure = scoreHand({
    concealed: tilesOf('123456789m11122m'),
    winType: 'zimo',
    flags: { tianHu: true },
  });
  assert.ok(pure.fans.some((f) => f.name === '清一色'));
  assert.ok(pure.fans.some((f) => f.name === '一条龙'));
  assert.ok(pure.fans.some((f) => f.name === '天胡'));
  assert.equal(pure.limited, true);
  assert.equal(pure.capped, 6);
  assert.equal(pure.points, 256);

  const pairs = scoreHand({
    concealed: tilesOf('11223344556677m'),
    winType: 'zimo',
  });
  assert.ok(pairs.fans.some((f) => f.name === '七对'));
  assert.ok(pairs.fans.some((f) => f.name === '清一色'));
  assert.ok(!pairs.fans.some((f) => f.name === '门清'));

  const dragons = scoreHand({
    concealed: tilesOf('555666777z555m66s'),
    winType: 'dianpao',
  });
  assert.ok(dragons.fans.some((f) => f.name === '大三元'));

  const orphans = scoreHand({
    concealed: tilesOf('19m19s19p1234567z1m'),
    winType: 'zimo',
  });
  assert.ok(orphans.fans.some((f) => f.name === '十三幺'));
  assert.equal(orphans.capped, 6);
});

test('red dragon is a wild only when laizi is on', () => {
  const won = tilesOf('123m456m789m111p2s5z');
  assert.equal(won.length, 14);
  assert.equal(isWinning(won), false);
  assert.equal(isWinning(won, 0, 31), true);

  const pairs = tilesOf('1122334455667m5z');
  assert.equal(isWinning(pairs), false);
  assert.equal(isWinning(pairs, 0, 31), true);

  const orphans = tilesOf('19m19s19p12346z1m55z');
  assert.equal(orphans.length, 14);
  assert.equal(isWinning(orphans, 0, 31), true);

  const tenpai = tilesOf('123m456m789m111p5z');
  assert.equal(tenpai.length, 13);
  assert.ok(shanten(tenpai, 0, 31) <= 0);
  assert.equal(winningTiles(tenpai, 0, 31).length, 34);

  const pure = scoreHand({
    concealed: tilesOf('123123456789m55z'),
    winType: 'zimo',
    laizi: true,
  });
  assert.ok(pure.fans.some((fan) => fan.name === '清一色'), pure.fans.map((fan) => fan.name).join(' '));
  const same = scoreHand({
    concealed: tilesOf('123123456789m55z'),
    winType: 'zimo',
  });
  assert.ok(!same.fans.some((fan) => fan.name === '清一色'));
});

test('shanten stays fast enough for a live table', () => {
  const wall = createWall();
  const hands = [];
  for (let i = 0; i < 40; i += 1) hands.push(wall.slice(i, i + 13));
  const start = Date.now();
  for (const hand of hands) shanten(hand);
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 2500, `40 shanten calls took ${elapsed}ms`);
});
