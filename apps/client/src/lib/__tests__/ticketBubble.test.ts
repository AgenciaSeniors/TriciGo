import { describe, expect, it } from 'vitest';
import { ticketBubbleColors } from '@tricigo/ui/ticketBubble';

// TG-150: with the phone in dark mode the answer from support was white on pale blue (the bubble had no
// dark color of its own, the text did), and dark on dark in the driver app.

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe.each([['light', false], ['dark', true]] as const)('ticket messages in %s', (_name, isDark) => {
  it.each(['support', 'other'] as const)('the text of a %s message reads on its bubble', (from) => {
    const c = ticketBubbleColors(from, isDark);
    expect(contrast(c.text, c.bubble)).toBeGreaterThanOrEqual(7);
    expect(contrast(c.label, c.bubble)).toBeGreaterThanOrEqual(4.5);
  });
});

it('each theme has its own bubble', () => {
  expect(ticketBubbleColors('support', true).bubble).not.toBe(ticketBubbleColors('support', false).bubble);
});
