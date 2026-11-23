import { describe, expect, it } from 'vitest';
import { rechargeAmountIssue } from '../rechargeAmount';

// R8-04: above the $500 cap the recharge sheet kept "Pagar con tarjeta"
// enabled and only refused on submit, with a toast behind the sheet.
describe('rechargeAmountIssue', () => {
  it('flags an amount below the minimum', () => {
    expect(rechargeAmountIssue(19.99, 20, 500)).toBe('below_min');
  });

  it('accepts the minimum and the maximum', () => {
    expect(rechargeAmountIssue(20, 20, 500)).toBeNull();
    expect(rechargeAmountIssue(500, 20, 500)).toBeNull();
  });

  it('flags an amount above the maximum', () => {
    expect(rechargeAmountIssue(500.01, 20, 500)).toBe('above_max');
    expect(rechargeAmountIssue(600, 20, 500)).toBe('above_max');
    expect(rechargeAmountIssue(Number.parseFloat('1e400'), 20, 500)).toBe('above_max');
  });

  it('says nothing while there is no amount', () => {
    expect(rechargeAmountIssue(Number.NaN, 20, 500)).toBeNull();
    expect(rechargeAmountIssue(0, 20, 500)).toBeNull();
  });
});
