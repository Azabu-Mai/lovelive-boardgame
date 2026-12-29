// 协议：信封与事件常量
// 信封 { v, type, seq, rid, ts, data }

export const PROTOCOL_VERSION = 1;

export const C2S = {
  ROOM_CREATE: 'room.create',
  ROOM_JOIN: 'room.join',
  ROOM_LEAVE: 'room.leave',
  ROOM_SWAP: 'room.swap',
  ROOM_READY: 'room.ready',
  GAME_START: 'game.start',
  SESSION_RESUME: 'session.resume',
  ACT: 'act', // data.action
  SYNC_REQUEST: 'sync.request',
  ANIM_DONE: 'anim.done',
  PING: 'ping',
};

export const S2C = {
  ROOM_JOINED: 'room.joined',
  LOBBY: 'lobby',
  GAME_START: 'game.start',
  STATE: 'state',
  EVENT: 'event',
  ERROR: 'error',
  PONG: 'pong',
};

export function envelope(type, rid, seq, data = {}) {
  return {
    v: PROTOCOL_VERSION,
    type,
    rid,
    seq,
    ts: Date.now(),
    data,
  };
}

export function parseMessage(raw) {
  const msg = JSON.parse(raw);
  if (!msg || typeof msg.type !== 'string') throw new Error('BAD_MESSAGE');
  return msg;
}
