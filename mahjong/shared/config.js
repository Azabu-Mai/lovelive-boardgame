'use strict';

/** 规则参数：默认按「雀魂东风局」配置 */
function makeConfig(overrides = {}) {
  return Object.assign(
    {
      startScore: 25000,
      rounds: 1, // 1 = 東風局，2 = 半荘
      akaDora: true,
      kiriageMangan: false, // 切り上げ満貫
      doubleRon: 'all', // 'head' 头跳 / 'all' 双响
      sanChahou: true, // 三家和了流局
      pao: true, // 包（责任払い）
      tobi: true, // 击飞结束
      kyuushu: true, // 九种九牌
      suufonRenda: true, // 四风连打
      suukaikan: true, // 四槓散了
      minRiichiScore: 1000,
      callTimeoutMs: 12000,
      turnTimeoutMs: 20000,
      roundEndDelay: 2500,
    },
    overrides
  );
}

module.exports = { makeConfig };
