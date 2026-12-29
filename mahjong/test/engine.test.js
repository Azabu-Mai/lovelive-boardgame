// 引擎测试：役种/点数单元测试 + 贪心自对弈回归
import { evaluateWin } from '../shared/engine/yaku.js';
import { computePayments } from '../shared/engine/score.js';
import { counts34, tileToIndex } from '../shared/engine/tiles.js';
import { isTenpai, waitIndices, shanten } from '../shared/engine/shanten.js';
import { makeConfig } from '../shared/config.js';
import {
  createGame, startRound, legalActions, applyAction, resolveCallWindow, PHASE,
} from '../shared/engine/game.js';

let failed = 0;
let passed = 0;

function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok   ${name}`); return; }
  failed += 1; console.log(`  FAIL ${name}\n       expected ${e}\n       actual   ${a}`);
}

function ok(name, cond) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}`); }
}

const H = (s) => s.trim().split(/\s+/).filter(Boolean);
const baseCtx = {
  tsumo: false, seatWind: 27, roundWind: 27,
};

// ------------------------------------------------------------
console.log('\n[1] 役种与符');
{
  const ev = evaluateWin({
    hand: H('7z 7z 7z 1m 2m 3m 4m 5m 6m 7p 8p 9p 5s 5s'),
    melds: [],
    winTile: '3m',
    ctx: { ...baseCtx, riichi: true },
  });
  const names = ev.yaku.map((y) => y.name);
  ok('役牌·中 + 立直', names.includes('役牌·中') && names.includes('立直'));
  check('番数', ev.han, 2);
  check('符数（40符）', ev.fu, 40);
}
{
  const ev = evaluateWin({
    hand: H('1m 2m 3m 4m 5m 6m 2p 3p 4p 7p 8p 9p 5s 5s'),
    melds: [],
    winTile: '2p',
    ctx: { ...baseCtx, riichi: true },
  });
  const names = ev.yaku.map((y) => y.name);
  ok('平和成立', names.includes('平和'));
  check('番数（立直+平和）', ev.han, 2);
  check('符数（平和荣和30符）', ev.fu, 30);
}
{
  const ev = evaluateWin({
    hand: H('1m 1m 3m 3m 5p 5p 7p 7p 2s 2s 9s 9s 1z 1z'),
    melds: [],
    winTile: '1z',
    ctx: { ...baseCtx, riichi: true },
  });
  ok('七对子成立', ev.yaku.some((y) => y.name === '七对子'));
  check('番数（立直+七对子）', ev.han, 3);
  check('符数', ev.fu, 25);
}
{
  const ev = evaluateWin({
    hand: H('1m 9m 1p 9p 1s 9s 1z 2z 3z 4z 5z 6z 7z 1m'),
    melds: [], winTile: '1m', ctx: { ...baseCtx },
  });
  ok('国士无双（役满）', ev.yakumanCount === 1 && ev.yaku[0].name === '国士无双');
}
{
  const ev = evaluateWin({
    hand: H('6m 7m 8m 2p 3p 4p 5s 6s 7s 3s 3s'),
    melds: [{ type: 'chi', tiles: ['2m', '3m', '4m'], called: '2m', from: 1 }],
    winTile: '8m',
    ctx: { ...baseCtx },
  });
  const names = ev.yaku.map((y) => y.name);
  ok('副露断幺九', names.includes('断幺九'));
  ok('副露无平和/立直', !names.includes('平和') && !names.includes('立直'));
}
{
  // 计算符：中暗刻 40 符（2番40符 = 2600）
  const pay = computePayments({ han: 2, fu: 40, tsumo: false, dealer: false });
  check('子家 2番40符 荣和', pay.ron, 2600);
}

// ------------------------------------------------------------
console.log('\n[2] 点数');
{
  check('子家 3番30符 荣和', computePayments({ han: 3, fu: 30, tsumo: false, dealer: false }).ron, 3900);
  check('子家 2番25符 荣和', computePayments({ han: 2, fu: 25, tsumo: false, dealer: false }).ron, 1600);
  check('子家 役满 荣和', computePayments({ han: 13, fu: 25, yakumanCount: 1, tsumo: false, dealer: false }).ron, 32000);
  check('亲家 役满 荣和', computePayments({ han: 13, fu: 25, yakumanCount: 1, tsumo: false, dealer: true }).ron, 48000);
  const t = computePayments({ han: 4, fu: 30, tsumo: true, dealer: false });
  check('子家 4番30符 自摸（亲3900/子2000）', [t.dealerPay, t.childPay], [3900, 2000]);
  const t2 = computePayments({ han: 5, fu: 30, tsumo: true, dealer: true });
  check('亲家 满贯 自摸（每家4000）', t2.each, 4000);
}

// ------------------------------------------------------------
console.log('\n[3] 听牌');
{
  const c = counts34(H('1m 2m 3m 4m 5m 6m 7m 8m 9m 1p 2p 3p 1s'));
  ok('听 1s（1 种）', isTenpai(c) && waitIndices(c).length === 1);
  const c2 = counts34(H('1m 4m 7m 2p 5p 8p 3s 6s 9s 1z 2z 4z 6z'));
  ok('烂牌不听', !isTenpai(c2));
}

// ------------------------------------------------------------
console.log('\n[4] 贪心自对弈（东風局）');

// 保向听的出牌选择
function chooseDiscard(state, seat, acts) {
  const p = state.players[seat];
  const discards = acts.filter((a) => a.type === 'discard');
  if (!discards.length) return acts[0];
  const counts = counts34(p.hand);
  let bestScore = Infinity;
  let best = [];
  for (const d of discards) {
    const c = counts.slice();
    c[tileToIndex(d.tile)] -= 1;
    const s = shanten(c, p.melds.length);
    const i = tileToIndex(d.tile);
    const isolated = (i >= 27 || i % 9 === 0 || i % 9 === 8) ? -0.5 : 0;
    const score = s + isolated;
    if (score < bestScore) { bestScore = score; best = [d]; } else if (score === bestScore) best.push(d);
  }
  return best[Math.floor(Math.random() * best.length)];
}

function playGame(seed) {
  const state = createGame(makeConfig({ mode: 'tonpuu' }), seed);
  let steps = 0;
  let rounds = 0;
  const stats = { agari: 0, ryuukyoku: 0, tsumo: 0, ron: 0, yaku: {} };

  const assertInvariant = () => {
    const total = state.players.reduce((a, p) => a + p.score, 0) + state.round.riichiSticks * 1000;
    if (total !== 100000) throw new Error(`点数守恒失败 ${total}（seed ${seed}）`);
    for (const p of state.players) {
      const n = p.hand.length + 3 * p.melds.length;
      if (n !== 13 && n !== 14) throw new Error(`手牌张数异常 ${n} seat ${p.seat}（seed ${seed}）`);
    }
  };

  startRound(state);
  rounds += 1;

  while (state.phase !== PHASE.GAME_END) {
    steps += 1;
    if (steps > 80000) throw new Error(`对局未终止 seed=${seed}`);

    if (state.phase === PHASE.ROUND_END) {
      assertInvariant();
      if (state.result.type === 'agari') {
        stats.agari += 1;
        for (const w of state.result.winners) {
          if (w.tsumo) stats.tsumo += 1; else stats.ron += 1;
          for (const y of w.yaku) stats.yaku[y.name] = (stats.yaku[y.name] || 0) + 1;
        }
      } else stats.ryuukyoku += 1;
      startRound(state);
      rounds += 1;
      continue;
    }

    if (state.phase === PHASE.CALL) {
      const cw = state.callWindow;
      const pending = cw
        ? Object.keys(cw.options).map(Number).find((s) => !cw.responses[s])
        : undefined;
      if (pending === undefined) { resolveCallWindow(state); continue; }
      const acts = legalActions(state, pending);
      if (!acts.length) { resolveCallWindow(state); continue; }

      const ron = acts.find((a) => a.type === 'ron');
      if (ron) { applyAction(state, pending, ron); continue; }

      const melds = acts.filter((a) => a.type !== 'pass');
      if (melds.length && Math.random() < 0.15) {
        applyAction(state, pending, melds[0]);
        continue;
      }
      applyAction(state, pending, { type: 'pass' });
      continue;
    }

    if (state.phase === PHASE.DISCARD) {
      const seat = state.turn;
      const acts = legalActions(state, seat);
      if (!acts.length) throw new Error(`无合法动作 seat=${seat}（seed ${seed}）`);

      const tsumo = acts.find((a) => a.type === 'tsumo');
      if (tsumo) { applyAction(state, seat, tsumo); continue; }

      const riichis = acts.filter((a) => a.type === 'riichi');
      if (riichis.length && Math.random() < 0.75) {
        applyAction(state, seat, riichis[Math.floor(Math.random() * riichis.length)]);
        continue;
      }
      const kan = acts.find((a) => a.type === 'kan');
      if (kan && Math.random() < 0.25) { applyAction(state, seat, kan); continue; }

      const r = applyAction(state, seat, chooseDiscard(state, seat, acts));
      if (r.error) throw new Error(`非法动作 ${r.error.msg}（seed ${seed}）`);
      continue;
    }

    throw new Error(`未知阶段 ${state.phase}（seed ${seed}）`);
  }

  assertInvariant();
  return {
    rounds, steps, stats, ranking: state.ranking,
  };
}

let totalRounds = 0;
let totalAgari = 0;
const allYaku = {};
for (let seed = 1; seed <= 12; seed++) {
  try {
    const r = playGame(seed);
    totalRounds += r.rounds;
    totalAgari += r.stats.agari;
    for (const [k, v] of Object.entries(r.stats.yaku)) allYaku[k] = (allYaku[k] || 0) + v;
    ok(`seed ${seed}: ${r.rounds} 局 / 和牌 ${r.stats.agari}（自摸 ${r.stats.tsumo} 荣和 ${r.stats.ron}）/ 流局 ${r.stats.ryuukyoku}`,
      r.ranking.length === 4 && r.ranking[0].place === 1);
  } catch (e) {
    failed += 1;
    console.log(`  FAIL seed ${seed}: ${e.message}`);
  }
}
ok(`和牌率合理（${totalAgari}/${totalRounds} 局）`, totalAgari / totalRounds > 0.3);
console.log('  役种统计：', Object.entries(allYaku)
  .sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join('  '));

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed > 0) process.exit(1);
