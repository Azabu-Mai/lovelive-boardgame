'use strict';

/**
 * 点数计算
 *
 * 基本点 = 符 × 2^(番+2)，上限 2000（满贯）。
 * 支持切り上げ満貫（4番30符 / 3番60符 直接算满贯）。
 */

function ceil100(x) {
  return Math.ceil(x / 100) * 100;
}

/**
 * @returns {number} 基本点
 */
function basePoints(han, fu, yakumanCount = 0, opts = {}) {
  if (yakumanCount > 0) return 8000 * yakumanCount;
  if (han >= 13) return 8000;
  if (han >= 11) return 6000;
  if (han >= 8) return 4000;
  if (han >= 6) return 3000;
  if (opts.kiriageMangan) {
    if ((han === 4 && fu === 30) || (han === 3 && fu === 60)) return 2000;
    if (han === 5) return 2000;
  }
  const base = fu * Math.pow(2, han + 2);
  return Math.min(base, 2000);
}

function limitName(han, yakumanCount) {
  if (yakumanCount > 0) return yakumanCount >= 2 ? `${yakumanCount}倍役满` : '役满';
  if (han >= 13) return '累计役满';
  if (han >= 11) return '三倍满';
  if (han >= 8) return '倍满';
  if (han >= 6) return '跳满';
  if (han >= 5) return '满贯';
  return null;
}

/**
 * 计算点数收授
 * @param {object} p
 * @param {number} p.winner 和了者座位
 * @param {boolean} p.tsumo 自摸
 * @param {boolean} p.dealer 和了者是否亲家
 * @param {number} p.han
 * @param {number} p.fu
 * @param {number} p.yakumanCount
 * @param {number} p.honba 本场数
 * @param {number} p.paoPayer 包的责任者座位（-1 表示无）
 * @param {boolean} p.kiriageMangan
 * @returns {{base:number,total:number,deltas:number[],detail:Array,limit:string|null}}
 */
function computePayments(opts) {
  const {
    winner,
    tsumo,
    dealer,
    dealerSeat = 0,
    han,
    fu,
    yakumanCount = 0,
    honba = 0,
    paoPayer = -1,
    kiriageMangan = false,
  } = opts;

  const base = basePoints(han, fu, yakumanCount, { kiriageMangan });
  const deltas = [0, 0, 0, 0];
  const detail = [];
  const hasPao = paoPayer >= 0 && paoPayer !== winner;

  if (tsumo) {
    const pay = (seat, amount) => {
      if (seat === winner || amount === 0) return;
      deltas[seat] -= amount;
      deltas[winner] += amount;
      detail.push({ from: seat, to: winner, amount });
    };
    const amounts = [];
    for (let s = 0; s < 4; s++) {
      if (s === winner) { amounts.push(0); continue; }
      let a = ceil100(dealer ? base * 2 : (s === dealerSeat ? base * 2 : base));
      a += 100 * honba;
      amounts.push(a);
    }
    if (hasPao) {
      const sum = amounts.reduce((x, y) => x + y, 0);
      pay(paoPayer, sum);
    } else {
      for (let s = 0; s < 4; s++) pay(s, amounts[s]);
    }
  } else {
    let amount = ceil100((dealer ? 6 : 4) * base) + 300 * honba;
    const payer = hasPao ? paoPayer : opts.from;
    if (payer !== undefined && payer !== winner) {
      deltas[payer] -= amount;
      deltas[winner] += amount;
      detail.push({ from: payer, to: winner, amount });
    }
  }

  const total = detail.reduce((s, d) => s + d.amount, 0);
  return { base, total, deltas, detail, limit: limitName(han, yakumanCount) };
}

module.exports = { ceil100, basePoints, limitName, computePayments };
