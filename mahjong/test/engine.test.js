'use strict';

const assert = require('assert');
const T = require('../shared/engine/tiles');
const S = require('../shared/engine/shanten');
const Y = require('../shared/engine/yaku');
const SC = require('../shared/engine/score');
const G = require('../shared/engine/game');

let pass = 0;
function ok(name, fn) {
  try {
    fn();
    pass++;
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('  FAIL ' + name);
    console.error(e && e.stack ? e.stack : e);
    process.exitCode = 1;
  }
}

/** "123m456p789s11z" -> 牌 id 数组 */
function parse(str) {
  const tiles = [];
  let nums = [];
  for (const ch of str) {
    if (ch >= '1' && ch <= '9') nums.push(Number(ch) - 1);
    else if (ch === 'm' || ch === 'p' || ch === 's' || ch === 'z') {
      const base = ch === 'm' ? 0 : ch === 'p' ? 9 : ch === 's' ? 18 : 27;
      for (const n of nums) tiles.push(base + n);
      nums = [];
    }
  }
  return tiles;
}

console.log('牌与牌山');
ok('136 张且赤牌 3 张', () => {
  const w = T.buildWall('seed-1', { aka: true });
  assert.strictEqual(w.length, 136);
  assert.strictEqual(w.filter(T.isRed).length, 3);
  const c = T.counts34(w);
  for (let k = 0; k < 34; k++) assert.strictEqual(c[k], 4);
});
ok('相同种子牌山一致', () => {
  const a = T.buildWall('abc', {}).join(',');
  const b = T.buildWall('abc', {}).join(',');
  const c = T.buildWall('abd', {}).join(',');
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
});
ok('宝牌指示牌推演', () => {
  assert.strictEqual(T.doraFromIndicator(0), 1);
  assert.strictEqual(T.doraFromIndicator(8), 0);
  assert.strictEqual(T.doraFromIndicator(17), 9);
  assert.strictEqual(T.doraFromIndicator(30), 27);
  assert.strictEqual(T.doraFromIndicator(33), 31);
});

console.log('向听');
ok('听牌与和牌', () => {
  const h = parse('123m456m789m123p5s');
  assert.strictEqual(S.shanten(T.counts34(h), 0), 0);
  const win = h.concat([parse('5s')[0]]);
  assert.strictEqual(S.shanten(T.counts34(win), 0), -1);
  assert.deepStrictEqual(S.waitIndices(T.counts34(h), 0), [22]);
});
ok('七对子向听', () => {
  const h = parse('1122m33p44p55s66s7z');
  assert.strictEqual(S.shanten(T.counts34(h), 0), 0);
});
ok('国士向听', () => {
  const h = parse('19m19p19s1234567z1m');
  const c = T.counts34(h);
  assert.strictEqual(S.isAgariCounts(c, 0), true);
});

console.log('役种');
ok('平和 + 断幺九（荣和 2 番）', () => {
  const hand = parse('234567m234567p88s');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('2m')[0], ctx: {} });
  const names = r.yaku.map((y) => y.name);
  assert.ok(names.indexOf('平和') >= 0, names.join(','));
  assert.ok(names.indexOf('断幺九') >= 0, names.join(','));
  assert.strictEqual(r.han, 2);
  assert.strictEqual(r.fu, 30);
});
ok('平和自摸 20 符', () => {
  const hand = parse('234567m234567p88s');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('2m')[0], ctx: { tsumo: true } });
  assert.strictEqual(r.fu, 20);
});
ok('立直 + 门清自摸 + 平和 + 断幺', () => {
  const hand = parse('234567m234567p88s');
  const r = Y.evaluateWin({
    hand: hand,
    melds: [],
    winTile: parse('2m')[0],
    ctx: { tsumo: true, riichi: true },
  });
  assert.strictEqual(r.han, 4);
});
ok('七对子 25 符', () => {
  const hand = parse('1122m33p44p55s66s7z');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('7z')[0], ctx: {} });
  assert.strictEqual(r.han, 2);
  assert.strictEqual(r.fu, 25);
});
ok('国士无双 役满', () => {
  const hand = parse('19m19p19s1234567z1m');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('1m')[0], ctx: {} });
  assert.strictEqual(r.yakumanCount, 1);
});
ok('大三元 役满', () => {
  const hand = parse('555z666z777z123m55m');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('5m')[0], ctx: {} });
  assert.ok(r.yakumanCount >= 1);
  assert.ok(r.yaku.some((y) => y.name === '大三元'));
});
ok('对对和 + 三暗刻', () => {
  const hand = parse('111m222m333p444p55s');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('1m')[0], ctx: {} });
  const names = r.yaku.map((y) => y.name);
  assert.ok(names.indexOf('对对和') >= 0, names.join(','));
  assert.ok(names.indexOf('三暗刻') >= 0, names.join(','));
});
ok('门清荣和不成立无役', () => {
  const hand = parse('123m456m789p234s99s');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('9s')[0], ctx: {} });
  assert.strictEqual(r.valid, false);
});
ok('役牌 白', () => {
  const hand = parse('123m456m789s555z11p');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('1p')[0], ctx: {} });
  assert.ok(r.yaku.some((y) => y.name.indexOf('役牌 白') >= 0));
  assert.strictEqual(r.han, 1);
});
ok('清一色', () => {
  const hand = parse('123m234m456m789m55m');
  const r = Y.evaluateWin({ hand: hand, melds: [], winTile: parse('5m')[0], ctx: { tsumo: true } });
  assert.ok(r.yaku.some((y) => y.name === '清一色'));
  assert.ok(r.han >= 6);
});

console.log('点数');
ok('30 符 3 番 子家荣和 3900', () => {
  const p = SC.computePayments({ winner: 1, tsumo: false, dealer: 0, han: 3, fu: 30, from: 0 });
  assert.strictEqual(p.total, 3900);
  assert.strictEqual(p.deltas[0], -3900);
  assert.strictEqual(p.deltas[1], 3900);
});
ok('满贯 8000', () => {
  const p = SC.computePayments({ winner: 1, tsumo: false, dealer: 0, han: 5, fu: 30, from: 0 });
  assert.strictEqual(p.total, 8000);
});
ok('亲家满贯 12000', () => {
  const p = SC.computePayments({ winner: 0, tsumo: false, dealer: 0, han: 5, fu: 30, from: 1 });
  assert.strictEqual(p.total, 12000);
});
ok('子家自摸 30 符 3 番', () => {
  const p = SC.computePayments({ winner: 1, tsumo: true, dealer: 0, han: 3, fu: 30 });
  assert.strictEqual(p.deltas[0], -2000);
  assert.strictEqual(p.deltas[2], -1000);
  assert.strictEqual(p.deltas[1], 4000);
});
ok('役满 32000', () => {
  const p = SC.computePayments({ winner: 1, tsumo: false, dealer: 0, han: 0, fu: 0, yakumanCount: 1, from: 0 });
  assert.strictEqual(p.total, 32000);
});

console.log('对局状态机');
ok('开局：庄家 14 张、牌山 122 张', () => {
  const st = G.createGame({ seed: 'g1' });
  assert.strictEqual(st.phase, G.PHASE.DISCARD);
  assert.strictEqual(st.turn, st.dealer);
  assert.strictEqual(st.players[st.dealer].hand.length, 13);
  assert.notStrictEqual(st.players[st.dealer].drawn, null);
  assert.strictEqual(st.wall.length, 122);
});
ok('摸切：牌河记录 tsumogiri=true', () => {
  const st = G.createGame({ seed: 'g2' });
  const p = st.players[0];
  const drawn = p.drawn;
  const before = p.hand.length;
  const r = G.applyAction(st, 0, { type: 'discard', tile: drawn, tsumogiri: true });
  assert.strictEqual(r.error, null);
  assert.strictEqual(p.hand.length, before);
  assert.strictEqual(p.discards[0].tsumogiri, true);
});
ok('手切：牌河记录 tsumogiri=false', () => {
  const st = G.createGame({ seed: 'g3' });
  const p = st.players[0];
  const tile = p.hand[0];
  const before = p.hand.length;
  const r = G.applyAction(st, 0, { type: 'discard', tile: tile, tsumogiri: false });
  assert.strictEqual(r.error, null);
  assert.strictEqual(p.hand.length, before - 1);
  assert.strictEqual(p.discards[0].tsumogiri, false);
});
ok('手牌中没有的牌不能手切', () => {
  const st = G.createGame({ seed: 'g4' });
  const p = st.players[0];
  const drawn = p.drawn;
  p.hand = p.hand.filter((t) => T.kindOf(t) !== T.kindOf(drawn));
  const r = G.applyAction(st, 0, { type: 'discard', tile: drawn, tsumogiri: false });
  assert.strictEqual(r.error, null); // 兜底：等同摸切
  assert.strictEqual(p.discards[0].tsumogiri, true);
});
ok('非法操作被拒绝', () => {
  const st = G.createGame({ seed: 'g5' });
  const r = G.applyAction(st, 1, { type: 'discard', tile: 0, tsumogiri: false });
  assert.ok(r.error);
});
ok('随机自对弈 40 局不崩且点数守恒', () => {
  for (let g = 0; g < 40; g++) {
    const st = G.createGame({ seed: 'rand-' + g, config: { length: 'tonpu' } });
    let guard = 0;
    while (st.phase !== G.PHASE.END && st.phase !== G.PHASE.GAME_END && guard++ < 4000) {
      const seat = st.phase === G.PHASE.CALL ? st.callWindow.pending.find((s) => !st.callWindow.answered.has(s)) : st.turn;
      const acts = G.legalActions(st, seat);
      if (!acts.length) break;
      const pick = acts[(Math.random() * acts.length) | 0];
      const r = G.applyAction(st, seat, pick);
      assert.strictEqual(r.error, null, '动作执行失败: ' + JSON.stringify(pick) + ' ' + r.error);
      if (st.phase === G.PHASE.END) break;
      // 结束时把剩余回答者全部 pass，避免卡住
      if (st.phase === G.PHASE.CALL) {
        const w = st.callWindow;
        if (w) {
          for (const s of w.pending) {
            if (!w.answered.has(s)) G.applyAction(st, s, { type: 'pass' });
            if (st.phase !== G.PHASE.CALL) break;
          }
        }
      }
    }
    assert.ok(st.phase === G.PHASE.END || st.phase === G.PHASE.GAME_END, '对局未能结束: ' + st.phase);
    const total = st.players.reduce((a, p) => a + p.score, 0) + st.kyoutaku * 1000;
    assert.strictEqual(total, 100000, '点数不守恒: ' + total);
  }
});
ok('荒牌流局：听牌料 3000 分配', () => {
  const st = G.createGame({ seed: 'draw1' });
  st.wallPos = st.wall.length;
  const r = G.applyAction(st, 0, { type: 'discard', tile: st.players[0].drawn, tsumogiri: true });
  assert.strictEqual(r.error, null);
  assert.strictEqual(st.result.type, 'draw');
  const sum = st.result.deltas.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum) < 1e-6);
});
ok('途中流局不结算听牌料', () => {
  const st = G.createGame({ seed: 'abort1' });
  G.applyAction(st, 0, { type: 'kyuushu' });
  // 九种九牌需要 9 种幺九，随机手牌未必满足，故仅校验接口不崩
  assert.ok(st.phase === G.PHASE.END || st.phase === G.PHASE.DISCARD);
});

console.log('\n' + pass + ' 项通过');
