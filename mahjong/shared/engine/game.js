'use strict';

/**
 * 日麻对局状态机（服务端权威）
 *
 * 约定：
 *   - 所有对外数据必须经过 publicView(state, seat)，禁止直接下发 state
 *   - applyAction 内部先校验 legalActions，再执行，返回 { state, events, error }
 *   - events 为 [{ type, to, data }]，to=null 表示广播，applyAction 取出后清空
 *   - state.decisionTick 在每个新决策点 +1，客户端靠它去重
 */

const T = require('./tiles');
const S = require('./shanten');
const Y = require('./yaku');
const SCORE = require('./score');
const { makeConfig } = require('../config');

const PHASE = {
  DISCARD: 'discard',
  CALL: 'call',
  ROUND_END: 'roundEnd',
  GAME_END: 'gameEnd',
};

const SEAT_NAMES = ['東', '南', '西', '北'];

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------

function emit(state, to, data) {
  state.events.push({ type: data.type, to, data });
}

function takeEvents(state) {
  const ev = state.events.slice();
  state.events.length = 0;
  return ev;
}

// ---------------------------------------------------------------------------
// 建局
// ---------------------------------------------------------------------------

function makePlayer(seat, config) {
  return {
    seat,
    hand: [],
    melds: [],
    river: [],
    score: config.startScore,
    riichi: false,
    doubleRiichi: false,
    riichiTurn: -1,
    riichiWaits: [],
    ippatsu: false,
    furiten: false,
    tempFuriten: false,
    drawn: null,
    rinshan: false,
    forbidden: -1,
  };
}

function createGame(opts = {}) {
  const config = makeConfig(opts.config || {});
  const state = {
    config,
    seed: opts.seed != null ? String(opts.seed) : 'default',
    players: [0, 1, 2, 3].map((s) => makePlayer(s, config)),
    roundWind: opts.roundWind || 0,
    roundNumber: 1,
    honba: 0,
    riichiSticks: 0,
    dealer: 0,
    turn: 0,
    phase: 'init',
    junme: 1,
    discardCount: 0,
    wall: [],
    deadWall: [],
    wallPos: 0,
    deadUsed: 0,
    doraCount: 1,
    doraIndicators: [],
    uraIndicators: [],
    lastDiscard: null,
    call: null,
    events: [],
    decisionTick: 0,
    result: null,
    gameOver: false,
    anyCall: false,
    kanBySeat: [0, 0, 0, 0],
    windDiscards: [],
  };
  startRound(state);
  takeEvents(state); // 丢弃开局事件，交由房间在广播 publicView 后统一处理
  return state;
}

function startRound(state) {
  const cfg = state.config;
  const seed = `${state.seed}:${state.roundWind}:${state.roundNumber}:${state.honba}:${state.dealer}`;
  const { wall, deadWall } = T.buildWall(seed, { akaDora: cfg.akaDora });

  state.wall = wall;
  state.deadWall = deadWall;
  state.wallPos = 0;
  state.deadUsed = 0;
  state.doraCount = 1;
  state.doraIndicators = [deadWall[4]];
  state.uraIndicators = [deadWall[5]];
  state.roundIndex = (state.roundIndex || 0) + 1;
  state.phase = PHASE.DISCARD;
  state.lastDiscard = null;
  state.call = null;
  state.result = null;
  state.discardCount = 0;
  state.junme = 1;
  state.anyCall = false;
  state.windDiscards = [];
  state.kanBySeat = [0, 0, 0, 0];
  state.turn = state.dealer;

  for (const p of state.players) {
    p.hand = [];
    p.melds = [];
    p.river = [];
    p.riichi = false;
    p.doubleRiichi = false;
    p.riichiTurn = -1;
    p.riichiWaits = [];
    p.ippatsu = false;
    p.furiten = false;
    p.tempFuriten = false;
    p.drawn = null;
    p.rinshan = false;
    p.forbidden = -1;
  }

  // 发牌
  for (let round = 0; round < 13; round++) {
    for (let s = 0; s < 4; s++) {
      state.players[(state.dealer + s) % 4].hand.push(state.wall[state.wallPos++]);
    }
  }
  for (const p of state.players) p.hand = T.sortTiles(p.hand);

  emit(state, null, {
    type: 'roundStart',
    roundWind: state.roundWind,
    roundNumber: state.roundNumber,
    honba: state.honba,
    dealer: state.dealer,
    scores: state.players.map((p) => p.score),
  });

  drawForCurrent(state);
}

function drawLive(state) {
  if (state.wallPos >= state.wall.length) return null;
  return state.wall[state.wallPos++];
}

function drawForCurrent(state) {
  const p = state.players[state.turn];
  const tile = drawLive(state);
  if (tile === null) {
    doRyuukyoku(state, 'exhausted');
    return;
  }
  p.hand.push(tile);
  p.drawn = tile;
  p.rinshan = false;
  p.furiten = false; // 同巡振听在自摸牌后解除
  p.tempFuriten = false;
  state.phase = PHASE.DISCARD;
  state.decisionTick++;
  emit(state, null, {
    type: 'draw',
    seat: p.seat,
    tile,
    wallRemaining: state.wall.length - state.wallPos,
  });
}

function drawRinshan(state) {
  const p = state.players[state.turn];
  if (state.deadUsed >= 4) {
    // 岭上牌用尽（理论上不可能，4 杠最多 4 张）
    p.drawn = null;
    state.phase = PHASE.DISCARD;
    return;
  }
  const tile = state.deadWall[state.deadUsed++];
  p.hand.push(tile);
  p.drawn = tile;
  p.rinshan = true;
  state.phase = PHASE.DISCARD;
  state.decisionTick++;
  emit(state, null, { type: 'draw', seat: p.seat, tile, wallRemaining: state.wall.length - state.wallPos, rinshan: true });
}

function revealDora(state) {
  state.doraCount = Math.min(5, state.doraCount + 1);
  for (let i = 0; i < state.doraCount; i++) {
    state.doraIndicators[i] = state.deadWall[4 + i * 2];
    state.uraIndicators[i] = state.deadWall[5 + i * 2];
  }
  emit(state, null, { type: 'dora', indicators: state.doraIndicators.slice() });
}

// ---------------------------------------------------------------------------
// 查询
// ---------------------------------------------------------------------------

function meldCountOf(p) {
  return p.melds.length;
}

function isMenzen(p) {
  return p.melds.every((m) => m.type === 'ankan');
}

function isFuriten(state, seat) {
  const p = state.players[seat];
  if (p.tempFuriten) return true;
  const waits = S.waitIndices(T.counts34(p.hand), p.melds.length);
  if (waits.length === 0) return false;
  return p.river.some((r) => waits.includes(T.kindOf(r.tile)));
}

function canRon(state, seat, tile, opts = {}) {
  const p = state.players[seat];
  const counts = T.counts34(p.hand);
  counts[T.kindOf(tile)]++;
  if (!S.isAgariCounts(counts, p.melds.length)) return false;
  if (!opts.ignoreFuriten && isFuriten(state, seat)) return false;
  return true;
}

function canKyuushu(state, seat) {
  const cfg = state.config;
  if (!cfg.kyuushu) return false;
  const p = state.players[seat];
  if (state.turn !== seat || p.drawn === null) return false;
  if (state.anyCall || state.discardCount >= 4) return false;
  if (p.river.length > 0) return false;
  const kinds = new Set();
  for (const t of p.hand) if (T.isYaochu(T.kindOf(t))) kinds.add(T.kindOf(t));
  return kinds.size >= 9;
}

function tenpaiAfterDiscard(hand, tile, meldCount) {
  const rest = hand.slice();
  const i = rest.indexOf(tile);
  if (i < 0) return false;
  rest.splice(i, 1);
  return S.waitIndices(T.counts34(rest), meldCount).length > 0;
}

function canRiichi(state, seat, tile) {
  const cfg = state.config;
  const p = state.players[seat];
  if (p.riichi) return false;
  if (!isMenzen(p)) return false;
  if (p.score < cfg.minRiichiScore) return false;
  if (p.drawn === null) return false;
  if (state.wall.length - state.wallPos < 4) return false;
  if (state.phase !== PHASE.DISCARD || state.turn !== seat) return false;
  return tenpaiAfterDiscard(p.hand, tile, p.melds.length);
}

function removeOneKind(tiles, kind) {
  const i = tiles.findIndex((t) => T.kindOf(t) === kind);
  if (i < 0) return null;
  return tiles.slice(0, i).concat(tiles.slice(i + 1));
}

function sameKindSet(a, b) {
  if (a.length !== b.length) return false;
  const sa = a.slice().sort((x, y) => x - y);
  const sb = b.slice().sort((x, y) => x - y);
  return sa.every((v, i) => v === sb[i]);
}

/** 立直后暗杠：只在听牌形不变时允许 */
function riichiAnkanAllowed(state, seat, kind) {
  const p = state.players[seat];
  if (!p.riichi) return true;
  const waits = p.riichiWaits || [];
  if (waits.length === 0) return false;
  let hand = p.hand.filter((t) => T.kindOf(t) !== kind);
  if (p.hand.length - hand.length < 4) return false;
  const mc = p.melds.length + 1;
  const candidates = new Set(hand.map((t) => T.kindOf(t)));
  for (const k of candidates) {
    const rest = removeOneKind(hand, k);
    if (!rest) continue;
    const w = S.waitIndices(T.counts34(rest), mc);
    if (w.length > 0 && sameKindSet(w, waits)) return true;
  }
  return false;
}

function kanOptions(state, seat) {
  const p = state.players[seat];
  const out = [];
  if (state.phase !== PHASE.DISCARD || state.turn !== seat) return out;
  const counts = T.counts34(p.hand);
  for (let k = 0; k < 34; k++) {
    if (counts[k] === 4) {
      if (!p.riichi || riichiAnkanAllowed(state, seat, k)) {
        out.push({ type: 'kan', kanType: 'ankan', kind: k });
      }
    }
    if (counts[k] >= 1 && !p.riichi && p.melds.some((m) => m.type === 'pon' && m.kind === k)) {
      out.push({ type: 'kan', kanType: 'kakan', kind: k });
    }
  }
  return out;
}

function chiOptions(p, kind) {
  const out = [];
  if (kind >= 27) return out;
  const suit = Math.floor(kind / 9);
  const n = kind % 9;
  const c = T.counts34(p.hand);
  const combos = [];
  if (n >= 2) combos.push([kind - 2, kind - 1]);
  if (n >= 1 && n <= 7) combos.push([kind - 1, kind + 1]);
  if (n <= 6) combos.push([kind + 1, kind + 2]);
  for (const [a, b] of combos) {
    if (Math.floor(a / 9) !== suit || Math.floor(b / 9) !== suit) continue;
    if (c[a] > 0 && c[b] > 0) out.push({ type: 'chi', tiles: [a, b] });
  }
  return out;
}

function computeCallOptions(state, fromSeat, tile) {
  const kind = T.kindOf(tile);
  const options = {};
  for (let s = 0; s < 4; s++) {
    if (s === fromSeat) continue;
    const p = state.players[s];
    const acts = [];
    if (canRon(state, s, tile)) acts.push({ type: 'ron' });
    if (!p.riichi) {
      if (T.countKind(p.hand, kind) >= 2) acts.push({ type: 'pon' });
      if (T.countKind(p.hand, kind) >= 3) acts.push({ type: 'kan' });
      if (s === (fromSeat + 1) % 4) acts.push(...chiOptions(p, kind));
    }
    if (acts.length) options[s] = acts;
  }
  return options;
}

// ---------------------------------------------------------------------------
// 合法动作
// ---------------------------------------------------------------------------

function legalActions(state, seat) {
  if (state.phase === PHASE.CALL) {
    const call = state.call;
    if (!call) return [];
    const opts = call.options[seat];
    if (!opts) return [];
    if (call.claims[seat] !== undefined) return [];
    return opts.concat([{ type: 'pass' }]);
  }
  if (state.phase !== PHASE.DISCARD || state.turn !== seat) return [];
  const p = state.players[seat];
  const acts = [];
  if (p.drawn !== null) {
    if (S.isAgariCounts(T.counts34(p.hand), p.melds.length)) acts.push({ type: 'tsumo' });
  }
  if (canKyuushu(state, seat)) acts.push({ type: 'kyuushu' });
  acts.push(...kanOptions(state, seat));

  const seen = new Set();
  for (const t of p.hand) {
    if (seen.has(t)) continue;
    seen.add(t);
    const k = T.kindOf(t);
    if (p.forbidden >= 0 && k === p.forbidden) continue; // 食替禁止
    acts.push({ type: 'discard', tile: t });
    if (canRiichi(state, seat, t)) acts.push({ type: 'discard', tile: t, riichi: true });
  }
  return acts;
}

function actionMatches(a, b) {
  if (!b || a.type !== b.type) return false;
  if (a.type === 'discard') {
    return a.tile === b.tile && !!a.riichi === !!b.riichi;
  }
  if (a.type === 'chi') {
    if (!Array.isArray(b.tiles) || b.tiles.length !== 2) return false;
    const x = a.tiles.slice().sort((p, q) => p - q);
    const y = b.tiles.slice().sort((p, q) => p - q);
    return x[0] === y[0] && x[1] === y[1];
  }
  if (a.type === 'kan') return a.kind === b.kind && a.kanType === b.kanType;
  return true;
}

// ---------------------------------------------------------------------------
// 执行动作
// ---------------------------------------------------------------------------

function applyAction(state, seat, action) {
  const legal = legalActions(state, seat);
  const found = legal.find((a) => actionMatches(a, action));
  if (!found) return { state, events: [], error: '非法操作' };

  try {
    if (state.phase === PHASE.CALL) {
      applyClaim(state, seat, found);
    } else if (found.type === 'discard') {
      // 保留客户端声明的摸切/手切意图（手牌里有同款牌时牌值无法区分）
      applyDiscard(state, seat, { type: 'discard', tile: found.tile, riichi: found.riichi, tsumogiri: action.tsumogiri });
    } else if (found.type === 'tsumo') {
      doTsumo(state, seat);
    } else if (found.type === 'kyuushu') {
      doRyuukyoku(state, 'kyuushu');
    } else if (found.type === 'kan') {
      if (found.kanType === 'ankan') applyAnkan(state, seat, found.kind);
      else applyKakan(state, seat, found.kind);
    }
  } catch (err) {
    return { state, events: takeEvents(state), error: err.message || '执行失败' };
  }
  return { state, events: takeEvents(state) };
}

function clearIppatsu(state) {
  for (const p of state.players) p.ippatsu = false;
}

function applyDiscard(state, seat, action) {
  const p = state.players[seat];
  const tile = action.tile;
  const kind = T.kindOf(tile);
  const idx = p.hand.indexOf(tile);
  if (idx < 0) throw new Error('手牌中没有该牌');
  const wasRiichi = p.riichi;
  p.hand.splice(idx, 1);
  // 摸切判定：牌值相同即可视为摸切；手牌里有同款牌时由客户端显式声明（tsumogiri:false = 手切）
  const isDrawn = p.drawn !== null && p.drawn === tile;
  let tsumogiri;
  if (action.tsumogiri === true) tsumogiri = isDrawn;
  else if (action.tsumogiri === false) tsumogiri = false;
  else tsumogiri = isDrawn;
  p.drawn = null;
  p.rinshan = false;

  if (wasRiichi) p.ippatsu = false; // 自己再次打牌后一发失效

  if (action.riichi) {
    p.riichi = true;
    p.riichiTurn = state.discardCount;
    p.doubleRiichi = p.river.length === 0 && !state.anyCall;
    p.ippatsu = true;
    p.score -= 1000;
    state.riichiSticks++;
    p.riichiWaits = S.waitIndices(T.counts34(p.hand), p.melds.length);
    emit(state, null, { type: 'riichi', seat, double: p.doubleRiichi });
  }

  p.river.push({ tile, tsumogiri, riichi: !!action.riichi, called: false });
  p.forbidden = -1;
  state.lastDiscard = { seat, tile, tsumogiri, riichi: !!action.riichi };
  state.discardCount++;
  state.junme = Math.floor((state.discardCount - 1) / 4) + 1;

  emit(state, null, {
    type: 'discard',
    seat,
    tile,
    tsumogiri,
    riichi: !!action.riichi,
    junme: state.junme,
  });

  // 四风连打
  if (state.config.suufonRenda && !state.anyCall && state.discardCount <= 4 && T.isWind(kind)) {
    state.windDiscards.push(kind);
    if (state.discardCount === 4 && state.windDiscards.length === 4 && state.windDiscards.every((k) => k === state.windDiscards[0])) {
      doRyuukyoku(state, 'suufon');
      return;
    }
  } else if (state.discardCount <= 4) {
    state.windDiscards.push(-1);
  }

  openCallWindow(state, seat, tile);
}

function openCallWindow(state, fromSeat, tile) {
  const options = computeCallOptions(state, fromSeat, tile);
  const pending = Object.keys(options).map(Number);
  if (pending.length === 0) {
    advanceToNext(state);
    return;
  }
  state.phase = PHASE.CALL;
  state.call = {
    tile,
    from: fromSeat,
    options,
    claims: {},
    pending,
    chankan: false,
    pendingKakan: null,
  };
  state.decisionTick++;
  for (const s of pending) {
    emit(state, s, { type: 'callWindow', tile, from: fromSeat, options: options[s] });
  }
  emit(state, null, { type: 'waiting', seats: pending, tile, from: fromSeat });
}

function applyClaim(state, seat, action) {
  const call = state.call;
  if (!call) throw new Error('当前没有鸣牌窗口');
  if (!call.pending.includes(seat)) throw new Error('该玩家没有鸣牌权');
  if (action.type === 'pass') {
    // 见逃则同巡振听
    const hadRon = (call.options[seat] || []).some((o) => o.type === 'ron');
    if (hadRon) state.players[seat].tempFuriten = true;
    call.claims[seat] = null;
  } else {
    call.claims[seat] = action;
  }
  emit(state, null, { type: 'claim', seat, action: action.type === 'pass' ? null : action.type });

  const decided = call.pending.every((s) => call.claims[s] !== undefined);
  if (decided) resolveCallWindow(state);
}

function resolveCallWindow(state) {
  const call = state.call;
  if (!call) return;
  const claims = [];
  for (const s of call.pending) {
    const a = call.claims[s];
    if (a) claims.push({ seat: s, action: a });
  }

  const rons = claims
    .filter((c) => c.action.type === 'ron')
    .sort((a, b) => ((a.seat - call.from + 4) % 4) - ((b.seat - call.from + 4) % 4));

  if (rons.length > 0) {
    if (rons.length === 3 && state.config.sanChahou) {
      state.call = null;
      doRyuukyoku(state, 'sanChahou');
      return;
    }
    const list = state.config.doubleRon === 'all' ? rons.slice(0, 2) : rons.slice(0, 1);
    state.call = null;
    const wins = [];
    list.forEach((c, i) => {
      const r = settleWin(state, c.seat, call.tile, {
        tsumo: false,
        from: call.from,
        chankan: call.chankan,
        takeSticks: i === 0,
      });
      if (r) wins.push(r);
    });
    finishRound(state, {
      type: 'win',
      winners: wins,
      loser: call.from,
      doubleRon: wins.length > 1,
      dealerRepeat: wins.some((w) => w.seat === state.dealer),
    });
    return;
  }

  // 抢杠窗口：无人荣和则完成加杠
  if (call.chankan) {
    const pk = call.pendingKakan;
    state.call = null;
    finishKakan(state, pk.seat, pk.kind, pk.tile);
    return;
  }
  const pick = (type) =>
    claims
      .filter((c) => c.action.type === type)
      .sort((a, b) => ((a.seat - call.from + 4) % 4) - ((b.seat - call.from + 4) % 4))[0];

  const kan = pick('kan');
  if (kan) {
    const from = call.from;
    state.call = null;
    applyMinkan(state, kan.seat, call.tile, from);
    return;
  }
  const pon = pick('pon');
  if (pon) {
    state.call = null;
    applyPon(state, pon.seat, call.tile, call.from);
    return;
  }
  const chi = pick('chi');
  if (chi) {
    state.call = null;
    applyChi(state, chi.seat, call.tile, call.from, chi.action.tiles);
    return;
  }

  state.call = null;
  advanceToNext(state);
}

function markRiverCalled(state, seat, tile) {
  const p = state.players[seat];
  for (let i = p.river.length - 1; i >= 0; i--) {
    if (p.river[i].tile === tile && !p.river[i].called) {
      p.river[i].called = true;
      return;
    }
  }
}

function afterCall(state, seat) {
  state.anyCall = true;
  clearIppatsu(state);
  state.turn = seat;
  state.phase = PHASE.DISCARD;
  state.lastDiscard = null;
  state.decisionTick++;
  const p = state.players[seat];
  p.drawn = null;
  p.rinshan = false;
  emit(state, null, { type: 'turn', seat });
}

function applyPon(state, seat, tile, from) {
  const p = state.players[seat];
  const kind = T.kindOf(tile);
  const a = T.removeKind(p.hand, kind);
  const b = T.removeKind(p.hand, kind);
  if (a < 0 || b < 0) throw new Error('手牌不足，无法碰');
  markRiverCalled(state, from, tile);
  p.melds.push({ type: 'pon', kind, tiles: [a, b, tile], from });
  p.forbidden = kind; // 食替禁止
  emit(state, null, { type: 'call', call: 'pon', seat, tile, from });
  afterCall(state, seat);
}

function applyChi(state, seat, tile, from, tiles) {
  const p = state.players[seat];
  const kind = T.kindOf(tile);
  const a = T.removeKind(p.hand, tiles[0]);
  const b = T.removeKind(p.hand, tiles[1]);
  if (a < 0 || b < 0) throw new Error('手牌不足，无法吃');
  markRiverCalled(state, from, tile);
  const runKinds = [tiles[0], tiles[1], kind].sort((x, y) => x - y);
  p.melds.push({ type: 'chi', kind: runKinds[0], tiles: [a, b, tile], from });
  p.forbidden = kind;
  emit(state, null, { type: 'call', call: 'chi', seat, tile, from, tiles: [a, b] });
  afterCall(state, seat);
}

function applyMinkan(state, seat, tile, from) {
  const p = state.players[seat];
  const kind = T.kindOf(tile);
  const a = T.removeKind(p.hand, kind);
  const b = T.removeKind(p.hand, kind);
  const c = T.removeKind(p.hand, kind);
  if (a < 0 || b < 0 || c < 0) throw new Error('手牌不足，无法杠');
  markRiverCalled(state, from, tile);
  p.melds.push({ type: 'minkan', kind, tiles: [a, b, c, tile], from });
  emit(state, null, { type: 'call', call: 'minkan', seat, tile, from });
  afterCall(state, seat);
  kanProcedure(state, seat);
}

function applyAnkan(state, seat, kind) {
  const p = state.players[seat];
  const tiles = [];
  for (let i = 0; i < 4; i++) {
    const t = T.removeKind(p.hand, kind);
    if (t < 0) throw new Error('手牌不足，无法暗杠');
    tiles.push(t);
  }
  p.melds.push({ type: 'ankan', kind, tiles, from: seat });
  emit(state, null, { type: 'call', call: 'ankan', seat, kind });
  clearIppatsu(state);
  state.decisionTick++;
  kanProcedure(state, seat);
}

function applyKakan(state, seat, kind) {
  const p = state.players[seat];
  const tile = T.removeKind(p.hand, kind);
  if (tile < 0) throw new Error('手牌不足，无法加杠');
  const meld = p.melds.find((m) => m.type === 'pon' && m.kind === kind);
  if (!meld) throw new Error('没有可加杠的碰');

  emit(state, null, { type: 'call', call: 'kakan', seat, kind });

  // 抢杠窗口
  const options = {};
  for (let s = 0; s < 4; s++) {
    if (s === seat) continue;
    if (canRon(state, s, tile)) options[s] = [{ type: 'ron' }];
  }
  const pending = Object.keys(options).map(Number);
  if (pending.length > 0) {
    state.phase = PHASE.CALL;
    state.call = {
      tile,
      from: seat,
      options,
      claims: {},
      pending,
      chankan: true,
      pendingKakan: { seat, kind, tile },
    };
    state.decisionTick++;
    for (const s of pending) emit(state, s, { type: 'callWindow', tile, from: seat, options: options[s], chankan: true });
    return;
  }
  finishKakan(state, seat, kind, tile);
}

function finishKakan(state, seat, kind, tile) {
  const p = state.players[seat];
  const meld = p.melds.find((m) => m.type === 'pon' && m.kind === kind);
  if (meld) {
    meld.type = 'kakan';
    meld.tiles.push(tile);
  }
  clearIppatsu(state);
  afterCall(state, seat);
  kanProcedure(state, seat);
}

/** 杠后的公共流程：翻宝牌、检查四槓散了、岭上摸牌 */
function kanProcedure(state, seat) {
  state.kanBySeat[seat]++;
  revealDora(state);
  const totalKans = state.kanBySeat.reduce((a, b) => a + b, 0);
  const distinct = state.kanBySeat.filter((n) => n > 0).length;
  if (state.config.suukaikan && totalKans >= 4 && distinct >= 2) {
    doRyuukyoku(state, 'suukaikan');
    return;
  }
  drawRinshan(state);
}

function advanceToNext(state) {
  state.turn = (state.turn + 1) % 4;
  drawForCurrent(state);
}

// ---------------------------------------------------------------------------
// 和了
// ---------------------------------------------------------------------------

function buildWinCtx(state, seat, opts) {
  const p = state.players[seat];
  const seatWind = ((seat - state.dealer) % 4 + 4) % 4;
  return {
    tsumo: !!opts.tsumo,
    riichi: p.riichi,
    doubleRiichi: p.doubleRiichi,
    ippatsu: p.ippatsu,
    rinshan: !!opts.rinshan,
    chankan: !!opts.chankan,
    haitei: !!opts.haitei,
    houtei: !!opts.houtei,
    tenhou: !!opts.tenhou,
    chiihou: !!opts.chiihou,
    seatWind,
    roundWind: state.roundWind,
    doraIndicators: state.doraIndicators,
    uraIndicators: state.uraIndicators,
    akaDora: state.config.akaDora,
  };
}

/** 包（责任払い）：找出该和了牌的责任者 */
function findPaoPayer(state, seat, result, opts, tile) {
  if (!state.config.pao) return -1;
  const p = state.players[seat];
  const names = result.yaku.map((y) => y.name);
  const predicates = [];
  if (names.includes('大三元')) predicates.push((k) => T.isDragon(k));
  if (names.includes('大四喜')) predicates.push((k) => T.isWind(k));
  if (names.includes('字一色') || names.includes('四杠子')) predicates.push(() => true);
  for (const pred of predicates) {
    if (opts.from !== undefined && opts.from !== seat && pred(T.kindOf(tile))) {
      if (T.countKind(p.hand, T.kindOf(tile)) >= 2) return opts.from;
    }
    const melds = p.melds.filter((m) => m.type !== 'ankan' && m.from !== undefined && m.from !== seat && pred(m.kind));
    if (melds.length) return melds[melds.length - 1].from;
  }
  return -1;
}

function settleWin(state, seat, tile, opts = {}) {
  const p = state.players[seat];
  const hand = opts.tsumo ? p.hand.slice() : p.hand.concat([tile]);
  const isLastDraw = state.wallPos >= state.wall.length;
  const ctx = buildWinCtx(state, seat, {
    ...opts,
    haitei: opts.tsumo && isLastDraw,
    houtei: !opts.tsumo && isLastDraw,
    tenhou: opts.tsumo && state.discardCount === 0 && p.river.length === 0 && seat === state.dealer,
    chiihou: opts.tsumo && !state.anyCall && p.river.length === 0 && state.discardCount < 4 && seat !== state.dealer,
  });
  const result = Y.evaluateWin({ hand, melds: p.melds, winTile: tile, ctx });
  if (!result) return null;

  const dealer = seat === state.dealer;
  const paoPayer = findPaoPayer(state, seat, result, opts, tile);
  const pay = SCORE.computePayments({
    winner: seat,
    tsumo: !!opts.tsumo,
    dealer,
    dealerSeat: state.dealer,
    han: result.han,
    fu: result.fu,
    yakumanCount: result.yakumanCount,
    honba: state.honba,
    paoPayer,
    from: opts.from,
    kiriageMangan: state.config.kiriageMangan,
  });

  for (let s = 0; s < 4; s++) state.players[s].score += pay.deltas[s];
  let sticks = 0;
  if (opts.takeSticks && state.riichiSticks > 0) {
    sticks = state.riichiSticks * 1000;
    p.score += sticks;
    state.riichiSticks = 0;
  }

  const win = {
    seat,
    tile,
    tsumo: !!opts.tsumo,
    from: opts.from,
    yaku: result.yaku,
    han: result.han,
    fu: result.fu,
    yakumanCount: result.yakumanCount,
    limit: pay.limit,
    deltas: pay.deltas,
    total: pay.total,
    sticks,
    paoPayer,
    hand: T.sortTiles(hand),
    melds: p.melds.slice(),
    doraIndicators: state.doraIndicators.slice(),
  };
  emit(state, null, { type: 'win', ...win });
  return win;
}

function doTsumo(state, seat) {
  const p = state.players[seat];
  const tile = p.drawn;
  const win = settleWin(state, seat, tile, {
    tsumo: true,
    rinshan: p.rinshan,
    takeSticks: true,
  });
  if (!win) return;
  finishRound(state, {
    type: 'win',
    winners: [win],
    doubleRon: false,
    dealerRepeat: seat === state.dealer,
  });
}

// ---------------------------------------------------------------------------
// 流局
// ---------------------------------------------------------------------------

function doRyuukyoku(state, type) {
  const tenpai = [];
  let deltas = [0, 0, 0, 0];
  if (type === 'exhausted') {
    for (const p of state.players) {
      if (S.waitIndices(T.counts34(p.hand), p.melds.length).length > 0) tenpai.push(p.seat);
    }
    const n = tenpai.length;
    if (n > 0 && n < 4) {
      const each = 3000 / n;
      const pay = 3000 / (4 - n);
      for (const p of state.players) {
        if (tenpai.includes(p.seat)) {
          p.score += each;
          deltas[p.seat] += each;
        } else {
          p.score -= pay;
          deltas[p.seat] -= pay;
        }
      }
    }
  }
  const dealerRepeat = type === 'exhausted' ? tenpai.includes(state.dealer) : true;
  finishRound(state, {
    type: 'draw',
    drawType: type,
    tenpai,
    deltas,
    doubleRon: false,
    dealerRepeat,
  });
}

// ---------------------------------------------------------------------------
// 局终 / 推进
// ---------------------------------------------------------------------------

function finishRound(state, info) {
  state.phase = PHASE.ROUND_END;
  state.call = null;
  state.result = { ...info, scores: state.players.map((p) => p.score) };
  emit(state, null, {
    type: 'roundEnd',
    result: state.result,
    scores: state.result.scores,
  });
  if (state.config.tobi && state.players.some((p) => p.score < 0)) {
    state.gameOver = true;
  }
}

function endGame(state) {
  state.phase = PHASE.GAME_END;
  state.gameOver = true;
  // 终局时桌上剩余的供托归当前最高分者，保证点数守恒
  if (state.riichiSticks > 0) {
    let best = 0;
    for (let s = 1; s < 4; s++) if (state.players[s].score > state.players[best].score) best = s;
    state.players[best].score += state.riichiSticks * 1000;
    state.riichiSticks = 0;
  }
  emit(state, null, { type: 'gameEnd', scores: state.players.map((p) => p.score) });
}

function nextRound(state) {
  if (state.phase !== PHASE.ROUND_END) return state;
  if (state.gameOver) {
    endGame(state);
    return state;
  }
  if (state.result && state.result.dealerRepeat) {
    state.honba++;
  } else {
    state.honba = 0;
    state.dealer = (state.dealer + 1) % 4;
    if (state.dealer === 0) {
      state.roundNumber++;
      if (state.roundNumber > 4) {
        state.roundWind++;
        state.roundNumber = 1;
      }
    }
  }
  if (state.roundWind >= state.config.rounds) {
    endGame(state);
    return state;
  }
  startRound(state);
  return state;
}

// ---------------------------------------------------------------------------
// 对外视图
// ---------------------------------------------------------------------------

function publicView(state, seat) {
  const p = state.players[seat];
  const rounds = state.config.rounds;
  return {
    phase: state.phase,
    gameOver: state.gameOver,
    seed: state.seed,
    round: {
      wind: state.roundWind,
      windName: SEAT_NAMES[state.roundWind] || '東',
      number: state.roundNumber,
      label: `${SEAT_NAMES[state.roundWind]}${state.roundNumber}局`,
      honba: state.honba,
      riichiSticks: state.riichiSticks,
      dealer: state.dealer,
      junme: state.junme,
      wallRemaining: state.wall.length - state.wallPos,
      totalRounds: rounds,
    },
    turn: state.turn,
    decisionTick: state.decisionTick,
    doraIndicators: state.doraIndicators.slice(),
    you: {
      seat,
      hand: T.sortTiles(p.hand),
      drawn: p.drawn,
      melds: p.melds,
      river: p.river,
      score: p.score,
      riichi: p.riichi,
      doubleRiichi: p.doubleRiichi,
      ippatsu: p.ippatsu,
      furiten: isFuriten(state, seat),
      menzen: isMenzen(p),
      legal: legalActions(state, seat),
    },
    players: state.players.map((x) => ({
      seat: x.seat,
      handCount: x.hand.length,
      melds: x.seat === seat
        ? x.melds
        : x.melds.map((m) => (m.type === 'ankan' ? { ...m, tiles: m.tiles.map(() => null) } : m)),
      river: x.river,
      score: x.score,
      riichi: x.riichi,
      ippatsu: x.ippatsu,
      dealer: x.seat === state.dealer,
      wind: SEAT_NAMES[((x.seat - state.dealer) % 4 + 4) % 4],
    })),
    lastDiscard: state.lastDiscard,
    call: state.call
      ? {
          tile: state.call.tile,
          from: state.call.from,
          chankan: state.call.chankan,
          options: state.call.options[seat] || null,
          decided: state.call.claims[seat] !== undefined,
        }
      : null,
    result: state.result,
  };
}

module.exports = {
  PHASE,
  createGame,
  startRound,
  legalActions,
  applyAction,
  resolveCallWindow,
  publicView,
  isFuriten,
  canRon,
  canRiichi,
  canKyuushu,
  nextRound,
  isMenzen,
  meldCountOf,
  SEAT_NAMES,
};
