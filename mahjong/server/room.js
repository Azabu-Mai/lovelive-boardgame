// 房间：座位、token 认领、掉线重连、计时托管
// 服务端权威：客户端只收到 publicView(state, seat)

import { randomBytes } from 'node:crypto';
import {
  createGame, startRound, legalActions, applyAction, resolveCallWindow, publicView, PHASE,
} from '../shared/engine/game.js';
import { S2C, envelope } from './protocol.js';

export function newToken() {
  return randomBytes(16).toString('hex');
}

export class Room {
  constructor(code, config) {
    this.code = code;
    this.config = config;
    this.seats = [null, null, null, null];
    this.byToken = new Map();
    this.seq = 0;
    this.game = null;
    this.timer = null;
    this.hostToken = null;
    this.createdAt = Date.now();
    this.phase = 'lobby'; // lobby | playing | ended
  }

  // ---------------------------------------------------------------- 通讯

  send(ws, type, data) {
    if (!ws || ws.readyState !== 1) return;
    ws.send(JSON.stringify(envelope(type, this.code, (this.seq += 1), data)));
  }

  broadcast(type, data) {
    for (const p of this.seats) {
      if (p && p.connected) this.send(p.ws, type, data);
    }
  }

  playerByWs(ws) {
    return this.seats.find((p) => p && p.ws === ws) || null;
  }

  seatOf(token) {
    const p = this.byToken.get(token);
    return p ? p.seat : -1;
  }

  lobbyView() {
    return {
      code: this.code,
      phase: this.phase,
      hostSeat: this.seatOf(this.hostToken),
      playerCount: this.seats.filter(Boolean).length,
      players: this.seats.map((p) => (p
        ? { seat: p.seat, name: p.name, ready: p.ready, connected: p.connected }
        : null)),
    };
  }

  pushLobby() {
    this.broadcast(S2C.LOBBY, this.lobbyView());
  }

  /** 把引擎事件按可见性下发（可传入 applyAction 返回的事件列表） */
  flush(events) {
    const g = this.game;
    if (!g) return;
    const list = events || g.events;
    g.events = [];
    for (const e of list) {
      if (e.to === null || e.to === undefined) {
        this.broadcast(S2C.EVENT, { type: e.type, data: e.data });
      } else {
        const p = this.seats[e.to];
        if (p && p.connected) this.send(p.ws, S2C.EVENT, { type: e.type, data: e.data });
      }
    }
  }

  /** 每个玩家收到自己的脱敏视图 */
  pushState() {
    const g = this.game;
    if (!g) return;
    for (const p of this.seats) {
      if (!p || !p.connected) continue;
      this.send(p.ws, S2C.STATE, publicView(g, p.seat));
    }
  }

  syncAll() {
    this.pushLobby();
    if (this.game) {
      this.flush();
      this.pushState();
    }
  }

  // ---------------------------------------------------------------- 座位

  join(token, name, ws) {
    const existing = token ? this.byToken.get(token) : null;
    if (existing) return { player: this.attach(existing, ws) };
    if (this.phase !== 'lobby') return { error: 'GAME_STARTED' };

    const seat = this.seats.findIndex((s) => !s);
    if (seat < 0) return { error: 'ROOM_FULL' };

    const player = {
      seat,
      token: token || newToken(),
      name: name || `玩家${seat + 1}`,
      ws,
      ready: false,
      connected: true,
    };
    this.seats[seat] = player;
    this.byToken.set(player.token, player);
    if (!this.hostToken) this.hostToken = player.token;
    return { player };
  }

  attach(player, ws) {
    player.ws = ws;
    player.connected = true;
    this.send(ws, S2C.ROOM_JOINED, {
      code: this.code,
      seat: player.seat,
      token: player.token,
      reconnected: true,
    });
    this.syncAll();
    return player;
  }

  detach(ws) {
    const p = this.playerByWs(ws);
    if (!p) return;
    p.connected = false;
    p.ws = null;
    if (this.phase === 'lobby') {
      // 大厅阶段直接释放座位
      this.seats[p.seat] = null;
      this.byToken.delete(p.token);
      if (this.hostToken === p.token) {
        const next = this.seats.find(Boolean);
        this.hostToken = next ? next.token : null;
      }
    }
    this.pushLobby();
  }

  setReady(token, ready) {
    const p = this.byToken.get(token);
    if (!p || this.phase !== 'lobby') return { error: 'NOT_IN_LOBBY' };
    p.ready = !!ready;
    this.pushLobby();
    return {};
  }

  swap(token, seat) {
    const p = this.byToken.get(token);
    if (!p || this.phase !== 'lobby') return { error: 'NOT_IN_LOBBY' };
    if (seat < 0 || seat > 3) return { error: 'BAD_SEAT' };
    if (this.seats[seat]) return { error: 'SEAT_TAKEN' };
    this.seats[p.seat] = null;
    p.seat = seat;
    this.seats[seat] = p;
    this.pushLobby();
    return {};
  }

  // ---------------------------------------------------------------- 开局

  start(token) {
    if (token !== this.hostToken) return { error: 'NOT_HOST' };
    if (this.phase !== 'lobby') return { error: 'ALREADY_STARTED' };
    if (this.seats.some((s) => !s)) return { error: 'NEED_4_PLAYERS' };

    this.phase = 'playing';
    this.game = createGame(this.config, Date.now() & 0x7fffffff);
    this.broadcast(S2C.GAME_START, {
      code: this.code,
      config: {
        mode: this.config.mode,
        startScore: this.config.startScore,
        returnScore: this.config.returnScore,
        doubleRon: this.config.doubleRon,
      },
    });
    startRound(this.game);
    this.flush();
    this.pushState();
    this.pushLobby();
    this.schedule();
    return {};
  }

  // ---------------------------------------------------------------- 动作

  act(token, action) {
    const p = this.byToken.get(token);
    if (!p) return { error: 'NOT_IN_ROOM' };
    if (!this.game) return { error: 'NO_GAME' };

    const r = applyAction(this.game, p.seat, action);
    if (r.error) {
      this.send(p.ws, S2C.ERROR, r.error);
      this.schedule();
      return {};
    }
    this.flush(r.events);
    this.pushState();
    this.schedule();
    return {};
  }

  // ---------------------------------------------------------------- 计时

  schedule() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const g = this.game;
    if (!g) return;

    if (g.phase === PHASE.DISCARD) {
      this.timer = setTimeout(() => this.autoDiscard(g.turn), this.config.turnTimeoutMs);
    } else if (g.phase === PHASE.CALL) {
      this.timer = setTimeout(() => this.resolveTimeout(), this.config.callWindowMs);
    } else if (g.phase === PHASE.ROUND_END) {
      // 结算动画窗口：给客户端播放立绘/结算，之后自动进下一局
      this.timer = setTimeout(() => this.advanceRound(), this.config.animMaxMs);
    }
  }

  autoDiscard(seat) {
    const g = this.game;
    if (!g || g.phase !== PHASE.DISCARD || g.turn !== seat) return;
    const acts = legalActions(g, seat);
    const pick = acts.find((a) => a.type === 'tsumo')
      || acts.find((a) => a.type === 'discard');
    if (!pick) return;
    const r = applyAction(g, seat, pick);
    this.flush(r.events);
    this.pushState();
    this.schedule();
  }

  resolveTimeout() {
    const g = this.game;
    if (!g || g.phase !== PHASE.CALL || !g.callWindow) return;
    const cw = g.callWindow;
    for (const s of Object.keys(cw.options)) {
      if (!cw.responses[s]) cw.responses[s] = { type: 'pass' };
    }
    resolveCallWindow(g);
    this.flush();
    this.pushState();
    this.schedule();
  }

  advanceRound() {
    const g = this.game;
    if (!g) return;
    if (g.phase === PHASE.GAME_END) {
      this.phase = 'ended';
      this.pushLobby();
      return;
    }
    if (g.phase === PHASE.ROUND_END) {
      startRound(g);
      this.flush();
      this.pushState();
      this.schedule();
    }
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
