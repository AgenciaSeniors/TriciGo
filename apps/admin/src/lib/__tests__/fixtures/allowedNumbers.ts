// Fixture for dateFormat.test.ts (TG-155 review, B3): number formatting stays allowed.
const amount = 1234.5;
export const money = amount.toLocaleString();
export const fixed = (42).toLocaleString('es', { maximumFractionDigits: 0 });
export const big = BigInt(7).toLocaleString();
export const moneyByIndex = amount['toLocaleString']();
export const moneyParenthesized = (amount.toLocaleString)();
const { NumberFormat } = Intl;
export const numberFormat = new NumberFormat('es').format(amount);
export const supported = Intl.DateTimeFormat.supportedLocalesOf(['es']);
