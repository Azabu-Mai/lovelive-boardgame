'use strict';

const crypto = require('crypto');
const EventEmitter = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 1 << 20; // 1MB

class WSConn extends EventEmitter {
  constructor(socket, head) {
    super();
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.fragments = [];
    this.fragOpcode = 0;
    this.closed = false;

    if (head && head.length) this.buf = Buffer.from(head);

    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.destroy());
    socket.on('error', () => this.destroy());
    socket.setNoDelay(true);
    if (this.buf.length) this.onData(Buffer.alloc(0));
  }

  onData(chunk) {
    if (this.closed) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(MAX_PAYLOAD)) return this.close();
        len = Number(big);
        off = 10;
      }
      if (len > MAX_PAYLOAD) return this.close();
      let mask = null;
      if (masked) {
        if (b.length < off + 4) return;
        mask = b.slice(off, off + 4);
        off += 4;
      }
      if (b.length < off + len) return;
      const payload = Buffer.from(b.slice(off, off + len));
      if (mask) for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      this.buf = b.slice(off + len);
      this.onFrame(fin, opcode, payload);
    }
  }

  onFrame(fin, opcode, payload) {
    if (opcode === 0x8) return this.close();
    if (opcode === 0x9) {
      this.rawFrame(0xa, payload);
      return;
    }
    if (opcode === 0xa) return;
    if (opcode === 0x0) {
      this.fragments.push(payload);
      if (fin) {
        const full = Buffer.concat(this.fragments);
        this.fragments = [];
        this.emit('message', full.toString('utf8'));
      }
      return;
    }
    if (opcode === 0x1) {
      if (!fin) {
        this.fragments = [payload];
        return;
      }
      this.emit('message', payload.toString('utf8'));
    }
  }

  rawFrame(opcode, payload) {
    if (this.closed) return;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x80 | opcode, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch (e) {
      this.destroy();
    }
  }

  send(obj) {
    if (this.closed) return;
    const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
    this.rawFrame(0x1, Buffer.from(text));
  }

  close() {
    if (this.closed) return;
    try {
      this.rawFrame(0x8, Buffer.alloc(0));
      this.socket.end();
    } catch (e) {
      /* ignore */
    }
    this.destroy();
  }

  destroy() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
    try {
      this.socket.destroy();
    } catch (e) {
      /* ignore */
    }
  }
}

/** 处理 HTTP Upgrade，返回 WSConn 或 null */
function accept(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return null;
  }
  const acceptKey = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + acceptKey + '\r\n\r\n'
  );
  return new WSConn(socket, head);
}

module.exports = { accept, WSConn };
