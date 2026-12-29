'use strict';

/**
 * 引擎测试：基础判定 + 规则分支 + 多 seed 自对弈不变式
 * 运行：node test/engine.test.js
 */

const T = require('../shared/engine/tiles');
const S = require('../shared/engine/shanten');
const Y = require('../shared/engine/yaku');
const SCORE = require('../shared/engine/score');
const G = require('../shared/engine/game');

let pass = 0;
const failures = [];

function ok(cond, label, extra) {
  if (cond) {
    pass++;
  } else {
    failures.push(label + (extra ? ' :: ' + extra : ''));
    console.log('  ✗ ' + label + (extra ? ' :: ' + extra : ''));
  }
}

function eq(a, b, label) {
  ok(a === b, label, `期望 ${JSON.stringify(b)}，实得 ${JSON.stringify(a)}`);
}

function section(name) {
  console.log('\n[' + name + ']');
}

// 牌谱解析：234m567p11z
function m(str) {
  const out = [];
  let buf = '';
  for (const ch of str) {
    if (/[0-9]/.test(ch)) {
      buf += ch;
    } else if (ch === 'm' || ch === 'p' || ch === 's' || ch === 'z') {
      const suit = ch === 'z' ? 3 : 'mps'.indexOf(ch);
      for (const d of buf) {
        out.push(suit === 3 ? 27 + Number(d) - 1 : suit * 9 + Number(d) - 1);
      }
      buf = '';
    }
  }
  return out;
}

/** 直接改写局面（测试专用） */
function rig(st, spec) {
  if (spec.dealer !== undefined) st.dealer = spec.dealer;
  if (spec.turn !== undefined) st.turn = spec.turn;
  if (spec.discardCount !== undefined) st.discardCount = spec.discardCount;
  if (spec.anyCall !== undefined) st.anyCall = spec.anyCall;
  if (spec.roundWind !== undefined) st.roundWind = spec.roundWind;
  if (spec.roundNumber !== undefined) st.roundNumber = spec.roundNumber;
  if (spec.honba !== undefined) st.honba = spec.honba;
  if (spec.wall) {
    st.wall = spec.wall.slice();
    st.wallPos = 0;
  }
  if (spec.phase) st.phase = spec.phase;
  if (spec.hands) {
    spec.hands.forEach((h, i) => {
      if (!h) return;
      st.players[i].hand = T.sortTiles(h);
      st.players[i].melds = [];
      st.players[i].river = [];
      st.players[i].drawn = null;
      st.players[i].riichi = false;
      st.players[i].forbidden = -1;
    });
  }
  if (spec.melds) {
    spec.melds.forEach((meldsForSeat, i) => {
      if (meldsForSeat) st.players[i].melds = meldsForSeat;
    });
  }
  if (spec.drawn) {
    spec.drawn.forEach((t, i) => {
      if (t === undefined || t === null) return;
      st.players[i].drawn = t;
      st.players[i].hand = T.sortTiles(st.players[i].hand.concat([t]));
    });
  }
  if (spec.scores) spec.scores.forEach((v, i) => { if (v != null) st.players[i].score = v; });
  if (spec.rivers) {
    spec.rivers.forEach((r, i) => {
      if (r) st.players[i].river = r.map((t) => ({ tile: t, tsumogiri: false, riichi: false, called: false }));
    });
  }
  st.events.length = 0;
  return st;
}

function findAct(acts, type, pred) {
  return acts.find((a) => a.type === type && (!pred || pred(a)));
}

// ---------------------------------------------------------------------------
section('牌山与向听');
{
  const w = T.buildWall('seed-a');
  eq(w.wall.length, 122, '牌山 122 张');
  eq(w.deadWall.length, 14, '王牌 14 张');
  ok(T.validateWall(w.wall.concat(w.deadWall)), '每种牌 4 张');
  ok(S.isAgariCounts(T.counts34(m('123m456p789s111z22z'))), '标准形和了');
  ok(S.isAgariCounts(T.counts34(m('11m22m33m44m55m66m77m'))), '七对子和了');
  ok(S.isAgariCounts(T.counts34(m('19m19p19s1234567z1z'))), '国士和了');
  ok(!S.isChiitoi(T.counts34(m('1111m22m33m44m55m66m'))), '四张同牌不算七对子');
  ok(S.isChiitoi(T.counts34(m('11m22m33m44m55m66m77m'))), '七对子判定');
  eq(S.shantenHand(m('123m456p789s111z2z')), 0, '13 张已听牌');
}

// ---------------------------------------------------------------------------
section('手役判定');
{
  const ctx = { seatWind: 1, roundWind: 0, doraIndicators: [], akaDora: true };

  const sanshoku = Y.evaluateWin({
    hand: m('234m234p234s567s11z'),
    melds: [],
    winTile: m('7s')[0],
    ctx: { ...ctx, tsumo: true },
  });
  ok(sanshoku.yaku.some((y) => y.name === '三色同顺'), '三色同顺');

  const pin = Y.evaluateWin({
    hand: m('234m345p456s678s11p'),
    melds: [],
    winTile: m('8s')[0],
    ctx: { ...ctx, tsumo: true },
  });
  ok(pin.yaku.some((y) => y.name === '平和'), '平和');
  eq(pin.fu, 20, '平和自摸 20 符');

  const chiitoi = Y.evaluateWin({
    hand: m('11m33m55m77m99m11p22p'),
    melds: [],
    winTile: m('2p')[0],
    ctx: { ...ctx, riichi: true },
  });
  ok(chiitoi.yaku.some((y) => y.name === '七对子'), '七对子');
  eq(chiitoi.fu, 25, '七对子 25 符');

  const kokushi = Y.evaluateWin({
    hand: m('19m19p19s1234567z7z'),
    melds: [],
    winTile: m('7z')[0],
    ctx,
  });
  eq(kokushi.yakumanCount, 2, '国士十三面 = 双倍役满');

  const daisangen = Y.evaluateWin({
    hand: m('555z666z777z234m11p'),
    melds: [],
    winTile: m('7z')[0],
    ctx,
  });
  ok(daisangen.yaku.some((y) => y.name === '大三元'), '大三元');
  eq(daisangen.yakumanCount, 1, '大三元 1 倍役满');

  const tenhou = Y.evaluateWin({
    hand: m('123m456p789s111z22z'),
    melds: [],
    winTile: m('2z')[0],
    ctx: { ...ctx, tsumo: true, tenhou: true },
  });
  ok(tenhou.yaku.some((y) => y.name === '天和'), '天和');
  eq(tenhou.yakumanCount, 1, '天和 1 倍役满');

  const chiihou = Y.evaluateWin({
    hand: m('123m456p789s111z22z'),
    melds: [],
    winTile: m('2z')[0],
    ctx: { ...ctx, tsumo: true, chiihou: true },
  });
  ok(chiihou.yaku.some((y) => y.name === '地和'), '地和');

  // 副露断幺
  const openTanyao = Y.evaluateWin({
    hand: m('234m567p678s55s'),
    melds: [{ type: 'pon', kind: m('3s')[0], tiles: m('333s'), from: 1 }],
    winTile: m('8s')[0],
    ctx,
  });
  ok(openTanyao.yaku.some((y) => y.name === '断幺九'), '副露断幺九');
  eq(openTanyao.isMenzen, false, '副露非门前清');
}

// ---------------------------------------------------------------------------
section('点数计算');
{
  // 子家 3 番 30 符 荣和 = 3900
  const p1 = SCORE.computePayments({ winner: 1, tsumo: false, dealer: false, han: 3, fu: 30, from: 0 });
  eq(p1.total, 3900, '子家 3番30符 荣和 3900');
  // 亲家 4 番 30 符 荣和 = 11600
  const p2 = SCORE.computePayments({ winner: 0, tsumo: false, dealer: true, han: 4, fu: 30, from: 1 });
  eq(p2.total, 11600, '亲家 4番30符 荣和 11600');
  // 子家满贯自摸 = 2000/4000
  const p3 = SCORE.computePayments({ winner: 1, tsumo: true, dealer: false, han: 5, fu: 30 });
  eq(p3.total, 8000, '子家满贯自摸 8000');
  // 本场
  const p4 = SCORE.computePayments({ winner: 1, tsumo: false, dealer: false, han: 1, fu: 30, from: 0, honba: 2 });
  eq(p4.total, 1000 + 600, '1番30符 + 2本场');
  // 包：全部由责任者支付
  const p5 = SCORE.computePayments({ winner: 0, tsumo: false, dealer: true, han: 0, fu: 30, yakumanCount: 1, from: 1, paoPayer: 2 });
  eq(p5.deltas[2], -48000, '包：责任者付全额');
  eq(p5.deltas[1], 0, '包：放铳者不付');
  // 役满双响
  const p6 = SCORE.computePayments({ winner: 1, tsumo: false, dealer: false, han: 0, fu: 30, yakumanCount: 1, from: 0 });
  eq(p6.total, 32000, '子家役满荣和 32000');
}

// ---------------------------------------------------------------------------
section('对局：九种九牌（任意家 / 不结算听牌料）');
{
  const st = G.createGame({ seed: 'kyuushu' });
  rig(st, {
    turn: 1,
    discardCount: 1,
    anyCall: false,
    hands: [null, m('19m19p19s1234567z'), null, null],
    drawn: [null, m('5m')[0], null, null],
  });
  const acts = G.legalActions(st, 1);
  ok(acts.some((a) => a.type === 'kyuushu'), '闲家第一巡可九种九牌');

  const before = st.players.map((p) => p.score);
  const r = G.applyAction(st, 1, { type: 'kyuushu' });
  ok(!r.error, '九种九牌执行成功', r.error);
  eq(st.result.drawType, 'kyuushu', '流局类型 kyuushu');
  eq(st.result.deltas.reduce((a, b) => a + b, 0), 0, '途中流局不结算听牌料');
  ok(st.players.every((p, i) => p.score === before[i]), '途中流局点数不变');
  eq(st.result.dealerRepeat, true, '途中流局亲家连庄');

  G.nextRound(st);
  eq(st.honba, 1, '途中流局本场 +1');
  eq(st.dealer, 0, '途中流局亲家不变');
  eq(st.phase, 'discard', '进入下一局');

  // 第二巡之后不可再宣言
  const st2 = G.createGame({ seed: 'kyuushu2' });
  rig(st2, {
    turn: 1,
    discardCount: 5,
    anyCall: false,
    hands: [null, m('19m19p19s1234567z'), null, null],
    drawn: [null, m('5m')[0], null, null],
  });
  ok(!G.legalActions(st2, 1).some((a) => a.type === 'kyuushu'), '第二巡不可九种九牌');
}

// ---------------------------------------------------------------------------
section('对局：四风连打（途中流局不结算）');
{
  const st = G.createGame({ seed: 'suufon' });
  const junk = m('1m4m7m1p4p7p1s4s7s2z3z4z');
  rig(st, {
    dealer: 0,
    turn: 0,
    discardCount: 0,
    anyCall: false,
    hands: [
      T.sortTiles(junk.concat(m('1z'))),
      T.sortTiles(junk.concat(m('1z'))),
      T.sortTiles(junk.concat(m('1z'))),
      T.sortTiles(junk.concat(m('1z'))),
    ],
    wall: new Array(40).fill(m('6z')[0]),
  });
  let guard = 0;
  while (st.phase !== 'roundEnd' && guard++ < 20) {
    const seat = st.turn;
    const acts = G.legalActions(st, seat).filter((a) => a.type === 'discard');
    const target = findAct(acts, 'discard', (a) => T.kindOf(a.tile) === 27);
    if (!target) break;
    G.applyAction(st, seat, target);
  }
  eq(st.result && st.result.drawType, 'suufon', '四风连打流局');
  eq(st.result.deltas.reduce((a, b) => a + b, 0), 0, '四风连打不结算');
}

// ---------------------------------------------------------------------------
section('对局：天和 / 地和');
{
  const st = G.createGame({ seed: 'tenhou' });
  rig(st, {
    dealer: 0,
    turn: 0,
    discardCount: 0,
    hands: [m('123m456p789s111z2z'), null, null, null],
    drawn: [m('2z')[0], null, null, null],
  });
  const acts = G.legalActions(st, 0);
  ok(acts.some((a) => a.type === 'tsumo'), '亲家配牌和了可自摸');
  G.applyAction(st, 0, { type: 'tsumo' });
  const win = st.result.winners[0];
  ok(win.yaku.some((y) => y.name === '天和'), '天和成立');

  const st2 = G.createGame({ seed: 'chiihou' });
  rig(st2, {
    dealer: 0,
    turn: 1,
    discardCount: 1,
    anyCall: false,
    hands: [null, m('123m456p789s111z2z'), null, null],
    drawn: [null, m('2z')[0], null, null],
  });
  const acts2 = G.legalActions(st2, 1);
  ok(acts2.some((a) => a.type === 'tsumo'), '闲家第一巡和了可自摸');
  G.applyAction(st2, 1, { type: 'tsumo' });
  ok(st2.result.winners[0].yaku.some((y) => y.name === '地和'), '地和成立');
}

// ---------------------------------------------------------------------------
section('对局：包（大三元 责任払い）');
{
  const st = G.createGame({ seed: 'pao', config: { pao: true } });
  rig(st, {
    dealer: 3,
    turn: 3,
    hands: [
      m('77z22m345m'), // 7 张 + 2 副露 + 荣和 7z = 8 张
      m('1m2m3m4m5m6m7m8m9m1p2p3p4p'),
      m('9m9m9m1p1p1p2p2p2p3p3p3p4p'),
      m('7z1m2m3m4p5p6p7p8p9p1s2s'),
    ],
    melds: [
      [
        { type: 'pon', kind: 31, tiles: m('555z'), from: 1 },
        { type: 'pon', kind: 32, tiles: m('666z'), from: 2 },
      ],
      null,
      null,
      null,
    ],
    drawn: [null, null, null, null],
  });
  // 3 号打 7z，0 号荣和 → 大三元，包在 3 号
  const disc = findAct(G.legalActions(st, 3), 'discard', (a) => a.tile === m('7z')[0]);
  ok(!!disc, '放铳者可以打出中');
  G.applyAction(st, 3, disc);
  eq(st.phase, 'call', '进入鸣牌窗口');
  ok(G.legalActions(st, 0).some((a) => a.type === 'ron'), '0 号可荣和');
  const pend = st.call.pending.slice();
  for (const s of pend) {
    const acts = G.legalActions(st, s);
    const ron = acts.find((a) => a.type === 'ron');
    G.applyAction(st, s, ron || { type: 'pass' });
    if (st.phase !== 'call') break;
  }
  const win = st.result.winners[0];
  ok(win.yaku.some((y) => y.name === '大三元'), '大三元成立');
  eq(win.paoPayer, 3, '包的责任者是放铳者');
  eq(st.players[3].score, 25000 - win.total, '责任者付全额');
  eq(st.players[1].score, 25000, '其他家不付');
}

// ---------------------------------------------------------------------------
section('对局：食替禁止');
{
  const st = G.createGame({ seed: 'kuikae' });
  rig(st, {
    dealer: 0,
    turn: 0,
    hands: [
      m('5m1m2m3m4p5p6p7p8p9p1s2s3s'),
      m('5m5m1z2z3z4z6m7m8m1p2p3p4p'),
      null,
      null,
    ],
  });
  const disc = findAct(G.legalActions(st, 0), 'discard', (a) => T.kindOf(a.tile) === 4);
  G.applyAction(st, 0, disc);
  eq(st.phase, 'call', '打出 5m 开启鸣牌窗口');
  const pon = findAct(G.legalActions(st, 1), 'pon');
  ok(!!pon, '1 号可碰');
  G.applyAction(st, 1, pon);
  eq(st.phase, 'discard', '碰后轮到 1 号出牌');
  const acts = G.legalActions(st, 1);
  ok(!acts.some((a) => a.type === 'discard' && T.kindOf(a.tile) === 4), '碰后不能立刻打出同种牌（食替禁止）');
  ok(acts.some((a) => a.type === 'discard' && T.kindOf(a.tile) !== 4), '可以打出其他牌');
}

// ---------------------------------------------------------------------------
section('对局：双响');
{
  const st = G.createGame({ seed: 'double-ron', config: { doubleRon: 'all' } });
  rig(st, {
    dealer: 0,
    turn: 3,
    hands: [
      m('234m567m234p567p9s'), // 听 9s
      m('123m456m789m123p9s'), // 听 9s
      m('1m1m2m2m3m3m4m4m5m5m6m6m7m'),
      m('9s1p1p2p2p3p3p4p4p5p5p6p6p'),
    ],
  });
  const disc = findAct(G.legalActions(st, 3), 'discard', (a) => a.tile === m('9s')[0]);
  ok(!!disc, '3 号打 9s');
  G.applyAction(st, 3, disc);
  for (const s of st.call.pending.slice()) {
    if (st.phase !== 'call') break;
    const acts = G.legalActions(st, s);
    const ron = acts.find((a) => a.type === 'ron');
    G.applyAction(st, s, ron || { type: 'pass' });
  }
  eq(st.result.winners.length, 2, '双响两家和了');
  eq(st.result.doubleRon, true, '标记双响');
  ok(st.players[0].score > 25000 && st.players[1].score > 25000, '两家都收点');
  eq(st.result.dealerRepeat, true, '亲家（0 号）和了则连庄');

  // 头跳模式只允许第一家
  const st2 = G.createGame({ seed: 'double-ron', config: { doubleRon: 'head' } });
  rig(st2, {
    dealer: 0,
    turn: 3,
    hands: [
      m('234m567m234p567p9s'),
      m('123m456m789m123p9s'),
      m('1m1m2m2m3m3m4m4m5m5m6m6m7m'),
      m('9s1p1p2p2p3p3p4p4p5p5p6p6p'),
    ],
  });
  G.applyAction(st2, 3, findAct(G.legalActions(st2, 3), 'discard', (a) => a.tile === m('9s')[0]));
  for (const s of st2.call.pending.slice()) {
    if (st2.phase !== 'call') break;
    const acts = G.legalActions(st2, s);
    G.applyAction(st2, s, acts.find((a) => a.type === 'ron') || { type: 'pass' });
  }
  eq(st2.result.winners.length, 1, '头跳只算第一家');
}

// ---------------------------------------------------------------------------
section('对局：立直与双立直');
{
  const st = G.createGame({ seed: 'double-riichi' });
  rig(st, {
    dealer: 0,
    turn: 0,
    discardCount: 0,
    anyCall: false,
    hands: [m('123m456p789s11z22z'), null, null, null],
    drawn: [m('3z')[0], null, null, null],
  });
  const riichiAct = G.legalActions(st, 0).find((a) => a.type === 'discard' && a.riichi);
  ok(!!riichiAct, '第一巡可以立直');
  G.applyAction(st, 0, riichiAct);
  eq(st.players[0].riichi, true, '立直成立');
  eq(st.players[0].doubleRiichi, true, '第一巡无人鸣牌 => 双立直');
  eq(st.riichiSticks, 1, '供托 +1000');

  const st2 = G.createGame({ seed: 'riichi-normal' });
  rig(st2, {
    dealer: 0,
    turn: 0,
    discardCount: 1,
    anyCall: true,
    hands: [m('123m456p789s11z22z'), null, null, null],
    drawn: [m('3z')[0], null, null, null],
  });
  const act2 = G.legalActions(st2, 0).find((a) => a.type === 'discard' && a.riichi);
  if (act2) {
    G.applyAction(st2, 0, act2);
    eq(st2.players[0].doubleRiichi, false, '有鸣牌后只是普通立直');
  }
}

// ---------------------------------------------------------------------------
section('对局：暗杠（含立直后限制）');
{
  // 未立直：四张同牌随时可暗杠
  const st = G.createGame({ seed: 'ankan' });
  rig(st, {
    dealer: 0,
    turn: 0,
    hands: [m('1111m234m567m789m'), null, null, null],
    drawn: [m('1s')[0], null, null, null],
  });
  const acts = G.legalActions(st, 0);
  ok(acts.some((a) => a.type === 'kan' && a.kanType === 'ankan' && a.kind === 0), '未立直可以暗杠');
  const before = st.players[0].hand.length;
  G.applyAction(st, 0, acts.find((a) => a.type === 'kan' && a.kanType === 'ankan' && a.kind === 0));
  eq(st.players[0].melds.length, 1, '暗杠后副露 +1');
  eq(st.players[0].melds[0].type, 'ankan', '记录为暗杠');
  eq(st.doraIndicators.length, 2, '杠后翻新宝牌');
  eq(st.players[0].hand.length, before - 4 + 1, '手牌 -4 +1（岭上）');

  // 立直后：听牌不变才允许；本例暗杠会改变听牌 → 禁止
  const st2 = G.createGame({ seed: 'riichi-ankan' });
  rig(st2, {
    dealer: 0,
    turn: 0,
    hands: [m('1111m234m567m789m'), null, null, null],
    drawn: [m('1s')[0], null, null, null],
  });
  st2.players[0].riichi = true;
  st2.players[0].riichiWaits = [0]; // 单骑 1m
  const acts2 = G.legalActions(st2, 0);
  ok(!acts2.some((a) => a.type === 'kan' && a.kanType === 'ankan' && a.kind === 0), '立直后听牌会变的暗杠禁止');
  ok(acts2.some((a) => a.type === 'discard'), '仍然可以正常打牌');
}

// ---------------------------------------------------------------------------
section('对局：半荘模式推进');
{
  const st = G.createGame({ seed: 'hanchan', config: { rounds: 2 } });
  st.phase = 'roundEnd';
  st.roundWind = 1;
  st.roundNumber = 4;
  st.dealer = 3;
  st.result = { dealerRepeat: false };
  G.nextRound(st);
  eq(st.phase, 'gameEnd', '南 4 局结束后终局');

  const st2 = G.createGame({ seed: 'hanchan2', config: { rounds: 2 } });
  st2.phase = 'roundEnd';
  st2.roundWind = 0;
  st2.roundNumber = 4;
  st2.dealer = 3;
  st2.result = { dealerRepeat: false };
  G.nextRound(st2);
  eq(st2.roundWind, 1, '东 4 局后进入南场');
  eq(st2.roundNumber, 1, '南 1 局');
  eq(st2.phase, 'discard', '半荘继续');

  const st3 = G.createGame({ seed: 'tonpu', config: { rounds: 1 } });
  st3.phase = 'roundEnd';
  st3.roundWind = 0;
  st3.roundNumber = 4;
  st3.dealer = 3;
  st3.result = { dealerRepeat: false };
  G.nextRound(st3);
  eq(st3.phase, 'gameEnd', '东风局东 4 局后终局');
}

// ---------------------------------------------------------------------------
section('对局：流局听牌料 / 抢杠 / 三家和了');
{
  // 荒牌流局：亲家听牌 -> 收 3000，其余各付 1000，亲家连庄
  const st = G.createGame({ seed: 'exhaust' });
  rig(st, {
    dealer: 0,
    turn: 0,
    discardCount: 0,
    hands: [
      m('123m456p789s111z2z'),
      m('1m4m7m1p4p7p1s4s7s2z3z4z5z'),
      m('1m4m7m1p4p7p1s4s7s2z3z4z5z'),
      m('1m4m7m1p4p7p1s4s7s2z3z4z5z'),
    ],
    drawn: [m('5s')[0], null, null, null],
    wall: [],
  });
  st.wallPos = 0;
  const disc = findAct(G.legalActions(st, 0), 'discard', (a) => a.tile === m('5s')[0]);
  ok(!!disc, '亲家可以打出 5s');
  G.applyAction(st, 0, disc);
  eq(st.result && st.result.drawType, 'exhausted', '荒牌流局');
  eq(st.result.deltas[0], 3000, '听牌亲家 +3000');
  eq(st.result.deltas[1], -1000, '未听牌 -1000');
  eq(st.result.dealerRepeat, true, '亲家听牌连庄');

  // 抢杠
  const st2 = G.createGame({ seed: 'chankan' });
  rig(st2, {
    dealer: 0,
    turn: 0,
    hands: [
      m('5m11z22z33z44z5z'),
      m('34m567m234p567p99s'),
      m('1m4m7m1p4p7p1s4s7s2z3z4z5z'),
      m('1m4m7m1p4p7p1s4s7s2z3z4z5z'),
    ],
    melds: [[{ type: 'pon', kind: 4, tiles: m('555m'), from: 2 }], null, null, null],
    drawn: [m('6z')[0], null, null, null],
  });
  const kakan = G.legalActions(st2, 0).find((a) => a.type === 'kan' && a.kanType === 'kakan');
  ok(!!kakan, '加杠动作存在');
  G.applyAction(st2, 0, kakan);
  eq(st2.phase, 'call', '加杠打开抢杠窗口');
  ok(G.legalActions(st2, 1).some((a) => a.type === 'ron'), '听牌家可抢杠');
  for (const s of st2.call.pending.slice()) {
    if (st2.phase !== 'call') break;
    const acts = G.legalActions(st2, s);
    G.applyAction(st2, s, acts.find((a) => a.type === 'ron') || { type: 'pass' });
  }
  const chankanWin = st2.result.winners[0];
  eq(chankanWin.seat, 1, '抢杠者和了');
  ok(chankanWin.yaku.some((y) => y.name === '抢杠'), '抢杠役成立');
  eq(st2.players[0].score < 25000, true, '加杠者付点');

  // 三家和了流局
  const st3 = G.createGame({ seed: 'sanchahou', config: { sanChahou: true } });
  rig(st3, {
    dealer: 0,
    turn: 3,
    hands: [
      m('234m567m234p567p9s'),
      m('123m456m789m123p9s'),
      m('234m345m456m678m9s'),
      m('9s1z2z3z4z5z6z7z1p2p3p4p5p'),
    ],
  });
  G.applyAction(st3, 3, findAct(G.legalActions(st3, 3), 'discard', (a) => a.tile === m('9s')[0]));
  for (const s of st3.call.pending.slice()) {
    if (st3.phase !== 'call') break;
    const acts = G.legalActions(st3, s);
    G.applyAction(st3, s, acts.find((a) => a.type === 'ron') || { type: 'pass' });
  }
  eq(st3.result.drawType, 'sanChahou', '三家和了流局');
  eq(st3.result.deltas.reduce((a, b) => a + b, 0), 0, '三家和不结算');
}

// ---------------------------------------------------------------------------
section('切り上げ満貫');
{
  eq(SCORE.basePoints(4, 30, 0), 1920, '4番30符 = 1920');
  eq(SCORE.basePoints(4, 30, 0, { kiriageMangan: true }), 2000, '切り上げ満貫开启 = 2000');
  eq(SCORE.basePoints(6, 30, 0), 3000, '6番 = 跳满');
}

// ---------------------------------------------------------------------------
section('摸切与手切');
{
  // 摸切：打出刚摸的那张
  const st = G.createGame({ seed: 'tsumogiri' });
  rig(st, {
    turn: 0, discardCount: 0,
    hands: [m('123m456p789s23s11z'), null, null, null],
    drawn: [m('5m')[0], null, null, null],
  });
  let r = G.applyAction(st, 0, { type: 'discard', tile: m('5m')[0], tsumogiri: true });
  ok(!r.error, '摸切执行成功', r.error);
  eq(st.players[0].river[0].tsumogiri, true, '打出刚摸的牌 = 摸切');
  eq(st.lastDiscard.tsumogiri, true, 'lastDiscard 记录摸切');

  // 手切：打出原有的牌
  const st2 = G.createGame({ seed: 'tedashi' });
  rig(st2, {
    turn: 0, discardCount: 0,
    hands: [m('123m456p789s23s11z'), null, null, null],
    drawn: [m('5m')[0], null, null, null],
  });
  r = G.applyAction(st2, 0, { type: 'discard', tile: m('1m')[0], tsumogiri: false });
  ok(!r.error, '手切执行成功', r.error);
  eq(st2.players[0].river[0].tsumogiri, false, '打出手里的牌 = 手切');

  // 手牌里有同款牌：由客户端显式声明区分
  const st3 = G.createGame({ seed: 'dup' });
  rig(st3, {
    turn: 0, discardCount: 0,
    hands: [m('55m234p678s111z23s'), null, null, null],
    drawn: [m('5m')[0], null, null, null],
  });
  G.applyAction(st3, 0, { type: 'discard', tile: m('5m')[0], tsumogiri: false });
  eq(st3.players[0].river[0].tsumogiri, false, '同款牌显式手切 = 手切');

  const st4 = G.createGame({ seed: 'dup2' });
  rig(st4, {
    turn: 0, discardCount: 0,
    hands: [m('55m234p678s111z23s'), null, null, null],
    drawn: [m('5m')[0], null, null, null],
  });
  G.applyAction(st4, 0, { type: 'discard', tile: m('5m')[0], tsumogiri: true });
  eq(st4.players[0].river[0].tsumogiri, true, '同款牌显式摸切 = 摸切');

  // 声明摸切但打出的不是刚摸的牌 → 仍判手切
  const st5 = G.createGame({ seed: 'fake' });
  rig(st5, {
    turn: 0, discardCount: 0,
    hands: [m('123m456p789s23s11z'), null, null, null],
    drawn: [m('5m')[0], null, null, null],
  });
  G.applyAction(st5, 0, { type: 'discard', tile: m('1m')[0], tsumogiri: true });
  eq(st5.players[0].river[0].tsumogiri, false, '谎报摸切时以实际牌为准');

  // 赤宝牌与普通牌同点数不同牌：摸赤5打普通5 → 手切
  const st6 = G.createGame({ seed: 'red5' });
  rig(st6, {
    turn: 0, discardCount: 0,
    hands: [m('55p234m678s111z23s'), null, null, null],
    drawn: [35, null, null, null], // 赤5p
  });
  G.applyAction(st6, 0, { type: 'discard', tile: m('5p')[0] });
  eq(st6.players[0].river[0].tsumogiri, false, '摸赤5打普通5 = 手切');

  // 鸣牌后没有摸牌，打出的必为手切
  const st7 = G.createGame({ seed: 'aftercall' });
  rig(st7, {
    turn: 0, discardCount: 3, anyCall: true,
    hands: [m('123m456p789s23s11z'), null, null, null],
    drawn: [null, null, null, null],
  });
  G.applyAction(st7, 0, { type: 'discard', tile: m('1m')[0] });
  eq(st7.players[0].river[0].tsumogiri, false, '未摸牌时打出必为手切');

  // 岭上摸牌后打出 → 摸切
  const st8 = G.createGame({ seed: 'rinshan' });
  rig(st8, {
    turn: 0, discardCount: 0,
    hands: [m('1111m234p678s111z'), null, null, null],
    drawn: [m('5s')[0], null, null, null],
  });
  r = G.applyAction(st8, 0, { type: 'kan', kanType: 'ankan', kind: m('1m')[0] });
  ok(!r.error, '暗杠执行成功', r.error);
  ok(st8.players[0].drawn !== null, '杠后岭上摸牌');
  const rinshan = st8.players[0].drawn;
  G.applyAction(st8, 0, { type: 'discard', tile: rinshan, tsumogiri: true });
  const last = st8.players[0].river[st8.players[0].river.length - 1];
  eq(last.tsumogiri, true, '岭上摸牌打出 = 摸切');

  // 立直宣言摸切：两个标记同时成立
  const st9 = G.createGame({ seed: 'riichi-tsumogiri' });
  rig(st9, {
    turn: 0, discardCount: 0,
    hands: [m('123m456p789s23s11z'), null, null, null],
    drawn: [m('4z')[0], null, null, null],
  });
  r = G.applyAction(st9, 0, { type: 'discard', tile: m('4z')[0], riichi: true, tsumogiri: true });
  ok(!r.error, '立直宣言摸切执行成功', r.error);
  eq(st9.players[0].river[0].tsumogiri, true, '立直宣言牌可同时是摸切');
  eq(st9.players[0].river[0].riichi, true, '立直宣言标记同时成立');
}

// ---------------------------------------------------------------------------
section('多 seed 自对弈不变式');
{
  const T2 = T;

  function rng(seed) {
    let s = seed;
    return () => {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      return s / 0x7fffffff;
    };
  }

  function runGame(seed) {
    const st = G.createGame({ seed });
    const rand = rng(seed.length * 7919 + 13);
    let steps = 0;
    while (st.phase !== 'gameEnd' && steps < 30000) {
      steps++;
      if (st.phase === 'roundEnd') {
        G.nextRound(st);
        continue;
      }
      if (st.phase === 'call') {
        for (const s of st.call.pending.slice()) {
          if (st.phase !== 'call') break;
          if (st.call.claims[s] !== undefined) continue;
          const acts = G.legalActions(st, s);
          const ron = acts.find((a) => a.type === 'ron');
          let choice = ron || acts.find((a) => a.type === 'pass');
          if (!ron) {
            const aggr = acts.filter((a) => ['pon', 'chi', 'kan'].includes(a.type));
            if (aggr.length && rand() < 0.5) choice = aggr[Math.floor(rand() * aggr.length)];
          }
          const r = G.applyAction(st, s, choice);
          if (r.error) throw new Error(`call seat ${s}: ${r.error}`);
        }
        continue;
      }
      const seat = st.turn;
      const acts = G.legalActions(st, seat);
      if (!acts.length) throw new Error(`seat ${seat} 无合法动作`);
      const tsumo = acts.find((a) => a.type === 'tsumo');
      const kans = acts.filter((a) => a.type === 'kan');
      const riichis = acts.filter((a) => a.type === 'discard' && a.riichi);
      const discards = acts.filter((a) => a.type === 'discard');
      let choice;
      if (tsumo) choice = tsumo;
      else if (kans.length && rand() < 0.4) choice = kans[0];
      else if (riichis.length && rand() < 0.6) choice = riichis[Math.floor(rand() * riichis.length)];
      else if (discards.length) choice = discards[Math.floor(rand() * discards.length)];
      else choice = acts[0];

      // 出牌前的不变式：手牌张数 = 14 - 3*副露数
      const p = st.players[seat];
      if (choice.type === 'discard') {
        if (p.hand.length !== 14 - 3 * p.melds.length) {
          throw new Error(`seat ${seat} 手牌 ${p.hand.length} 张异常（副露 ${p.melds.length}）`);
        }
      }
      const r = G.applyAction(st, seat, choice);
      if (r.error) throw new Error(`seat ${seat}: ${r.error} @ ${JSON.stringify(choice)}`);
    }
    if (st.phase !== 'gameEnd') throw new Error('超时未终局');
    const total = st.players.reduce((a, p) => a + p.score, 0);
    if (total !== 100000) throw new Error(`点数不守恒 ${total}`);
    return steps;
  }

  let okCount = 0;
  for (let i = 0; i < 24; i++) {
    const seed = 'auto-' + i;
    try {
      runGame(seed);
      okCount++;
    } catch (e) {
      failures.push(`自对弈 ${seed}: ${e.message}`);
      console.log('  ✗ 自对弈 ' + seed + ': ' + e.message);
    }
  }
  eq(okCount, 24, '24 个 seed 全部跑完且点数守恒');

  // 同一 seed 可复现
  const a = runGame('repro');
  const b = runGame('repro');
  eq(a, b, '同 seed 步数可复现');
}

// ---------------------------------------------------------------------------
console.log('\n================================');
console.log(`通过 ${pass} 项，失败 ${failures.length} 项`);
if (failures.length) {
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log('全部通过');
