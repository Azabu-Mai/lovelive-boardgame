'use strict';

/**
 * 向听数计算：标准形 / 七对子 / 国士无双。
 * 全部以 34 种牌的计数数组为输入。
 */

/** 判断 counts 是否已经和了（meldCount 为已副露面子数） */
function isAgariCounts(counts, meldCount) {
  const need = (4 - meldCount) * 3 + 2;
  let total = 0;
  for (let i = 0; i < 34; i++) total += counts[i];
  if (total !== need) return false;

  const c = counts.slice();
  for (let i = 0; i < 34; i++) {
    if (c[i] < 2) continue;
    c[i] -= 2;
    if (allSets(c, 0, 4 - meldCount)) {
      c[i] += 2;
      return true;
    }
    c[i] += 2;
  }
  return false;
}

function allSets(c, i, need) {
  if (need === 0) {
    for (let j = i; j < 34; j++) if (c[j] > 0) return false;
    return true;
  }
  let k = i;
  while (k < 34 && c[k] === 0) k++;
  if (k >= 34) return false;
  if (c[k] >= 3) {
    c[k] -= 3;
    if (allSets(c, k, need - 1)) {
      c[k] += 3;
      return true;
    }
    c[k] += 3;
  }
  if (k < 27 && k % 9 <= 6 && c[k + 1] > 0 && c[k + 2] > 0) {
    c[k]--; c[k + 1]--; c[k + 2]--;
    const ok = allSets(c, k, need - 1);
    c[k]++; c[k + 1]++; c[k + 2]++;
    if (ok) return true;
  }
  return false;
}

/** 标准形向听 */
function stdShanten(counts, meldCount) {
  const c = counts.slice();
  let best = 8;

  function dfs(i, sets, taatsu, pair) {
    if (sets + taatsu + pair > 5) return;
    if (i > 33) {
      const m = sets + meldCount;
      let t = taatsu;
      if (m + t > 4) t = Math.max(0, 4 - m);
      let sh = 8 - 2 * m - t - (pair ? 1 : 0);
      if (sh < best) best = sh;
      return;
    }
    if (c[i] === 0) {
      dfs(i + 1, sets, taatsu, pair);
      return;
    }
    // 刻子
    if (c[i] >= 3) {
      c[i] -= 3;
      dfs(i, sets + 1, taatsu, pair);
      c[i] += 3;
    }
    // 顺子
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--; c[i + 1]--; c[i + 2]--;
      dfs(i, sets + 1, taatsu, pair);
      c[i]++; c[i + 1]++; c[i + 2]++;
    }
    // 对子：作雀头，或作搭子
    if (c[i] >= 2) {
      c[i] -= 2;
      if (!pair) dfs(i, sets, taatsu, 1);
      dfs(i, sets, taatsu + 1, pair);
      c[i] += 2;
    }
    // 两面 / 嵌张
    if (i < 27 && i % 9 <= 7 && c[i + 1] > 0) {
      c[i]--; c[i + 1]--;
      dfs(i, sets, taatsu + 1, pair);
      c[i]++; c[i + 1]++;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 2] > 0) {
      c[i]--; c[i + 2]--;
      dfs(i, sets, taatsu + 1, pair);
      c[i]++; c[i + 2]++;
    }
    // 单张弃置
    c[i]--;
    dfs(i, sets, taatsu, pair);
    c[i]++;
  }

  dfs(0, 0, 0, 0);
  return best;
}

function chiitoiShanten(counts) {
  let pairs = 0;
  let kinds = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 0) kinds++;
    if (counts[i] >= 2) pairs++;
  }
  return 6 - pairs + Math.max(0, 7 - kinds);
}

function kokushiShanten(counts) {
  const YAOCHU = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
  let kinds = 0;
  let hasPair = false;
  for (const k of YAOCHU) {
    if (counts[k] > 0) kinds++;
    if (counts[k] >= 2) hasPair = true;
  }
  return 13 - kinds - (hasPair ? 1 : 0);
}

/** 综合向听（-1 表示已和） */
function shanten(counts, meldCount) {
  let s = stdShanten(counts, meldCount);
  if (meldCount === 0) {
    s = Math.min(s, chiitoiShanten(counts), kokushiShanten(counts));
  }
  return s;
}

/** 听牌时所有和牌种类（返回 34 种牌下标） */
function waitIndices(counts, meldCount) {
  const res = [];
  const c = counts.slice();
  for (let k = 0; k < 34; k++) {
    if (c[k] >= 4) continue;
    c[k]++;
    if (isAgariCounts(c, meldCount)) res.push(k);
    c[k]--;
  }
  return res;
}

function isTenpai(counts, meldCount) {
  return shanten(counts, meldCount) === 0;
}

module.exports = {
  isAgariCounts,
  stdShanten,
  chiitoiShanten,
  kokushiShanten,
  shanten,
  waitIndices,
  isTenpai,
};
