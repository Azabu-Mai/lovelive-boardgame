// 向听数 / 听牌 / 和牌分解
// 说明：
// - 「是否听牌」一律用 waits() 精确暴力判定，不依赖向听数近似
// - shanten() 只用于界面提示（差几向听），允许近似

import { TILE_KINDS, isHonor } from './tiles.js';

export const ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

function isEmpty(c) {
  for (let i = 0; i < TILE_KINDS; i++) if (c[i] !== 0) return false;
  return true;
}

// 收集所有「面子和」+「将牌」的分解方式
function collectSets(c, start, need, acc, out) {
  if (need === 0) {
    if (isEmpty(c)) out.push(acc.map((s) => ({ ...s })));
    return;
  }
  let i = start;
  while (i < TILE_KINDS && c[i] === 0) i++;
  if (i >= TILE_KINDS) return;

  if (c[i] >= 3) {
    c[i] -= 3;
    acc.push({ type: 'trip', start: i, open: false });
    collectSets(c, i, need - 1, acc, out);
    acc.pop();
    c[i] += 3;
  }
  if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--; c[i + 1]--; c[i + 2]--;
    acc.push({ type: 'run', start: i, open: false });
    collectSets(c, i, need - 1, acc, out);
    acc.pop();
    c[i]++; c[i + 1]++; c[i + 2]++;
  }
}

/**
 * 列出所有「4 面子 + 1 将」的分解
 * @param {number[]} counts 34 长度计数（仅门清部分）
 * @param {number} needSets 还需要几个面子（= 4 - 副露数）
 */
export function agariPatterns(counts, needSets) {
  const out = [];
  for (let p = 0; p < TILE_KINDS; p++) {
    if (counts[p] < 2) continue;
    const c = counts.slice();
    c[p] -= 2;
    const bucket = [];
    collectSets(c, 0, needSets, [], bucket);
    for (const sets of bucket) out.push({ pair: p, sets });
  }
  return out;
}

export function isChiitoi(counts) {
  let pairs = 0;
  let kinds = 0;
  for (let i = 0; i < TILE_KINDS; i++) {
    if (counts[i] === 0) continue;
    if (counts[i] !== 2) return false;
    pairs++; kinds++;
  }
  return pairs === 7 && kinds === 7;
}

export function isKokushi(counts) {
  let total = 0;
  let kinds = 0;
  let hasPair = false;
  for (let i = 0; i < TILE_KINDS; i++) {
    if (counts[i] === 0) continue;
    if (!ORPHANS.includes(i)) return false;
    total += counts[i];
    kinds++;
    if (counts[i] >= 2) hasPair = true;
  }
  return total === 14 && kinds === 13 && hasPair;
}

/** 是否和牌形（含七对子 / 国士） */
export function isAgariCounts(counts, meldCount = 0) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total + meldCount * 3 !== 14) return false;
  if (meldCount === 0) {
    if (isKokushi(counts)) return true;
    if (isChiitoi(counts)) return true;
  }
  return agariPatterns(counts, 4 - meldCount).length > 0;
}

function shantenStandard(counts, meldCount) {
  let best = 8;
  const c = counts.slice();

  function dfs(i, sets, partials, pair) {
    if (i >= TILE_KINDS) {
      const total = sets + meldCount;
      if (total > 4) return;
      let ta = partials;
      if (total + ta > 4) ta = 4 - total;
      if (ta < 0) ta = 0;
      const sh = 8 - 2 * total - ta - pair;
      if (sh < best) best = sh;
      return;
    }
    if (c[i] === 0) { dfs(i + 1, sets, partials, pair); return; }

    if (c[i] >= 3) {
      c[i] -= 3; dfs(i, sets + 1, partials, pair); c[i] += 3;
    }
    if (i < 27) {
      const m = i % 9;
      if (m <= 6 && c[i + 1] && c[i + 2]) {
        c[i]--; c[i + 1]--; c[i + 2]--;
        dfs(i, sets + 1, partials, pair);
        c[i]++; c[i + 1]++; c[i + 2]++;
      }
      if (m <= 7 && c[i + 1]) {
        c[i]--; c[i + 1]--; dfs(i, sets, partials + 1, pair); c[i]++; c[i + 1]++;
      }
      if (m <= 6 && c[i + 2]) {
        c[i]--; c[i + 2]--; dfs(i, sets, partials + 1, pair); c[i]++; c[i + 2]++;
      }
    }
    if (c[i] >= 2) {
      c[i] -= 2; dfs(i, sets, partials + 1, pair); c[i] += 2;
    }
    if (c[i] >= 2 && pair === 0) {
      c[i] -= 2; dfs(i, sets, partials, 1); c[i] += 2;
    }
    c[i]--; dfs(i, sets, partials, pair); c[i]++;
  }

  dfs(0, 0, 0, 0);
  return best;
}

function shantenChiitoi(counts) {
  let pairs = 0;
  let kinds = 0;
  for (let i = 0; i < TILE_KINDS; i++) {
    if (counts[i] > 0) kinds++;
    if (counts[i] >= 2) pairs++;
  }
  return 6 - pairs + Math.max(0, 7 - kinds);
}

function shantenKokushi(counts) {
  let kinds = 0;
  let hasPair = false;
  for (const i of ORPHANS) {
    if (counts[i] > 0) kinds++;
    if (counts[i] >= 2) hasPair = true;
  }
  return 13 - kinds - (hasPair ? 1 : 0);
}

/** 向听数：0 = 听牌，-1 = 已和牌 */
export function shanten(counts, meldCount = 0) {
  let v = shantenStandard(counts, meldCount);
  if (meldCount === 0) {
    v = Math.min(v, shantenChiitoi(counts), shantenKokushi(counts));
  }
  return v;
}

/** 精确听牌列表（返回牌索引） */
export function waitIndices(counts, meldCount = 0) {
  const out = [];
  const c = counts.slice();
  for (let i = 0; i < TILE_KINDS; i++) {
    if (c[i] >= 4) continue;
    c[i]++;
    if (isAgariCounts(c, meldCount)) out.push(i);
    c[i]--;
  }
  return out;
}

export function isTenpai(counts, meldCount = 0) {
  return waitIndices(counts, meldCount).length > 0;
}

/** 是否为役牌字（用于平和判定等） */
export function isValueHonor(i, ctx) {
  if (i >= 31) return true;
  if (i === ctx.seatWind || i === ctx.roundWind) return true;
  return false;
}

export { isHonor };
