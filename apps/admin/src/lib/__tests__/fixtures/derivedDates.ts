export const plain = new Date(0).toLocaleString();
export const either = (new Date(0) as Date | number).toLocaleString('es');
export const nested = new Date(new Date(0).getTime()).toLocaleTimeString();
class PanelDate extends Date {}
const panel = new PanelDate(0);
const n = 7 as number;
export const maybe = (Math.random() > 2 ? new Date(0) : null)?.toLocaleString();
export const num = n.toLocaleString();
export const big = BigInt(n).toLocaleString();
export const generic = <T extends Date>(d: T) => d.toLocaleString('es', { timeZone: 'UTC' });
// Lines 1-3, 7, 10 and 12 format a Date (also a derived or generic one); 8 and 9 format numbers.
export const derived = panel.toLocaleString('es', { timeZone: 'UTC' });
// Fixture for dateFormat.test.ts (TG-155 review round 2, B3). Never imported by the panel; the
// line numbers above are what the test expects, so keep the first twelve lines where they are.
