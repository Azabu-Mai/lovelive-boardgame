'use strict';

/** 基本点计算 */
function basePoints(han, fu, yakumanCount, opts) {
  const o = opts || {};
  if (yakumanCount > 0) return 8000 * yakumanCount;
  if (han >= 13) return 8000;
  if (han >= 11) return 6000;
  if (han >= 8) return 4000;
  if (han >= 6) return 3000;
  let base = fu * Math.pow(2, han + 2);
  if (o.kiriageMangan) {
    if (han === 4 && fu === 30) base = 2000;
    if (han === 3 && fu === 60) base = 2000;
  }
  return Math.min(base, 2000);
}

function ceil100(x) {
  return Math.ceil(x / 100) * 100;
}

/**
 * 计算点数收支。
 * winner / dealer / from 均为座位号；deltas 长度 4。
 */
function computePayments(p) {
  const deltas = [0, 0, 0, 0];
  const honba = p.honba || 0;
  const opts = p.opts || {};
  const base = basePoints(p.han, p.fu, p.yakumanCount || 0, opts);
  let total = 0;

  if (p.paoPayer !== undefined && p.paoPayer !== null && p.paoPayer >= 0) {
    // 包：责任者全额承担
    total = p.tsumo
      ? (p.winner === p.dealer ? ceil100(base * 2) * 3 + honba * 300 : ceil100(base * 2) + ceil100(base) * 2 + honba * 300)
      : ceil100(base * (p.winner === p.dealer ? 6 : 4)) + honba * 300;
    deltas[p.paoPayer] -= total;
    deltas[p.winner] += total;
    return { total, deltas, base };
  }

  if (p.tsumo) {
    if (p.winner === p.dealer) {
      const each = ceil100(base * 2) + honba * 100;
      for (let i = 0; i < 4; i++) {
        if (i === p.winner) continue;
        deltas[i] -= each;
        total += each;
      }
    } else {
      for (let i = 0; i < 4; i++) {
        if (i === p.winner) continue;
        const each = ceil100(base * (i === p.dealer ? 2 : 1)) + honba * 100;
        deltas[i] -= each;
        total += each;
      }
    }
    deltas[p.winner] += total;
  } else {
    const from = p.from;
    total = ceil100(base * (p.winner === p.dealer ? 6 : 4)) + honba * 300;
    deltas[from] -= total;
    deltas[p.winner] += total;
  }
  return { total, deltas, base };
}

module.exports = { basePoints, computePayments, ceil100 };
