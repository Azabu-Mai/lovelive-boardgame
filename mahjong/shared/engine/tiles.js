// 牌表示与牌山
// 对外统一用字符串：'1m'..'9m' / '1p'..'9p' / '1s'..'9s' / '1z'..'7z'
// '0m' / '0p' / '0s' 表示赤 5
// 内部计算统一用 0..33 索引：0-8 万，9-17 筒，18-26 索，27-33 字（东南西北白发中）

export const SUITS = ['m', 'p', 's'];
export const TILE_KINDS = 34;
export const DRAGONS = [31, 32, 33]; // 白 发 中
export const WINDS = [27, 28, 29, 30]; // 东 南 西 北

export function tileToIndex(t) {
  const n = t.charCodeAt(0) - 48;
  const suit = t[1];
  if (suit === 'z') return 27 + n - 1;
  const si = SUITS.indexOf(suit);
  return si * 9 + (n === 0 ? 5 : n) - 1;
}

export function indexToTile(i) {
  if (i >= 27) return (i - 27 + 1) + 'z';
  return ((i % 9) + 1) + SUITS[Math.floor(i / 9)];
}

export function isAka(t) {
  return t.charCodeAt(0) === 48;
}

export function isHonor(i) { return i >= 27; }

export function isTerminal(i) { return i < 27 && (i % 9 === 0 || i % 9 === 8); }

export function isYaochu(i) { return isHonor(i) || isTerminal(i); }

export function isSimple(i) { return !isYaochu(i); }

export function isDragon(i) { return i >= 31; }

export function isWind(i) { return i >= 27 && i <= 30; }

// 宝牌指示牌 -> 宝牌
export function doraFromIndicator(i) {
  if (i >= 27) {
    if (i <= 30) return 27 + ((i - 27 + 1) % 4); // 东南西北 循环
    return 31 + ((i - 31 + 1) % 3); // 白发中 循环
  }
  const n = i % 9;
  return i - n + ((n + 1) % 9);
}

export function counts34(tiles) {
  const c = new Array(TILE_KINDS).fill(0);
  for (const t of tiles) c[tileToIndex(t)]++;
  return c;
}

export function sortTiles(tiles) {
  return tiles
    .slice()
    .sort((a, b) => {
      const ia = tileToIndex(a), ib = tileToIndex(b);
      if (ia !== ib) return ia - ib;
      return (isAka(a) ? 1 : 0) - (isAka(b) ? 1 : 0);
    });
}

export function tileLabel(t) {
  const names = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const n = t.charCodeAt(0) - 48;
  const suit = t[1];
  if (suit === 'z') return ['东', '南', '西', '北', '白', '发', '中'][n - 1];
  const s = { m: '万', p: '筒', s: '索' }[suit];
  return (n === 0 ? '赤' : names[n]) + s;
}

// 可复现随机数（seed 决定洗牌顺序，便于回放与测试）
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 生成 136 张牌并按 seed 洗牌
export function buildWall(seed, config = {}) {
  const aka = config.akaDora || { m: 1, p: 1, s: 1 };
  const wall = [];
  for (const s of SUITS) {
    for (let n = 1; n <= 9; n++) {
      for (let k = 0; k < 4; k++) wall.push(n + s);
    }
    // 把该花色的若干张 5 换成赤 5
    for (let k = 0; k < (aka[s] || 0); k++) {
      const idx = wall.lastIndexOf('5' + s);
      if (idx >= 0) wall[idx] = '0' + s;
    }
  }
  for (let n = 1; n <= 7; n++) {
    for (let k = 0; k < 4; k++) wall.push(n + 'z');
  }
  const rng = mulberry32(seed);
  for (let i = wall.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  return wall;
}

// 副露 -> 内部集合结构
export function meldToSet(meld) {
  const idx = meld.tiles.map(tileToIndex).sort((a, b) => a - b);
  switch (meld.type) {
    case 'chi':
      return { type: 'run', start: idx[0], open: true };
    case 'pon':
      return { type: 'trip', start: idx[0], open: true };
    case 'kan_open':
    case 'kan_added':
      return { type: 'kan', start: idx[0], open: true };
    case 'kan_closed':
      return { type: 'kan', start: idx[0], open: false };
    default:
      throw new Error('unknown meld type ' + meld.type);
  }
}

export function meldTiles(meld) {
  return meld.tiles.slice();
}
