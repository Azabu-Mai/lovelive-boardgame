'use strict';

/** 消息构造器：服务端统一出口 */
const S2C = {
  joined: (data) => ({ type: 'joined', data }),
  room: (data) => ({ type: 'room', data }),
  view: (data) => ({ type: 'view', data }),
  error: (data) => ({ type: 'error', data }),
  chat: (data) => ({ type: 'chat', data }),
};

const C2S = {
  JOIN: 'join',
  ACTION: 'action',
  READY: 'ready',
  CHAT: 'chat',
  PING: 'ping',
};

module.exports = { S2C, C2S };
