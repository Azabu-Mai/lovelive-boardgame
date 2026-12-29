'use strict';

const T = require('./tiles');
const S = require('./shanten');
const Y = require('./yaku');
const SC = require('./score');

const PHASE = {
  DISCARD: 'discard',
  CALL: 'call',
  END: 'end',
  GAME_END: 'game_end',
};

const DEFAULT_CONFIG = {
  aka: true,
  kiriageMangan: false,
  doubleRon: 'all', // all | head
  startScore: 25000,
  length: 'hanchan', // hanchan | tonpu
  timeoutMs: 20000,
};

const YAOCHU = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

function emit(st, type, data) {
  st.events.push({ type: type, data: data });
}

function seatOfWind(st, seat) {
  return ((seat - st.dealer + 4) % 4) + 1;
}

function roundWindNum(st) {
  return st.roundWind === 'E' ? 1 : 2;
}

function isMenzen(p) {
  return p.melds.every((m) => m.type === 'ankan');
}

function handCounts(p) {
  return T.counts34(p.hand);
}

function totalHandTiles(p) {
  return p.hand.concat(p.drawn !== null ? [p.drawn] : []);
}

/* ------------------------------------------------------------------ */
/* 初始化                                                              */
/* ------------------------------------------------------------------ */

function createGame(opts) {
  const o = opts || {};
  const st = {
    seed: o.seed || 'mahjong',
    config: Object.assign({}, DEFAULT_CONFIG, o.config || {}),
    roundWind: 'E',
    roundNum: 1,
    honba: 0,
    kyoutaku: 0,
    dealer: 0,
    turn: 0,
    phase: PHASE.END,
    players: [0, 1, 2, 3].map((seat) => ({
      seat: seat,
      name: '玩家' + (seat + 1),
      char: null,
      hand: [],
      melds: [],
      discards: [],
      score: 0,
      riichi: false,
      doubleRiichi: false,
      ippatsu: false,
      drawn: null,
      forbidden: [],
      riichiWaits: null,
      riichiTurnCount: null,
      tempFuriten: false,
      tenpai: false,
    })),
    wall: [],
    deadWall: [],
    wallPos: 0,
    rinshanUsed: 0,
    kanCount: 0,
    kanOwners: [],
    doraInd: [],
    uraInd: [],
    lastDiscard: null,
    callWindow: null,
    events: [],
    decisionTick: 0,
    turnCount: 0,
    anyCall: false,
    firstTurn: true,
    haitei: false,
    result: null,
    roundIndex: 0,
  };
  for (const p of st.players) p.score = st.config.startScore;
  startRound(st);
  return st;
}

function startRound(st) {
  const key = [st.seed, st.roundWind, st.roundNum, st.honba, st.roundIndex].join(':');
  const full = T.buildWall(key, st.config);
  st.wall = full.slice(0, 122);
  st.deadWall = full.slice(122);
  st.wallPos = 0;
  st.rinshanUsed = 0;
  st.kanCount = 0;
  st.kanOwners = [];
  st.doraInd = [st.deadWall[0]];
  st.uraInd = [st.deadWall[9]];
  st.turn = st.dealer;
  st.phase = PHASE.DISCARD;
  st.lastDiscard = null;
  st.callWindow = null;
  st.result = null;
  st.events = [];
  st.turnCount = 0;
  st.anyCall = false;
  st.firstTurn = true;
  st.haitei = false;
  st.decisionTick++;
  for (const p of st.players) {
    p.hand = [];
    p.melds = [];
    p.discards = [];
    p.riichi = false;
    p.doubleRiichi = false;
    p.ippatsu = false;
    p.drawn = null;
    p.forbidden = [];
    p.riichiWaits = null;
    p.riichiTurnCount = null;
    p.tempFuriten = false;
    p.tenpai = false;
  }
  for (let i = 0; i < 13; i++) {
    for (let s = 0; s < 4; s++) st.players[s].hand.push(st.wall[st.wallPos++]);
  }
  for (const p of st.players) p.hand = T.sortTiles(p.hand);
  drawFor(st, st.dealer);
}

/* ------------------------------------------------------------------ */
/* 摸牌                                                                */
/* ------------------------------------------------------------------ */

function drawFor(st, seat, rinshan) {
  const p = st.players[seat];
  if (rinshan) {
    if (st.rinshanUsed >= 4) return false;
    p.drawn = st.deadWall[5 + st.rinshanUsed];
    st.rinshanUsed++;
  } else {
    if (st.wallPos >= st.wall.length) return false;
    p.drawn = st.wall[st.wallPos];
    st.wallPos++;
  }
  st.turn = seat;
  st.phase = PHASE.DISCARD;
  st.lastDiscard = null;
  st.callWindow = null;
  st.turnCount++;
  st.decisionTick++;
  st.haitei = st.wallPos >= st.wall.length;
  p.tempFuriten = false;
  st.rinshanJustDrew = !!rinshan;
  // 一发：自己下一巡摸牌后失效
  if (p.ippatsu && p.riichiTurnCount !== null) p.ippatsu = false;
  p.tenpai = S.shanten(handCounts(p), p.melds.length) === 0;
  emit(st, 'draw', { seat: seat, rinshan: !!rinshan });
  return true;
}

/* ------------------------------------------------------------------ */
/* 合法操作                                                            */
/* ------------------------------------------------------------------ */

function isAgari(st, seat, tile) {
  const p = st.players[seat];
  const c = T.counts34(p.hand.concat([tile]));
  return S.isAgariCounts(c, p.melds.length);
}

function isFuriten(st, seat) {
  const p = st.players[seat];
  if (p.tempFuriten) return true;
  if (p.riichi && p.riichiWaits) {
    const own = new Set(p.discards.map((d) => T.kindOf(d.tile)));
    if (p.riichiWaits.some((w) => own.has(w))) return true;
  }
  const waits = S.waitIndices(handCounts(p), p.melds.length);
  if (!waits.length) return false;
  const own = new Set(p.discards.map((d) => T.kindOf(d.tile)));
  return waits.some((w) => own.has(w));
}

function canRiichi(st, seat) {
  const p = st.players[seat];
  if (p.riichi || p.drawn === null) return false;
  if (!isMenzen(p)) return false;
  if (p.score < 1000) return false;
  if (st.wallPos > st.wall.length - 4) return false;
  return true;
}

function discardActions(st, seat) {
  const p = st.players[seat];
  const acts = [];
  const pool = totalHandTiles(p);
  const seen = {};
  for (const t of pool) {
    if (seen[t]) continue;
    seen[t] = true;
    if (p.drawn !== null && t === p.drawn) {
      acts.push({ type: 'discard', tile: t, tsumogiri: true });
      acts.push({ type: 'discard', tile: t, tsumogiri: false });
    } else {
      acts.push({ type: 'discard', tile: t, tsumogiri: false });
    }
  }

  if (p.drawn !== null && isAgari(st, seat, p.drawn)) acts.push({ type: 'tsumo' });

  if (canRiichi(st, seat)) {
    const seenR = {};
    for (const t of pool) {
      if (seenR[t]) continue;
      seenR[t] = true;
      const rest = T.counts34(p.hand.concat([p.drawn]));
      rest[T.kindOf(t)]--;
      if (S.waitIndices(rest, p.melds.length).length > 0) {
        acts.push({ type: 'riichi', tile: t, tsumogiri: p.drawn === t });
      }
    }
  }

  // 暗杠
  const counts = T.counts34(pool);
  for (let k = 0; k < 34; k++) {
    if (counts[k] < 4) continue;
    if (p.riichi) {
      const test = counts.slice();
      test[k] -= 4;
      const waits = S.waitIndices(test, p.melds.length + 1);
      const same = waits.length === (p.riichiWaits || []).length && waits.every((w) => p.riichiWaits.indexOf(w) >= 0);
      if (!same) continue;
    }
    const rep = pool.filter((t) => T.kindOf(t) === k)[0];
    acts.push({ type: 'kan', kanType: 'ankan', tile: rep, kind: k });
  }

  // 加杠
  for (const m of p.melds) {
    if (m.type !== 'pon') continue;
    const k = T.kindOf(m.tiles[0]);
    const t = pool.filter((x) => T.kindOf(x) === k)[0];
    if (t === undefined) continue;
    if (p.riichi) {
      const test = T.counts34(pool);
      test[k]--;
      const waits = S.waitIndices(test, p.melds.length);
      const same = waits.length === (p.riichiWaits || []).length && waits.every((w) => p.riichiWaits.indexOf(w) >= 0);
      if (!same) continue;
    }
    acts.push({ type: 'kan', kanType: 'kakan', tile: t, kind: k });
  }

  // 九种九牌
  if (st.turnCount <= 4 && p.discards.length === 0 && p.drawn !== null) {
    const c = T.counts34(pool);
    let kinds = 0;
    for (const k of YAOCHU) if (c[k] > 0) kinds++;
    if (kinds >= 9) acts.push({ type: 'kyuushu' });
  }

  return acts;
}

function callOptions(st, seat, d) {
  const p = st.players[seat];
  const opts = [];
  const tile = d.tile;
  const k = T.kindOf(tile);
  const counts = T.counts34(p.hand);

  if (!p.riichi) {
    if (counts[k] >= 2) opts.push({ type: 'pon', kind: k, from: d.seat });
    if (counts[k] >= 3 && !p.riichi) opts.push({ type: 'kan', kanType: 'daiminkan', kind: k, from: d.seat });
    if (seat === (d.seat + 1) % 4 && k < 27) {
      const r = k % 9;
      const combos = [];
      if (r >= 2 && counts[k - 2] > 0 && counts[k - 1] > 0) combos.push([k - 2, k - 1]);
      if (r >= 1 && r <= 7 && counts[k - 1] > 0 && counts[k + 1] > 0) combos.push([k - 1, k + 1]);
      if (r <= 6 && counts[k + 1] > 0 && counts[k + 2] > 0) combos.push([k + 1, k + 2]);
      for (const c of combos) opts.push({ type: 'chi', tiles: c, from: d.seat });
    }
  }

  if (!isFuriten(st, seat)) {
    const c = T.counts34(p.hand.concat([tile]));
    if (S.isAgariCounts(c, p.melds.length)) opts.push({ type: 'ron', from: d.seat });
  }

  if (opts.length) opts.push({ type: 'pass' });
  return opts;
}

function legalActions(st, seat) {
  if (!st) return [];
  if (st.phase === PHASE.END || st.phase === PHASE.GAME_END) return [];
  if (st.phase === PHASE.DISCARD) return seat === st.turn ? discardActions(st, seat) : [];
  if (st.phase === PHASE.CALL) {
    const w = st.callWindow;
    if (!w || w.answered.has(seat)) return [];
    return (w.opts[seat] || []).slice();
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* 操作分发                                                            */
/* ------------------------------------------------------------------ */

function findAction(acts, action) {
  for (const a of acts) {
    if (a.type !== action.type) continue;
    if (a.type === 'discard') {
      if (T.kindOf(a.tile) !== T.kindOf(action.tile)) continue;
      if (action.tsumogiri !== undefined && !!a.tsumogiri !== !!action.tsumogiri) continue;
      return a;
    }
    if (a.type === 'riichi') {
      if (T.kindOf(a.tile) !== T.kindOf(action.tile)) continue;
      return a;
    }
    if (a.type === 'kan') {
      if (action.kanType && a.kanType !== action.kanType) continue;
      if (action.kind !== undefined && a.kind !== action.kind) continue;
      return a;
    }
    if (a.type === 'chi') {
      if (!action.tiles) continue;
      const x = a.tiles.slice().sort().join(',');
      const y = action.tiles.slice().sort().join(',');
      if (x !== y) continue;
      return a;
    }
    return a;
  }
  return null;
}

function applyAction(st, seat, action) {
  if (!st || !action) return { state: st, events: [], error: '无效操作' };
  st.events = [];
  const acts = legalActions(st, seat);
  const match = findAction(acts, action);
  if (!match) return { state: st, events: [], error: '非法操作' };

  switch (match.type) {
    case 'discard':
      return doDiscard(st, seat, match, null);
    case 'riichi':
      return doRiichi(st, seat, match);
    case 'tsumo':
      return doTsumo(st, seat);
    case 'kan':
      return doKan(st, seat, match);
    case 'kyuushu':
      return doKyuushu(st, seat);
    case 'pass':
      return doPass(st, seat);
    case 'chi':
    case 'pon':
      return doMeld(st, seat, match);
    case 'ron':
      return doRonClaim(st, seat, match);
    default:
      return { state: st, events: [], error: '未知操作' };
  }
}

function errResult(st, msg) {
  return { state: st, events: [], error: msg };
}

function okResult(st) {
  return { state: st, events: st.events, error: null };
}

/* ------------------------------------------------------------------ */
/* 打牌 / 立直 / 自摸                                                  */
/* ------------------------------------------------------------------ */

function doDiscard(st, seat, act, riichiTile) {
  const p = st.players[seat];
  const tile = act.tile;
  let useDrawn;
  if (act.tsumogiri === true) {
    if (p.drawn === null || T.kindOf(p.drawn) !== T.kindOf(tile)) return errResult(st, '摸切需要摸到的牌');
    useDrawn = true;
  } else if (act.tsumogiri === false) {
    useDrawn = false;
    const idx = p.hand.findIndex((t) => t === tile || T.kindOf(t) === T.kindOf(tile));
    if (idx < 0) {
      if (p.drawn !== null && T.kindOf(p.drawn) === T.kindOf(tile)) {
        useDrawn = true;
      } else {
        return errResult(st, '手牌中没有该牌');
      }
    }
  } else {
    useDrawn = p.drawn !== null && T.kindOf(p.drawn) === T.kindOf(tile);
  }

  let discardTile;
  if (useDrawn) {
    discardTile = p.drawn;
    p.drawn = null;
  } else {
    const idx = p.hand.findIndex((t) => T.kindOf(t) === T.kindOf(tile));
    discardTile = p.hand.splice(idx, 1)[0];
  }

  const declared = riichiTile !== null && riichiTile !== undefined;
  p.discards.push({
    tile: discardTile,
    tsumogiri: useDrawn,
    riichi: declared,
    taken: false,
  });
  p.forbidden = [];
  st.lastDiscard = { seat: seat, tile: discardTile, tsumogiri: useDrawn };
  st.phase = PHASE.CALL;
  st.firstTurn = st.turnCount <= 4;
  st.decisionTick++;

  emit(st, 'discard', { seat: seat, tile: T.kindOf(discardTile), tsumogiri: useDrawn, riichi: declared });

  // 四风连打
  if (!st.anyCall && st.players.every((q) => q.discards.length === 1)) {
    const winds = st.players.map((q) => T.kindOf(q.discards[0].tile));
    const allWind = winds.every((k) => k >= 27 && k <= 30);
    const distinct = new Set(winds).size === 4;
    if (allWind && distinct) {
      return doAbort(st, '四风连打');
    }
  }

  openCallWindow(st);
  return okResult(st);
}

function doRiichi(st, seat, act) {
  const p = st.players[seat];
  if (!canRiichi(st, seat)) return errResult(st, '不能立直');
  const rest = T.counts34(p.hand.concat([p.drawn]));
  rest[T.kindOf(act.tile)]--;
  const waits = S.waitIndices(rest, p.melds.length);
  if (!waits.length) return errResult(st, '未听牌');

  p.riichi = true;
  p.riichiWaits = waits;
  p.riichiTurnCount = st.turnCount;
  p.doubleRiichi = !st.anyCall && p.discards.length === 0;
  p.ippatsu = true;
  p.score -= 1000;
  st.kyoutaku++;
  emit(st, 'riichi', { seat: seat, doubleRiichi: p.doubleRiichi });
  const res = doDiscard(st, seat, { type: 'discard', tile: act.tile, tsumogiri: act.tsumogiri }, act.tile);
  return res;
}

function doTsumo(st, seat) {
  const p = st.players[seat];
  const tile = p.drawn;
  const settled = settleWin(st, seat, tile, {
    tsumo: true,
    rinshan: !!st.rinshanJustDrew,
    haitei: st.haitei,
  });
  if (!settled) return errResult(st, '不能和牌');
  return finishWin(st, [{ seat: seat, settled: settled, from: seat }], true);
}

/* ------------------------------------------------------------------ */
/* 鸣牌                                                                */
/* ------------------------------------------------------------------ */

function openCallWindow(st) {
  const d = st.lastDiscard;
  st.phase = PHASE.CALL;
  st.decisionTick++;
  const pending = [];
  const opts = {};
  for (let s = 0; s < 4; s++) {
    if (s === d.seat) continue;
    const o = callOptions(st, s, d);
    opts[s] = o;
    if (o.length) pending.push(s);
  }
  st.callWindow = {
    discarder: d.seat,
    tile: d.tile,
    opts: opts,
    pending: pending,
    answered: new Set(),
    claims: [],
  };
  if (pending.length === 0) {
    st.callWindow = null;
    nextDraw(st);
  }
}

function doPass(st, seat) {
  const w = st.callWindow;
  if (!w) return errResult(st, '当前没有可响应的牌');
  if (w.answered.has(seat)) return errResult(st, '已响应');
  w.answered.add(seat);
  if ((w.opts[seat] || []).some((o) => o.type === 'ron')) {
    st.players[seat].tempFuriten = true;
  }
  emit(st, 'pass', { seat: seat });
  maybeResolve(st);
  return okResult(st);
}

function doMeld(st, seat, act) {
  const w = st.callWindow;
  if (!w) return errResult(st, '当前没有可鸣的牌');
  if (w.answered.has(seat)) return errResult(st, '已响应');
  w.answered.add(seat);
  w.claims.push(Object.assign({ seat: seat }, act));
  emit(st, 'claim', { seat: seat, type: act.type });
  maybeResolve(st);
  return okResult(st);
}

function doRonClaim(st, seat, act) {
  const w = st.callWindow;
  if (!w) return errResult(st, '当前没有可和的牌');
  if (w.answered.has(seat)) return errResult(st, '已响应');
  w.answered.add(seat);
  w.claims.push({ seat: seat, type: 'ron', from: w.discarder });
  maybeResolve(st);
  return okResult(st);
}

function maybeResolve(st) {
  const w = st.callWindow;
  if (!w) return;
  const unanswered = w.pending.filter((s) => !w.answered.has(s));
  const rons = w.claims.filter((c) => c.type === 'ron');
  const unresolvedRon = unanswered.some((s) => (w.opts[s] || []).some((o) => o.type === 'ron'));

  if (rons.length > 0) {
    if (st.config.doubleRon === 'all' && unresolvedRon) return;
    resolve(st);
    return;
  }
  const hasMeld = w.claims.length > 0;
  if (!hasMeld) {
    if (unanswered.length === 0) {
      st.callWindow = null;
      nextDraw(st);
    }
    return;
  }
  if (unresolvedRon) return;
  resolve(st);
}

function seatDistance(seat, from) {
  return (seat - from + 4) % 4;
}

function resolve(st) {
  const w = st.callWindow;
  if (!w) return;
  const claims = w.claims.slice();
  st.callWindow = null;
  if (claims.length === 0) {
    nextDraw(st);
    return;
  }

  const rons = claims
    .filter((c) => c.type === 'ron')
    .sort((a, b) => seatDistance(a.seat, w.discarder) - seatDistance(b.seat, w.discarder));
  if (rons.length) {
    const winners = st.config.doubleRon === 'all' ? rons : [rons[0]];
    if (winners.length >= 3) {
      doAbort(st, '三家和了');
      return;
    }
    const tile = st.lastDiscard.tile;
    const list = [];
    for (const c of winners) {
      const settled = settleWin(st, c.seat, tile, {
        tsumo: false,
        from: w.discarder,
        haitei: st.haitei,
        chankan: !!st.lastDiscard.chankan,
      });
      if (settled) list.push({ seat: c.seat, settled: settled, from: w.discarder });
    }
    if (!list.length) {
      nextDraw(st);
      return;
    }
    finishWin(st, list, false);
    return;
  }

  const priority = { kan: 3, pon: 2, chi: 1 };
  const melds = claims
    .filter((c) => c.type !== 'ron')
    .sort(
      (a, b) =>
        (priority[b.type] || 0) - (priority[a.type] || 0) ||
        seatDistance(a.seat, w.discarder) - seatDistance(b.seat, w.discarder)
    );
  applyMeld(st, melds[0], w.discarder);
}

function applyMeld(st, claim, from) {
  const p = st.players[claim.seat];
  const d = st.lastDiscard;
  const tile = d.tile;
  const k = T.kindOf(tile);
  st.anyCall = true;
  clearIppatsu(st);
  takeFromRiver(st, from, tile);

  if (claim.type === 'chi') {
    const used = [];
    for (const kk of claim.tiles) {
      const idx = p.hand.findIndex((t) => T.kindOf(t) === kk);
      used.push(p.hand.splice(idx, 1)[0]);
    }
    p.melds.push({
      type: 'chi',
      tiles: T.sortTiles(used.concat([tile])),
      called: tile,
      from: from,
    });
    // 食替禁止
    const a = Math.min(claim.tiles[0], claim.tiles[1]);
    const b = Math.max(claim.tiles[0], claim.tiles[1]);
    const forb = [];
    if (b - a === 1) {
      if (a % 9 >= 1) forb.push(a - 1);
      if (b % 9 <= 7) forb.push(b + 1);
    }
    p.forbidden = forb;
    st.turn = claim.seat;
    st.phase = PHASE.DISCARD;
    p.drawn = null;
    st.lastDiscard = null;
    st.decisionTick++;
    emit(st, 'meld', { seat: claim.seat, type: 'chi', tiles: p.melds[p.melds.length - 1].tiles.map((t) => T.kindOf(t)), from: from });
    autoDiscardIfBot(st);
    return;
  }

  if (claim.type === 'pon') {
    const used = [];
    for (let i = 0; i < 2; i++) {
      const idx = p.hand.findIndex((t) => T.kindOf(t) === k);
      used.push(p.hand.splice(idx, 1)[0]);
    }
    p.melds.push({ type: 'pon', tiles: T.sortTiles(used.concat([tile])), called: tile, from: from });
    p.forbidden = [];
    st.turn = claim.seat;
    st.phase = PHASE.DISCARD;
    p.drawn = null;
    st.lastDiscard = null;
    st.decisionTick++;
    emit(st, 'meld', { seat: claim.seat, type: 'pon', tiles: [k, k, k], from: from });
    autoDiscardIfBot(st);
    return;
  }

  if (claim.type === 'kan') {
    const used = [];
    for (let i = 0; i < 3; i++) {
      const idx = p.hand.findIndex((t) => T.kindOf(t) === k);
      used.push(p.hand.splice(idx, 1)[0]);
    }
    p.melds.push({ type: 'kan', tiles: T.sortTiles(used.concat([tile])), called: tile, from: from });
    p.forbidden = [];
    addKan(st, claim.seat);
    st.lastDiscard = null;
    if (checkFourKanAbort(st)) return;
    p.drawn = null;
    if (!drawFor(st, claim.seat, true)) {
      doDrawGame(st);
      return;
    }
    st.rinshanJustDrew = true;
    emit(st, 'meld', { seat: claim.seat, type: 'kan', tiles: [k, k, k, k], from: from });
    return;
  }
}

function takeFromRiver(st, seat, tile) {
  const p = st.players[seat];
  for (let i = p.discards.length - 1; i >= 0; i--) {
    if (!p.discards[i].taken && T.kindOf(p.discards[i].tile) === T.kindOf(tile)) {
      p.discards[i].taken = true;
      return;
    }
  }
}

function clearIppatsu(st) {
  for (const p of st.players) p.ippatsu = false;
}

/* ------------------------------------------------------------------ */
/* 杠                                                                  */
/* ------------------------------------------------------------------ */

function addKan(st, seat) {
  st.kanCount++;
  st.kanOwners.push(seat);
  if (st.kanCount <= 4) {
    st.doraInd.push(st.deadWall[st.kanCount]);
    st.uraInd.push(st.deadWall[9 + st.kanCount]);
  }
  emit(st, 'dora', { indicators: st.doraInd.map((t) => T.kindOf(t)) });
}

function checkFourKanAbort(st) {
  const owners = new Set(st.kanOwners);
  if (st.kanCount >= 4 && owners.size >= 2) {
    doAbort(st, '四杠散了');
    return true;
  }
  return false;
}

function doKan(st, seat, act) {
  const p = st.players[seat];
  if (act.kanType === 'ankan') {
    const k = act.kind;
    const pool = totalHandTiles(p);
    const picked = pool.filter((t) => T.kindOf(t) === k).slice(0, 4);
    if (picked.length < 4) return errResult(st, '杠牌不足');
    p.hand = p.hand.filter((t) => T.kindOf(t) !== k);
    if (p.drawn !== null && T.kindOf(p.drawn) === k) p.drawn = null;
    p.melds.push({ type: 'ankan', tiles: picked, from: seat });
    addKan(st, seat);
    if (checkFourKanAbort(st)) return okResult(st);
    if (!drawFor(st, seat, true)) {
      doDrawGame(st);
      return okResult(st);
    }
    st.rinshanJustDrew = true;
    emit(st, 'meld', { seat: seat, type: 'ankan', tiles: [k, k, k, k], from: seat });
    return okResult(st);
  }

  if (act.kanType === 'kakan') {
    const k = act.kind;
    let tile = null;
    if (p.drawn !== null && T.kindOf(p.drawn) === k) {
      tile = p.drawn;
      p.drawn = null;
    } else {
      const idx = p.hand.findIndex((t) => T.kindOf(t) === k);
      if (idx < 0) return errResult(st, '没有加杠的牌');
      tile = p.hand.splice(idx, 1)[0];
    }
    const meld = p.melds.find((m) => m.type === 'pon' && T.kindOf(m.tiles[0]) === k);
    if (!meld) return errResult(st, '没有对应的碰');
    meld.type = 'kan';
    meld.tiles = meld.tiles.concat([tile]);
    meld.kakan = true;
    addKan(st, seat);
    if (checkFourKanAbort(st)) return okResult(st);
    // 抢杠窗口
    st.lastDiscard = { seat: seat, tile: tile, tsumogiri: false, chankan: true };
    st.phase = PHASE.CALL;
    st.decisionTick++;
    const pending = [];
    const opts = {};
    for (let s = 0; s < 4; s++) {
      if (s === seat) continue;
      const c = T.counts34(st.players[s].hand.concat([tile]));
      if (S.isAgariCounts(c, st.players[s].melds.length) && !isFuriten(st, s)) {
        opts[s] = [{ type: 'ron', from: seat }, { type: 'pass' }];
        pending.push(s);
      } else {
        opts[s] = [];
      }
    }
    if (pending.length === 0) {
      st.lastDiscard = null;
      if (!drawFor(st, seat, true)) {
        doDrawGame(st);
        return okResult(st);
      }
      st.rinshanJustDrew = true;
      return okResult(st);
    }
    st.callWindow = {
      discarder: seat,
      tile: tile,
      opts: opts,
      pending: pending,
      answered: new Set(),
      claims: [],
      chankan: true,
    };
    emit(st, 'kan', { seat: seat, type: 'kakan', tile: k, chankan: true });
    return okResult(st);
  }

  return errResult(st, '未知杠类型');
}

function doKyuushu(st, seat) {
  doAbort(st, '九种九牌');
  return okResult(st);
}

/* ------------------------------------------------------------------ */
/* 结算                                                                */
/* ------------------------------------------------------------------ */

function evaluateSeat(st, seat, winTile, opts) {
  const p = st.players[seat];
  const hand = p.hand.concat([winTile]);
  const ctx = {
    tsumo: !!opts.tsumo,
    riichi: p.riichi && !p.doubleRiichi,
    doubleRiichi: p.doubleRiichi,
    ippatsu: p.ippatsu,
    rinshan: !!opts.rinshan,
    chankan: !!opts.chankan,
    haitei: !!opts.haitei && !!opts.tsumo,
    houtei: !!opts.haitei && !opts.tsumo,
    tenhou: !!opts.tenhou,
    chiihou: !!opts.chiihou,
    seatWind: seatOfWind(st, seat),
    roundWind: roundWindNum(st),
  };
  const ev = Y.evaluateWin({ hand: hand, melds: p.melds, winTile: winTile, ctx: ctx });
  return { ev, ctx, hand };
}

function detectPao(st, seat, ev) {
  const names = ev.yaku.map((y) => y.name);
  const paoYaku = ['大三元', '大四喜', '字一色', '四杠子'];
  if (!names.some((n) => paoYaku.indexOf(n) >= 0)) return null;
  const p = st.players[seat];
  const sources = {};
  for (const m of p.melds) {
    if (m.type === 'pon' || m.type === 'kan') {
      const k = T.kindOf(m.tiles[0]);
      if (k >= 27) sources[m.from] = (sources[m.from] || 0) + 1;
    }
  }
  let best = null;
  let bestN = 0;
  for (const s in sources) {
    if (Number(s) === seat) continue;
    if (sources[s] > bestN) {
      bestN = sources[s];
      best = Number(s);
    }
  }
  if (bestN >= 2) return best;
  return null;
}

function settleWin(st, seat, winTile, opts) {
  const p = st.players[seat];
  const r = evaluateSeat(st, seat, winTile, opts);
  const ev = r.ev;
  if (!ev.valid) return null;
  const pao = detectPao(st, seat, ev);
  const pay = SC.computePayments({
    winner: seat,
    tsumo: !!opts.tsumo,
    dealer: st.dealer,
    han: ev.han,
    fu: ev.fu,
    yakumanCount: ev.yakumanCount,
    from: opts.from,
    honba: st.honba,
    paoPayer: pao,
    opts: st.config,
  });
  return {
    seat: seat,
    winTile: winTile,
    hand: r.hand,
    melds: p.melds,
    yaku: ev.yaku,
    han: ev.han,
    fu: ev.fu,
    yakumanCount: ev.yakumanCount,
    isMenzen: ev.isMenzen,
    tsumo: !!opts.tsumo,
    pao: pao,
    total: pay.total,
    deltas: pay.deltas,
  };
}

function finishWin(st, list, isTsumo) {
  const deltas = [0, 0, 0, 0];
  for (const item of list) {
    item.settled.deltas.forEach((d, i) => {
      deltas[i] += d;
    });
  }
  const kyoutaku = st.kyoutaku;
  if (kyoutaku > 0) {
    deltas[list[0].seat] += kyoutaku * 1000;
  }
  for (let i = 0; i < 4; i++) st.players[i].score += deltas[i];
  st.kyoutaku = 0;

  const dealerWon = list.some((x) => x.seat === st.dealer);
  st.result = {
    type: isTsumo ? 'tsumo' : 'ron',
    winners: list.map((x) => ({
      seat: x.seat,
      from: x.from,
      hand: x.settled.hand.map((t) => T.kindOf(t)),
      melds: x.settled.melds.map((m) => ({ type: m.type, tiles: m.tiles.map((t) => T.kindOf(t)) })),
      winTile: T.kindOf(x.settled.winTile),
      yaku: x.settled.yaku,
      han: x.settled.han,
      fu: x.settled.fu,
      yakumanCount: x.settled.yakumanCount,
      total: x.settled.total,
      pao: x.settled.pao,
    })),
    deltas: deltas,
    kyoutakuGained: kyoutaku,
    honba: st.honba,
    dealerWon: dealerWon,
    scores: st.players.map((p) => p.score),
  };
  st.phase = PHASE.END;
  st.callWindow = null;
  st.decisionTick++;
  st.lastDiscard = null;
  emit(st, 'round_end', st.result);
  return okResult(st);
}

function doDrawGame(st) {
  // 荒牌流局：结算听牌料
  const tenpai = [0, 1, 2, 3].map(
    (s) => S.shanten(T.counts34(st.players[s].hand), st.players[s].melds.length) === 0
  );
  const n = tenpai.filter(Boolean).length;
  const deltas = [0, 0, 0, 0];
  if (n > 0 && n < 4) {
    const gain = 3000 / n;
    const loss = 3000 / (4 - n);
    for (let i = 0; i < 4; i++) {
      if (tenpai[i]) deltas[i] += gain;
      else deltas[i] -= loss;
    }
  }
  for (let i = 0; i < 4; i++) st.players[i].score += Math.round(deltas[i]);
  const dealerTenpai = tenpai[st.dealer];
  st.result = {
    type: 'draw',
    reason: '荒牌流局',
    tenpai: tenpai,
    deltas: deltas.map((d) => Math.round(d)),
    honba: st.honba + 1,
    dealerTenpai: dealerTenpai,
    dealerWon: false,
    scores: st.players.map((p) => p.score),
  };
  st.phase = PHASE.END;
  st.callWindow = null;
  st.lastDiscard = null;
  st.decisionTick++;
  st.kyoutaku = st.kyoutaku;
  emit(st, 'round_end', st.result);
  return okResult(st);
}

function doAbort(st, reason) {
  st.result = {
    type: 'abort',
    reason: reason,
    tenpai: [false, false, false, false],
    deltas: [0, 0, 0, 0],
    honba: st.honba + 1,
    dealerWon: false,
    dealerTenpai: true, // 途中流局亲家连庄
    scores: st.players.map((p) => p.score),
  };
  st.phase = PHASE.END;
  st.callWindow = null;
  st.lastDiscard = null;
  st.decisionTick++;
  emit(st, 'round_end', st.result);
  return okResult(st);
}

/* ------------------------------------------------------------------ */
/* 巡目推进 / 连庄                                                     */
/* ------------------------------------------------------------------ */

function nextDraw(st) {
  const next = (st.turn + 1) % 4;
  if (st.wallPos >= st.wall.length) {
    doDrawGame(st);
    return;
  }
  if (!drawFor(st, next)) {
    doDrawGame(st);
  }
}

function resolveCallWindow(st) {
  if (!st.callWindow) return;
  const w = st.callWindow;
  for (const s of w.pending) {
    if (w.answered.has(s)) continue;
    w.answered.add(s);
  }
  resolve(st);
}

function autoDiscardIfBot() {
  // 占位：联机端由 Room 的超时托管处理
}

/** 进入下一局（由调用方在 round_end 后决定） */
function advanceRound(st) {
  const r = st.result;
  if (!r) return st;
  const repeat = r.type === 'abort' ? true : r.dealerWon || (r.type === 'draw' && r.dealerTenpai);
  st.honba = r.type === 'abort' ? st.honba + 1 : repeat ? st.honba + 1 : 0;
  if (!repeat) {
    st.dealer = (st.dealer + 1) % 4;
    st.roundNum++;
    if (st.roundNum > 4) {
      if (st.roundWind === 'E' && st.config.length === 'hanchan') {
        st.roundWind = 'S';
        st.roundNum = 1;
      } else {
        // 终局
        const best = st.players.reduce((acc, p) => (p.score > acc.score ? p : acc), st.players[0]);
        if (st.kyoutaku > 0) {
          best.score += st.kyoutaku * 1000;
          st.kyoutaku = 0;
        }
        st.phase = PHASE.GAME_END;
        st.result = Object.assign({}, r, { gameEnd: true, scores: st.players.map((p) => p.score) });
        emit(st, 'game_end', st.result);
        return st;
      }
    }
  }
  st.roundIndex++;
  startRound(st);
  return st;
}

/* ------------------------------------------------------------------ */
/* 对外视图                                                            */
/* ------------------------------------------------------------------ */

function publicView(st, seat) {
  const w = st.callWindow;
  return {
    phase: st.phase,
    turn: st.turn,
    dealer: st.dealer,
    seat: seat,
    roundWind: st.roundWind,
    roundNum: st.roundNum,
    honba: st.honba,
    kyoutaku: st.kyoutaku,
    wallCount: Math.max(0, st.wall.length - st.wallPos),
    dora: st.doraInd.map((t) => T.doraFromIndicator(T.kindOf(t))),
    doraInd: st.doraInd.map((t) => T.kindOf(t)),
    turnCount: st.turnCount,
    players: st.players.map((p, i) => ({
      seat: i,
      name: p.name,
      char: p.char || null,
      score: p.score,
      handCount: p.hand.length + (p.drawn !== null ? 1 : 0),
      hand: i === seat ? T.sortTiles(p.hand) : null,
      drawn: i === seat ? p.drawn : null,
      melds: p.melds.map((m) => ({
        type: m.type,
        from: m.from,
        called: m.called !== undefined ? T.kindOf(m.called) : undefined,
        tiles: m.type === 'ankan' && i !== seat ? m.tiles.map(() => -1) : m.tiles.slice(),
      })),
      discards: p.discards.map((d) => ({
        tile: T.kindOf(d.tile),
        tsumogiri: !!d.tsumogiri,
        riichi: !!d.riichi,
        taken: !!d.taken,
      })),
      riichi: p.riichi,
      doubleRiichi: p.doubleRiichi,
      ippatsu: p.ippatsu,
      furiten: i === seat ? isFuriten(st, i) : false,
      tenpai: p.tenpai,
      isDealer: i === st.dealer,
      forbidden: i === seat ? p.forbidden.slice() : [],
    })),
    lastDiscard: st.lastDiscard
      ? {
          seat: st.lastDiscard.seat,
          tile: T.kindOf(st.lastDiscard.tile),
          tsumogiri: !!st.lastDiscard.tsumogiri,
          chankan: !!st.lastDiscard.chankan,
        }
      : null,
    callWindow: w
      ? { discarder: w.discarder, pending: w.pending.slice(), answered: Array.from(w.answered) }
      : null,
    actions: legalActions(st, seat),
    result: st.result,
    decisionTick: st.decisionTick,
  };
}

module.exports = {
  PHASE,
  DEFAULT_CONFIG,
  createGame,
  startRound,
  legalActions,
  applyAction,
  resolveCallWindow,
  publicView,
  isFuriten,
  advanceRound,
  settleWin,
  helper: { seatOfWind, roundWindNum, isMenzen, isAgari },
};
