// ============================================================
// The confetti of the arrival and of a tip (TG-8).
//
// It was green, blue, violet and pink, colours the brand does not have, and the one of a tip ran
// with "reduce motion" on.
// ============================================================

import { AccessibilityInfo } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { colors, darkColors } from '@tricigo/theme';
import { contrast, parseColour, sameColour } from './colour';
import { ConfettiOverlay } from '@/components/ConfettiOverlay';
import { themeStore } from '@/stores/theme.store';

const pieces = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('*'))
  .map((el) => getComputedStyle(el).backgroundColor).filter((c) => c.startsWith('rgb') && parseColour(c)[3] > 0);
const isGrey = (colour: string) => { const [r, g, b] = parseColour(colour); return Math.max(r, g, b) - Math.min(r, g, b) <= 2; };
const phoneSays = (reduced: () => Promise<boolean>) => vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(reduced);

beforeEach(() => { phoneSays(async () => false); });
afterEach(() => {
  vi.restoreAllMocks();
  themeStore.setState({ resolvedScheme: 'light' });
});

describe('the confetti', () => {
  it.each([['light', colors.brand.black, '#FFFFFF'], ['dark', colors.brand.white, darkColors.background.primary]] as const)(
    'is orange, %s ink and the greys of the brand', async (theme, ink, screen) => {
      themeStore.setState({ resolvedScheme: theme });
      const { container } = await renderScreen(ConfettiOverlay);
      const drawn = [...new Set(pieces(container))];
      expect(drawn.some((c) => sameColour(c, colors.brand.orange))).toBe(true);
      expect(drawn.some((c) => sameColour(c, ink))).toBe(true);
      expect(drawn.filter((c) => !isGrey(c) && !sameColour(c, colors.brand.orange))).toEqual([]);
      const greys = Object.values(colors.neutral);
      for (const c of drawn.filter((d) => !sameColour(d, colors.brand.orange) && !sameColour(d, ink))) {
        expect(greys.some((grey) => sameColour(grey, c))).toBe(true);
      }
      // The black of the light theme would be lost on the dark one.
      for (const c of drawn) expect(contrast(c, screen)).toBeGreaterThanOrEqual(1.5);
    });

  it('is not there with "reduce motion" on, not even while the phone answers', async () => {
    let answer!: (on: boolean) => void;
    phoneSays(() => new Promise((resolve) => { answer = resolve; }));
    const { container } = await renderScreen(ConfettiOverlay);
    expect(pieces(container)).toEqual([]);
    const { act } = await import('react');
    await act(async () => { answer(true); });
    expect(pieces(container)).toEqual([]);
  });

  it('is there on a phone that cannot say', async () => {
    phoneSays(async () => { throw new Error('no such service'); });
    const { container } = await renderScreen(ConfettiOverlay);
    expect(pieces(container).length).toBeGreaterThan(0);
  });
});
