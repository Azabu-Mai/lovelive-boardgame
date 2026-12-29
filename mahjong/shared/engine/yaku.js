'use strict';

const T = require('./tiles');

/**
 * 役种与符点判定。
 * evaluateWin({hand, melds, winTile, ctx})
 *   hand    : 手牌（含和牌张）的牌 id 数组
 *   melds   : [{type:'chi'|'pon'|'kan'|'ankan', tiles:[id...], from:seat}]
 *   ctx     : {tsumo, riichi, doubleRiichi, ippatsu, rinshan, chankan,
 *              haitei, houtei, tenhou, chiihou, seatWind, roundWind}
 *   -> {yaku:[{name,han}], han, fu, yakumanCount, isMenzen, valid}
 */

const CTX_DEFAULT = {
  tsumo: false,
  riichi: false,
  doubleRiichi: false,
  ippatsu: false,
  rinshan: false,
  chankan: false,
  haitei: false,
  houtei: false,
  tenhou: false,
  chiihou: false,
  seatWind: 1,
  roundWind: 1,
};

function meldGroup(m) {
  if (m.type === 'chi') {
    let k = 34;
    for (const t of m.tiles) k = Math.min(k, T.kindOf(t));
    return { type: 'run', k, concealed: false, kan: false };
  }
  const k = T.kindOf(m.tiles[0]);
  const kan = m.type === 'kan' || m.type === 'ankan';
  const concealed = m.type === 'ankan';
  return { type: 'set', k, concealed, kan };
}

function groupKinds(g) {
  return g.type === 'run' ? [g.k, g.k + 1, g.k + 2] : [g.k, g.k, g.k];
}

/** 拆解暗牌为标准形，返回若干种解释 */
function enumerateDecompositions(counts, needSets) {
  const out = [];
  const c = counts.slice();
  const sets = [];
  function rec(i, pair) {
    while (i < 34 && c[i] === 0) i++;
    if (i >= 34) {
      if (sets.length !== needSets || pair === null) return;
      for (let j = 0; j < 34; j++) if (c[j] !== 0) return;
      out.push({ sets: sets.map((g) => ({ type: g.type, k: g.k, concealed: true, kan: false })), pair });
      return;
    }
    if (c[i] >= 3) {
      c[i] -= 3;
      sets.push({ type: 'set', k: i });
      rec(i, pair);
      sets.pop();
      c[i] += 3;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--; c[i + 1]--; c[i + 2]--;
      sets.push({ type: 'run', k: i });
      rec(i, pair);
      sets.pop();
      c[i]++; c[i + 1]++; c[i + 2]++;
    }
    if (c[i] >= 2 && pair === null) {
      c[i] -= 2;
      rec(i, i);
      c[i] += 2;
    }
    if (c[i] > 0) {
      c[i]--;
      rec(i, pair);
      c[i]++;
    }
  }
  rec(0, null);
  return out;
}

function waitTypeOf(d, winKind) {
  if (d.pair === winKind) return 'tanki';
  for (const g of d.sets) {
    if (g.type !== 'run') continue;
    const k = g.k;
    if (winKind === k) return k % 9 === 6 ? 'penchan' : 'ryanmen';
    if (winKind === k + 1) return 'kanchan';
    if (winKind === k + 2) return k % 9 === 0 ? 'penchan' : 'ryanmen';
  }
  return 'ryanmen';
}

function isValuePair(pk, ctx) {
  if (pk === null) return false;
  if (pk >= 31) return true;
  return pk === 27 + ctx.roundWind || pk === 27 + ctx.seatWind;
}

/** 国士无双 */
function kokushi(counts, winKind, ctx) {
  const YAOCHU = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
  let kinds = 0;
  let pair = false;
  for (const k of YAOCHU) {
    if (counts[k] > 0) kinds++;
    if (counts[k] >= 2) pair = true;
  }
  if (kinds !== 13 || !pair) return null;
  return { yakumanCount: 1, name: '国士无双' };
}

/** 九莲宝灯 */
function chuuren(counts, meldCount) {
  if (meldCount !== 0) return null;
  for (let s = 0; s < 3; s++) {
    const base = s * 9;
    let ok = true;
    for (let r = 0; r < 9; r++) if (counts[base + r] < (r === 0 || r === 8 ? 3 : 1)) ok = false;
    if (!ok) continue;
    let total = 0;
    for (let r = 0; r < 9; r++) total += counts[base + r];
    if (total !== 14) continue;
    let junsei = true;
    for (let r = 0; r < 9; r++) {
      const want = r === 0 || r === 8 ? 3 : 1;
      if (counts[base + r] !== want) junsei = false;
    }
    return { yakumanCount: junsei ? 2 : 1, name: junsei ? '纯正九莲宝灯' : '九莲宝灯' };
  }
  return null;
}

function calcFu(d, allGroups, winKind, ctx, isMenzen, wait, chiitoi) {
  if (chiitoi) return 25;
  let fu = 20;
  if (ctx.tsumo) fu += 2;
  else if (isMenzen) fu += 10;

  const pk = d.pair;
  if (pk !== null && pk >= 27) {
    if (pk >= 31) fu += 2;
    if (pk === 27 + ctx.roundWind) fu += 2;
    if (pk === 27 + ctx.seatWind) fu += 2;
  }

  for (const g of allGroups) {
    if (g.type === 'run') continue;
    const base = T.isTerminalOrHonor(g.k) ? 4 : 2;
    let concealed = g.concealed;
    if (g.k === winKind && !ctx.tsumo) concealed = false; // 荣和完成的刻子算明刻
    let mult;
    if (g.kan) mult = concealed ? 8 : 4;
    else mult = concealed ? 2 : 1;
    fu += base * mult;
  }

  if (wait === 'tanki' || wait === 'kanchan' || wait === 'penchan') fu += 2;

  if (!ctx.tsumo && fu < 30) fu = 30; // 荣和非平和最低 30 符
  return Math.ceil(fu / 10) * 10;
}

function evaluateDecomp(d, extraGroups, allKinds, meldCount, isMenzen, winKind, ctx, totalTiles) {
  const yaku = [];
  let yakumanCount = 0;
  const all = extraGroups.concat(d.sets);

  // ---- 役满 ----
  const kans = all.filter((g) => g.kan).length;
  if (kans === 4) { yakumanCount = Math.max(yakumanCount, 1); yaku.push({ name: '四杠子', han: 0 }); }

  const windSets = all.filter((g) => g.type === 'set' && g.k >= 27 && g.k <= 30);
  if (windSets.length === 4) { yakumanCount = Math.max(yakumanCount, 2); yaku.push({ name: '大四喜', han: 0 }); }
  else if (windSets.length === 3 && d.pair !== null && d.pair >= 27 && d.pair <= 30) {
    yakumanCount = Math.max(yakumanCount, 1); yaku.push({ name: '小四喜', han: 0 });
  }

  const dragons = all.filter((g) => g.type === 'set' && g.k >= 31);
  if (dragons.length === 3) { yakumanCount = Math.max(yakumanCount, 1); yaku.push({ name: '大三元', han: 0 }); }

  if (allKinds.every((k) => k >= 27)) { yakumanCount = Math.max(yakumanCount, 1); yaku.push({ name: '字一色', han: 0 }); }

  const GREEN = [19, 20, 21, 23, 25, 32];
  if (allKinds.every((k) => GREEN.indexOf(k) >= 0)) { yakumanCount = Math.max(yakumanCount, 1); yaku.push({ name: '绿一色', han: 0 }); }

  if (allKinds.every((k) => T.isTerminal(k))) { yakumanCount = Math.max(yakumanCount, 1); yaku.push({ name: '清老头', han: 0 }); }

  let concealedTriplets = 0;
  for (const g of all) {
    if (g.type !== 'set') continue;
    let c = g.concealed;
    if (g.k === winKind && !ctx.tsumo) c = false;
    if (c) concealedTriplets++;
  }
  if (concealedTriplets === 4) { yakumanCount = Math.max(yakumanCount, 1); yaku.push({ name: '四暗刻', han: 0 }); }

  if (yakumanCount > 0) {
    if (ctx.tenhou) { yakumanCount++; yaku.push({ name: '天和', han: 0 }); }
    if (ctx.chiihou) { yakumanCount++; yaku.push({ name: '地和', han: 0 }); }
    return finish(yaku, 0, 0, yakumanCount, isMenzen, d, all, winKind, ctx, false, true);
  }

  // ---- 普通役 ----
  const suits = new Set(allKinds.filter((k) => k < 27).map((k) => T.suitOf(k)));
  const hasHonor = allKinds.some((k) => k >= 27);

  if (ctx.doubleRiichi) yaku.push({ name: '两立直', han: 2 });
  else if (ctx.riichi) yaku.push({ name: '立直', han: 1 });
  if (ctx.ippatsu) yaku.push({ name: '一发', han: 1 });
  if (ctx.tsumo && isMenzen) yaku.push({ name: '门清自摸', han: 1 });
  if (ctx.rinshan) yaku.push({ name: '岭上开花', han: 1 });
  if (ctx.chankan) yaku.push({ name: '抢杠', han: 1 });
  if (ctx.haitei && ctx.tsumo) yaku.push({ name: '海底摸月', han: 1 });
  if (ctx.houtei && !ctx.tsumo) yaku.push({ name: '河底捞鱼', han: 1 });

  // 断幺九
  if (allKinds.every((k) => !T.isTerminalOrHonor(k))) yaku.push({ name: '断幺九', han: 1 });

  const wait = waitTypeOf(d, winKind);
  const runs = all.filter((g) => g.type === 'run');

  // 平和
  if (isMenzen && all.every((g) => g.type === 'run') && !isValuePair(d.pair, ctx) && wait === 'ryanmen') {
    yaku.push({ name: '平和', han: 1 });
  }

  // 一杯口 / 二杯口
  if (isMenzen) {
    const startCount = {};
    for (const g of runs) startCount[g.k] = (startCount[g.k] || 0) + 1;
    let dupPairs = 0;
    for (const k in startCount) if (startCount[k] >= 2) dupPairs++;
    if (dupPairs >= 2) yaku.push({ name: '二杯口', han: 3 });
    else if (dupPairs === 1) yaku.push({ name: '一杯口', han: 1 });
  }

  // 一气通贯
  for (let s = 0; s < 3; s++) {
    const base = s * 9;
    const has = [0, 1, 2].every((n) => runs.some((g) => g.k === base + n * 3));
    if (has) { yaku.push({ name: '一气通贯', han: isMenzen ? 2 : 1 }); break; }
  }

  // 三色同顺
  for (let r = 0; r < 7; r++) {
    if ([0, 9, 18].every((b) => runs.some((g) => g.k === b + r))) {
      yaku.push({ name: '三色同顺', han: isMenzen ? 2 : 1 });
      break;
    }
  }

  // 三色同刻
  for (let r = 0; r < 9; r++) {
    if ([0, 9, 18].every((b) => all.some((g) => g.type === 'set' && g.k === b + r))) {
      yaku.push({ name: '三色同刻', han: 2 });
      break;
    }
  }

  // 全带 / 混老头
  const groupsHaveYao = all.every((g) => (g.type === 'run' ? g.k % 9 === 0 || g.k % 9 === 6 : T.isTerminalOrHonor(g.k)));
  const pairYao = d.pair !== null && T.isTerminalOrHonor(d.pair);
  if (groupsHaveYao && pairYao) {
    if (!hasHonor) yaku.push({ name: '纯全带幺九', han: isMenzen ? 3 : 2 });
    else if (runs.length === 0) yaku.push({ name: '混老头', han: 2 });
    else yaku.push({ name: '混全带幺九', han: isMenzen ? 2 : 1 });
  }

  // 对对和
  if (runs.length === 0) yaku.push({ name: '对对和', han: 2 });

  // 三暗刻
  if (concealedTriplets === 3) yaku.push({ name: '三暗刻', han: 2 });

  // 小三元
  if (dragons.length === 2 && d.pair !== null && d.pair >= 31) yaku.push({ name: '小三元', han: 2 });

  // 役牌
  for (const k of [31, 32, 33]) {
    if (all.some((g) => g.type === 'set' && g.k === k)) yaku.push({ name: '役牌 ' + T.HONOR_NAMES[k - 27], han: 1 });
  }
  if (all.some((g) => g.type === 'set' && g.k === 27 + ctx.roundWind)) {
    yaku.push({ name: '场风 ' + T.HONOR_NAMES[ctx.roundWind - 1], han: 1 });
  }
  if (all.some((g) => g.type === 'set' && g.k === 27 + ctx.seatWind)) {
    yaku.push({ name: '自风 ' + T.HONOR_NAMES[ctx.seatWind - 1], han: 1 });
  }

  // 三杠子
  if (kans === 3) yaku.push({ name: '三杠子', han: 2 });

  // 染手
  if (suits.size === 1) {
    if (hasHonor) yaku.push({ name: '混一色', han: isMenzen ? 3 : 2 });
    else yaku.push({ name: '清一色', han: isMenzen ? 6 : 5 });
  }

  let han = 0;
  for (const y of yaku) han += y.han;
  return finish(yaku, han, 0, yakumanCount, isMenzen, d, all, winKind, ctx, false, false);
}

function finish(yaku, han, _unused, yakumanCount, isMenzen, d, all, winKind, ctx, chiitoi, isYakuman) {
  let fu = 0;
  if (yakumanCount > 0) {
    han = 0;
    fu = 0;
  } else {
    fu = calcFu(d, all, winKind, ctx, isMenzen, waitTypeOf(d, winKind), chiitoi);
  }
  return {
    yaku: yaku.filter((y) => y.han > 0 || yakumanCount > 0),
    han,
    fu,
    yakumanCount,
    isMenzen,
    valid: yakumanCount > 0 || han > 0,
  };
}

function evaluateWinRaw(input) {
  const hand = input.hand.slice();
  const melds = input.melds || [];
  const winTile = input.winTile;
  const ctx = Object.assign({}, CTX_DEFAULT, input.ctx || {});
  const winKind = T.kindOf(winTile);
  const counts = T.counts34(hand);
  const meldCount = melds.length;
  const isMenzen = melds.every((m) => m.type === 'ankan');
  const extraGroups = melds.map(meldGroup);
  const allKinds = [];
  for (const t of hand) allKinds.push(T.kindOf(t));
  for (const m of melds) for (const t of m.tiles) allKinds.push(T.kindOf(t));
  const totalTiles = allKinds.length;

  if (meldCount === 0) {
    const kk = kokushi(counts, winKind, ctx);
    if (kk) {
      const yaku = [{ name: '国士无双', han: 0 }];
      if (ctx.tenhou) { yaku.push({ name: '天和', han: 0 }); kk.yakumanCount++; }
      if (ctx.chiihou) { yaku.push({ name: '地和', han: 0 }); kk.yakumanCount++; }
      return {
        yaku,
        han: 0,
        fu: 0,
        yakumanCount: kk.yakumanCount,
        isMenzen: true,
        valid: true,
      };
    }
    const ch = chuuren(counts, meldCount);
    if (ch) {
      return {
        yaku: [{ name: ch.name, han: 0 }],
        han: 0,
        fu: 0,
        yakumanCount: ch.yakumanCount,
        isMenzen: true,
        valid: true,
      };
    }
    // 七对子
    if (totalTiles === 14) {
      let pairs = 0;
      let ok = true;
      for (let i = 0; i < 34; i++) {
        if (counts[i] === 2) pairs++;
        else if (counts[i] !== 0) ok = false;
      }
      if (ok && pairs === 7) {
        const yaku = [{ name: '七对子', han: 2 }];
        if (ctx.doubleRiichi) yaku.push({ name: '两立直', han: 2 });
        else if (ctx.riichi) yaku.push({ name: '立直', han: 1 });
        if (ctx.ippatsu) yaku.push({ name: '一发', han: 1 });
        if (ctx.tsumo) yaku.push({ name: '门清自摸', han: 1 });
        if (ctx.haitei && ctx.tsumo) yaku.push({ name: '海底摸月', han: 1 });
        if (ctx.houtei && !ctx.tsumo) yaku.push({ name: '河底捞鱼', han: 1 });
        if (ctx.tenhou) { yaku.push({ name: '天和', han: 0 }); return { yaku, han: 0, fu: 0, yakumanCount: 1, isMenzen: true, valid: true }; }
        let han = 0;
        for (const y of yaku) han += y.han;
        return { yaku, han, fu: 25, yakumanCount: 0, isMenzen: true, valid: true };
      }
    }
  }

  const needSets = 4 - meldCount;
  const decomps = enumerateDecompositions(counts, needSets);
  let best = null;
  for (const d of decomps) {
    const r = evaluateDecomp(d, extraGroups, allKinds, meldCount, isMenzen, winKind, ctx, totalTiles);
    if (!r.valid) continue;
    if (!best || betterThan(r, best)) best = r;
  }
  return best || { yaku: [], han: 0, fu: 0, yakumanCount: 0, isMenzen, valid: false };
}

function betterThan(a, b) {
  if (a.yakumanCount !== b.yakumanCount) return a.yakumanCount > b.yakumanCount;
  if (a.han !== b.han) return a.han > b.han;
  return a.fu > b.fu;
}

/** 天和 / 地和 强制按役满处理 */
function evaluateWin(input) {
  const res = evaluateWinRaw(input);
  const ctx = input.ctx || {};
  if (!ctx.tenhou && !ctx.chiihou) return res;
  const name = ctx.tenhou ? '天和' : '地和';
  const yaku = res.yaku.slice();
  if (!yaku.some((y) => y.name === name)) yaku.push({ name, han: 0 });
  return Object.assign({}, res, {
    yaku,
    han: 0,
    fu: 0,
    yakumanCount: Math.max(1, res.yakumanCount),
    valid: true,
  });
}

module.exports = { evaluateWin, enumerateDecompositions };
