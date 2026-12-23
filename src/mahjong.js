// Chinese Mahjong core: tiles, winning hands, shanten, and 推倒胡 scoring.
// Tile index 0-33: 1-9万, 1-9条, 1-9筒, 东南西北, 中發白.

const FAN_CAP = 6;
const BASE_POINTS = 8;
const LAIZI_INDEX = 31;
const NUM = '一二三四五六七八九';
const WIND_CHARS = '东南西北';
const DRAGON_CHARS = '中發白';
const SUIT_CHARS = { m: '万', s: '条', p: '筒' };

function makeTile(index, copy) {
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
  const code = `${rank}${suit}`;
  return { id: `${code}#${copy}`, suit, rank, index, copy, code };
}

function tileName(index) {
  if (index < 27) return NUM[index % 9] + SUIT_CHARS[index < 9 ? 'm' : index < 18 ? 's' : 'p'];
  if (index < 31) return WIND_CHARS[index - 27];
  return DRAGON_CHARS[index - 31];
}

function tilesToCounts(tiles) {
  const counts = new Array(34).fill(0);
  for (const tile of tiles) counts[tile.index] += 1;
  return counts;
}

function sumCounts(counts) {
  let n = 0;
  for (let i = 0; i < 34; i += 1) n += counts[i];
  return n;
}

function shuffle(list, rng = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

function createWall(rng = Math.random) {
  const wall = [];
  for (let index = 0; index < 34; index += 1) {
    for (let copy = 0; copy < 4; copy += 1) wall.push(makeTile(index, copy));
  }
  return shuffle(wall, rng);
}

// "123m456m789m111p22s" — suits m万 s条 p筒 z字 (1-4 winds, 5-7 dragons).
function parseHand(str) {
  const tiles = [];
  const used = new Array(34).fill(0);
  const re = /(\d+)([mpsz])/g;
  let match = re.exec(str);
  while (match) {
    const digits = match[1];
    const suit = match[2];
    for (const digit of digits) {
      const rank = Number(digit);
      let index;
      if (suit === 'm') index = rank - 1;
      else if (suit === 's') index = 8 + rank;
      else if (suit === 'p') index = 17 + rank;
      else index = 26 + rank;
      const copy = used[index];
      used[index] += 1;
      if (copy > 3) throw new Error(`More than 4 copies of ${tileName(index)} in "${str}"`);
      tiles.push(makeTile(index, copy));
    }
    match = re.exec(str);
  }
  return tiles;
}

function canFormMelds(counts, need) {
  if (need === 0) {
    for (let i = 0; i < 34; i += 1) if (counts[i]) return false;
    return true;
  }
  let i = 0;
  while (i < 34 && counts[i] === 0) i += 1;
  if (i >= 34) return false;

  if (counts[i] >= 3) {
    counts[i] -= 3;
    if (canFormMelds(counts, need - 1)) {
      counts[i] += 3;
      return true;
    }
    counts[i] += 3;
  }
  if (i < 27 && i % 9 <= 6 && counts[i + 1] > 0 && counts[i + 2] > 0) {
    counts[i] -= 1;
    counts[i + 1] -= 1;
    counts[i + 2] -= 1;
    if (canFormMelds(counts, need - 1)) {
      counts[i] += 1;
      counts[i + 1] += 1;
      counts[i + 2] += 1;
      return true;
    }
    counts[i] += 1;
    counts[i + 1] += 1;
    counts[i + 2] += 1;
  }
  return false;
}

function isSevenPairs(counts) {
  let pairs = 0;
  for (let i = 0; i < 34; i += 1) {
    const c = counts[i];
    if (c === 0) continue;
    if (c === 2) pairs += 1;
    else if (c === 4) pairs += 2;
    else return false;
  }
  return pairs === 7;
}

const TERMINALS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

function isKokushi(counts) {
  let pair = 0;
  for (let i = 0; i < 34; i += 1) {
    const terminal = TERMINALS.includes(i);
    if (!terminal && counts[i] > 0) return false;
    if (!terminal) continue;
    if (counts[i] === 0 || counts[i] > 2) return false;
    if (counts[i] === 2) pair += 1;
  }
  return pair === 1;
}

function sevenPairsWild(counts, wilds) {
  let pairs = 0;
  let need = 0;
  for (let i = 0; i < 34; i += 1) {
    const c = counts[i];
    if (!c) continue;
    if (c > 4) return false;
    if (c === 1 || c === 3) need += 1;
    pairs += Math.ceil(c / 2);
  }
  if (need > wilds) return false;
  const left = wilds - need;
  if (left % 2 !== 0) return false;
  return pairs + left / 2 === 7;
}

function kokushiWild(counts, wilds) {
  let missing = 0;
  let pair = false;
  for (let i = 0; i < 34; i += 1) {
    if (!counts[i]) continue;
    if (!TERMINALS.includes(i) || counts[i] > 2) return false;
  }
  for (const i of TERMINALS) {
    const c = counts[i];
    if (c === 0) missing += 1;
    else if (c >= 2) {
      if (pair) return false;
      pair = true;
    }
  }
  return wilds === missing + (pair ? 0 : 1);
}

function firstAllowed(allow) {
  if (!allow) return 0;
  for (let i = 0; i < 34; i += 1) if (allow(i)) return i;
  return -1;
}

// Wilds stand in for missing tiles. Returns the indexes they became, or null.
function firstAssign(countsIn, wilds, meldsNeeded, allow) {
  const counts = countsIn.slice();
  const memo = new Map();

  function dfs(w, m, pair) {
    let i = 0;
    while (i < 34 && counts[i] === 0) i += 1;
    const key = `${i}:${w}:${m}:${pair}:${counts.join(',')}`;
    if (memo.has(key)) return memo.get(key);

    if (i >= 34) {
      const made = [];
      let left = w;
      if (!pair) {
        if (left < 2) {
          memo.set(key, null);
          return null;
        }
        const at = firstAllowed(allow);
        if (at < 0) {
          memo.set(key, null);
          return null;
        }
        made.push(at, at);
        left -= 2;
      }
      if (left !== m * 3) {
        memo.set(key, null);
        return null;
      }
      if (left > 0) {
        const at = firstAllowed(allow);
        if (at < 0) {
          memo.set(key, null);
          return null;
        }
        for (let n = 0; n < left; n += 1) made.push(at);
      }
      memo.set(key, made);
      return made;
    }

    if (m > 0) {
      const use = Math.min(counts[i], 3);
      const needW = 3 - use;
      if (w >= needW && (needW === 0 || !allow || allow(i))) {
        counts[i] -= use;
        const rest = dfs(w - needW, m - 1, pair);
        counts[i] += use;
        if (rest) {
          const got = [];
          for (let n = 0; n < needW; n += 1) got.push(i);
          const result = got.concat(rest);
          memo.set(key, result);
          return result;
        }
      }
    }

    if (!pair) {
      const use = Math.min(counts[i], 2);
      const needW = 2 - use;
      if (w >= needW && (needW === 0 || !allow || allow(i))) {
        counts[i] -= use;
        const rest = dfs(w - needW, m, true);
        counts[i] += use;
        if (rest) {
          const got = [];
          for (let n = 0; n < needW; n += 1) got.push(i);
          const result = got.concat(rest);
          memo.set(key, result);
          return result;
        }
      }
    }

    if (m > 0 && i < 27) {
      const rank = i % 9;
      const base = i - rank;
      for (let start = Math.max(0, rank - 2); start <= Math.min(6, rank); start += 1) {
        const seq = [base + start, base + start + 1, base + start + 2];
        let needW = 0;
        let possible = true;
        const use = [0, 0, 0];
        for (let k = 0; k < 3; k += 1) {
          if (counts[seq[k]] > 0) use[k] = 1;
          else {
            needW += 1;
            if (allow && !allow(seq[k])) possible = false;
          }
        }
        const at = seq.indexOf(i);
        if (!possible || needW > w || use[at] !== 1) continue;
        for (let k = 0; k < 3; k += 1) counts[seq[k]] -= use[k];
        const rest = dfs(w - needW, m - 1, pair);
        for (let k = 0; k < 3; k += 1) counts[seq[k]] += use[k];
        if (rest) {
          const got = [];
          for (let k = 0; k < 3; k += 1) if (!use[k]) got.push(seq[k]);
          const result = got.concat(rest);
          memo.set(key, result);
          return result;
        }
      }
    }

    memo.set(key, null);
    return null;
  }

  return dfs(wilds, meldsNeeded, false);
}

function sevenAssign(counts, wilds) {
  if (!sevenPairsWild(counts, wilds)) return null;
  const made = [];
  let left = wilds;
  let suitBase = 0;
  let best = -1;
  for (const base of [0, 9, 18]) {
    let n = 0;
    for (let rank = 0; rank < 9; rank += 1) n += counts[base + rank];
    if (n > best) {
      best = n;
      suitBase = base;
    }
  }
  for (let i = 0; i < 34; i += 1) {
    const c = counts[i];
    if (c === 1 || c === 3) {
      made.push(i);
      left -= 1;
    }
  }
  while (left >= 2) {
    made.push(suitBase, suitBase);
    left -= 2;
  }
  return left === 0 ? made : null;
}

function kokushiAssign(counts, wilds) {
  if (!kokushiWild(counts, wilds)) return null;
  const made = [];
  let pair = false;
  for (const i of TERMINALS) if (counts[i] >= 2) pair = true;
  for (const i of TERMINALS) if (counts[i] === 0) made.push(i);
  if (!pair) {
    const at = TERMINALS.find((i) => counts[i] >= 1) ?? made[0];
    made.push(at);
  }
  return made.length === wilds ? made : null;
}

function isWinningCounts(counts, meldCount = 0, wildIndex = null) {
  const wilds = wildIndex == null ? 0 : (counts[wildIndex] || 0);
  if (wilds > 0) {
    if (isWinningCounts(counts, meldCount, null)) return true;
    const base = counts.slice();
    base[wildIndex] = 0;
    const total = sumCounts(base) + wilds;
    const need = 4 - meldCount;
    if (need < 0 || total !== need * 3 + 2) return false;
    if (meldCount === 0 && total === 14 && (sevenPairsWild(base, wilds) || kokushiWild(base, wilds))) return true;
    return firstAssign(base, wilds, need, null) != null;
  }
  const total = sumCounts(counts);
  const need = 4 - meldCount;
  if (need < 0 || total !== need * 3 + 2) return false;
  if (meldCount === 0 && total === 14 && (isSevenPairs(counts) || isKokushi(counts))) return true;
  for (let i = 0; i < 34; i += 1) {
    if (counts[i] < 2) continue;
    counts[i] -= 2;
    const ok = canFormMelds(counts, need);
    counts[i] += 2;
    if (ok) return true;
  }
  return false;
}

function isWinning(tiles, meldCount = 0, wildIndex = null) {
  return isWinningCounts(tilesToCounts(tiles), meldCount, wildIndex);
}

function winningTiles(tiles, meldCount = 0, wildIndex = null) {
  const counts = tilesToCounts(tiles);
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

function chiitoiShanten(counts) {
  let pairs = 0;
  let kinds = 0;
  for (let i = 0; i < 34; i += 1) {
    const c = counts[i];
    if (c <= 0) continue;
    kinds += 1;
    if (c >= 2) pairs += 1;
    if (c >= 4) pairs += 1;
  }
  let sh = 6 - pairs;
  if (kinds > 7) sh += kinds - 7;
  return Math.max(-1, sh);
}

function kokushiShanten(counts) {
  let unique = 0;
  let pair = false;
  for (const i of TERMINALS) {
    if (counts[i] > 0) unique += 1;
    if (counts[i] >= 2) pair = true;
  }
  return 13 - unique - (pair ? 1 : 0);
}

function hasNeighbor(counts, i) {
  if (i >= 27) return false;
  const r = i % 9;
  if (r >= 1 && counts[i - 1]) return true;
  if (r >= 2 && counts[i - 2]) return true;
  if (r <= 7 && counts[i + 1]) return true;
  if (r <= 6 && counts[i + 2]) return true;
  return false;
}

function standardShanten(countsIn, target, ceiling) {
  const counts = countsIn.slice();
  let best = ceiling;
  const seen = new Set();

  function finish(m, t, p) {
    if (m > target) return;
    let tt = t;
    if (m + tt > target) tt = target - m;
    if (tt < 0) tt = 0;
    const s = (target - m) * 2 - tt - (p ? 1 : 0);
    if (s < best) best = s;
  }

  function dfs(m, t, p, left) {
    if (best <= -1) return;
    let mm = m;
    let tt = t;
    if (mm > target) return;
    if (mm + tt > target) tt = target - mm;
    const cur = (target - mm) * 2 - tt - (p ? 1 : 0);
    const slots = Math.max(0, target - mm - tt);
    const struct = tt + slots * 2 + (p ? 0 : 1);
    const lb = cur - Math.min(struct, left);
    if (lb >= best) return;

    let i = 0;
    while (i < 34 && counts[i] === 0) i += 1;
    if (i >= 34) {
      finish(m, t, p);
      return;
    }

    let key = '';
    for (let k = i; k < 34; k += 1) key += counts[k];
    key += `:${m}${t}${p}`;
    if (seen.has(key)) return;
    seen.add(key);

    const c = counts[i];
    if (c === 1 && (i >= 27 || !hasNeighbor(counts, i))) {
      counts[i] -= 1;
      dfs(m, t, p, left - 1);
      counts[i] += 1;
      return;
    }

    if (c >= 3 && m < target) {
      counts[i] -= 3;
      dfs(m + 1, t, p, left - 3);
      counts[i] += 3;
      if (best <= -1) return;
    }
    if (i < 27 && m < target && i % 9 <= 6 && counts[i + 1] > 0 && counts[i + 2] > 0) {
      counts[i] -= 1;
      counts[i + 1] -= 1;
      counts[i + 2] -= 1;
      dfs(m + 1, t, p, left - 3);
      counts[i] += 1;
      counts[i + 1] += 1;
      counts[i + 2] += 1;
      if (best <= -1) return;
    }
    if (c >= 2 && !p) {
      counts[i] -= 2;
      dfs(m, t, 1, left - 2);
      counts[i] += 2;
      if (best <= -1) return;
    }
    if (c >= 2 && m + t < target) {
      counts[i] -= 2;
      dfs(m, t + 1, p, left - 2);
      counts[i] += 2;
      if (best <= -1) return;
    }
    if (i < 27 && m + t < target && i % 9 <= 7 && counts[i + 1] > 0) {
      counts[i] -= 1;
      counts[i + 1] -= 1;
      dfs(m, t + 1, p, left - 2);
      counts[i] += 1;
      counts[i + 1] += 1;
      if (best <= -1) return;
    }
    if (i < 27 && m + t < target && i % 9 <= 6 && counts[i + 2] > 0) {
      counts[i] -= 1;
      counts[i + 2] -= 1;
      dfs(m, t + 1, p, left - 2);
      counts[i] += 1;
      counts[i + 2] += 1;
      if (best <= -1) return;
    }
    counts[i] -= 1;
    dfs(m, t, p, left - 1);
    counts[i] += 1;
  }

  dfs(0, 0, 0, sumCounts(counts));
  return best;
}

function shantenCounts(counts, target = 4, wildIndex = null) {
  const wilds = wildIndex == null ? 0 : (counts[wildIndex] || 0);
  if (wilds > 0) {
    const base = counts.slice();
    base[wildIndex] = 0;
    const total = sumCounts(counts);
    if (total === target * 3 + 2 && isWinningCounts(counts, 4 - target, wildIndex)) return -1;
    return Math.max(-1, shantenCounts(base, target, null) - wilds);
  }
  const total = sumCounts(counts);
  let best = target * 2;
  if (target === 4 && total >= 13 && total <= 14) {
    best = Math.min(best, chiitoiShanten(counts), kokushiShanten(counts));
    if (best <= -1) return -1;
  }
  return Math.min(best, standardShanten(counts, target, best));
}

function shanten(tiles, meldCount = 0, wildIndex = null) {
  return shantenCounts(tilesToCounts(tiles), 4 - meldCount, wildIndex);
}

function chiOptions(hand, tile) {
  if (tile.index >= 27) return [];
  const counts = tilesToCounts(hand);
  const r = tile.index % 9;
  const base = tile.index - r;
  const options = [];
  for (const start of [r - 2, r - 1, r]) {
    if (start < 0 || start > 6) continue;
    const seq = [base + start, base + start + 1, base + start + 2];
    const need = new Array(9).fill(0);
    for (const idx of seq) if (idx !== tile.index) need[idx - base] += 1;
    let ok = true;
    for (let k = 0; k < 9; k += 1) if (counts[base + k] < need[k]) ok = false;
    if (ok) options.push(seq);
  }
  return options;
}

function allTiles(concealed, melds) {
  const tiles = concealed.slice();
  for (const meld of melds) tiles.push(...meld.tiles);
  return tiles;
}

function isPungShape(counts, meldCount) {
  const need = 4 - meldCount;
  for (let i = 0; i < 34; i += 1) {
    if (counts[i] < 2) continue;
    counts[i] -= 2;
    let groups = 0;
    let ok = true;
    for (let j = 0; j < 34; j += 1) {
      if (counts[j] === 0) continue;
      if (counts[j] === 3) groups += 1;
      else ok = false;
    }
    counts[i] += 2;
    if (ok && groups === need) return true;
  }
  return false;
}

function hasStraight(counts) {
  for (const base of [0, 9, 18]) {
    let ok = true;
    for (let r = 0; r < 9; r += 1) if (counts[base + r] < 1) ok = false;
    if (!ok) continue;
    for (let r = 0; r < 9; r += 1) counts[base + r] -= 1;
    const rest = sumCounts(counts);
    let good = false;
    if (rest === 5) good = isWinningCounts(counts, 3);
    else if (rest === 6) {
      let kong = 0;
      let pair = 0;
      let other = 0;
      for (let i = 0; i < 34; i += 1) {
        if (counts[i] === 0) continue;
        if (counts[i] === 4) kong += 1;
        else if (counts[i] === 2) pair += 1;
        else other += 1;
      }
      good = other === 0 && kong === 1 && pair === 1;
    }
    for (let r = 0; r < 9; r += 1) counts[base + r] += 1;
    if (good) return true;
  }
  return false;
}

function suitProfile(counts) {
  const suits = [0, 0, 0];
  let honors = 0;
  for (let i = 0; i < 34; i += 1) {
    if (!counts[i]) continue;
    if (i >= 27) honors += counts[i];
    else suits[Math.floor(i / 9)] += counts[i];
  }
  return { used: suits.filter((n) => n > 0).length, honors };
}

function isAllSimples(counts) {
  for (let i = 0; i < 34; i += 1) {
    if (!counts[i]) continue;
    if (i >= 27) return false;
    const r = i % 9;
    if (r === 0 || r === 8) return false;
  }
  return true;
}

function dragonWindFans(counts) {
  const fans = [];
  const dragons = [31, 32, 33].map((i) => counts[i]);
  const winds = [27, 28, 29, 30].map((i) => counts[i]);
  const dragonPungs = dragons.filter((n) => n >= 3).length;
  const dragonPair = dragons.filter((n) => n === 2).length;
  const windPungs = winds.filter((n) => n >= 3).length;
  const windPair = winds.filter((n) => n >= 2).length;
  if (dragonPungs === 3) fans.push(['大三元', 8]);
  else if (dragonPungs === 2 && dragonPair === 1) fans.push(['小三元', 4]);
  if (windPungs === 4) fans.push(['大四喜', 8]);
  else if (windPungs === 3 && windPair >= 1 && winds.some((n) => n === 2)) fans.push(['小四喜', 4]);
  return fans;
}

function scoreHand({ concealed, melds = [], winType = 'zimo', flags = {}, laizi = false }) {
  if (laizi) {
    const better = laiziScore({ concealed, melds, winType, flags });
    if (better) return better;
  }
  const counts = tilesToCounts(allTiles(concealed, melds));
  const concealedCounts = tilesToCounts(concealed);
  const openMelds = melds.filter((m) => m.open);
  const menqing = openMelds.length === 0;
  const noChi = melds.every((m) => m.type !== 'chi');
  const seven = melds.length === 0 && isSevenPairs(counts);
  const kokushi = melds.length === 0 && isKokushi(counts);
  const pung = !seven && !kokushi && noChi && isPungShape(concealedCounts.slice(), melds.length);
  const straight = !seven && !kokushi && hasStraight(counts.slice());
  const profile = suitProfile(counts);
  const fans = [];

  if (kokushi) fans.push(['十三幺', 8]);
  else if (seven) {
    const quads = counts.filter((c) => c === 4).length;
    if (quads >= 2) fans.push(['双豪华七对', 6]);
    else if (quads === 1) fans.push(['豪华七对', 4]);
    else fans.push(['七对', 2]);
  } else if (pung) fans.push(['碰碰胡', 2]);
  else if (straight) fans.push(['一条龙', 3]);
  else fans.push(['平胡', 1]);

  if (!kokushi) {
    if (profile.used === 1 && profile.honors === 0) fans.push(['清一色', 4]);
    else if (profile.used === 1 && profile.honors > 0) fans.push(['混一色', 2]);
    else if (profile.used === 0 && profile.honors > 0) fans.push(['字一色', 6]);
    if (isAllSimples(counts)) fans.push(['断幺', 1]);
    if (menqing && !seven && !kokushi) fans.push(['门清', 1]);
    if (!kokushi) fans.push(...dragonWindFans(counts));
  }

  if (openMelds.length === 4 && concealed.length === 2) fans.push(['全求人', 1]);
  if (flags.tianHu) fans.push(['天胡', 6]);
  else if (winType === 'zimo') fans.push(['自摸', 1]);
  if (flags.diHu) fans.push(['地胡', 6]);
  if (flags.gangShang) fans.push(['杠上开花', 1]);
  if (flags.haiDi && winType === 'zimo') fans.push(['海底捞月', 1]);
  if (flags.heDi && winType !== 'zimo') fans.push(['河底捞鱼', 1]);
  if (winType === 'qianggang') fans.push(['抢杠', 1]);

  const fan = fans.reduce((sum, entry) => sum + entry[1], 0);
  const capped = Math.min(FAN_CAP, Math.max(1, fan));
  return {
    fans: fans.map(([name, value]) => ({ name, value })),
    fan,
    capped,
    points: BASE_POINTS * 2 ** (capped - 1),
    limited: fan > FAN_CAP,
  };
}

function tilesFromAssign(fixed, assign) {
  return fixed.concat(assign.map((index, copy) => makeTile(index, copy)));
}

function laiziScore({ concealed, melds, winType, flags }) {
  const wildTiles = concealed.filter((tile) => tile.index === LAIZI_INDEX);
  if (!wildTiles.length) return null;
  const fixed = concealed.filter((tile) => tile.index !== LAIZI_INDEX);
  const real = tilesToCounts(fixed);
  const wilds = wildTiles.length;
  const need = 4 - melds.length;
  const candidates = [];
  const seen = new Set();

  function consider(assign) {
    if (!assign || assign.length !== wilds) return;
    const key = assign.slice().sort((a, b) => a - b).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const tiles = tilesFromAssign(fixed, assign);
    if (!isWinning(tiles, melds.length)) return;
    candidates.push(scoreHand({ concealed: tiles, melds, winType, flags }));
  }

  if (isWinning(concealed, melds.length)) {
    candidates.push(scoreHand({ concealed, melds, winType, flags }));
  }
  consider(firstAssign(real, wilds, need, null));
  if (wilds <= 2) {
    const spot = (a, b) => consider(wilds === 1 ? [a] : [a, b]);
    for (let a = 0; a < 34; a += 1) {
      if (wilds === 1) spot(a, a);
      else for (let b = a; b < 34; b += 1) spot(a, b);
    }
  } else {
    for (let i = 0; i < 34; i += 1) consider(Array(wilds).fill(i));
  }
  if (melds.length === 0) {
    consider(sevenAssign(real, wilds));
    consider(kokushiAssign(real, wilds));
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.points - a.points || b.fan - a.fan);
  return candidates[0];
}

function publicTile(tile, extra = {}) {
  if (!tile) return null;
  return {
    id: tile.id,
    suit: tile.suit,
    rank: tile.rank,
    index: tile.index,
    name: tileName(tile.index),
    ...extra,
  };
}

function sortTiles(tiles) {
  return tiles.slice().sort((a, b) => a.index - b.index || a.copy - b.copy);
}

module.exports = {
  FAN_CAP,
  BASE_POINTS,
  LAIZI_INDEX,
  makeTile,
  tileName,
  tilesToCounts,
  sumCounts,
  shuffle,
  createWall,
  parseHand,
  isWinning,
  isWinningCounts,
  winningTiles,
  shanten,
  shantenCounts,
  chiOptions,
  scoreHand,
  publicTile,
  sortTiles,
  allTiles,
};
