const { tilesToCounts, shantenCounts, isWinningCounts, isWinning, sumCounts } = require('./mahjong');

function waitsFromCounts(counts, meldCount, wildIndex) {
  const total = sumCounts(counts);
  const need = 4 - meldCount;
  if (total !== need * 3 + 1) return [];
  const waits = [];
  for (let i = 0; i < 34; i += 1) {
    counts[i] += 1;
    if (isWinningCounts(counts, meldCount, wildIndex)) waits.push(i);
    counts[i] -= 1;
  }
  return waits;
}

function analyzeDiscards(tiles, meldCount, visible = new Array(34).fill(0), wildIndex = null) {
  const target = 4 - meldCount;
  const counts = tilesToCounts(tiles);
  const cache = new Map();
  const hints = [];
  for (const tile of tiles) {
    let info = cache.get(tile.index);
    if (!info) {
      counts[tile.index] -= 1;
      const distance = shantenCounts(counts, target, wildIndex);
      const waits = distance <= 0 ? waitsFromCounts(counts, meldCount, wildIndex) : [];
      const ukeire = waits.reduce((sum, index) => sum + Math.max(0, 4 - (visible[index] || 0)), 0);
      info = {
        shanten: distance,
        waits,
        ukeire,
        breaksPair: counts[tile.index] >= 1,
      };
      counts[tile.index] += 1;
      cache.set(tile.index, info);
    }
    hints.push({
      tileId: tile.id,
      index: tile.index,
      shanten: info.shanten,
      waits: info.waits,
      ukeire: info.ukeire,
      breaksPair: info.breaksPair,
    });
  }
  return hints;
}

function bestShantenAfterDiscard(counts, target, wildIndex) {
  let best = target * 2 + 1;
  for (let i = 0; i < 34; i += 1) {
    if (!counts[i]) continue;
    counts[i] -= 1;
    const distance = shantenCounts(counts, target, wildIndex);
    counts[i] += 1;
    if (distance < best) best = distance;
    if (best <= -1) break;
  }
  return best;
}

function chooseTurn({ tiles, melds, visible, wildIndex = null }) {
  const meldCount = melds.length;
  if (isWinning(tiles, meldCount, wildIndex)) return { type: 'hu' };

  const counts = tilesToCounts(tiles);
  const target = 4 - meldCount;
  const current = bestShantenAfterDiscard(counts, target, wildIndex);
  let kong = null;

  for (let i = 0; i < 34; i += 1) {
    if (counts[i] < 4) continue;
    counts[i] -= 4;
    const raw = shantenCounts(counts, target - 1, wildIndex);
    counts[i] += 4;
    const score = current === 0 ? raw : raw - 1;
    if (score < current && (!kong || score < kong.score)) kong = { type: 'anKong', index: i, score };
  }

  for (const meld of melds) {
    if (meld.type !== 'pong') continue;
    const index = meld.tiles[0].index;
    if (!counts[index]) continue;
    counts[index] -= 1;
    const raw = shantenCounts(counts, target, wildIndex);
    counts[index] += 1;
    const score = current === 0 ? raw : raw - 1;
    if (score < current && (!kong || score < kong.score)) kong = { type: 'buGang', index, score };
  }

  if (kong) return { type: kong.type, index: kong.index };

  const hints = analyzeDiscards(tiles, meldCount, visible, wildIndex);
  hints.sort((a, b) => a.shanten - b.shanten || b.ukeire - a.ukeire || Number(a.breaksPair) - Number(b.breaksPair));
  const top = hints.filter((hint) => (
    hint.shanten === hints[0].shanten
    && hint.ukeire === hints[0].ukeire
    && hint.breaksPair === hints[0].breaksPair
  ));
  const pick = top[Math.floor(Math.random() * top.length)];
  return { type: 'discard', tileId: pick.tileId };
}

function chooseClaim({ tiles, melds, tile, actions, wildIndex = null }) {
  if (actions.some((action) => action.type === 'hu')) return { type: 'hu' };

  const meldCount = melds.length;
  const target = 4 - meldCount;
  const counts = tilesToCounts(tiles);
  const current = shantenCounts(counts, target, wildIndex);
  let best = null;
  const consider = (candidate) => {
    if (!best || candidate.sh < best.sh) best = candidate;
  };

  if (actions.some((action) => action.type === 'mingKong') && counts[tile.index] >= 3) {
    counts[tile.index] -= 3;
    const raw = shantenCounts(counts, target - 1, wildIndex);
    counts[tile.index] += 3;
    const score = current === 0 ? raw : raw - 1;
    if (score < current) consider({ type: 'mingKong', sh: score });
  }

  if (actions.some((action) => action.type === 'pong') && counts[tile.index] >= 2) {
    counts[tile.index] -= 2;
    const sh = bestShantenAfterDiscard(counts, target - 1, wildIndex);
    counts[tile.index] += 2;
    const honor = tile.index >= 27;
    if (sh < current || (sh === current && current > 0 && honor)) consider({ type: 'pong', sh });
  }

  const chi = actions.find((action) => action.type === 'chi');
  if (chi) {
    for (const indices of chi.options) {
      const next = counts.slice();
      let ok = true;
      for (const index of indices) {
        if (index === tile.index) continue;
        if (next[index] <= 0) ok = false;
        else next[index] -= 1;
      }
      if (!ok) continue;
      const sh = bestShantenAfterDiscard(next, target - 1, wildIndex);
      if (sh < current) consider({ type: 'chi', indices, sh });
    }
  }

  if (!best) return { type: 'pass' };
  if (best.type === 'chi') return { type: 'chi', indices: best.indices };
  return { type: best.type };
}

module.exports = {
  analyzeDiscards,
  chooseTurn,
  chooseClaim,
};
