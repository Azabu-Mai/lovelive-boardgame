// 服务端入口：静态文件 + WebSocket 房间路由
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';
import { makeConfig } from '../shared/config.js';
import { S2C, envelope, parseMessage } from './protocol.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8787);

const rooms = new Map(); // code -> Room
const sessions = new Map(); // token -> code

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/web/index.html';

  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('403');
    return;
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 ' + p);
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  });
});

const wss = new WebSocketServer({ server });

function code4() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  do {
    s = '';
    for (let i = 0; i < 4; i += 1) s += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(s));
  return s;
}

function sendError(ws, code, msg) {
  ws.send(JSON.stringify(envelope(S2C.ERROR, '', 0, { code, msg: msg || code })));
}

function roomByWs(ws) {
  for (const room of rooms.values()) {
    if (room.playerByWs(ws)) return room;
  }
  return null;
}

function handle(ws, msg) {
  const d = msg.data || {};
  switch (msg.type) {
    case 'ping':
      ws.send(JSON.stringify(envelope('pong', '', 0, {})));
      return;

    case 'room.create': {
      const room = new Room(code4(), makeConfig(d.config || {}));
      rooms.set(room.code, room);
      const r = room.join(d.token, d.name, ws);
      if (r.error) return sendError(ws, r.error);
      sessions.set(r.player.token, room.code);
      room.send(ws, S2C.ROOM_JOINED, {
        code: room.code, seat: r.player.seat, token: r.player.token, reconnected: false,
      });
      room.pushLobby();
      return;
    }

    case 'room.join': {
      const room = rooms.get(String(d.code || '').trim().toUpperCase());
      if (!room) return sendError(ws, 'ROOM_NOT_FOUND');
      const r = room.join(d.token, d.name, ws);
      if (r.error) return sendError(ws, r.error);
      sessions.set(r.player.token, room.code);
      room.send(ws, S2C.ROOM_JOINED, {
        code: room.code, seat: r.player.seat, token: r.player.token, reconnected: false,
      });
      room.pushLobby();
      return;
    }

    case 'session.resume': {
      const room = rooms.get(sessions.get(d.token));
      if (!room || !room.byToken.get(d.token)) return sendError(ws, 'SESSION_EXPIRED');
      room.attach(room.byToken.get(d.token), ws);
      return;
    }

    default:
      break;
  }

  const room = roomByWs(ws);
  if (!room) return sendError(ws, 'NOT_IN_ROOM');
  const player = room.playerByWs(ws);

  switch (msg.type) {
    case 'room.ready':
      room.setReady(player.token, d.ready);
      break;
    case 'room.swap':
      room.swap(player.token, d.seat);
      break;
    case 'room.leave':
      room.detach(ws);
      break;
    case 'game.start': {
      const r = room.start(player.token);
      if (r.error) sendError(ws, r.error);
      break;
    }
    case 'act':
      room.act(player.token, d.action);
      break;
    case 'sync.request':
      room.syncAll();
      break;
    case 'anim.done':
      // 预留：和牌立绘播放完毕（当前由 animMaxMs 超时自动推进）
      break;
    default:
      sendError(ws, 'UNKNOWN_TYPE', msg.type);
      break;
  }
}

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = parseMessage(raw.toString());
    } catch {
      return sendError(ws, 'BAD_MESSAGE');
    }
    try {
      handle(ws, msg);
    } catch (e) {
      console.error('[room] handle error', e);
      sendError(ws, 'SERVER_ERROR', e.message);
    }
  });

  ws.on('close', () => {
    for (const room of rooms.values()) room.detach(ws);
  });
});

server.listen(PORT, () => {
  console.log(`同人日麻 MVP 服务端已启动：http://localhost:${PORT}`);
  console.log('打开浏览器访问上述地址，创建房间后把 4 位房间码发给朋友。');
});
