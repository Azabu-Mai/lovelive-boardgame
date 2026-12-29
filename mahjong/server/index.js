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
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    // 支持 Range，音频/视频才能边下边播与拖动进度
    const range = req.headers.range;
    const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (start >= st.size) {
        res.writeHead(416, { 'content-range': 'bytes */' + st.size });
        res.end();
        return;
      }
      if (end >= st.size) end = st.size - 1;
      res.writeHead(206, {
        'content-type': type,
        'content-range': 'bytes ' + start + '-' + end + '/' + st.size,
        'accept-ranges': 'bytes',
        'content-length': end - start + 1,
        'cache-control': 'no-cache',
      });
      fs.createReadStream(file, { start: start, end: end }).pipe(res);
      return;
    }
    res.writeHead(200, {
      'content-type': type,
      'accept-ranges': 'bytes',
      'content-length': st.size,
      'cache-control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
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
