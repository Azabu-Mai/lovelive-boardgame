'use strict';

/**
 * 房间：4 人座位 + 服务端权威对局 + 超时托管
 */

const G = require('../shared/engine/game');
const { makeConfig } = require('../shared/config');

class Room {
  constructor(id, options = {}) {
    this.id = id;
    this.config = makeConfig(options.config || {});
    this.seats = [null, null, null, null];
    this.state = null;
    this.timer = null;
    this.started = false;
    this.seq = 0;
  }

  get people() {
    return this.seats.filter(Boolean);
  }

  join(conn, name) {
    if (this.started) {
      conn.send({ type: 'error', message: '对局已开始，无法加入' });
      return -1;
    }
    let seat = this.seats.findIndex((s) => s === null);
    if (seat < 0) seat = this.seats.findIndex((s) => s && s.offline); // 回收掉线座位
    if (seat < 0) {
      conn.send({ type: 'error', message: '房间已满' });
      return -1;
    }
    this.seats[seat] = { conn, name: name || `玩家${seat + 1}`, seat, offline: false };
    conn.onMessage((text) => this.onMessage(seat, text));
    conn.onClose(() => this.onLeave(seat));
    conn.send({ type: 'joined', seat, roomId: this.id });
    this.broadcastSeats();
    if (this.seats.every((s) => s && !s.offline)) this.start();
    return seat;
  }

  onLeave(seat) {
    const p = this.seats[seat];
    if (!p) return;
    if (!this.started) {
      this.seats[seat] = null; // 未开局直接释放座位
      this.broadcastSeats();
      return;
    }
    p.offline = true;
    this.broadcastSeats();
  }

  broadcastSeats() {
    const names = this.seats.map((s) => (s ? s.name : null));
    for (const p of this.people) {
      if (!p.offline) p.conn.send({ type: 'seats', seats: names, you: p.seat });
    }
  }

  start() {
    this.started = true;
    this.state = G.createGame({ seed: `${this.id}-${Date.now()}`, config: this.config });
    this.broadcast();
    this.arm();
  }

  send(seat, msg) {
    const p = this.seats[seat];
    if (p && !p.offline) p.conn.send(msg);
  }

  broadcast() {
    if (!this.state) return;
    for (const p of this.people) {
      if (p.offline) continue;
      p.conn.send({ type: 'view', view: G.publicView(this.state, p.seat) });
    }
  }

  flushEvents(events) {
    for (const ev of events) {
      if (ev.to === null || ev.to === undefined) {
        for (const p of this.people) if (!p.offline) p.conn.send({ type: 'event', event: ev.data });
      } else {
        this.send(ev.to, { type: 'event', event: ev.data });
      }
    }
  }

  onMessage(seat, text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch (e) {
      return;
    }
    if (!msg || !msg.type) return;
    if (msg.type === 'action') {
      this.apply(seat, msg.action);
    } else if (msg.type === 'chat') {
      const p = this.seats[seat];
      const line = { seat, name: p ? p.name : '', text: String(msg.text || '').slice(0, 200) };
      for (const q of this.people) if (!q.offline) q.conn.send({ type: 'chat', chat: line });
    }
  }

  apply(seat, action) {
    if (!this.state) return;
    const r = G.applyAction(this.state, seat, action);
    if (r.error) {
      this.send(seat, { type: 'error', message: r.error });
      return;
    }
    this.flushEvents(r.events);
    this.broadcast();
    this.arm();
  }

  clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  arm() {
    this.clearTimer();
    const st = this.state;
    if (!st) return;
    if (st.phase === G.PHASE.ROUND_END) {
      this.timer = setTimeout(() => {
        G.nextRound(st);
        this.broadcast();
        this.arm();
      }, this.config.roundEndDelay || 2500);
      return;
    }
    if (st.phase === G.PHASE.GAME_END) return;
    if (st.phase === G.PHASE.CALL) {
      this.timer = setTimeout(() => this.autoPass(), this.config.callTimeoutMs);
      return;
    }
    if (st.phase === G.PHASE.DISCARD) {
      this.timer = setTimeout(() => this.autoDiscard(), this.config.turnTimeoutMs);
    }
  }

  autoPass() {
    const st = this.state;
    if (!st || st.phase !== G.PHASE.CALL) return;
    for (const s of st.call.pending.slice()) {
      if (st.phase !== G.PHASE.CALL) break;
      if (st.call.claims[s] !== undefined) continue;
      G.applyAction(st, s, { type: 'pass' });
    }
    this.broadcast();
    this.arm();
  }

  autoDiscard() {
    const st = this.state;
    if (!st || st.phase !== G.PHASE.DISCARD) return;
    const seat = st.turn;
    const acts = G.legalActions(st, seat);
    if (!acts.length) return;
    const p = st.players[seat];
    let pick = acts.find((a) => a.type === 'discard' && a.tile === p.drawn);
    if (!pick) pick = acts.find((a) => a.type === 'discard');
    if (!pick) pick = acts[0];
    this.apply(seat, pick);
  }

  destroy() {
    this.clearTimer();
    this.state = null;
  }
}

module.exports = { Room };
