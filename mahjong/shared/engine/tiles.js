'use strict';

/**
 * 牌的基础表示
 *
 * 内部统一用整数编码：
 *   0..33  普通牌（0-8 万1-9、9-17 筒1-9、18-26 索1-9、27-33 東南西北白發中）
 *   34..36 赤宝牌（赤5万、赤5筒、赤5索）
 * 所有需要「牌种」的地方都必须走 kindOf()，不要直接比较编码。
 */

const KIND_COUNT = 34;
const RED_KINDS = [4, 13, 22]; // 5m / 5p / 5s
const RED_BASE = 34;

const NUM_CN = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const SUIT_CHAR = ['m', 'p', 's'];
const HONOR_NAME = ['東', '南', '西', '北', '白', '發', '中'];

function kindOf(t) {
  return t >= RED_BASE ? RED_KINDS[t - RED_BASE] : t;
}

function isRed(t) {
  return t >= RED_BASE;
}

function redCodeOf(kind) {
  const i = RED_KINDS.indexOf(kind);
  return i < 0 ? -1 : RED_BASE + i;
}

function makeTile(kind, red) {
  return red ? redCodeOf(kind) : kind;
}

function kindName(k) {
  if (k < 27) return NUM_CN[k % 9] + SUIT_CHAR[Math.floor(k / 9)];
  return HONOR_NAME[k - 27];
}

function tileName(t) {
  if (isRed(t)) return '0' + SUIT_CHAR[Math.floor(kindOf(t) / 9)];
  return kindName(kindOf(t));
}

function tilesToString(tiles) {
  return tiles.map(tileName).join(' ');
}

/** 是否幺九牌（含字牌） */
function isYaochu(kind) {
  if (kind >= 27) return true;
  const n = kind % 9;
  return n === 0 || n === 8;
}

/** 是否字牌 */
function isHonor(kind) {
  return kind >= 27;
}

/** 是否风牌（東南西北） */
function isWind(kind) {
  return kind >= 27 && kind <= 30;
}

/** 是否三元牌（白发中） */
function isDragon(kind) {
  return kind >= 31 && kind <= 33;
}

/** 数牌花色 0/1/2，字牌返回 -1 */
function suitOf(kind) {
  return kind < 27 ? Math.floor(kind / 9) : -1;
}

/** 是否役牌（三元牌或场上/自家风牌） */
function isValueHonor(kind, seatWind, roundWind) {
  if (isDragon(kind)) return true;
  if (!isWind(kind)) return false;
  const windIndex = kind - 27; // 0 东 1 南 2 西 3 北
  return windIndex === seatWind || windIndex === roundWind;
}

function counts34(tiles) {
  const c = new Array(KIND_COUNT).fill(0);
  for (const t of tiles) c[kindOf(t)]++;
  return c;
}

function sumCounts(c) {
  let s = 0;
  for (let i = 0; i < KIND_COUNT; i++) s += c[i];
  return s;
}

/** 按牌种排序，赤牌排在同类普通牌之后，便于展示 */
function sortTiles(tiles) {
  return tiles.slice().sort((a, b) => {
    const ka = kindOf(a), kb = kindOf(b);
    if (ka !== kb) return ka - kb;
    return (isRed(a) ? 1 : 0) - (isRed(b) ? 1 : 0);
  });
}

function hasKind(tiles, kind) {
  return tiles.some((t) => kindOf(t) === kind);
}

function countKind(tiles, kind) {
  return tiles.reduce((n, t) => n + (kindOf(t) === kind ? 1 : 0), 0);
}

/** 从数组里移除一张指定牌（按编码精确匹配），返回是否成功 */
function removeTile(tiles, tile) {
  const i = tiles.indexOf(tile);
  if (i < 0) return false;
  tiles.splice(i, 1);
  return true;
}

/** 从数组里移除一张指定牌种（优先普通牌，赤牌留到最后），返回被移除的编码 */
function removeKind(tiles, kind) {
  let idx = -1;
  for (let i = 0; i < tiles.length; i++) {
    if (kindOf(tiles[i]) === kind && !isRed(tiles[i])) { idx = i; break; }
  }
  if (idx < 0) {
    for (let i = 0; i < tiles.length; i++) {
      if (kindOf(tiles[i]) === kind) { idx = i; break; }
    }
  }
  if (idx < 0) return -1;
  return tiles.splice(idx, 1)[0];
}

/** 指示牌 → 宝牌 */
function doraFromIndicator(kind) {
  if (kind < 27) {
    const suit = Math.floor(kind / 9);
    const n = kind % 9;
    return suit * 9 + ((n + 1) % 9);
  }
  if (kind <= 30) return 27 + ((kind - 27 + 1) % 4);
  if (kind <= 32) return 31 + ((kind - 31 + 1) % 3);
  return 31;
}

// ---------------------------------------------------------------------------
// 随机数：字符串种子 → mulberry32，保证同种子同牌山
// ---------------------------------------------------------------------------

function hashSeed(seed) {
  const str = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(a) {
  let x = a >>> 0;
  return function () {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededRng(seed) {
  return mulberry32(hashSeed(seed));
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * 生成牌山
 * @returns {{wall:number[], deadWall:number[]}} wall 为可取牌（122 张），deadWall 为王牌（14 张）
 *
 * 王牌布局（0 起）：
 *   0..3   岭上牌
 *   4,6,8,10,12 宝牌指示牌（最多 5 张，暗杠/明杠后逐张翻开）
 *   5,7,9,11,13 里宝牌指示牌
 */
function buildWall(seed, opts = {}) {
  const akaDora = opts.akaDora !== false;
  const rng = seededRng(seed);
  const tiles = [];
  for (let k = 0; k < KIND_COUNT; k++) {
    for (let i = 0; i < 4; i++) {
      if (akaDora && i === 0 && RED_KINDS.indexOf(k) >= 0) tiles.push(redCodeOf(k));
      else tiles.push(k);
    }
  }
  shuffle(tiles, rng);
  const deadWall = tiles.slice(0, 14);
  const wall = tiles.slice(14);
  return { wall, deadWall };
}

/** 校验牌山完整性（测试用）：每种牌恰好 4 张 */
function validateWall(all) {
  const c = new Array(KIND_COUNT).fill(0);
  for (const t of all) c[kindOf(t)]++;
  return c.every((n) => n === 4);
}

module.exports = {
  KIND_COUNT,
  RED_KINDS,
  RED_BASE,
  kindOf,
  isRed,
  redCodeOf,
  makeTile,
  kindName,
  tileName,
  tilesToString,
  isYaochu,
  isHonor,
  isWind,
  isDragon,
  suitOf,
  isValueHonor,
  counts34,
  sumCounts,
  sortTiles,
  hasKind,
  countKind,
  removeTile,
  removeKind,
  doraFromIndicator,
  hashSeed,
  seededRng,
  shuffle,
  buildWall,
  validateWall,
};
