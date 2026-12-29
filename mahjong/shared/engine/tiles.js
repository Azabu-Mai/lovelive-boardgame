'use strict';

/**
 * 牌编码（与前后端共享，零依赖）：
 *   0-8   万 1-9
 *   9-17  筒 1-9
 *   18-26 索 1-9
 *   27-33 东 南 西 北 白 发 中
 *   34-36 赤 5 万 / 赤 5 筒 / 赤 5 索
 */

const RED_BASE = [4, 13, 22];
const HONOR_NAMES = ['东', '南', '西', '北', '白', '发', '中'];
const RANK_NAMES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const SUIT_NAMES = ['万', '筒', '索'];

/** 赤牌 -> 对应普通牌 */
function kindOf(t) {
  return t >= 34 ? RED_BASE[t - 34] : t;
}

function isRed(t) {
  return t >= 34;
}

function isHonor(k) {
  return k >= 27;
}

function isTerminal(k) {
  return k < 27 && (k % 9 === 0 || k % 9 === 8);
}

function isTerminalOrHonor(k) {
  return isHonor(k) || isTerminal(k);
}

/** 0=万 1=筒 2=索 3=字 */
function suitOf(k) {
  return k >= 27 ? 3 : (k / 9) | 0;
}

/** 1-9，字牌返回 1-7 */
function rankOf(k) {
  return k >= 27 ? k - 27 + 1 : (k % 9) + 1;
}

function tileName(t) {
  const k = kindOf(t);
  if (k >= 27) return HONOR_NAMES[k - 27];
  return RANK_NAMES[k % 9] + SUIT_NAMES[suitOf(k)];
}

function counts34(tiles) {
  const c = new Array(34).fill(0);
  for (const t of tiles) c[kindOf(t)]++;
  return c;
}

function countKind(c, k) {
  return c[k] || 0;
}

function countTiles(c) {
  let n = 0;
  for (let i = 0; i < 34; i++) n += c[i];
  return n;
}

function sortTiles(tiles) {
  return tiles.slice().sort((a, b) => kindOf(a) - kindOf(b) || a - b);
}

/** 宝牌指示牌 -> 实际宝牌 */
function doraFromIndicator(k) {
  if (k < 27) {
    const r = k % 9;
    return k - r + (r === 8 ? 0 : r + 1);
  }
  if (k < 31) return 27 + ((k - 27 + 1) % 4);
  return 31 + ((k - 31 + 1) % 3);
}

/** 字符串种子 -> 32 位整数 */
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(a) {
  let t = a >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 造牌山：136 张，末尾 14 张为王牌（由 game.js 切分）。
 * 有五张赤牌时，5 万/筒/索 各 3 张普通 + 1 张赤。
 */
function buildWall(seed, config) {
  const cfg = config || {};
  const aka = cfg.aka !== false;
  const tiles = [];
  for (let k = 0; k < 34; k++) {
    const red = aka && RED_BASE.indexOf(k) >= 0;
    const copies = red ? 3 : 4;
    for (let i = 0; i < copies; i++) tiles.push(k);
    if (red) tiles.push(34 + RED_BASE.indexOf(k));
  }
  const rng = mulberry32(hashSeed(String(seed)));
  for (let i = tiles.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const tmp = tiles[i];
    tiles[i] = tiles[j];
    tiles[j] = tmp;
  }
  return tiles;
}

module.exports = {
  RED_BASE,
  HONOR_NAMES,
  RANK_NAMES,
  SUIT_NAMES,
  kindOf,
  isRed,
  isHonor,
  isTerminal,
  isTerminalOrHonor,
  suitOf,
  rankOf,
  tileName,
  counts34,
  countKind,
  countTiles,
  sortTiles,
  doraFromIndicator,
  hashSeed,
  mulberry32,
  buildWall,
};
