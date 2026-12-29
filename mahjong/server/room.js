'use strict';

const G = require('../shared/engine/game');
const T = require('../shared/engine/tiles');
const { S2C, C2S } = require('./protocol');

const ROUND_DELAY = 3000;

class Room {
  constructor(id, opts) {
    this.id = id;
    this.opts = opts || {};
    this.seats = [null, null, null, null];
    this.state = null;
    this.timers = [null, null, null, null];
    this.roundTimer = null;
    this.created = Date.now();
  }

  seatInfo() {
    return this.seats.map((s, i) => {
      if (!s) return null;
      return {
        seat: i,
        name: s.name,
        char: s.char || null,
        connected: !!s.connected,
        score: this.state ? this.state.players[i].score : null,
      };
    });
  }

  seatOf(conn) {
    return this.seats.findIndex((s) => s && s.conn === conn);
  }

  join(conn, name, char) {
    const ch = typeof char === 'string' ? char.replace(/[^a-z0-9-]/gi, '').slice(0, 12) : '';
    let seat = this.seatOf(conn);
    if (seat < 0) {
      // 未开局优先坐空位
      seat = this.seats.findIndex((s) => s === null);
      if (seat < 0 && this.state) {
        // 开局的房间允许回收掉线座位
        seat = this.seats.findIndex((s) => s && !s.connected);
      }
      if (seat < 0) {
        conn.send(S2C.error({ message: '房间已满，请稍后再试' }));
        return;
      }
      this.seats[seat] = { conn: conn, name: name || '玩家' + (seat + 1), char: ch || null, connected: true };
    } else {
      this.seats[seat].connected = true;
      if (name) this.seats[seat].name = name;
      if (ch) this.seats[seat].char = ch;
    }
    conn.roomSeat = seat;
    conn.roomId = this.id;
    if (this.state) {
      this.state.players[seat].name = this.seats[seat].name;
      this.state.players[seat].char = this.seats[seat].char;
    }
    conn.send(S2C.joined({ seat: seat, room: this.id, seats: this.seatInfo() }));
    this.broadcastRoom();

    const allSeated = this.seats.every((s) => s !== null);
    if (!this.state && allSeated) {
      this.startGame();
    } else if (this.state) {
      this.sync();
    }
  }

  leave(conn) {
    const seat = this.seatOf(conn);
    if (seat < 0) return;
    if (!this.state) {
      this.seats[seat] = null;
    } else {
      this.seats[seat].connected = false;
      this.seats[seat].conn = null;
    }
    this.broadcastRoom();
    // 若房间已空，交给管理器回收
    if (this.seats.every((s) => !s || !s.connected)) this.clearTimers();
  }

  handle(conn, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return conn.send(S2C.error({ message: '消息格式错误' }));
    }
    if (!msg || !msg.type) return;
    if (msg.type === C2S.JOIN) {
      this.join(conn, msg.name, msg.char);
      return;
    }
    if (msg.type === C2S.PING) {
      conn.send({ type: 'pong' });
      return;
    }
    if (msg.type === C2S.CHAT) {
      const text = String(msg.text || '').slice(0, 120);
      if (!text) return;
      for (const s of this.seats) if (s && s.conn) s.conn.send(S2C.chat({ from: conn.roomSeat, text: text }));
      return;
    }
    if (msg.type === C2S.ACTION) {
      const seat = this.seatOf(conn);
      if (seat < 0 || !this.state) return conn.send(S2C.error({ message: '还没入座' }));
      this.dispatch(seat, msg.action);
    }
  }

  dispatch(seat, action) {
    if (!this.state) return;
    const st = this.state;
    const res = G.applyAction(st, seat, action);
    if (res.error) {
      const s = this.seats[seat];
      if (s && s.conn) s.conn.send(S2C.error({ message: res.error }));
      return;
    }
    this.afterAction();
  }

  afterAction() {
    const st = this.state;
    if (!st) return;
    this.sync();
    if (st.phase === G.PHASE.END) {
      this.clearTimers();
      this.scheduleNextRound();
    } else if (st.phase === G.PHASE.GAME_END) {
      this.clearTimers();
      this.broadcastRoom();
    } else {
      this.arm();
    }
  }

  scheduleNextRound() {
    if (this.roundTimer) clearTimeout(this.roundTimer);
    this.roundTimer = setTimeout(() => {
      this.roundTimer = null;
      if (!this.state) return;
      G.advanceRound(this.state);
      this.sync();
      if (this.state.phase === G.PHASE.GAME_END) {
        this.broadcastRoom();
      } else {
        this.arm();
      }
    }, ROUND_DELAY);
  }

  startGame() {
    const seed = this.opts.seed || this.id + ':' + Date.now();
    this.state = G.createGame({ seed: seed, config: this.opts.config || {} });
    this.seats.forEach((s, i) => {
      if (s) {
        this.state.players[i].name = s.name;
        this.state.players[i].char = s.char || null;
      }
    });
    this.sync();
    this.arm();
  }

  sync() {
    if (!this.state) {
      this.broadcastRoom();
      return;
    }
    for (let i = 0; i < 4; i++) {
      const s = this.seats[i];
      if (!s || !s.conn) continue;
      const view = G.publicView(this.state, i);
      s.conn.send({ type: 'view', data: view });
    }
  }

  broadcastRoom() {
    const info = { room: this.id, seats: this.seatInfo(), started: !!this.state, phase: this.state ? this.state.phase : null };
    for (const s of this.seats) if (s && s.conn) s.conn.send(S2C.room(info));
  }

  clearTimers() {
    for (let i = 0; i < 4; i++) {
      if (this.timers[i]) {
        clearTimeout(this.timers[i]);
        this.timers[i] = null;
      }
    }
    if (this.roundTimer) {
      clearTimeout(this.roundTimer);
      this.roundTimer = null;
    }
  }

  arm() {
    this.clearTimers();
    const st = this.state;
    if (!st || st.phase === G.PHASE.END || st.phase === G.PHASE.GAME_END) return;
    const tick = st.decisionTick;
    const ms = st.config.timeoutMs || 20000;
    if (st.phase === G.PHASE.DISCARD) {
      const s = st.turn;
      this.timers[s] = setTimeout(() => {
        if (this.state && this.state.decisionTick === tick) this.auto(s);
      }, ms);
    } else if (st.phase === G.PHASE.CALL && st.callWindow) {
      for (const s of st.callWindow.pending) {
        if (st.callWindow.answered.has(s)) continue;
        this.timers[s] = setTimeout(() => {
          if (this.state && this.state.decisionTick === tick) this.auto(s);
        }, ms);
      }
    }
  }

  /** 超时托管：自动摸切 / 过牌 */
  auto(seat) {
    const st = this.state;
    if (!st) return;
    const acts = G.legalActions(st, seat);
    if (!acts.length) return;
    let pick = null;
    if (st.phase === G.PHASE.CALL) {
      pick = acts.find((a) => a.type === 'pass') || acts[0];
      if (pick.type === 'ron') pick = acts.find((a) => a.type === 'pass') || pick;
    } else {
      const p = st.players[seat];
      if (p.drawn !== null) {
        pick = acts.find((a) => a.type === 'discard' && a.tsumogiri === true && a.tile === p.drawn);
      }
      if (!pick) pick = acts.find((a) => a.type === 'discard');
      if (!pick) pick = acts[0];
    }
    const res = G.applyAction(st, seat, pick);
    if (!res.error) this.afterAction();
  }
}

class RoomManager {
  constructor(opts) {
    this.opts = opts || {};
    this.rooms = new Map();
    setInterval(() => this.gc(), 60000).unref();
  }

  get(id) {
    if (!this.rooms.has(id)) this.rooms.set(id, new Room(id, this.opts));
    return this.rooms.get(id);
  }

  attach(conn, roomId) {
    const id = String(roomId || 'main').slice(0, 24);
    const room = this.get(id);
    conn.on('message', (raw) => room.handle(conn, raw));
    conn.on('close', () => room.leave(conn));
  }

  gc() {
    for (const [id, room] of this.rooms) {
      if (room.seats.every((s) => !s || !s.connected) && Date.now() - room.created > 30 * 60 * 1000) {
        room.clearTimers();
        this.rooms.delete(id);
      }
    }
  }
}

module.exports = { Room, RoomManager };
