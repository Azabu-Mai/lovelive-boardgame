// 役种判定与符计算
// 输入为「门清手牌（含和了牌）+ 副露」，输出最佳解释下的役种列表与符

import {
  TILE_KINDS, DRAGONS, tileToIndex, isSimple, isYaochu, isTerminal, isHonor,
} from './tiles.js';
import { agariPatterns, isChiitoi, isKokushi, isValueHonor, ORPHANS } from './shanten.js';

const GREEN = [19, 20, 21, 23, 25, 32]; // 2s 3s 4s 6s 8s 发

function setTiles(set) {
  if (set.type === 'run') return [set.start, set.start + 1, set.start + 2];
  const n = set.type === 'kan' ? 4 : 3;
  return new Array(n).fill(set.start);
}

// 副露是否保持门清（暗杠算门清）
export function isMenzenMelds(melds) {
  return melds.every((m) => m.type === 'kan_closed');
}

function situationalYaku(ctx) {
  const out = [];
  if (ctx.doubleRiichi) out.push({ name: '双立直', han: 2 });
  else if (ctx.riichi) out.push({ name: '立直', han: 1 });
  if (ctx.ippatsu) out.push({ name: '一发', han: 1 });
  if (ctx.tsumo) out.push({ name: '门前清自摸', han: 1 });
  if (ctx.rinshan) out.push({ name: '岭上开花', han: 1 });
  if (ctx.chankan) out.push({ name: '抢杠', han: 1 });
  if (ctx.haitei) out.push({ name: '海底摸月', han: 1 });
  if (ctx.houtei) out.push({ name: '河底捞鱼', han: 1 });
  return out;
}

function waitTypes(sets, pair, winIdx) {
  const types = new Set();
  if (pair === winIdx) types.add('tanki');
  for (const s of sets) {
    if (s.type !== 'run') continue;
    const st = s.start;
    if (winIdx === st + 1) types.add('kanchan');
    else if (winIdx === st && st % 9 === 6) types.add('penchan');
    else if (winIdx === st + 2 && st % 9 === 0) types.add('penchan');
    else if (winIdx === st || winIdx === st + 2) types.add('ryanmen');
  }
  return types;
}

function isRyanmenWait(sets, pair, winIdx) {
  const t = waitTypes(sets, pair, winIdx);
  return t.has('ryanmen') && !t.has('kanchan') && !t.has('penchan') && !t.has('tanki');
}

function countRunPairs(runs) {
  const map = new Map();
  for (const s of runs) map.set(s.start, (map.get(s.start) || 0) + 1);
  let pairs = 0;
  for (const v of map.values()) pairs += Math.floor(v / 2);
  return pairs;
}

function yakumanForPattern({ sets, pair, isMenzen, winIdx, ctx, allTiles, kanCount }) {
  const out = [];
  const trips = sets.filter((s) => s.type === 'trip' || s.type === 'kan');

  if (ctx.tenhou) out.push('天和');
  if (ctx.chiihou) out.push('地和');

  const dragonTrips = trips.filter((s) => DRAGONS.includes(s.start)).length;
  if (dragonTrips === 3) out.push('大三元');

  const windTrips = trips.filter((s) => s.start >= 27 && s.start <= 30).length;
  if (windTrips === 4) out.push('大四喜');
  else if (windTrips === 3 && pair >= 27 && pair <= 30) out.push('小四喜');

  if (allTiles.every(isHonor)) out.push('字一色');
  if (allTiles.every((i) => GREEN.includes(i))) out.push('绿一色');
  if (allTiles.every(isTerminal)) out.push('清老头');
  if (kanCount === 4) out.push('四杠子');

  const closedTrips = trips.filter((s) => !s.open);
  // 荣和时，由和了牌补成的刻子不算暗刻
  const ronBroken = !ctx.tsumo && closedTrips.some((s) => s.start === winIdx) ? 1 : 0;
  if (isMenzen && closedTrips.length - ronBroken >= 4) out.push('四暗刻');

  // 九莲宝灯
  if (isMenzen && meldsEmptySafe(sets)) {
    const suits = new Set(allTiles.filter((i) => i < 27).map((i) => Math.floor(i / 9)));
    const hasHonorTile = allTiles.some(isHonor);
    if (suits.size === 1 && !hasHonorTile) {
      const base = [...suits][0] * 9;
      const c = new Array(9).fill(0);
      for (const i of allTiles) c[i - base]++;
      if (c[0] >= 3 && c[8] >= 3 && [1, 2, 3, 4, 5, 6, 7].every((n) => c[n] >= 1)) {
        out.push('九莲宝灯');
      }
    }
  }
  return out;
}

// 仅用于九莲判断：四组面子全部来自门清（sets 中不存在 open）
function meldsEmptySafe(sets) {
  return sets.every((s) => !s.open);
}

function yakuForPattern({ sets, pair, isMenzen, winIdx, ctx, allTiles, kanCount }) {
  const yakuman = yakumanForPattern({ sets, pair, isMenzen, winIdx, ctx, allTiles, kanCount });
  if (yakuman.length) {
    return {
      yaku: yakuman.map((n) => ({ name: n, han: 13, yakuman: true })),
      yakumanCount: yakuman.length,
    };
  }

  const yaku = situationalYaku(ctx);
  const trips = sets.filter((s) => s.type === 'trip' || s.type === 'kan');
  const runs = sets.filter((s) => s.type === 'run');

  if (allTiles.every(isSimple)) yaku.push({ name: '断幺九', han: 1 });

  if (isMenzen && runs.length === 4 && !isValueHonor(pair, ctx) && isRyanmenWait(sets, pair, winIdx)) {
    yaku.push({ name: '平和', han: 1 });
  }

  if (isMenzen) {
    const rp = countRunPairs(runs);
    if (rp >= 2) yaku.push({ name: '二杯口', han: 3 });
    else if (rp === 1) yaku.push({ name: '一杯口', han: 1 });
  }

  for (const s of trips) {
    if (s.start >= 31) yaku.push({ name: '役牌·' + ['白', '发', '中'][s.start - 31], han: 1 });
    else if (s.start === ctx.roundWind) yaku.push({ name: '场风牌', han: 1 });
    else if (s.start === ctx.seatWind) yaku.push({ name: '自风牌', han: 1 });
  }

  for (let n = 0; n <= 6; n++) {
    if (runs.some((s) => s.start === n) && runs.some((s) => s.start === n + 9)
      && runs.some((s) => s.start === n + 18)) {
      yaku.push({ name: '三色同顺', han: isMenzen ? 2 : 1 });
      break;
    }
  }

  for (const base of [0, 9, 18]) {
    if (runs.some((s) => s.start === base) && runs.some((s) => s.start === base + 3)
      && runs.some((s) => s.start === base + 6)) {
      yaku.push({ name: '一气通贯', han: isMenzen ? 2 : 1 });
      break;
    }
  }

  if (runs.length > 0 && sets.every((s) => setTiles(s).some(isYaochu)) && isYaochu(pair)) {
    const hasHonorSet = sets.some((s) => setTiles(s).some(isHonor)) || isHonor(pair);
    if (hasHonorSet) yaku.push({ name: '混全带幺九', han: isMenzen ? 2 : 1 });
    else yaku.push({ name: '纯全带幺九', han: isMenzen ? 3 : 2 });
  }

  if (trips.length === 4) yaku.push({ name: '对对和', han: 2 });

  const closedTrips = trips.filter((s) => !s.open);
  const ronBroken = !ctx.tsumo && closedTrips.some((s) => s.start === winIdx) ? 1 : 0;
  if (closedTrips.length - ronBroken >= 3) yaku.push({ name: '三暗刻', han: 2 });

  if (kanCount === 3) yaku.push({ name: '三杠子', han: 2 });

  const dragonTrips = trips.filter((s) => DRAGONS.includes(s.start)).length;
  if (dragonTrips === 2 && DRAGONS.includes(pair)) yaku.push({ name: '小三元', han: 2 });

  if (allTiles.every(isYaochu)) yaku.push({ name: '混老头', han: 2 });

  for (let n = 0; n <= 8; n++) {
    if (trips.some((s) => s.start === n) && trips.some((s) => s.start === n + 9)
      && trips.some((s) => s.start === n + 18)) {
      yaku.push({ name: '三色同刻', han: 2 });
      break;
    }
  }

  const suits = new Set(allTiles.filter((i) => i < 27).map((i) => Math.floor(i / 9)));
  const hasHonors = allTiles.some(isHonor);
  if (suits.size === 1) {
    if (hasHonors) yaku.push({ name: '混一色', han: isMenzen ? 3 : 2 });
    else yaku.push({ name: '清一色', han: isMenzen ? 6 : 5 });
  }

  return { yaku, yakumanCount: 0 };
}

function fuForPattern({ sets, pair, isMenzen, ctx, winIdx }) {
  const isPinfu = isMenzen && sets.filter((s) => s.type === 'run').length === 4
    && !isValueHonor(pair, ctx) && isRyanmenWait(sets, pair, winIdx);

  if (isPinfu) return ctx.tsumo ? 20 : 30;

  let fu = 20;
  if (isMenzen && !ctx.tsumo) fu += 10;
  if (ctx.tsumo) fu += 2;

  if (pair >= 31) fu += 2;
  else if (pair === ctx.roundWind && pair === ctx.seatWind) fu += 4;
  else if (pair === ctx.roundWind || pair === ctx.seatWind) fu += 2;

  const wt = waitTypes(sets, pair, winIdx);
  if (wt.has('kanchan') || wt.has('penchan') || wt.has('tanki')) fu += 2;

  for (const s of sets) {
    if (s.type === 'run') continue;
    const yao = isYaochu(s.start);
    if (s.type === 'kan') fu += s.open ? (yao ? 16 : 8) : (yao ? 32 : 16);
    else fu += s.open ? (yao ? 4 : 2) : (yao ? 8 : 4);
  }
  return Math.ceil(fu / 10) * 10;
}

function meldToInternalSet(m) {
  if (m.type === 'chi') {
    const idx = m.tiles.map(tileToIndex).sort((a, b) => a - b);
    return { type: 'run', start: idx[0], open: true };
  }
  const idx = tileToIndex(m.tiles[0]);
  if (m.type === 'pon') return { type: 'trip', start: idx, open: true };
  if (m.type === 'kan_closed') return { type: 'kan', start: idx, open: false };
  return { type: 'kan', start: idx, open: true };
}

/**
 * 主入口
 * @returns {{yaku:Array, han:number, fu:number, yakumanCount:number, isMenzen:boolean}|null}
 */
export function evaluateWin({ hand, melds, winTile, ctx }) {
  const counts = new Array(TILE_KINDS).fill(0);
  for (const t of hand) counts[tileToIndex(t)]++;
  const winIdx = tileToIndex(winTile);
  const isMenzen = isMenzenMelds(melds);
  const meldSets = melds.map(meldToInternalSet);
  const kanCount = meldSets.filter((s) => s.type === 'kan').length;

  const allTiles = [];
  for (let i = 0; i < TILE_KINDS; i++) for (let k = 0; k < counts[i]; k++) allTiles.push(i);
  for (const m of melds) {
    const set = meldToInternalSet(m);
    allTiles.push(...setTiles(set));
  }

  // 国士无双
  if (isMenzen && melds.length === 0 && isKokushi(counts)) {
    return {
      yaku: [{ name: '国士无双', han: 13, yakuman: true }],
      han: 13, fu: 25, yakumanCount: 1, isMenzen,
    };
  }

  // 七对子
  if (isMenzen && melds.length === 0 && isChiitoi(counts)) {
    const yaku = situationalYaku(ctx);
    if (ctx.tenhou) yaku.push({ name: '天和', han: 13, yakuman: true });
    if (ctx.chiihou) yaku.push({ name: '地和', han: 13, yakuman: true });
    if (allTiles.every(isSimple)) yaku.push({ name: '断幺九', han: 1 });
    if (allTiles.every(isYaochu) && !allTiles.every(isHonor)) yaku.push({ name: '混老头', han: 2 });
    if (allTiles.every(isHonor)) yaku.push({ name: '字一色', han: 13, yakuman: true });
    const suits = new Set(allTiles.filter((i) => i < 27).map((i) => Math.floor(i / 9)));
    const hasHonors = allTiles.some(isHonor);
    if (allTiles.every((i) => GREEN.includes(i))) yaku.push({ name: '绿一色', han: 13, yakuman: true });
    if (suits.size === 1 && hasHonors) yaku.push({ name: '混一色', han: 3 });
    else if (suits.size === 1) yaku.push({ name: '清一色', han: 6 });
    yaku.push({ name: '七对子', han: 2 });
    const yakumanCount = yaku.filter((y) => y.yakuman).length;
    return {
      yaku,
      han: yaku.reduce((a, y) => a + y.han, 0),
      fu: 25,
      yakumanCount,
      isMenzen,
    };
  }

  const patterns = agariPatterns(counts, 4 - melds.length);
  if (!patterns.length) return null;

  let best = null;
  for (const p of patterns) {
    const sets = meldSets.concat(p.sets);
    const r = yakuForPattern({
      sets, pair: p.pair, isMenzen, winIdx, ctx, allTiles, kanCount,
    });
    const han = r.yaku.reduce((a, y) => a + y.han, 0);
    const fu = r.yakumanCount > 0 ? 0 : fuForPattern({
      sets, pair: p.pair, isMenzen, ctx, winIdx,
    });
    const cand = { yaku: r.yaku, han, fu, yakumanCount: r.yakumanCount, isMenzen };
    if (!best || better(cand, best)) best = cand;
  }
  return best;
}

function better(a, b) {
  if (a.yakumanCount !== b.yakumanCount) return a.yakumanCount > b.yakumanCount;
  if (a.han !== b.han) return a.han > b.han;
  return a.fu > b.fu;
}

export { ORPHANS };
