'use strict';

/**
 * 端到端测试：4 个 WebSocket 客户端打完一局东风局
 * 运行：node test/e2e.test.js
 */

const { createServer } = require('../server/index');
const { connect } = require('../server/ws');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(msg) {
  console.log('  ✗ ' + msg);
  process.exitCode = 1;
}

(async () => {
  const app = createServer({
    config: { rounds: 1, callTimeoutMs: 4000, turnTimeoutMs: 4000, roundEndDelay: 30 },
  });
  const port = await app.listen(0);
  const url = (i) => `ws://127.0.0.1:${port}/ws?room=e2e&name=p${i}`;

  const clients = [];
  const state = { views: 0, ended: false, scores: null, seats: new Set(), leak: false, errors: [] };

  for (let i = 0; i < 4; i++) {
    const conn = await connect(url(i));
    clients.push(conn);
    let lastTick = -1;
    conn.onMessage((text) => {
      let msg;
      try {
        msg = JSON.parse(text);
      } catch (e) {
        return;
      }
      if (msg.type === 'error') state.errors.push(msg.message);
      if (msg.type !== 'view') return;
      const v = msg.view;
      state.views++;
      state.seats.add(v.you.seat);

      // 手牌泄漏检查：别人的手牌只能看到张数
      for (const p of v.players) {
        if (p.hand !== undefined) state.leak = true;
      }
      if (v.you.hand.length > 14) state.leak = true;

      if (v.phase === 'gameEnd') {
        if (!state.ended) {
          state.ended = true;
          state.scores = v.players.map((p) => p.score);
        }
        return;
      }

      const legal = v.you.legal || [];
      if (!legal.length) return;
      if (v.decisionTick === lastTick) return;
      lastTick = v.decisionTick;

      const pick =
        legal.find((a) => a.type === 'tsumo') ||
        legal.find((a) => a.type === 'ron') ||
        legal.find((a) => a.type === 'kan') ||
        legal.find((a) => a.type === 'pon') ||
        legal.find((a) => a.type === 'chi') ||
        legal.find((a) => a.type === 'pass') ||
        legal.find((a) => a.type === 'discard' && a.tile === v.you.drawn) ||
        legal.find((a) => a.type === 'discard') ||
        legal[0];
      conn.send({ type: 'action', action: pick });
    });
  }

  // 等待终局（最多 90 秒）
  const deadline = Date.now() + 90000;
  while (!state.ended && Date.now() < deadline) await sleep(50);

  console.log('[E2E]');
  if (!state.ended) fail('对局未在 90 秒内结束');
  else {
    console.log('  终局点数:', state.scores.join(' / '));
    const sum = state.scores.reduce((a, b) => a + b, 0);
    if (sum !== 100000) fail('点数不守恒: ' + sum);
    else console.log('  ✓ 点数守恒 100000');
  }
  if (state.seats.size !== 4) fail('座位数不是 4');
  else console.log('  ✓ 四个客户端各占一座');
  if (state.leak) fail('检测到手牌泄漏');
  else console.log('  ✓ 无手牌泄漏');
  if (state.views < 50) fail('视图推送过少: ' + state.views);
  else console.log('  ✓ 视图推送 ' + state.views + ' 次');
  if (state.errors.length) fail('服务端报错: ' + state.errors.slice(0, 3).join(' | '));
  else console.log('  ✓ 无非法操作');

  for (const c of clients) c.close();
  await app.close();
  await sleep(50);

  if (process.exitCode) {
    console.log('\nE2E 失败');
    process.exit(1);
  }
  console.log('\nE2E 全部通过');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
