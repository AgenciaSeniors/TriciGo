import { describe, it, expect } from 'vitest';
import {
  formatTriciCoinNumber,
  DEFAULT_EXCHANGE_RATE,
  formatTRC,
  formatTriciCoin,
  formatCUP,
  formatUSD,
  formatUSDWithCode,
  formatTRCasUSD,
  formatMultiCurrency,
  getMultiCurrencyValues,
  trcToUsd,
  cupToUsd,
  usdToTrc,
  cupToTrc,
  trcToCup,
  cupToTrcCentavos,
  trcCentavosToCupPesos,
  centavosToUnits,
  unitsToCentavos,
  formatCurrency,
  serviceTypeToVehicleType,
  RECHARGE_FEE_PCT,
  RECHARGE_FEE_MIN_USD,
  RECHARGE_LIMITS,
  computeRechargeFeeUsd,
  computeRechargeChargeUsd,
  splitRechargeCup,
  checkRechargeAmount,
  walletUsdBreakdown,
} from '../currency';

// ============================================================
// Constants
// ============================================================
describe('DEFAULT_EXCHANGE_RATE', () => {
  it('is 520', () => {
    expect(DEFAULT_EXCHANGE_RATE).toBe(520);
  });
});

// ============================================================
// TRC / CUP Formatting (post-rebase: 1 TRC = 1 CUP, whole units)
// ============================================================
describe('formatTRC', () => {
  // TG-81: the name people see is "TriciCoin", never "TRC" or "TC".
  it('formats whole units with the TriciCoin name', () => {
    expect(formatTRC(500)).toBe('500 TriciCoin');
  });

  it('formats large numbers with locale separators', () => {
    const result = formatTRC(1500);
    expect(result).toMatch(/^1\D?500 TriciCoin$/);
  });

  it('formats zero', () => {
    expect(formatTRC(0)).toBe('0 TriciCoin');
  });

  it('rounds decimals', () => {
    expect(formatTRC(499.7)).toContain('500');
  });

  it('handles NaN safely', () => {
    expect(formatTRC(NaN)).toBe('0 TriciCoin');
  });

  it('handles Infinity safely', () => {
    expect(formatTRC(Infinity)).toContain('0');
  });
});

describe('formatTriciCoinNumber', () => {
  it('is the amount of formatTriciCoin without the name (the panel prints the unit apart)', () => {
    expect(formatTriciCoinNumber(123456)).toBe('123,456');
    expect(formatTriciCoinNumber(-5)).toBe('0');
    expect(formatTriciCoin(123456)).toBe(`${formatTriciCoinNumber(123456)} TriciCoin`);
  });
});

describe('formatTriciCoin', () => {
  it('formats with the TriciCoin name', () => {
    const result = formatTriciCoin(5000);
    expect(result).toMatch(/^5\D?000 TriciCoin$/);
  });

  it('handles NaN safely', () => {
    expect(formatTriciCoin(NaN)).toContain('0');
  });
});

describe('formatCUP', () => {
  it('formats CUP pesos with symbol', () => {
    expect(formatCUP(150)).toBe('150 CUP');
  });

  it('formats zero', () => {
    expect(formatCUP(0)).toBe('0 CUP');
  });

  it('rounds decimal pesos', () => {
    expect(formatCUP(150.7)).toBe('151 CUP');
  });
});

// ============================================================
// USD Formatting & Conversion
// ============================================================
describe('trcToUsd', () => {
  it('converts TRC to USD using exchange rate', () => {
    // 500 TRC / 520 rate ≈ 0.9615
    expect(trcToUsd(500, 520)).toBeCloseTo(0.9615, 3);
  });

  it('handles zero amount', () => {
    expect(trcToUsd(0, 520)).toBe(0);
  });

  it('returns 0 for zero exchange rate', () => {
    expect(trcToUsd(500, 0)).toBe(0);
  });

  it('returns 0 for negative exchange rate', () => {
    expect(trcToUsd(500, -1)).toBe(0);
  });

  it('returns 0 for NaN amount', () => {
    expect(trcToUsd(NaN, 520)).toBe(0);
  });

  it('returns 0 for NaN exchange rate', () => {
    expect(trcToUsd(500, NaN)).toBe(0);
  });

  it('returns 0 for Infinity exchange rate', () => {
    expect(trcToUsd(500, Infinity)).toBe(0);
  });
});

// ============================================================
// cupToUsd — canonical USD display for fares/balances/txns
// Documented to handle the Wallet-v2 USD-cents trap (BUG fare-trc-usd).
// ============================================================
describe('cupToUsd', () => {
  it('converts 1440 CUP at rate 555 → ~2.59 USD (matches real prod ride)', () => {
    // Real ride from DB: id c6e71a7c, final_fare_cup=1440, rate=555
    // UI was buggy showing 0.47 (= final_fare_trc=259/rate). Correct: 2.59.
    expect(cupToUsd(1440, 555)).toBeCloseTo(2.5946, 3);
  });

  it('converts 2200 CUP at rate 555 → ~3.96 USD', () => {
    expect(cupToUsd(2200, 555)).toBeCloseTo(3.9640, 3);
  });

  it('converts 2200 CUP at rate 530 → ~4.15 USD (matches dfd7db6f, 6388641b)', () => {
    expect(cupToUsd(2200, 530)).toBeCloseTo(4.1509, 3);
  });

  it('handles zero amount', () => {
    expect(cupToUsd(0, 555)).toBe(0);
  });

  it('returns 0 for invalid inputs', () => {
    expect(cupToUsd(NaN, 555)).toBe(0);
    expect(cupToUsd(1440, 0)).toBe(0);
    expect(cupToUsd(1440, -1)).toBe(0);
    expect(cupToUsd(1440, NaN)).toBe(0);
    expect(cupToUsd(1440, Infinity)).toBe(0);
  });

  it('regression: do NOT confuse with trcToUsd when input comes from rides.final_fare_trc', () => {
    // BUG documented: rides.final_fare_trc is USD-cents post-Wallet-v2
    // (~2026-04-08), not CUP-pegged. Dividing it by the exchange rate
    // (as old UIs did via trcToUsd) gives ~5.5× wrong result.
    const finalFareCup = 1440;
    const finalFareTrc = 259; // What complete_ride_and_pay actually writes for this ride @ 555
    expect(cupToUsd(finalFareCup, 555)).toBeCloseTo(2.59, 2); // correct
    // If someone (wrongly) passed final_fare_trc to cupToUsd, they'd get
    // the SAME buggy 0.47 the UI used to show — this assert documents that
    // and reinforces: ALWAYS pass final_fare_cup, never final_fare_trc.
    expect(cupToUsd(finalFareTrc, 555)).toBeCloseTo(0.47, 2);
  });
});

describe('usdToTrc', () => {
  it('converts USD to TRC (rounded)', () => {
    // $9.62 × 520 = 5002.4 → 5002
    expect(usdToTrc(9.62, 520)).toBe(5002);
  });

  it('handles zero', () => {
    expect(usdToTrc(0, 520)).toBe(0);
  });

  it('returns 0 for NaN', () => {
    expect(usdToTrc(NaN, 520)).toBe(0);
  });

  it('returns 0 for Infinity', () => {
    expect(usdToTrc(Infinity, 520)).toBe(0);
  });
});

describe('formatUSD', () => {
  it('formats USD with $ symbol and 2 decimals', () => {
    expect(formatUSD(0.96)).toBe('$0.96');
    expect(formatUSD(9.62)).toBe('$9.62');
    expect(formatUSD(0)).toBe('$0.00');
  });

  it('handles NaN safely', () => {
    expect(formatUSD(NaN)).toBe('$0.00');
  });
});

describe('formatUSDWithCode', () => {
  it.each([
    [1234.567, '1,234.57 USD'],
    [7.69, '7.69 USD'],
    [0, '0.00 USD'],
    [-12.5, '-12.50 USD'],
  ])('formats %s in dollars with an explicit currency code', (amount, expected) => {
    expect(formatUSDWithCode(amount)).toBe(expected);
  });

  it('can omit cents from whole amounts while keeping fractional amounts at two digits', () => {
    const options = { omitWholeDecimals: true };
    expect(formatUSDWithCode(20, options)).toBe('20 USD');
    expect(formatUSDWithCode(20.5, options)).toBe('20.50 USD');
  });
});

describe('formatTRCasUSD', () => {
  it('formats TRC amount as USD equivalent', () => {
    // 500 TRC / 520 = $0.96
    expect(formatTRCasUSD(500, 520)).toBe('$0.96');
  });

  it('formats zero', () => {
    expect(formatTRCasUSD(0, 520)).toBe('$0.00');
  });
});

// ============================================================
// Multi-Currency Display
// ============================================================
describe('formatMultiCurrency', () => {
  it('formats all three currencies', () => {
    const result = formatMultiCurrency(500, 520);
    expect(result).toContain('500 TriciCoin');
    expect(result).toContain('500 CUP');
    expect(result).toContain('$0.96');
  });
});

describe('getMultiCurrencyValues', () => {
  it('returns all currency representations', () => {
    const result = getMultiCurrencyValues(500, 520);
    expect(result.trc).toBe('500 TriciCoin');
    expect(result.cup).toContain('500 CUP');
    expect(result.usd).toContain('$0.96');
    expect(result.usdRaw).toBeCloseTo(0.9615, 3);
  });
});

// ============================================================
// TRC ↔ CUP (identity — 1:1 peg)
// ============================================================
describe('cupToTrc', () => {
  it('returns same value (identity, 1:1)', () => {
    expect(cupToTrc(500)).toBe(500);
    expect(cupToTrc(0)).toBe(0);
    expect(cupToTrc(1234)).toBe(1234);
  });
});

describe('trcToCup', () => {
  it('returns same value (identity, 1:1)', () => {
    expect(trcToCup(500)).toBe(500);
    expect(trcToCup(0)).toBe(0);
    expect(trcToCup(1234)).toBe(1234);
  });
});

// ============================================================
// Legacy Compatibility
// ============================================================
describe('centavosToUnits (deprecated)', () => {
  it('divides by 100', () => {
    expect(centavosToUnits(10000)).toBe(100);
    expect(centavosToUnits(0)).toBe(0);
  });
});

describe('unitsToCentavos (deprecated)', () => {
  it('multiplies by 100', () => {
    expect(unitsToCentavos(100)).toBe(10000);
    expect(unitsToCentavos(0)).toBe(0);
  });
});

describe('cupToTrcCentavos (deprecated)', () => {
  it('returns CUP value directly (identity, post-rebase)', () => {
    // Post-rebase: no longer divides by exchange rate
    expect(cupToTrcCentavos(750, 520)).toBe(750);
    expect(cupToTrcCentavos(0, 520)).toBe(0);
    expect(cupToTrcCentavos(500, 300)).toBe(500);
  });
});

describe('trcCentavosToCupPesos (deprecated)', () => {
  it('returns value directly (identity, post-rebase)', () => {
    expect(trcCentavosToCupPesos(144, 520)).toBe(144);
    expect(trcCentavosToCupPesos(0, 520)).toBe(0);
  });
});

describe('formatCurrency (deprecated)', () => {
  it('formats with the TriciCoin name by default', () => {
    const result = formatCurrency(2500);
    expect(result).toContain('TriciCoin');
    // Post-rebase: 2500 is whole units, not centavos
    expect(result).toContain('2');
  });

  it('formats without symbol when showSymbol is false', () => {
    const result = formatCurrency(2500, { showSymbol: false });
    expect(result).not.toContain('TriciCoin');
  });

  it('handles zero', () => {
    const result = formatCurrency(0);
    expect(result).toContain('0');
  });
});

// ============================================================
// serviceTypeToVehicleType
// ============================================================
describe('serviceTypeToVehicleType', () => {
  it('maps the bicycle delivery slug to bicicleta', () => {
    expect(serviceTypeToVehicleType('bicicleta_envio')).toBe('bicicleta');
  });

  it('maps triciclo types', () => {
    expect(serviceTypeToVehicleType('triciclo_basico')).toBe('triciclo');
    expect(serviceTypeToVehicleType('triciclo_premium')).toBe('triciclo');
  });

  it('maps moto types', () => {
    expect(serviceTypeToVehicleType('moto_standard')).toBe('moto');
  });

  it('maps auto types', () => {
    expect(serviceTypeToVehicleType('auto_standard')).toBe('auto');
  });

  it('returns null for unknown types', () => {
    expect(serviceTypeToVehicleType('mensajeria')).toBeNull();
    expect(serviceTypeToVehicleType('unknown')).toBeNull();
  });
});

// ============================================================
// RECARGA V2 — additive recharge fee math
// ============================================================
describe('RECHARGE_FEE_PCT / RECHARGE_FEE_MIN_USD', () => {
  it('is 3% with a $0.50 floor', () => {
    expect(RECHARGE_FEE_PCT).toBe(0.03);
    expect(RECHARGE_FEE_MIN_USD).toBe(0.5);
  });
});

describe('RECHARGE_LIMITS', () => {
  it('exposes customer + corporate brackets matching the plan', () => {
    // Customer: $20–$500. Corporate: $100–$10k. These thresholds
    // are referenced by both the EF (server-authoritative) and the
    // client previews — drift here means a UX/server mismatch.
    expect(RECHARGE_LIMITS.customer.min).toBe(20);
    expect(RECHARGE_LIMITS.customer.max).toBe(500);
    expect(RECHARGE_LIMITS.corporate.min).toBe(100);
    expect(RECHARGE_LIMITS.corporate.max).toBe(10_000);
  });
});

describe('computeRechargeFeeUsd (additive)', () => {
  it('returns the floor for amounts where 3% < $0.50', () => {
    // $10 * 0.03 = $0.30 → floored to $0.50
    expect(computeRechargeFeeUsd(10)).toBe(0.5);
    // Customer minimum is $20 but the math still floors below that.
    expect(computeRechargeFeeUsd(5)).toBe(0.5);
  });

  it('returns 3% for amounts where 3% >= $0.50', () => {
    // $20 * 0.03 = $0.60 → above floor
    expect(computeRechargeFeeUsd(20)).toBe(0.6);
    // $50 * 0.03 = $1.50
    expect(computeRechargeFeeUsd(50)).toBe(1.5);
    // $200 * 0.03 = $6.00
    expect(computeRechargeFeeUsd(200)).toBe(6);
    // Corporate $1000 → $30 fee
    expect(computeRechargeFeeUsd(1000)).toBe(30);
  });

  it('rounds to two decimals (no floating-point drift)', () => {
    // $33.33 * 0.03 = 0.9999 → 1.00
    expect(computeRechargeFeeUsd(33.33)).toBe(1.0);
    // $16.66 * 0.03 = 0.4998 → floors to 0.50
    expect(computeRechargeFeeUsd(16.66)).toBe(0.5);
  });

  it('treats zero, negative, and NaN as zero (safe under bad input)', () => {
    expect(computeRechargeFeeUsd(0)).toBe(0);
    expect(computeRechargeFeeUsd(-5)).toBe(0);
    expect(computeRechargeFeeUsd(Number.NaN)).toBe(0);
    expect(computeRechargeFeeUsd(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('checkRechargeAmount (TG-133)', () => {
  it.each([
    ['20', 20], ['500', 500], ['25.5', 25.5], ['25,50', 25.5], [' 100 ', 100], ['30.', 30],
  ])('takes %j', (raw, amountUsd) => {
    expect(checkRechargeAmount(raw)).toEqual({ amountUsd, problem: null });
  });

  it.each([
    ['', 'empty'], ['   ', 'empty'],
    ['25.5.5', 'invalid'], ['1,000', 'invalid'], ['1.000', 'invalid'], ['1e2', 'invalid'], ['-50', 'invalid'], ['.', 'invalid'],
    ['0', 'too_low'], ['19.99', 'too_low'],
    ['500.01', 'too_high'], ['1000000', 'too_high'],
  ])('refuses %j as %s, with no amount', (raw, problem) => {
    expect(checkRechargeAmount(raw)).toEqual({ amountUsd: null, problem });
  });
});

describe('splitRechargeCup (TG-493)', () => {
  it.each([
    [10000, 0, 0, 10000, 0],
    [10000, 3000, 3000, 7000, 0],
    [10000, 10000, 10000, 0, 0],
    [10000, 25000, 10000, 0, 15000],
    [0, 3000, 0, 0, 3000],
    [10000, -5, 0, 10000, 0],
    [NaN, 3000, 0, 0, 3000],
  ])('%d with %d owed covers %d, brings %d and leaves %d', (credited, owed, covers, arrives, stillOwed) => {
    expect(splitRechargeCup(credited, owed)).toEqual({ covers, arrives, stillOwed });
  });
});

describe('computeRechargeChargeUsd', () => {
  it('totals the net amount + additive fee', () => {
    // $20 net + $0.60 fee = $20.60 charged
    expect(computeRechargeChargeUsd(20)).toBe(20.6);
    // $50 net + $1.50 = $51.50
    expect(computeRechargeChargeUsd(50)).toBe(51.5);
    // $100 net + $3.00 = $103.00
    expect(computeRechargeChargeUsd(100)).toBe(103);
  });

  it('applies the $0.50 floor for tiny amounts', () => {
    // $5 + $0.50 floor = $5.50
    expect(computeRechargeChargeUsd(5)).toBe(5.5);
  });

  it('rounds to cents (no half-cents on the receipt)', () => {
    // $33.33 + $1.00 = $34.33 (would otherwise be 34.32999...)
    expect(computeRechargeChargeUsd(33.33)).toBe(34.33);
  });
});

// ============================================================
// walletUsdBreakdown — TG-97: "5,371 CUP ≈ $1.48 · valor protegido" read as if the whole
// balance were worth $1.48. Only 1,446 CUP of it had a USD anchor (anchor_usd_cents 148); the
// other 3,925 (the approval bonus less commissions) is unbacked_cup. Approved on 6/12: the
// equivalent of the whole balance, and apart the protected part.
// ============================================================
describe('walletUsdBreakdown', () => {
  it('QA Triciclo: the whole balance at the day\'s rate, and the protected part apart', () => {
    const b = walletUsdBreakdown({ balanceCup: 5371, usdCupRate: 980, anchorUsdCents: 148, unbackedCup: 3925 });
    expect(b.equivalentUsd).toBeCloseTo(5.48, 2);
    expect(b.protectedUsd).toBeCloseTo(1.48, 2);
    expect(b.allProtected).toBe(false);
  });

  it('no anchor: only the equivalent', () => {
    expect(walletUsdBreakdown({ balanceCup: 5000, usdCupRate: 1000, anchorUsdCents: null, unbackedCup: 5000 }))
      .toEqual({ equivalentUsd: 5, protectedUsd: null, allProtected: false });
    expect(walletUsdBreakdown({ balanceCup: 5000, usdCupRate: 1000, anchorUsdCents: 0, unbackedCup: 5000 }).protectedUsd)
      .toBeNull();
  });

  it('an anchor that rounds to $0.00 protects nothing (TG-122)', () => {
    for (const anchorUsdCents of [0, 0.3, 0.49]) {
      const b = walletUsdBreakdown({ balanceCup: 4249, usdCupRate: 500, anchorUsdCents, unbackedCup: 0 });
      expect(b).toEqual({ equivalentUsd: 4249 / 500, protectedUsd: null, allProtected: false });
    }
    expect(walletUsdBreakdown({ balanceCup: 4249, usdCupRate: 500, anchorUsdCents: 1, unbackedCup: 0 }).protectedUsd).toBe(0.01);
  });

  it('a wallet that owes and has dollars protects no part of what it shows (TG-498)', () => {
    // 50 dollars and 30,000 owed: 20,000 are shown, and they lose more than the dollar does.
    expect(walletUsdBreakdown({ balanceCup: 20000, usdCupRate: 1000, anchorUsdCents: 5000, unbackedCup: 0, debtCup: 30000 }))
      .toEqual({ equivalentUsd: 20, protectedUsd: null, allProtected: false });
    expect(walletUsdBreakdown({ balanceCup: 50000, usdCupRate: 1000, anchorUsdCents: 5000, unbackedCup: 0, debtCup: 0 }).allProtected).toBe(true);
  });

  it('everything anchored: says so without a second amount', () => {
    const b = walletUsdBreakdown({ balanceCup: 1446, usdCupRate: 977, anchorUsdCents: 148, unbackedCup: 0 });
    expect(b.allProtected).toBe(true);
    expect(b.protectedUsd).toBeCloseTo(1.48, 2);
  });

  it('an unknown unbacked part is never read as "all of it"', () => {
    expect(walletUsdBreakdown({ balanceCup: 1446, usdCupRate: 977, anchorUsdCents: 148, unbackedCup: null }).allProtected)
      .toBe(false);
  });

  it('a balance at or below zero has nothing protected', () => {
    const b = walletUsdBreakdown({ balanceCup: -200, usdCupRate: 1000, anchorUsdCents: 148, unbackedCup: 0 });
    expect(b.protectedUsd).toBeNull();
    expect(b.allProtected).toBe(false);
    expect(b.equivalentUsd).toBeCloseTo(-0.2, 6);
  });
});

// ── TG-122: signed movement amounts ───────────────────────────────────────────────────────────
import { formatSignedCUP, formatSignedTriciCoin } from '../currency';

describe('signed movement formatters (TG-122)', () => {
  it('prefix a credit once and keep a debit negative', () => {
    expect(formatSignedCUP(5000)).toBe('+5,000 CUP');
    expect(formatSignedCUP(-1)).toBe('-1 CUP');
    expect(formatSignedTriciCoin(-150)).toBe('-150 TriciCoin');
    expect(formatSignedTriciCoin(250)).toBe('+250 TriciCoin');
  });

  it('never render a missing amount as zero', () => {
    expect(formatSignedCUP(null)).toBe('');
    expect(formatSignedCUP(Number.NaN)).toBe('');
    expect(formatSignedTriciCoin(undefined)).toBe('');
  });

  it('a zero stays without a sign', () => {
    expect(formatSignedCUP(0)).toBe('0 CUP');
  });
});
