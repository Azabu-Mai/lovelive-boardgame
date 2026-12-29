'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const ws = require('./ws');
const { RoomManager } = require('./room');

const ROOT = path.join(__dirname, '..', 'web');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

const rooms = new RoomManager({});

function serve(req, res) {
  const u = url.parse(req.url, true);
  if (u.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.rooms.size, time: Date.now() }));
    return;
  }
  let p = decodeURIComponent(u.pathname || '/');
  if (p === '/' || p === '') p = '/index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer(serve);

server.on('upgrade', (req, socket, head) => {
  const u = url.parse(req.url, true);
  if (u.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const conn = ws.accept(req, socket, head);
  if (!conn) return;
  rooms.attach(conn, u.query.room);
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log('麻将服务已启动: http://localhost:' + PORT);
});
