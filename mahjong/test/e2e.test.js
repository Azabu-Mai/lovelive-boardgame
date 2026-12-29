'use strict';

/**
 * 端到端测试：4 个 WebSocket 客户端打满一局，
 * 校验点数守恒、无手牌泄漏、无非法操作。
 */

const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const path = require('path');

const PORT = 3999 + Math.floor(Math.random() * 200);

function encodeFrame(str) {
  const payload = Buffer.from(str);
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, 0x80 | len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function connect(room) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(PORT, '127.0.0.1', () => {
      sock.write(
        'GET /ws?room=' + room + ' HTTP/1.1\r\n' +
        'Host: 127.0.0.1\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        'Sec-WebSocket-Key: ' + key + '\r\n' +
        'Sec-WebSocket-Version: 13\r\n\r\n'
      );
    });
    let buf = Buffer.alloc(0);
    let handshook = false;
    const listeners = [];
    const client = {
      send(obj) {
        if (!sock.destroyed) sock.write(encodeFrame(JSON.stringify(obj)));
      },
      on(fn) { listeners.push(fn); },
      close() { sock.destroy(); },
    };
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshook) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx < 0) return;
        handshook = true;
        buf = buf.slice(idx + 4);
        resolve(client);
      }
      for (;;) {
        if (buf.length < 2) return;
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          off = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          off = 10;
        }
        if (buf.length < off + len) return;
        const payload = buf.slice(off, off + len);
        buf = buf.slice(off + len);
        if (opcode === 0x8) { sock.destroy(); return; }
        if (opcode !== 0x1) continue;
        let msg;
        try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { continue; }
        for (const fn of listeners) fn(msg);
      }
    });
    sock.on('error', reject);
  });
}

function waitHealth(retries) {
  return new Promise((resolve, reject) => {
    const tick = (n) => {
      const req = http.get({ host: '127.0.0.1', port: PORT, path: '/health' }, (res) => {
        res.resume();
        res.on('end', () => resolve());
      });
      req.on('error', () => {
        if (n <= 0) return reject(new Error('server not ready'));
        setTimeout(() => tick(n - 1), 100);
      });
    };
    tick(retries || 40);
  });
}

function pick(view) {
  const acts = view.actions || [];
  if (!acts.length) return null;
  const ron = acts.find((a) => a.type === 'ron');
  if (ron) return ron;
  const tsumo = acts.find((a) => a.type === 'tsumo');
  if (tsumo) return tsumo;
  const discards = acts.filter((a) => a.type === 'discard');
  if (discards.length) {
    const tsu = discards.find((a) => a.tsumogiri === true);
    return tsu || discards[0];
  }
  const pass = acts.find((a) => a.type === 'pass');
  if (pass) {
    // 有一定概率鸣牌，覆盖吃碰杠逻辑
    const call = acts.find((a) => a.type === 'chi' || a.type === 'pon' || a.type === 'kan');
    if (call && Math.random() < 0.6) return call;
    return pass;
  }
  const riichi = acts.find((a) => a.type === 'riichi');
  if (riichi && Math.random() < 0.5) return riichi;
  return acts[0];
}

async function main() {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT) }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d.toString(); });
  child.stderr.on('data', (d) => { serverLog += d.toString(); });

  let failed = false;
  const fail = (msg) => {
    failed = true;
    console.error('FAIL ' + msg);
  };

  try {
    await waitHealth();
    const room = 'e2e-' + Date.now();
    const clients = [];
    for (let i = 0; i < 4; i++) {
      clients.push(await connect(room));
    }

    let finished = false;
    let resultSeen = null;
    let leaks = 0;
    let errors = 0;
    let actions = 0;
    const lastTick = [0, 0, 0, 0];

    const done = new Promise((resolve) => {
      clients.forEach((c, i) => {
        c.on((msg) => {
          if (msg.type === 'error') {
            errors++;
            console.error('服务端错误:', msg.data);
            return;
          }
          if (msg.type !== 'view') return;
          const v = msg.data;
          // 手牌泄漏检查
          v.players.forEach((p, j) => {
            if (j !== v.seat && p.hand !== null) leaks++;
          });
          if (v.result && !resultSeen) {
            resultSeen = v;
          }
          if (v.phase === 'end' || v.phase === 'game_end') {
            if (!finished) {
              finished = true;
              setTimeout(resolve, 300);
            }
            return;
          }
          if (v.actions && v.actions.length && lastTick[i] !== v.decisionTick) {
            lastTick[i] = v.decisionTick;
            const act = pick(v);
            if (act) {
              actions++;
              c.send({ type: 'action', action: act });
            }
          }
        });
      });
    });

    // 入座
    clients.forEach((c, i) => c.send({ type: 'join', name: '测试' + (i + 1) }));

    const timer = new Promise((resolve) => setTimeout(() => resolve('timeout'), 60000));
    const raced = await Promise.race([done, timer]);
    if (raced === 'timeout') fail('对局超时未结束');

    if (!resultSeen) fail('未收到结算结果');
    if (leaks > 0) fail('存在手牌泄漏 ' + leaks + ' 次');
    if (errors > 0) fail('出现 ' + errors + ' 次非法操作');

    if (resultSeen) {
      const total = resultSeen.players.reduce((a, p) => a + p.score, 0) + resultSeen.kyoutaku * 1000;
      if (total !== 100000) fail('点数不守恒: ' + total);
      console.log('结算类型: ' + resultSeen.result.type + '，总分: ' + total);
    }
    console.log('出牌次数: ' + actions + '，手牌泄漏: ' + leaks + '，非法操作: ' + errors);

    clients.forEach((c) => c.close());
    if (!failed) console.log('\nE2E 通过');
  } catch (e) {
    fail(e && e.stack ? e.stack : String(e));
  } finally {
    child.kill();
    if (serverLog && failed) console.error('--- server log ---\n' + serverLog);
    process.exit(failed ? 1 : 0);
  }
}

main();
