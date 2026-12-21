import React from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { Avatar } from '@tricigo/ui/Avatar';
import { contrast, over, sameColour } from './colour';

const theme = vi.hoisted(() => ({ colorScheme: 'light' }));
vi.mock('nativewind', async (original) => ({
  ...await original<typeof import('nativewind')>(),
  useColorScheme: () => theme,
}));

// Preserve the icon colour that the shared screen stub omits.
vi.mock('@expo/vector-icons', () => ({
  Ionicons: ({ name, color }: { name: string; color: string }) =>
    <span data-icon={name} data-color={color} />,
}));

it.each([
  ['light', cubanLight],
  ['dark', cubanDark],
] as const)('keeps the anonymous avatar and camera legible on the %s surfaces', async (scheme, palette) => {
  theme.colorScheme = scheme;
  const { container } = await renderScreen(() => <Avatar name="  " size={36} showEditBadge />);
  for (const [icon, surface] of [['person-circle', palette.bg.elev2], ['camera', palette.bg.elev1]] as const) {
    const glyph = container.querySelector<HTMLElement>(`[data-icon="${icon}"]`)!;
    const background = getComputedStyle(glyph.parentElement!).backgroundColor;
    expect(contrast(glyph.dataset.color!, background), icon).toBeGreaterThanOrEqual(4.5);
    expect(sameColour(background, surface), icon).toBe(true);
  }
});

it('keeps the loading indicator visible even on a white photo', async () => {
  const { container } = await renderScreen(() => <Avatar uri="file:///test-photo.png" loading />);
  const spinner = container.querySelector<HTMLElement>('[role="progressbar"]')!;
  const overlay = getComputedStyle(spinner.parentElement!).backgroundColor;
  const stroke = spinner.querySelector<SVGCircleElement>('circle:last-child')!.style.stroke;
  expect(contrast(stroke, over(overlay, colors.brand.white))).toBeGreaterThanOrEqual(3);
});
