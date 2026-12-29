'use strict';

/**
 * 极简 WebSocket 服务端/客户端实现（RFC6455，无第三方依赖）
 * 仅支持文本帧、ping/pong、close，够本项目联机用。
 */

const crypto = require('crypto');
const http = require('http');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

function encodeFrame(opcode, payload, mask) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x80 | opcode;
  if (mask) {
    header[1] |= 0x80;
    const key = crypto.randomBytes(4);
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ key[i % 4];
    return Buffer.concat([header, key, masked]);
  }
  return Buffer.concat([header, payload]);
}

/** 解析缓冲区中的完整帧，返回 [frames, rest] */
function parseFrames(buf) {
  const frames = [];
  let offset = 0;
  while (true) {
    if (buf.length - offset < 2) break;
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let p = offset + 2;
    if (len === 126) {
      if (buf.length - p < 2) break;
      len = buf.readUInt16BE(p);
      p += 2;
    } else if (len === 127) {
      if (buf.length - p < 8) break;
      len = Number(buf.readBigUInt64BE(p));
      p += 8;
    }
    let key = null;
    if (masked) {
      if (buf.length - p < 4) break;
      key = buf.slice(p, p + 4);
      p += 4;
    }
    if (buf.length - p < len) break;
    let payload = buf.slice(p, p + len);
    if (masked) {
      const out = Buffer.alloc(len);
      for (let i = 0; i < len; i++) out[i] = payload[i] ^ key[i % 4];
      payload = out;
    }
    offset = p + len;
    frames.push({ fin, opcode, payload });
  }
  return [frames, buf.slice(offset)];
}

class Connection {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.broken = false;
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.messageHandlers = [];
    this.closeHandlers = [];

    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.fireClose());
    socket.on('error', () => this.fireClose());
  }

  onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const [frames, rest] = parseFrames(this.buf);
    this.buf = rest;
    for (const f of frames) {
      if (f.opcode === 0x8) {
        this.close();
        return;
      }
      if (f.opcode === 0x9) {
        this.write(0xa, f.payload);
        continue;
      }
      if (f.opcode === 0xa) continue;
      if (f.opcode === 0x0) {
        this.fragments.push(f.payload);
        if (f.fin) {
          const full = Buffer.concat(this.fragments);
          this.fragments = [];
          this.emitMessage(full.toString('utf8'));
        }
        continue;
      }
      if (!f.fin) {
        this.fragmentOpcode = f.opcode;
        this.fragments = [f.payload];
        continue;
      }
      this.emitMessage(f.payload.toString('utf8'));
    }
  }

  emitMessage(text) {
    for (const h of this.messageHandlers) {
      try {
        h(text);
      } catch (e) {
        /* 忽略单条消息异常 */
      }
    }
  }

  onMessage(cb) {
    this.messageHandlers.push(cb);
    return this;
  }

  onClose(cb) {
    this.closeHandlers.push(cb);
    return this;
  }

  write(opcode, payload) {
    if (this.broken || this.socket.destroyed) return;
    this.socket.write(encodeFrame(opcode, Buffer.from(payload), false));
  }

  send(obj) {
    const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
    this.write(0x1, Buffer.from(text, 'utf8'));
  }

  close() {
    if (this.broken) return;
    this.broken = true;
    try {
      this.write(0x8, Buffer.alloc(0));
      this.socket.end();
    } catch (e) {
      /* ignore */
    }
    this.fireClose();
  }

  fireClose() {
    if (this.closed) return;
    this.closed = true;
    for (const h of this.closeHandlers) {
      try {
        h();
      } catch (e) {
        /* ignore */
      }
    }
  }
}

/** 把 WebSocket 挂到已有 http server 上 */
function attach(server, onConnection) {
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey(key)}`,
      '\r\n',
    ];
    socket.write(headers.join('\r\n'));
    const conn = new Connection(socket);
    onConnection(conn, req);
  });
}

/** 测试用客户端 */
function connect(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + (u.search || ''),
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    req.on('upgrade', (res, socket) => {
      const conn = new Connection(socket);
      resolve(conn);
    });
    req.on('response', (res) => reject(new Error('服务端拒绝升级: ' + res.statusCode)));
    req.on('error', reject);
    req.end();
  });
}

module.exports = { attach, connect, encodeFrame, parseFrames, acceptKey };
