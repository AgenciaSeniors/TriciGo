import { formatTriciCoinNumber } from '@tricigo/utils';

/**
 * Advance widths of Inter ExtraBold with tabular figures, in em (read from Inter_800ExtraBold.ttf).
 * Anything else counts as the widest one here.
 */
const EM: Record<string, number> = { ',': 0.27, '.': 0.27, ' ': 0.27, '\u00A0': 0.27, C: 0.75, U: 0.73, P: 0.66, '—': 1 };
const FIGURE_EM = 0.65;

function widthEm(text: string): number {
  return [...text].reduce((sum, ch) => sum + (EM[ch] ?? (/[\d+\-−]/.test(ch) ? FIGURE_EM : 1)), 0);
}

/**
 * One font size for amounts that are read side by side: the largest, up to `base`, that lets the
 * widest of them fit its column at the phone's text size. Each one shrinking on its own
 * (`adjustsFontSizeToFit`) left the balance smaller than "Hoy" with 130 % text (TG-110).
 *
 * The size is before the phone's scale, which React Native applies. `width` 0: not measured yet.
 */
export function commonAmountSize(
  texts: string[],
  { base, width, fontScale, letterSpacing = 0 }: { base: number; width: number; fontScale: number; letterSpacing?: number },
): number {
  if (!(width > 0) || !(fontScale > 0)) return base;
  const fits = texts.filter(Boolean).map((text) =>
    (width - 1 - [...text].length * letterSpacing) / (widthEm(text) * fontScale));
  return Math.min(base, ...fits.map((size) => Math.floor(size * 10) / 10));
}

/** A TriciCoin balance under a label that already names it: "7,350". A debt keeps its sign. */
export function balanceNumber(balance: number): string {
  const amount = formatTriciCoinNumber(Math.abs(balance));
  return Math.round(balance) < 0 ? `-${amount}` : amount;
}
