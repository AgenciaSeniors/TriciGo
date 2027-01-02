// ============================================================
// TG-115: the loading placeholders of @tricigo/ui/Skeleton, on every surface
// the two apps draw them on.
//
// They were #E2E8F0 (light) and #262626 (dark) pulsing at 40-80 % opacity:
// 1.03-1.27:1 against their surface on every screen that uses them. Now
// colors.skeleton is seen on all of them, and is lighter than the page that
// comes after, also at the faint end of the pulse (Eduardo, 2026-12-23). The surfaces come from a survey of the callers (2026-12-18):
// the page each Screen draws, the cuban paper and cards, and the boxes of
// SkeletonCard and SkeletonBalance, whose bars sit on the box. The cuban elev2
// of both themes is in the list too: a card can sit there.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { AccessibilityInfo } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { configureMotion, Motion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';
import { Skeleton, SKELETON_OPACITY } from '@tricigo/ui/Skeleton';
import { renderScreen } from '@tricigo/screen-test/dom';
import { contrast, over, parseColour } from './colour';

const SURFACES = {
  light: {
    'Screen white': colors.background.primary,
    'Screen neutral': colors.background.secondary,
    'SkeletonCard box (bg-neutral-100)': colors.neutral[100],
    'SkeletonBalance box, referral card (bg-primary-50)': colors.primary[50],
    'cuban paper': cubanLight.bg.paper,
    'cuban elev1': cubanLight.bg.elev1,
    'cuban elev2': cubanLight.bg.elev2,
  },
  dark: {
    'cuban paper': cubanDark.bg.paper,
    'SkeletonCard and SkeletonBalance box, cuban elev1': cubanDark.bg.elev1,
    'cuban elev2': cubanDark.bg.elev2,
  },
} as const;

/** Enough to be seen. The 3:1 of the controls weighed more than the page: a placeholder is not one. */
const SEEN = 1.35;

describe('Skeleton placeholders', () => {
  afterEach(() => { resetMotionForTests(); });

  it('pulse no lower than SKELETON_OPACITY.min and start opaque', async () => {
    expect(SKELETON_OPACITY.min).toBeGreaterThan(0);
    expect(SKELETON_OPACITY.max).toBe(1);
    const { container } = await renderScreen(Skeleton, { testID: 'bar' });
    const bar = container.querySelector<HTMLElement>('[data-testid="bar"]')!;
    expect(Number(getComputedStyle(bar).opacity)).toBe(SKELETON_OPACITY.max);
  });

  // The contrast below is measured at SKELETON_OPACITY.min, so the animation must not go under it.
  // The test kit does not run loops: this reads the opacities the pulse is given.
  it('animate between those two opacities, never lower', async () => {
    // Until the phone answers about "reduce motion" nothing pulses (TG-457).
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null } });
    await act(async () => { startMotion(); });
    const timing = vi.spyOn(Motion, 'timing');
    await renderScreen(Skeleton, { testID: 'bar' });
    const targets = timing.mock.calls.map(([, config]) => config.toValue);
    timing.mockRestore();
    expect(targets).toEqual([SKELETON_OPACITY.min, SKELETON_OPACITY.max]);
  });

  it.each(['light', 'dark'] as const)('are seen on every %s surface, also at the faint end of the pulse, and weigh less than a control', async (mode) => {
    const { container } = await renderScreen(Skeleton, { mode, testID: 'bar' });
    const bar = container.querySelector<HTMLElement>('[data-testid="bar"]')!;
    const fill = getComputedStyle(bar).backgroundColor;
    expect(parseColour(fill)).toEqual(parseColour(colors.skeleton[mode]));

    const [r, g, b] = parseColour(fill);
    for (const [name, surface] of Object.entries(SURFACES[mode])) {
      const faintest = over(`rgba(${r}, ${g}, ${b}, ${SKELETON_OPACITY.min})`, surface);
      expect(contrast(faintest, surface), `${mode} ${name} ${surface}`).toBeGreaterThanOrEqual(SEEN);
      expect(contrast(fill, surface), `${mode} ${name} ${surface}`).toBeLessThan(3);
    }
  });

  // The address search and the pin's address draw their own: at 40 % of the colour they were 1.2:1 in the dark (TG-101).
  it.each(['AddressSearchInput', 'ConfirmLocationScreen'])('of %s have the same colour and the same pulse', (name) => {
    const source = readFileSync(join(__dirname, '..', '..', 'components', `${name}.tsx`), 'utf8');
    expect(source).toMatch(/colors\.skeleton/);
    expect(source).toContain('SKELETON_OPACITY.min');
    // It starts at the strong end: with the animations off it stays there.
    expect(source).toMatch(/Animated\.Value\(SKELETON_OPACITY\.max\)|outputRange: \[SKELETON_OPACITY\.max, SKELETON_OPACITY\.min\]/);
  });
});
