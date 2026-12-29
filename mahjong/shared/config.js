// 规则配置：默认值即「标准日麻 + 段位战参数」
// 不同模式只换配置，不换代码

export const DEFAULT_CONFIG = {
  mode: 'tonpuu', // 'tonpuu' 東風 | 'hanchan' 半荘
  playerCount: 4,
  startScore: 25000,
  returnScore: 30000,
  akaDora: { m: 1, p: 1, s: 1 },
  kuitan: true,
  atozuke: true,
  ippatsu: true,
  uraDora: true,
  kanUraDora: true,
  nagashiMangan: false,
  kiriageMangan: false,
  abortiveDraw: {
    kyuushuKyuuhai: true,
    suufonRenda: true,
    suuchaRiichi: true,
    sanchahou: true,
  },
  doubleRon: 'head_bump', // 'head_bump' 头跳 | 'all' 双响全算
  pao: true,
  tobi: true,
  turnTimeoutMs: 15000,
  callWindowMs: 3000,
  animMaxMs: 2500,
  reconnectGraceMs: 120000,
};

export function makeConfig(overrides = {}) {
  return {
    ...DEFAULT_CONFIG,
    ...overrides,
    abortiveDraw: { ...DEFAULT_CONFIG.abortiveDraw, ...(overrides.abortiveDraw || {}) },
    akaDora: { ...DEFAULT_CONFIG.akaDora, ...(overrides.akaDora || {}) },
  };
}
