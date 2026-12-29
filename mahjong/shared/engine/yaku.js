'use strict';

/**
 * 役种判定 + 符计算
 *
 * 入口：evaluateWin({ hand, melds, winTile, ctx })
 *   hand     : 手牌数组（含和了牌，不含副露）
 *   melds    : [{ type:'chi'|'pon'|'minkan'|'ankan'|'kakan', kind, tiles, from }]
 *   winTile  : 和了牌编码
 *   ctx      : {
 *                tsumo, riichi, doubleRiichi, ippatsu, rinshan, chankan,
 *                haitei, houtei, tenhou, chiihou,
 *                seatWind(0-3), roundWind(0-3),
 *                doraIndicators:[], uraIndicators:[], akaDora:true
 *              }
 * 返回：{ yaku, han, fu, yakumanCount, isMenzen, dora, wait }
 */

const T = require('./tiles');
const S = require('./shanten');
const { basePoints } = require('./score');

const YAKU = {
  立直: { han: 1, menzenOnly: true },
  两立直: { han: 2, menzenOnly: true },
  一发: { han: 1, menzenOnly: true },
  门前清自摸和: { han: 1, menzenOnly: true },
  断幺九: { han: 1 },
  平和: { han: 1, menzenOnly: true },
  一杯口: { han: 1, menzenOnly: true },
  二杯口: { han: 3, menzenOnly: true },
  混全带幺九: { han: 2, open: 1 },
  纯全带幺九: { han: 3, open: 2 },
  混老头: { han: 2 },
  对对和: { han: 2 },
  三暗刻: { han: 2 },
  三杠子: { han: 2 },
  三色同顺: { han: 2, open: 1 },
  一气通贯: { han: 2, open: 1 },
  三色同刻: { han: 2 },
  小三元: { han: 2 },
  混一色: { han: 3, open: 2 },
  清一色: { han: 6, open: 5 },
  七对子: { han: 2, menzenOnly: true },
  海底摸月: { han: 1 },
  河底捞鱼: { han: 1 },
  岭上开花: { han: 1 },
  抢杠: { han: 1 },
};

const YAKUMAN = [
  '国士无双', '四暗刻', '大三元', '小四喜', '大四喜', '字一色',
  '清老头', '绿一色', '九莲宝灯', '四杠子', '天和', '地和',
];

function isMeldOpen(m) {
  return m.type !== 'ankan';
}

function meldToSet(m) {
  return {
    t: m.type === 'chi' ? 'run' : 'trip',
    k: m.kind,
    open: isMeldOpen(m),
    kan: m.type === 'ankan' || m.type === 'minkan' || m.type === 'kakan',
    fromMeld: true,
    meldType: m.type,
  };
}

function setKinds(s) {
  if (s.t === 'run') return [s.k, s.k + 1, s.k + 2];
  return [s.k, s.k, s.k];
}

function allSetKinds(sets, pair) {
  const out = [];
  for (const s of sets) out.push(...setKinds(s));
  out.push(pair, pair);
  return out;
}

function isYaochuSet(s) {
  if (s.t === 'run') return s.k % 9 === 0 || s.k % 9 === 6;
  return T.isYaochu(s.k);
}

/** 判定和了牌属于哪种听牌形，用于平和与符 */
function waitShape(sets, pair, winKind) {
  if (pair === winKind) return 'tanki';
  let shape = 'shanpon';
  for (const s of sets) {
    if (s.t !== 'run') continue;
    const st = s.k;
    const n = st % 9;
    if (winKind === st) {
      shape = n === 6 ? 'penchan' : 'ryanmen';
    } else if (winKind === st + 1) {
      shape = n === 6 ? 'penchan' : 'kanchan';
    } else if (winKind === st + 2) {
      shape = n === 0 ? 'penchan' : 'ryanmen';
    } else {
      continue;
    }
    if (shape === 'ryanmen') return shape;
  }
  return shape;
}

function countDora(allTiles, ctx, isMenzen) {
  let dora = 0;
  let aka = 0;
  let ura = 0;
  for (const ind of ctx.doraIndicators || []) {
    const dk = T.doraFromIndicator(T.kindOf(ind));
    dora += allTiles.filter((t) => T.kindOf(t) === dk).length;
  }
  if (ctx.akaDora !== false) aka = allTiles.filter((t) => T.isRed(t)).length;
  if (ctx.riichi || ctx.doubleRiichi) {
    for (const ind of ctx.uraIndicators || []) {
      const dk = T.doraFromIndicator(T.kindOf(ind));
      ura += allTiles.filter((t) => T.kindOf(t) === dk).length;
    }
  }
  return { dora, aka, ura };
}

/** 状況役（立直/自摸/海底/岭上/抢杠/天和/地和） */
function situationalYaku(ctx, isMenzen) {
  const list = [];
  const yakuman = [];
  if (ctx.tenhou) yakuman.push({ name: '天和', han: 13, yakuman: true });
  if (ctx.chiihou) yakuman.push({ name: '地和', han: 13, yakuman: true });
  if (ctx.doubleRiichi) list.push({ name: '两立直', han: 2 });
  else if (ctx.riichi) list.push({ name: '立直', han: 1 });
  if (ctx.ippatsu) list.push({ name: '一发', han: 1 });
  if (ctx.tsumo && isMenzen) list.push({ name: '门前清自摸和', han: 1 });
  if (ctx.rinshan) list.push({ name: '岭上开花', han: 1 });
  if (ctx.chankan) list.push({ name: '抢杠', han: 1 });
  if (ctx.haitei) list.push({ name: '海底摸月', han: 1 });
  if (ctx.houtei) list.push({ name: '河底捞鱼', han: 1 });
  return { list, yakuman };
}

function fuForSets(sets, pair, ctx, isMenzen, wait, pinfu) {
  let fu = 20;
  if (isMenzen && !ctx.tsumo) fu += 10;
  if (ctx.tsumo && !pinfu) fu += 2;

  for (const s of sets) {
    if (s.t === 'run') continue;
    const yao = T.isYaochu(s.k);
    let f;
    if (s.kan) f = yao ? 32 : 16;
    else f = yao ? 8 : 4;
    if (s.open) f = f / 2;
    fu += f;
  }

  // 雀头符
  if (T.isDragon(pair)) fu += 2;
  else if (T.isWind(pair)) {
    const wi = pair - 27;
    let n = 0;
    if (wi === ctx.seatWind) n++;
    if (wi === ctx.roundWind) n++;
    fu += 2 * n;
  }

  if (wait === 'tanki' || wait === 'kanchan' || wait === 'penchan') fu += 2;

  if (pinfu) fu = ctx.tsumo ? 20 : 30;

  // 副露平和形（20 符）按 30 符
  if (fu === 20 && !isMenzen) fu = 30;

  return Math.ceil(fu / 10) * 10;
}

function addHan(list, name) {
  const def = YAKU[name];
  if (!def) return;
  list.push({ name, han: def.han });
}

/** 单种拆解下的役种与符 */
function evaluateDecomp(decomp, meldSets, ctx, isMenzen, winTile) {
  const sets = meldSets.concat(decomp.sets.map((s) => ({ ...s, open: false, kan: false, fromMeld: false })));
  const pair = decomp.pair;
  const winKind = T.kindOf(winTile);
  const wait = waitShape(sets, pair, winKind);
  const kinds = allSetKinds(sets, pair);
  const trips = sets.filter((s) => s.t === 'trip');
  const runs = sets.filter((s) => s.t === 'run');
  const kans = sets.filter((s) => s.kan);

  const hanList = [];
  const yakumanList = [];

  const allHonor = kinds.every((k) => T.isHonor(k));
  const allTerminal = kinds.every((k) => !T.isHonor(k) && (k % 9 === 0 || k % 9 === 8));
  const allYaochu = kinds.every((k) => T.isYaochu(k));

  // ---- 役满 ----
  if (allHonor) yakumanList.push({ name: '字一色', han: 13, yakuman: true });
  if (allTerminal) yakumanList.push({ name: '清老头', han: 13, yakuman: true });

  const dragonTrips = trips.filter((s) => T.isDragon(s.k)).length;
  if (dragonTrips === 3) yakumanList.push({ name: '大三元', han: 13, yakuman: true });

  const windTrips = trips.filter((s) => T.isWind(s.k)).length;
  if (windTrips === 4) yakumanList.push({ name: '大四喜', han: 26, yakuman: true });
  else if (windTrips === 3 && T.isWind(pair)) yakumanList.push({ name: '小四喜', han: 13, yakuman: true });

  const ankou = trips.filter((s) => !s.open);
  if (ankou.length === 4) {
    const double = wait === 'tanki';
    yakumanList.push({ name: '四暗刻', han: double ? 26 : 13, yakuman: true });
  }
  if (kans.length === 4) yakumanList.push({ name: '四杠子', han: 13, yakuman: true });

  // 绿一色
  const greenKinds = new Set([19, 20, 21, 23, 25, 32]);
  if (kinds.every((k) => greenKinds.has(k))) yakumanList.push({ name: '绿一色', han: 13, yakuman: true });

  // 九莲宝灯
  if (isMenzen && runs.length + trips.length === 4) {
    const suit = Math.floor(pair / 9);
    const sameSuit = kinds.every((k) => k < 27 && Math.floor(k / 9) === suit);
    if (sameSuit) {
      const c = new Array(34).fill(0);
      for (const k of kinds) c[k]++;
      const base = suit * 9;
      let ok = true;
      for (let i = 0; i < 9; i++) if (c[base + i] < (i === 0 || i === 8 ? 3 : 1)) ok = false;
      if (ok) {
        const pure = [winKind];
        const remain = c.slice();
        remain[winKind]--;
        let pureShape = true;
        for (let i = 0; i < 9; i++) {
          const need = i === 0 || i === 8 ? 3 : 1;
          if (remain[base + i] !== need) pureShape = false;
        }
        yakumanList.push({ name: '九莲宝灯', han: pureShape ? 26 : 13, yakuman: true });
      }
    }
  }

  if (yakumanList.length > 0) {
    const yk = yakumanList.reduce((n, y) => n + (y.han >= 26 ? 2 : 1), 0);
    return { yaku: yakumanList, han: 0, fu: 30, yakumanCount: yk, wait };
  }

  // ---- 一般役 ----
  if (allYaochu && !allHonor && !allTerminal) {
    // 混老头 或 混全带幺九
    const hasHonor = kinds.some((k) => T.isHonor(k));
    const hasRun = runs.length > 0;
    if (!hasRun && hasHonor) addHan(hanList, '混老头');
  }

  if (trips.length === 4) addHan(hanList, '对对和');
  if (kans.length === 3) addHan(hanList, '三杠子');
  if (ankou.length >= 3) addHan(hanList, '三暗刻');
  if (dragonTrips === 2 && T.isDragon(pair)) addHan(hanList, '小三元');

  // 三色同顺
  {
    const byRank = new Map();
    for (const s of runs) {
      const rank = s.k % 9;
      if (!byRank.has(rank)) byRank.set(rank, new Set());
      byRank.get(rank).add(Math.floor(s.k / 9));
    }
    for (const suits of byRank.values()) {
      if (suits.size === 3) { addHan(hanList, '三色同顺'); break; }
    }
  }
  // 一气通贯
  {
    const bySuit = new Map();
    for (const s of runs) {
      const suit = Math.floor(s.k / 9);
      const rank = s.k % 9;
      if (!bySuit.has(suit)) bySuit.set(suit, new Set());
      bySuit.get(suit).add(rank);
    }
    for (const ranks of bySuit.values()) {
      if (ranks.has(0) && ranks.has(3) && ranks.has(6)) { addHan(hanList, '一气通贯'); break; }
    }
  }
  // 三色同刻
  {
    const byRank = new Map();
    for (const s of trips) {
      if (s.k >= 27) continue;
      const rank = s.k % 9;
      if (!byRank.has(rank)) byRank.set(rank, new Set());
      byRank.get(rank).add(Math.floor(s.k / 9));
    }
    for (const suits of byRank.values()) {
      if (suits.size === 3) { addHan(hanList, '三色同刻'); break; }
    }
  }

  // 一杯口 / 二杯口
  if (isMenzen) {
    const runCount = new Map();
    let dupPairs = 0;
    for (const s of runs) {
      const key = s.k;
      runCount.set(key, (runCount.get(key) || 0) + 1);
    }
    for (const n of runCount.values()) dupPairs += Math.floor(n / 2);
    if (dupPairs >= 2) addHan(hanList, '二杯口');
    else if (dupPairs === 1) addHan(hanList, '一杯口');
  }

  // 混一色 / 清一色
  {
    const suits = new Set();
    let honor = false;
    for (const k of kinds) {
      if (T.isHonor(k)) honor = true;
      else suits.add(Math.floor(k / 9));
    }
    if (suits.size === 1 && honor) addHan(hanList, '混一色');
    else if (suits.size === 1 && !honor) addHan(hanList, '清一色');
  }

  // 混全带幺九 / 纯全带幺九
  if (runs.length > 0 && sets.every(isYaochuSet) && T.isYaochu(pair)) {
    const hasHonor = kinds.some((k) => T.isHonor(k));
    addHan(hanList, hasHonor ? '混全带幺九' : '纯全带幺九');
  }

  // 断幺九
  if (kinds.every((k) => !T.isYaochu(k))) addHan(hanList, '断幺九');

  // 役牌
  for (const s of trips) {
    if (T.isDragon(s.k)) {
      hanList.push({ name: T.kindName(s.k), han: 1, yakuhai: true });
    } else if (T.isWind(s.k)) {
      const wi = s.k - 27;
      if (wi === ctx.seatWind) hanList.push({ name: '自风', han: 1, yakuhai: true });
      if (wi === ctx.roundWind) hanList.push({ name: '场风', han: 1, yakuhai: true });
    }
  }

  // 平和
  const pinfu = isMenzen && runs.length === 4 && wait === 'ryanmen' && !T.isValueHonor(pair, ctx.seatWind, ctx.roundWind);
  if (pinfu) addHan(hanList, '平和');

  const fu = fuForSets(sets, pair, ctx, isMenzen, wait, pinfu);
  const han = hanList.reduce((n, y) => n + y.han, 0);
  return { yaku: hanList, han, fu, yakumanCount: 0, wait };
}

function evaluateWin({ hand, melds = [], winTile, ctx = {} }) {
  const isMenzen = melds.every((m) => m.type === 'ankan');
  const allTiles = hand.concat(...melds.map((m) => m.tiles));
  const counts = T.counts34(hand);
  const sit = situationalYaku(ctx, isMenzen);
  const dora = countDora(allTiles, ctx, isMenzen);
  const meldSets = melds.map(meldToSet);
  const winKind = T.kindOf(winTile);
  const candidates = [];

  if (isMenzen && S.isKokushi(counts)) {
    const double = counts[winKind] === 2;
    candidates.push({
      yaku: [{ name: double ? '国士无双十三面' : '国士无双', han: double ? 26 : 13, yakuman: true }],
      han: 0,
      fu: 25,
      yakumanCount: double ? 2 : 1,
      wait: double ? 'kokushi13' : 'kokushi',
    });
  } else if (isMenzen && S.isChiitoi(counts)) {
    const yaku = [{ name: '七对子', han: 2 }];
    const kinds = [];
    for (let k = 0; k < 34; k++) if (counts[k] >= 2) kinds.push(k);
    const allHonor = kinds.every((k) => T.isHonor(k));
    if (allHonor) {
      candidates.push({ yaku: [{ name: '字一色', han: 13, yakuman: true }], han: 0, fu: 25, yakumanCount: 1, wait: 'tanki' });
    } else {
      if (kinds.every((k) => !T.isYaochu(k))) yaku.push({ name: '断幺九', han: 1 });
      const suits = new Set();
      let honor = false;
      for (const k of kinds) {
        if (T.isHonor(k)) honor = true;
        else suits.add(Math.floor(k / 9));
      }
      if (suits.size === 1 && honor) yaku.push({ name: '混一色', han: 3 });
      if (suits.size === 1 && !honor) yaku.push({ name: '清一色', han: 6 });
      candidates.push({ yaku, han: yaku.reduce((n, y) => n + y.han, 0), fu: 25, yakumanCount: 0, wait: 'tanki' });
    }
  } else {
    const decomps = S.enumerateSets(counts, 4 - melds.length);
    for (const d of decomps) candidates.push(evaluateDecomp(d, meldSets, ctx, isMenzen, winTile));
  }

  let best = null;
  for (const cand of candidates) {
    const yakumanCount = cand.yakumanCount + sit.yakuman.length;
    const yaku = sit.list.concat(cand.yaku, sit.yakuman);
    const sitHan = sit.list.reduce((n, y) => n + y.han, 0);
    let han = sitHan + cand.han + dora.dora + dora.aka + dora.ura;
    if (yakumanCount > 0) han = 0;
    if (dora.dora) yaku.push({ name: '宝牌', han: dora.dora, dora: true });
    if (dora.aka) yaku.push({ name: '赤宝牌', han: dora.aka, dora: true });
    if (dora.ura) yaku.push({ name: '里宝牌', han: dora.ura, dora: true });
    const full = {
      yaku,
      han,
      baseHan: cand.han,
      fu: cand.fu,
      yakumanCount,
      isMenzen,
      dora,
      wait: cand.wait,
    };
    const score = yakumanCount > 0 ? yakumanCount * 1e9 : basePoints(han, cand.fu) * 100 + han;
    if (!best || score > best._score) best = { ...full, _score: score };
  }
  if (!best) return null;
  delete best._score;
  return best;
}

module.exports = {
  YAKU,
  YAKUMAN,
  evaluateWin,
  waitShape,
  countDora,
  isMeldOpen,
  meldToSet,
};
