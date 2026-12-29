// 点数计算：基本点 -> 支付
// 规则：切り上げ満貫なし；100 点未满进位

const r100 = (x) => Math.ceil(x / 100) * 100;

export function basePoints(han, fu, yakumanCount = 0) {
  if (yakumanCount > 0) return 8000 * yakumanCount;
  if (han >= 13) return 8000;
  if (han >= 11) return 6000;
  if (han >= 8) return 4000;
  if (han >= 6) return 3000;
  const base = fu * Math.pow(2, 2 + han);
  if (han >= 5 || base >= 2000) return 2000;
  return Math.floor(base);
}

export function limitName(han, fu, yakumanCount = 0) {
  if (yakumanCount > 0) return yakumanCount > 1 ? `${yakumanCount}倍役满` : '役满';
  if (han >= 13) return '累计役满';
  if (han >= 11) return '三倍满';
  if (han >= 8) return '倍满';
  if (han >= 6) return '跳满';
  if (han >= 5 || fu * Math.pow(2, 2 + han) >= 2000) return '满贯';
  return null;
}

/**
 * 计算一手和牌的支付
 * @returns {{base:number, tsumo:boolean, ron?:number, dealerPay?:number, childPay?:number, each?:number, total:number}}
 */
export function computePayments({ han, fu, yakumanCount = 0, tsumo, dealer, honba = 0 }) {
  const base = basePoints(han, fu, yakumanCount);

  if (tsumo) {
    if (dealer) {
      const each = r100(base * 2) + 100 * honba;
      return { base, tsumo: true, each, total: each * 3 };
    }
    const dealerPay = r100(base * 2) + 100 * honba;
    const childPay = r100(base) + 100 * honba;
    return { base, tsumo: true, dealerPay, childPay, total: dealerPay + childPay * 2 };
  }

  return {
    base,
    tsumo: false,
    ron: r100(dealer ? base * 6 : base * 4) + 300 * honba,
    total: r100(dealer ? base * 6 : base * 4) + 300 * honba,
  };
}
