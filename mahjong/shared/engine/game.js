// 对局状态机（服务端权威）
// 所有判定都在这里完成；客户端只拿到 publicView(state, seat)

import {
  buildWall, counts34, indexToTile, tileToIndex, sortTiles,
  doraFromIndicator, isAka, TILE_KINDS,
} from './tiles.js';
import { isAgariCounts, isTenpai, waitIndices, ORPHANS } from './shanten.js';
import { evaluateWin, isMenzenMelds } from './yaku.js';
import { computePayments } from './score.js';

export const PHASE = {
  IDLE: 'idle',
  DISCARD: 'discard',
  CALL: 'call',
  ROUND_END: 'round_end',
  GAME_END: 'game_end',
};

const LIVE_WALL = 122; // 136 - 14 王牌

export function createGame(config, seed) {
  return {
    config,
    seed: seed >>> 0,
    roundIndex: 0,
    round: { bakaze: 1, kyoku: 1, honba: 0, riichiSticks: 0, dealerSeat: 0 },
    players: [0, 1, 2, 3].map((seat) => ({
      seat,
      score: config.startScore,
      hand: [], melds: [], river: [],
      riichi: false, doubleRiichi: false, ippatsu: false,
      tempFuriten: false, riichiFuriten: false,
      drawn: null, rinshanThisTurn: false,
    })),
    phase: PHASE.IDLE,
    turn: 0,
    wall: [], wallPos: 0, deadWall: [],
    doraIndicators: [], uraIndicators: [], doraIdx: 1, rinshanUsed: 0, kanCount: 0,
    discardCount: 0, anyCall: false, turnCount: 0,
    decisionTick: 0,
    lastDiscard: null,
    callWindow: null,
    result: null,
    ranking: null,
    events: [],
  };
}

function emit(state, type, to, data) {
  state.events.push({ type, to, data });
}

function wallRemaining(state) {
  return state.wall.length - state.wallPos;
}

function takeTiles(hand, idx, n) {
  const picked = [];
  for (let k = hand.length - 1; k >= 0 && picked.length < n; k--) {
    if (tileToIndex(hand[k]) === idx) picked.push(hand.splice(k, 1)[0]);
  }
  return picked;
}

function takeOne(hand, idx) {
  return takeTiles(hand, idx, 1)[0];
}

// ---------------------------------------------------------------- 开局

export function startRound(state) {
  state.events = [];
  state.roundIndex += 1;

  const wall = buildWall((state.seed + state.roundIndex * 7919) >>> 0, state.config);
  state.wall = wall.slice(0, LIVE_WALL);
  state.deadWall = wall.slice(LIVE_WALL);
  state.wallPos = 0;
  state.kanCount = 0;
  state.doraIdx = 1;
  state.rinshanUsed = 0;
  state.doraIndicators = [state.deadWall[0]];
  state.uraIndicators = [state.deadWall[4]];
  state.discardCount = 0;
  state.anyCall = false;
  state.turnCount = 0;
  state.decisionTick = 0;
  state.lastDiscard = null;
  state.callWindow = null;
  state.result = null;

  for (const p of state.players) {
    p.hand = [];
    p.melds = [];
    p.river = [];
    p.riichi = false;
    p.doubleRiichi = false;
    p.ippatsu = false;
    p.tempFuriten = false;
    p.riichiFuriten = false;
    p.drawn = null;
    p.rinshanThisTurn = false;
  }

  const dealer = state.round.dealerSeat;
  for (let n = 0; n < 13; n++) {
    for (let k = 0; k < 4; k++) {
      state.players[(dealer + k) % 4].hand.push(state.wall[state.wallPos++]);
    }
  }

  emit(state, 'round.start', null, {
    round: { ...state.round },
    doraIndicators: state.doraIndicators.slice(),
    scores: state.players.map((p) => p.score),
  });
  for (const p of state.players) {
    emit(state, 'hand.update', p.seat, { hand: sortTiles(p.hand), melds: p.melds });
  }

  drawTile(state, dealer);
  return state;
}

function drawTile(state, seat, source = 'wall') {
  const p = state.players[seat];
  let tile;

  if (source === 'rinshan') {
    if (state.rinshanUsed >= 4) return false;
    tile = state.deadWall[8 + state.rinshanUsed];
    state.rinshanUsed += 1;
    p.rinshanThisTurn = true;
  } else {
    if (wallRemaining(state) === 0) return false;
    tile = state.wall[state.wallPos++];
    p.rinshanThisTurn = false;
  }

  p.hand.push(tile);
  p.drawn = tile;
  p.tempFuriten = false;
  p.ippatsu = false; // 自己摸牌后自己的一发失效
  state.turn = seat;
  state.turnCount += 1;
  state.phase = PHASE.DISCARD;
  state.decisionTick += 1;

  emit(state, 'draw', seat, { tile, hand: sortTiles(p.hand), remaining: wallRemaining(state) });
  emit(state, 'turn.start', null, { seat, remaining: wallRemaining(state) });
  return true;
}

// ---------------------------------------------------------------- 查询

function playerCtx(state, seat, extra = {}) {
  return {
    tsumo: false,
    riichi: state.players[seat].riichi,
    doubleRiichi: state.players[seat].doubleRiichi,
    ippatsu: state.players[seat].ippatsu,
    seatWind: 27 + ((seat - state.round.dealerSeat + 4) % 4),
    roundWind: 27 + (state.round.bakaze - 1),
    ...extra,
  };
}

function countDora(state, hand, melds) {
  const inds = state.doraIndicators.map(doraFromIndicator);
  let n = 0;
  for (const t of hand) {
    if (inds.includes(tileToIndex(t))) n++;
    if (isAka(t)) n++;
  }
  for (const m of melds) {
    for (const t of m.tiles) {
      if (inds.includes(tileToIndex(t))) n++;
      if (isAka(t)) n++;
    }
  }
  return n;
}

/** 计算一手和牌（含宝牌），无役或不和返回 null */
export function winInfo(state, seat, winTile, extra = {}) {
  const p = state.players[seat];
  const ctx = playerCtx(state, seat, extra);
  const hand = ctx.tsumo ? p.hand.slice() : [...p.hand, winTile];
  const ev = evaluateWin({
    hand, melds: p.melds, winTile, ctx,
  });
  if (!ev) return null;
  if (ev.yakumanCount === 0 && ev.yaku.length === 0) return null; // 无役不可和
  const dora = ev.yakumanCount > 0 ? 0 : countDora(state, hand, p.melds);
  return { ...ev, dora, hanTotal: ev.han + dora, ctx };
}

function isFuriten(state, p) {
  if (p.tempFuriten || p.riichiFuriten) return true;
  const waits = waitIndices(counts34(p.hand), p.melds.length);
  return p.river.some((d) => waits.includes(tileToIndex(d.tile)));
}

function chiOptions(hand, idx) {
  const find = (i) => hand.find((t) => tileToIndex(t) === i);
  const n = idx % 9;
  const combos = [];
  if (n >= 2) combos.push([idx - 2, idx - 1]);
  if (n >= 1 && n <= 7) combos.push([idx - 1, idx + 1]);
  if (n <= 6) combos.push([idx + 1, idx + 2]);
  const out = [];
  for (const [a, b] of combos) {
    if (find(a) && find(b)) out.push([indexToTile(a), indexToTile(b), indexToTile(idx)]);
  }
  return out;
}

// ---------------------------------------------------------------- 合法动作

export function legalActions(state, seat) {
  const p = state.players[seat];
  const out = [];

  if (state.phase === PHASE.CALL && state.callWindow?.options[seat]) {
    out.push(...state.callWindow.options[seat]);
    out.push({ type: 'pass' });
    return out;
  }
  if (state.phase !== PHASE.DISCARD || state.turn !== seat) return out;

  const counts = counts34(p.hand);
  const meldCount = p.melds.length;

  // 自摸（立直中也允许）
  if (p.drawn !== null && isAgariCounts(counts, meldCount)
    && winInfo(state, seat, p.drawn, { tsumo: true })) {
    out.push({ type: 'tsumo' });
  }

  // 立直后只能摸切
  if (p.riichi) {
    if (p.drawn !== null) out.push({ type: 'discard', tile: p.drawn, tsumogiri: true });
    return out;
  }

  // 九种九牌
  if (!state.anyCall && meldCount === 0 && state.discardCount === 0) {
    const kinds = ORPHANS.filter((i) => counts[i] > 0).length;
    if (kinds >= 9) out.push({ type: 'kyuushu' });
  }

  const kanAllowed = state.kanCount < 4; // 一局最多 4 杠
  // 暗杠
  if (kanAllowed) {
    for (let i = 0; i < TILE_KINDS; i++) {
      if (counts[i] === 4) out.push({ type: 'kan', kind: 'closed', tile: indexToTile(i) });
    }
    // 加杠
    for (const m of p.melds) {
      if (m.type === 'pon' && counts[tileToIndex(m.tiles[0])] > 0) {
        out.push({ type: 'kan', kind: 'added', tile: m.tiles[0] });
      }
    }
  }

  const menzen = isMenzenMelds(p.melds);
  const canRiichi = menzen && p.score >= 1000 && wallRemaining(state) >= 4;

  const seen = new Set();
  for (const t of p.hand) {
    const key = t;
    if (seen.has(key)) continue;
    seen.add(key);
    const tsumogiri = p.drawn !== null && t === p.drawn;
    out.push({ type: 'discard', tile: t, tsumogiri });
    if (canRiichi) {
      const c = counts.slice();
      c[tileToIndex(t)] -= 1;
      if (isTenpai(c, meldCount)) out.push({ type: 'riichi', tile: t });
    }
  }
  return out;
}

// ---------------------------------------------------------------- 执行动作

export function applyAction(state, seat, action) {
  state.events = [];
  const legal = legalActions(state, seat);
  const ok = legal.some((a) => sameAction(a, action));
  if (!ok) {
    return { state, events: [], error: { code: 'ILLEGAL_ACTION', msg: `非法动作 ${JSON.stringify(action)}` } };
  }

  const p = state.players[seat];
  switch (action.type) {
    case 'discard': doDiscard(state, seat, action.tile, false); break;
    case 'riichi': doDiscard(state, seat, action.tile, true); break;
    case 'tsumo': doTsumo(state, seat); break;
    case 'kyuushu': doKyuushu(state, seat); break;
    case 'kan':
      if (action.kind === 'added') doKanAdded(state, seat, action.tile);
      else doKanClosed(state, seat, action.tile);
      break;
    case 'pass': {
      if (state.phase !== PHASE.CALL) break;
      const cw = state.callWindow;
      cw.responses[seat] = { type: 'pass' };
      if (cw.options[seat]?.some((o) => o.type === 'ron')) {
        // 见逃 → 同巡振听
        p.tempFuriten = true;
        if (p.riichi) p.riichiFuriten = true;
      }
      if (allResponded(state)) resolveCallWindow(state);
      break;
    }
    case 'ron':
    case 'pon':
    case 'chi':
      doCallResponse(state, seat, action);
      break;
    default:
      break;
  }

  const events = state.events;
  state.events = [];
  return { state, events };
}

function sameAction(a, b) {
  if (a.type !== b.type) return false;
  if (a.type === 'discard' || a.type === 'riichi') return a.tile === b.tile;
  if (a.type === 'kan') return a.kind === b.kind && a.tile === b.tile;
  if (a.type === 'chi') return JSON.stringify(a.tiles.slice().sort()) === JSON.stringify(b.tiles.slice().sort());
  if (a.type === 'pon') return true;
  return true;
}

function doDiscard(state, seat, tile, isRiichi) {
  const p = state.players[seat];
  const idx = p.hand.indexOf(tile);
  if (idx < 0) return;
  p.hand.splice(idx, 1);

  const tsumogiri = p.drawn !== null && tile === p.drawn;
  p.river.push({ tile, tsumogiri, riichi: isRiichi, called: false });
  p.drawn = null;

  if (isRiichi) {
    p.riichi = true;
    p.score -= 1000;
    state.round.riichiSticks += 1;
    p.doubleRiichi = state.turnCount <= 4 && !state.anyCall;
    p.ippatsu = true;
  }

  state.lastDiscard = { seat, tile, riichi: isRiichi };
  state.discardCount += 1;

  emit(state, 'discard', null, {
    seat, tile, tsumogiri, riichi: isRiichi, remaining: wallRemaining(state),
  });
  if (isRiichi) emit(state, 'riichi.declare', null, { seat, score: p.score });

  // 四风连打
  if (state.config.abortiveDraw.suufonRenda && !state.anyCall && state.discardCount === 4) {
    const winds = state.players.map((q) => q.river[0]).filter(Boolean);
    if (winds.length === 4
      && winds.every((d) => tileToIndex(d.tile) >= 27 && tileToIndex(d.tile) <= 30)
      && new Set(winds.map((d) => tileToIndex(d.tile))).size === 1) {
      return doRyuukyoku(state, 'suufon_renda');
    }
  }
  // 四家立直
  if (state.config.abortiveDraw.suuchaRiichi && state.players.every((q) => q.riichi)) {
    return doRyuukyoku(state, 'suucha_riichi');
  }

  openCallWindow(state, seat, tile);
}

function doKyuushu(state, seat) {
  const p = state.players[seat];
  emit(state, 'kyuushu', null, { seat, hand: sortTiles(p.hand) });
  return doRyuukyoku(state, 'kyuushu_kyuuhai');
}

function openCallWindow(state, fromSeat, tile) {
  const options = {};
  for (let k = 1; k <= 3; k++) {
    const s = (fromSeat + k) % 4;
    const opts = callOptions(state, s, fromSeat, tile);
    if (opts.length) options[s] = opts;
  }
  if (Object.keys(options).length === 0) {
    advanceTurn(state);
    return;
  }
  state.phase = PHASE.CALL;
  state.callWindow = { from: fromSeat, tile, options, responses: {} };
  state.decisionTick += 1;
  for (const [s, opts] of Object.entries(options)) {
    emit(state, 'call.available', Number(s), { options: opts, from: fromSeat, tile });
  }
}

function callOptions(state, seat, fromSeat, tile, opts = {}) {
  const { ronOnly = false, chankan = false } = opts;
  const p = state.players[seat];
  const out = [];
  const idx = tileToIndex(tile);

  if (!isFuriten(state, p)) {
    const c = counts34(p.hand);
    c[idx] += 1;
    if (isAgariCounts(c, p.melds.length) && winInfo(state, seat, tile, { chankan })) {
      out.push({ type: 'ron', tile });
    }
  }
  if (ronOnly) return out;

  if (wallRemaining(state) === 0) return out; // 河底不可鸣
  if (p.riichi) return out; // 立直后不可鸣

  const counts = counts34(p.hand);
  if (counts[idx] >= 3) out.push({ type: 'kan', kind: 'open', tile });
  if (counts[idx] >= 2) out.push({ type: 'pon', called: tile });
  if (seat === (fromSeat + 1) % 4 && idx < 27) {
    for (const tiles of chiOptions(p.hand, idx)) out.push({ type: 'chi', called: tile, tiles });
  }
  return out;
}

function allResponded(state) {
  const cw = state.callWindow;
  if (!cw) return false;
  return Object.keys(cw.options).every((s) => cw.responses[s]);
}

function doCallResponse(state, seat, action) {
  const cw = state.callWindow;
  cw.responses[seat] = action;
  if (allResponded(state)) resolveCallWindow(state);
}

function dist(from, seat) {
  return (seat - from + 4) % 4;
}

export function resolveCallWindow(state) {
  const cw = state.callWindow;
  if (!cw) return;

  const rons = [];
  const melds = [];
  for (const [s, act] of Object.entries(cw.responses)) {
    if (!act || act.type === 'pass') continue;
    if (act.type === 'ron') rons.push({ seat: Number(s), act });
    else melds.push({ seat: Number(s), act });
  }
  rons.sort((a, b) => dist(cw.from, a.seat) - dist(cw.from, b.seat));
  melds.sort((a, b) => {
    const pr = (x) => (x.act.type === 'chi' ? 1 : 2);
    return pr(b) - pr(a) || dist(cw.from, a.seat) - dist(cw.from, b.seat);
  });

  // 三家和了 -> 途中流局
  if (rons.length === 3 && state.config.abortiveDraw.sanchahou) {
    state.callWindow = null;
    state.phase = PHASE.DISCARD;
    return doRyuukyoku(state, 'sanchahou');
  }

  if (rons.length > 0) {
    const take = state.config.doubleRon === 'all' ? rons : [rons[0]];
    return doRon(state, cw.from, cw.tile, take.map((r) => r.seat), !!cw.chankan);
  }

  state.callWindow = null;
  state.phase = PHASE.DISCARD;

  if (cw.chankan) {
    // 无人抢杠 -> 完成加杠
    return completeAddedKan(state, cw.from, cw.tile);
  }

  if (melds.length > 0) {
    const { seat, act } = melds[0];
    return applyMeld(state, seat, act, cw.from, cw.tile);
  }

  return advanceTurn(state);
}

function applyMeld(state, seat, act, fromSeat, tile) {
  const p = state.players[seat];
  const idx = tileToIndex(tile);
  const river = state.players[fromSeat].river;
  const last = river[river.length - 1];
  if (last) last.called = true;

  if (act.type === 'pon') {
    takeTiles(p.hand, idx, 2);
    p.melds.push({ type: 'pon', tiles: [tile, tile, tile], called: tile, from: fromSeat });
  } else if (act.type === 'chi') {
    for (const t of act.tiles) {
      if (tileToIndex(t) === idx) continue;
      takeOne(p.hand, tileToIndex(t));
    }
    const sorted = act.tiles.slice().sort((a, b) => tileToIndex(a) - tileToIndex(b));
    p.melds.push({ type: 'chi', tiles: sorted, called: tile, from: fromSeat });
  } else if (act.type === 'kan') {
    takeTiles(p.hand, idx, 3);
    p.melds.push({
      type: 'kan_open', tiles: [tile, tile, tile, tile], called: tile, from: fromSeat,
    });
  }

  state.anyCall = true;
  for (const q of state.players) q.ippatsu = false;
  p.drawn = null;
  state.turn = seat;

  emit(state, 'meld', null, { seat, meld: p.melds[p.melds.length - 1], from: fromSeat });

  if (act.type === 'kan') {
    revealDora(state);
    drawTile(state, seat, 'rinshan');
  } else {
    state.phase = PHASE.DISCARD;
    state.decisionTick += 1;
    emit(state, 'turn.start', null, { seat, remaining: wallRemaining(state) });
  }
}

function doKanClosed(state, seat, tile) {
  const p = state.players[seat];
  const idx = tileToIndex(tile);
  takeTiles(p.hand, idx, 4);
  p.melds.push({
    type: 'kan_closed', tiles: [tile, tile, tile, tile], called: null, from: null,
  });
  state.anyCall = true;
  for (const q of state.players) q.ippatsu = false;
  emit(state, 'meld', null, { seat, meld: p.melds[p.melds.length - 1], from: null });
  revealDora(state);
  drawTile(state, seat, 'rinshan');
}

function doKanAdded(state, seat, tile) {
  // 先开抢杠窗口
  const options = {};
  for (let k = 1; k <= 3; k++) {
    const s = (seat + k) % 4;
    const opts = callOptions(state, s, seat, tile, { ronOnly: true, chankan: true });
    if (opts.length) options[s] = opts;
  }
  if (Object.keys(options).length === 0) {
    completeAddedKan(state, seat, tile);
    return;
  }
  state.pendingKan = { seat, tile };
  state.phase = PHASE.CALL;
  state.callWindow = {
    from: seat, tile, chankan: true, options, responses: {},
  };
  state.decisionTick += 1;
  for (const [s, opts] of Object.entries(options)) {
    emit(state, 'call.available', Number(s), {
      options: opts, from: seat, tile, chankan: true,
    });
  }
}

function completeAddedKan(state, seat, tile) {
  const p = state.players[seat];
  const idx = tileToIndex(tile);
  const meld = p.melds.find((m) => m.type === 'pon' && tileToIndex(m.tiles[0]) === idx);
  if (meld) meld.type = 'kan_added';
  takeOne(p.hand, idx);
  state.pendingKan = null;
  state.anyCall = true;
  for (const q of state.players) q.ippatsu = false;
  emit(state, 'meld', null, { seat, meld, from: null });
  revealDora(state);
  state.phase = PHASE.DISCARD;
  drawTile(state, seat, 'rinshan');
}

function revealDora(state) {
  state.kanCount += 1;
  if (state.kanCount <= 4 && state.doraIdx < 4) {
    state.doraIndicators.push(state.deadWall[state.doraIdx]);
    state.uraIndicators.push(state.deadWall[4 + state.doraIdx]);
    state.doraIdx += 1;
  }
  emit(state, 'dora.reveal', null, { indicators: state.doraIndicators.slice() });
}

function advanceTurn(state) {
  state.callWindow = null;
  if (wallRemaining(state) === 0) return doRyuukyoku(state, 'haitei');
  const next = (state.turn + 1) % 4;
  state.phase = PHASE.DISCARD;
  drawTile(state, next);
}

// ---------------------------------------------------------------- 和牌

function doTsumo(state, seat) {
  const p = state.players[seat];
  const haitei = wallRemaining(state) === 0;
  return settleAgari(state, [{
    seat,
    tile: p.drawn,
    tsumo: true,
    extra: { rinshan: p.rinshanThisTurn, haitei },
    from: null,
  }]);
}

function doRon(state, fromSeat, tile, seats, chankan) {
  const houtei = wallRemaining(state) === 0;
  state.pendingKan = null;
  return settleAgari(state, seats.map((seat) => ({
    seat, tile, tsumo: false, from: fromSeat, extra: { chankan, houtei },
  })));
}

function settleAgari(state, entries) {
  const deltas = [0, 0, 0, 0];
  const winners = [];
  const dealerSeat = state.round.dealerSeat;

  for (const e of entries) {
    const p = state.players[e.seat];
    const info = winInfo(state, e.seat, e.tile, { tsumo: e.tsumo, ...e.extra });
    if (!info) continue;
    const dealer = e.seat === dealerSeat;
    const pay = computePayments({
      han: info.hanTotal,
      fu: info.fu,
      yakumanCount: info.yakumanCount,
      tsumo: e.tsumo,
      dealer,
      honba: state.round.honba,
    });

    if (e.tsumo) {
      if (dealer) {
        for (const q of state.players) if (q.seat !== e.seat) { deltas[q.seat] -= pay.each; deltas[e.seat] += pay.each; }
      } else {
        for (const q of state.players) {
          if (q.seat === e.seat) continue;
          const amount = q.seat === dealerSeat ? pay.dealerPay : pay.childPay;
          deltas[q.seat] -= amount;
          deltas[e.seat] += amount;
        }
      }
    } else {
      deltas[e.from] -= pay.ron;
      deltas[e.seat] += pay.ron;
    }

    winners.push({
      seat: e.seat,
      from: e.from,
      tsumo: e.tsumo,
      hand: sortTiles(info.ctx.tsumo ? p.hand.slice() : [...p.hand, e.tile]),
      melds: p.melds.slice(),
      yaku: info.yaku,
      han: info.han,
      dora: info.dora,
      hanTotal: info.hanTotal,
      fu: info.fu,
      yakumanCount: info.yakumanCount,
      points: e.tsumo ? pay.total : pay.ron,
      payment: pay,
    });
  }

  if (!winners.length) {
    // 理论上不会发生：全部无役，按流局处理
    return doRyuukyoku(state, 'no_yaku');
  }

  // 供托
  const sticks = state.round.riichiSticks * 1000;
  if (sticks) {
    deltas[winners[0].seat] += sticks;
    state.round.riichiSticks = 0;
  }

  for (const p of state.players) p.score += deltas[p.seat];

  const ura = state.uraIndicators.slice();
  const result = {
    type: 'agari',
    winners,
    deltas,
    ura,
    scores: state.players.map((p) => p.score),
  };
  return endRound(state, result);
}

// ---------------------------------------------------------------- 流局

function doRyuukyoku(state, kind) {
  const tenpai = state.players.map((p) => isTenpai(counts34(p.hand), p.melds.length));
  const count = tenpai.filter(Boolean).length;
  const deltas = [0, 0, 0, 0];

  if (count === 1) {
    tenpai.forEach((t, i) => { deltas[i] = t ? 3000 : -1000; });
  } else if (count === 2) {
    tenpai.forEach((t, i) => { deltas[i] = t ? 1500 : -1500; });
  } else if (count === 3) {
    tenpai.forEach((t, i) => { deltas[i] = t ? 1000 : -3000; });
  }
  for (const p of state.players) p.score += deltas[p.seat];

  const result = {
    type: 'ryuukyoku',
    kind,
    tenpai,
    hands: state.players.map((p) => sortTiles(p.hand)),
    deltas,
    scores: state.players.map((p) => p.score),
  };
  return endRound(state, result);
}

// ---------------------------------------------------------------- 局终

function endRound(state, result) {
  state.phase = PHASE.ROUND_END;
  state.result = result;
  state.callWindow = null;
  emit(state, 'round.end', null, result);

  const dealerSeat = state.round.dealerSeat;
  const dealerContinues = result.type === 'agari'
    ? result.winners.some((w) => w.seat === dealerSeat)
    : result.tenpai[dealerSeat];

  if (state.config.tobi && state.players.some((p) => p.score < 0)) {
    return finishGame(state);
  }

  if (dealerContinues) {
    state.round.honba += 1;
    state.pendingNext = { start: true };
    return state;
  }

  const nextKyoku = state.round.kyoku + 1;
  const nextDealer = (dealerSeat + 1) % 4;
  if (nextKyoku > 4) {
    if (state.config.mode === 'hanchan' && state.round.bakaze === 1) {
      state.round.bakaze = 2;
      state.round.kyoku = 1;
      state.round.honba = 0;
      state.round.dealerSeat = nextDealer;
      state.pendingNext = { start: true };
      return state;
    }
    return finishGame(state);
  }

  state.round.kyoku = nextKyoku;
  state.round.honba = 0;
  state.round.dealerSeat = nextDealer;
  state.pendingNext = { start: true };
  return state;
}

function finishGame(state) {
  state.phase = PHASE.GAME_END;
  const ranked = state.players
    .slice()
    .sort((a, b) => b.score - a.score)
    .map((p, i) => ({ seat: p.seat, score: p.score, place: i + 1 }));
  state.ranking = ranked;
  emit(state, 'game.end', null, { ranking: ranked });
  return state;
}

// ---------------------------------------------------------------- 视图

export function publicView(state, seat) {
  const you = state.players[seat];
  return {
    phase: state.phase,
    tick: state.decisionTick,
    round: { ...state.round },
    turn: state.turn,
    remaining: wallRemaining(state),
    doraIndicators: state.doraIndicators.slice(),
    players: state.players.map((p) => ({
      seat: p.seat,
      score: p.score,
      handCount: p.hand.length,
      melds: p.melds,
      river: p.river,
      riichi: p.riichi,
      ippatsu: p.ippatsu,
      isDealer: p.seat === state.round.dealerSeat,
    })),
    you: {
      seat,
      hand: sortTiles(you.hand),
      drawn: you.drawn,
      melds: you.melds,
      riichi: you.riichi,
      actions: legalActions(state, seat),
    },
    result: state.result,
    ranking: state.ranking,
  };
}

export { wallRemaining, isFuriten };
