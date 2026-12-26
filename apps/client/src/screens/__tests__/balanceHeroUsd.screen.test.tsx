// ============================================================
// TG-100 — the USD line of the home balance card (BalanceHeroCard) was drawn
// in the warm accent #FFB547: 1.8:1 on the white card in light mode. It now
// uses accent.warmText. Reads the colour the rendered card paints and measures
// it on the card, and on the card under the full orange glow.
// ============================================================

import { describe, expect, it } from 'vitest';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { BalanceHeroCard } from '@tricigo/ui';
import { renderScreen } from '@tricigo/screen-test/dom';
import { blend, contrast, toHex } from '../../__tests__/contrast';

function colourOf(text: string): string {
  const el = Array.from(document.querySelectorAll<HTMLElement>('*')).find(
    (node) => node.textContent === text && !node.children.length,
  );
  if (!el) throw new Error(`no text "${text}" on the screen`);
  return toHex(getComputedStyle(el).color);
}

describe.each([
  ['light', cubanLight],
  ['dark', cubanDark],
] as const)('BalanceHeroCard in %s mode', (mode, tokens) => {
  it('draws the USD equivalent at 4.5:1 or more on the card, glow included', async () => {
    await renderScreen(BalanceHeroCard, { balanceTc: 12000, balanceUsd: 24.5, mode });
    const fg = colourOf('$24.50 USD');
    const glowAlpha = Number(/,\s*([\d.]+)\)$/.exec(tokens.accent.orangeGlow)![1]);
    const card = tokens.bg.elev1;
    const glowed = blend(toHex(tokens.accent.orangeGlow), glowAlpha, card);
    expect(contrast(fg, card), `${fg} on ${card}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(fg, glowed), `${fg} on ${glowed}`).toBeGreaterThanOrEqual(4.5);
  });
});
