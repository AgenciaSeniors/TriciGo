// Seen on the emulator (P8): the dollars of the balance on the home were yellow on white, 1.6:1.
import { describe, expect, it } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { BalanceHeroCard } from '@tricigo/ui';
import { contrast, over } from './colour';

describe.each(['light', 'dark'] as const)('the balance card of the home in the %s theme', (mode) => {
  it('shows its dollars readable, also over the middle of its glow', async () => {
    await renderScreen(BalanceHeroCard, { balanceTc: 12500, balanceUsd: 12.75, mode });
    const usd = getByText('$12.75 USD');
    const card = usd.parentElement!.parentElement!;
    let paper = getComputedStyle(card).backgroundColor;
    const plain = paper;
    // The glow is a pile of faint circles; the text can be over all of them at once.
    let rings = 0;
    for (const layer of Array.from(card.children)) {
      const { opacity, backgroundColor, position } = getComputedStyle(layer);
      if (position !== 'absolute') continue;
      const [r, g, b, a] = backgroundColor.match(/[\d.]+/g)!.map(Number);
      paper = over(`rgba(${r}, ${g}, ${b}, ${(a ?? 1) * Number(opacity)})`, paper);
      rings += 1;
    }
    expect(rings).toBeGreaterThan(10);
    for (const under of [plain, paper]) expect(contrast(getComputedStyle(usd).color, under)).toBeGreaterThanOrEqual(4.5);
  });
});
