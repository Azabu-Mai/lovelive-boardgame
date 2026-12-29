'use strict';

/**
 * HTTP + WebSocket 入口
 *   GET /            文字版牌桌
 *   WS  /ws          加入房间（用户名从 query ?name= 读）
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { attach } = require('./ws');
const { Room } = require('./room');
const { makeConfig } = require('../shared/config');

const WEB_DIR = path.join(__dirname, '..', 'web');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  file = path.normalize(file).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(WEB_DIR, file);
  if (!full.startsWith(WEB_DIR)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
    res.end(data);
  });
}

function createServer(opts = {}) {
  const rooms = new Map();
  const config = makeConfig(opts.config || {});

  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }
    serveStatic(req, res);
  });

  attach(server, (conn, req) => {
    const url = new URL(req.url, 'http://localhost');
    const roomId = url.searchParams.get('room') || 'lobby';
    const name = url.searchParams.get('name') || '';
    let room = rooms.get(roomId);
    if (!room) {
      room = new Room(roomId, { config });
      rooms.set(roomId, room);
    }
    const seat = room.join(conn, name);
    if (seat < 0) return;
    conn.onClose(() => {
      if (room.people.every((p) => p.offline)) {
        room.destroy();
        rooms.delete(roomId);
      }
    });
  });

  return {
    server,
    rooms,
    listen(port = 0, host = process.env.HOST || '0.0.0.0') {
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server.address().port));
      });
    },
    close() {
      for (const r of rooms.values()) r.destroy();
      rooms.clear();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  const app = createServer();
  app.listen(port).then((p) => {
    console.log(`日麻服务已启动，监听 0.0.0.0:${p}`);
    console.log(`  本机访问: http://127.0.0.1:${p}`);
    const os = require('os');
    for (const list of Object.values(os.networkInterfaces())) {
      for (const it of list || []) {
        if (it.family === 'IPv4' && !it.internal) console.log(`  内网访问: http://${it.address}:${p}`);
      }
    }
    console.log(`  WebSocket: ws://<host>:${p}/ws?room=lobby&name=昵称`);
  });
}

module.exports = { createServer };
