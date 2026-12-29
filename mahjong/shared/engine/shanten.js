'use strict';

/**
 * 向听 / 和了形判定
 *
 * 约定：counts 为 34 长度的牌种计数数组（赤牌已归并到 5），meldCount 为已副露面子数
 * （暗杠也算面子，因为暗杠占用了 4 张牌中的 3 张面子名额）。
 */

const { KIND_COUNT, counts34, sumCounts } = require('./tiles');

/** 枚举所有「needSets 个面子 + 1 个雀头」的拆解方式 */
function enumerateSets(counts, needSets) {
  const results = [];
  const c = counts.slice();
  const sets = [];

  function rec(i, pair) {
    while (i < KIND_COUNT && c[i] === 0) i++;
    if (i === KIND_COUNT) {
      if (sets.length === needSets && pair >= 0) {
        results.push({ sets: sets.slice(), pair });
      }
      return;
    }
    if (sets.length > needSets) return;

    // 刻子
    if (c[i] >= 3) {
      c[i] -= 3;
      sets.push({ t: 'trip', k: i });
      rec(i, pair);
      sets.pop();
      c[i] += 3;
    }
    // 顺子
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--; c[i + 1]--; c[i + 2]--;
      sets.push({ t: 'run', k: i });
      rec(i, pair);
      sets.pop();
      c[i]++; c[i + 1]++; c[i + 2]++;
    }
    // 雀头
    if (pair < 0 && c[i] >= 2) {
      c[i] -= 2;
      rec(i, i);
      c[i] += 2;
    }
  }

  rec(0, -1);
  return results;
}

function isKokushi(counts) {
  if (sumCounts(counts) !== 14) return false;
  let pair = 0;
  for (let k = 0; k < KIND_COUNT; k++) {
    if (k >= 27 || k % 9 === 0 || k % 9 === 8) {
      if (counts[k] === 0) return false;
      if (counts[k] === 2) pair++;
      else if (counts[k] !== 1) return false;
    } else if (counts[k] !== 0) return false;
  }
  return pair === 1;
}

function isChiitoi(counts) {
  if (sumCounts(counts) !== 14) return false;
  let pairs = 0;
  for (let k = 0; k < KIND_COUNT; k++) {
    if (counts[k] === 0) continue;
    if (counts[k] !== 2) return false; // 七对子必须七种不同牌各两张
    pairs++;
  }
  return pairs === 7;
}

/** 是否和了形（counts 合计需为 14-3*meldCount） */
function isAgariCounts(counts, meldCount = 0) {
  const total = 14 - 3 * meldCount;
  if (sumCounts(counts) !== total) return false;
  if (meldCount === 0) {
    if (isChiitoi(counts) || isKokushi(counts)) return true;
  }
  const needSets = 4 - meldCount;
  return enumerateSets(counts, needSets).length > 0;
}

/** 13 张（或 13-3*meldCount）听牌时，返回所有和了牌种 */
function waitIndices(counts13, meldCount = 0) {
  const out = [];
  const c = counts13.slice();
  for (let k = 0; k < KIND_COUNT; k++) {
    if (c[k] >= 4) continue;
    c[k]++;
    if (isAgariCounts(c, meldCount)) out.push(k);
    c[k]--;
  }
  return out;
}

function isTenpaiCounts(counts13, meldCount = 0) {
  return waitIndices(counts13, meldCount).length > 0;
}

/** 直接对牌数组判断听牌（13 - 3*meldCount 张） */
function isTenpai(hand, meldCount = 0) {
  return isTenpaiCounts(counts34(hand), meldCount);
}

/**
 * 标准形向听数（不含七对子/国士），-1 表示和了
 */
function standardShanten(counts, meldCount = 0) {
  let best = 8;
  const c = counts.slice();

  function evaluate(melds, taatsu, pair) {
    const M = melds + meldCount;
    if (M > 4) return;
    let t = taatsu;
    if (M + t > 4) t = 4 - M;
    const s = 8 - 2 * M - t - (pair ? 1 : 0);
    if (s < best) best = s;
  }

  function rec(i, melds, taatsu, pair) {
    while (i < KIND_COUNT && c[i] === 0) i++;
    if (i === KIND_COUNT) {
      evaluate(melds, taatsu, pair);
      return;
    }
    if (melds + taatsu > 4) return;

    // 刻子
    if (c[i] >= 3) {
      c[i] -= 3;
      rec(i, melds + 1, taatsu, pair);
      c[i] += 3;
    }
    // 顺子
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--; c[i + 1]--; c[i + 2]--;
      rec(i, melds + 1, taatsu, pair);
      c[i]++; c[i + 1]++; c[i + 2]++;
    }
    // 雀头
    if (c[i] >= 2 && !pair) {
      c[i] -= 2;
      rec(i, melds, taatsu, true);
      c[i] += 2;
    }
    // 对子当搭子
    if (c[i] >= 2 && melds + taatsu < 4) {
      c[i] -= 2;
      rec(i, melds, taatsu + 1, pair);
      c[i] += 2;
    }
    // 两面/边张搭子
    if (i < 27 && i % 9 <= 7 && c[i + 1] > 0 && melds + taatsu < 4) {
      c[i]--; c[i + 1]--;
      rec(i, melds, taatsu + 1, pair);
      c[i]++; c[i + 1]++;
    }
    // 嵌张搭子
    if (i < 27 && i % 9 <= 6 && c[i + 2] > 0 && melds + taatsu < 4) {
      c[i]--; c[i + 2]--;
      rec(i, melds, taatsu + 1, pair);
      c[i]++; c[i + 2]++;
    }
    // 单张舍牌
    c[i]--;
    rec(i, melds, taatsu, pair);
    c[i]++;
  }

  rec(0, 0, 0, false);
  return best;
}

function chiitoiShanten(counts) {
  let pairs = 0;
  let kinds = 0;
  let total = 0;
  for (let k = 0; k < KIND_COUNT; k++) {
    total += counts[k];
    if (counts[k] >= 1) kinds++;
    if (counts[k] >= 2) pairs++;
  }
  let s = 6 - pairs;
  if (kinds < 7) s += 7 - kinds;
  return s;
}

function kokushiShanten(counts) {
  let kinds = 0;
  let pair = false;
  for (let k = 0; k < KIND_COUNT; k++) {
    if (!(k >= 27 || k % 9 === 0 || k % 9 === 8)) continue;
    if (counts[k] >= 1) kinds++;
    if (counts[k] >= 2) pair = true;
  }
  let s = 13 - kinds;
  if (!pair && s > 0) s += 1;
  return s;
}

/** 综合向听数（取标准形/七对子/国士最小值），-1 和了 */
function shanten(counts, meldCount = 0) {
  if (isAgariCounts(counts, meldCount)) return -1;
  let s = standardShanten(counts, meldCount);
  if (meldCount === 0) {
    s = Math.min(s, chiitoiShanten(counts), kokushiShanten(counts));
  }
  return s;
}

function shantenHand(hand, meldCount = 0) {
  return shanten(counts34(hand), meldCount);
}

module.exports = {
  enumerateSets,
  isKokushi,
  isChiitoi,
  isAgariCounts,
  waitIndices,
  isTenpai,
  isTenpaiCounts,
  standardShanten,
  chiitoiShanten,
  kokushiShanten,
  shanten,
  shantenHand,
};
