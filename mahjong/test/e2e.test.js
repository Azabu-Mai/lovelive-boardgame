// 端到端测试：起服务端 + 4 个 WebSocket 客户端，用真实的 legalActions 打完一局東風
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

const PORT = 8899;
const URL = `ws://127.0.0.1:${PORT}`;

function fail(msg) {
  console.error('FAIL', msg);
  process.exitCode = 1;
}

const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

server.stderr.on('data', (b) => console.error('[server]', b.toString().trim()));

const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('服务端启动超时')), 8000);
  server.stdout.on('data', (b) => {
    const s = b.toString();
    if (s.includes('已启动')) {
      clearTimeout(timer);
      resolve();
    }
  });
});

class Client {
  constructor(name) {
    this.name = name;
    this.seat = -1;
    this.token = '';
    this.code = '';
    this.lastActedSeq = -1;
    this.lastTick = -1;
    this.view = null;
    this.lobby = null;
    this.done = false;
    this.errors = [];
    this.seenOtherHands = false;
    this.handsSeen = new Set();
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(URL);
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => this.onMessage(JSON.parse(raw.toString())));
    });
  }

  send(type, data = {}) {
    this.ws.send(JSON.stringify({ v: 1, type, data }));
  }

  onMessage(msg) {
    const d = msg.data || {};
    switch (msg.type) {
      case 'room.joined':
        this.seat = d.seat;
        this.token = d.token;
        this.code = d.code;
        break;
      case 'lobby':
        this.lobby = d;
        break;
      case 'state':
        this.view = d;
        // 安全断言：视图里不能出现他人手牌
        for (const p of d.players) {
          if ('hand' in p) this.seenOtherHands = true;
        }
        if (!('hand' in (d.you || {}))) this.seenOtherHands = true;
        this.handsSeen.add(d.you.hand.length);
        this.maybeAct(msg.seq);
        break;
      case 'event':
        if (d.type === 'game.end') this.done = true;
        break;
      case 'error':
        this.errors.push(d);
        break;
      default:
        break;
    }
  }

  maybeAct(seq) {
    const v = this.view;
    if (!v || !v.you.actions || !v.you.actions.length) return;
    if (v.tick === this.lastTick) return;
    const action = choose(v);
    if (!action) return;
    this.lastTick = v.tick;
    this.send('act', { action });
  }
}

function choose(v) {
  const acts = v.you.actions;
  const tsumo = acts.find((a) => a.type === 'tsumo');
  if (tsumo) return tsumo;
  const ron = acts.find((a) => a.type === 'ron');
  if (ron) return ron;

  const calls = acts.filter((a) => a.type === 'pon' || a.type === 'chi');
  if (calls.length && Math.random() < 0.2) return calls[0];
  const kan = acts.find((a) => a.type === 'kan');
  if (kan && Math.random() < 0.2) return kan;

  const hasDiscard = acts.some((a) => a.type === 'discard');
  if (!hasDiscard) return acts.find((a) => a.type === 'pass') || null;

  const riichis = acts.filter((a) => a.type === 'riichi');
  if (riichis.length && Math.random() < 0.6) return riichis[0];

  const discards = acts.filter((a) => a.type === 'discard');
  return discards[Math.floor(Math.random() * discards.length)];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await ready;
  console.log('· 服务端已启动');

  const names = ['小鸟', '真姬', '凛', '花阳'];
  const clients = names.map((n) => new Client(n));
  for (const c of clients) await c.connect();
  console.log('· 4 个客户端已连接');

  clients[0].send('room.create', {
    name: names[0],
    config: {
      mode: 'tonpuu', animMaxMs: 150, callWindowMs: 1200, turnTimeoutMs: 4000,
    },
  });
  await sleep(200);

  const code = clients[0].code;
  if (!code) throw new Error('创建房间失败');
  console.log('· 房间码', code);

  for (let i = 1; i < 4; i++) {
    clients[i].send('room.join', { name: names[i], code });
    await sleep(120);
  }

  for (const c of clients) c.send('room.ready', { ready: true });
  await sleep(250);
  clients[0].send('game.start');
  console.log('· 已开局，开始自动打牌…');

  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    if (clients.every((c) => c.done)) break;
    await sleep(100);
  }

  const finished = clients.every((c) => c.done);
  if (finished) console.log('· 对局正常结束（game.end）');
  else fail('对局未在 180 秒内结束');

  // 断言
  if (clients.some((c) => c.seenOtherHands)) fail('检测到他人手牌泄漏');
  else console.log('ok  没有他人手牌泄漏');

  const bad = clients.filter((c) => c.errors.length);
  if (bad.length) {
    fail(`收到协议错误：${bad.map((c) => `${c.name}:${JSON.stringify(c.errors[0])}`).join(' / ')}`);
  } else console.log('ok  无协议错误');

  const seats = clients.map((c) => c.seat).sort();
  if (JSON.stringify(seats) === '[0,1,2,3]') console.log('ok  四人座位分配正确');
  else fail(`座位异常 ${JSON.stringify(seats)}`);

  for (const c of clients) {
    const sizes = [...c.handsSeen].sort();
    if (sizes.some((n) => n > 14 || n < 1)) fail(`${c.name} 手牌张数异常 ${sizes.join(',')}`);
  }

  return finished;
}

main()
  .then((okFlag) => {
    console.log(okFlag && !process.exitCode ? '\n结果：E2E 通过' : '\n结果：E2E 失败');
  })
  .catch((e) => {
    fail(e.message);
  })
  .finally(() => {
    server.kill('SIGTERM');
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  });
