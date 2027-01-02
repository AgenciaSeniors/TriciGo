import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { getByText, renderScreen, screenText } from '@tricigo/screen-test/dom';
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

// jsdom loads no image: the test says when one fails.
const photo = vi.hoisted(() => ({ fail: (() => {}) as () => void }));
vi.mock('expo-image', () => ({
  Image: ({ source, onError }: { source: { uri: string }; onError?: () => void }) => {
    photo.fail = () => onError?.();
    return <img alt="" src={source.uri} />;
  },
}));

it.each([
  ['light', cubanLight],
  ['dark', cubanDark],
] as const)('keeps the anonymous avatar and camera legible on the %s surfaces', async (scheme, palette) => {
  theme.colorScheme = scheme;
  const { container } = await renderScreen(() => <Avatar name="  " size={36} showEditBadge />);
  for (const [icon, surface, least] of [['person-circle', palette.bg.elev2, 3], ['camera', palette.bg.elev1, 4.5]] as const) {
    const glyph = container.querySelector<HTMLElement>(`[data-icon="${icon}"]`)!;
    const background = getComputedStyle(glyph.parentElement!).backgroundColor;
    expect(contrast(glyph.dataset.color!, background), icon).toBeGreaterThanOrEqual(least);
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

it('dims the photo while a new one uploads without hiding it', async () => {
  const { container } = await renderScreen(() => <Avatar uri="file:///test-photo.png" loading onPress={vi.fn()} />);
  const overlay = getComputedStyle(container.querySelector('[role="progressbar"]')!.parentElement!).backgroundColor;
  expect(Number(/([\d.]+)\)$/.exec(overlay)![1])).toBeLessThanOrEqual(0.6);
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
});

it('shows the initials when the photo cannot be loaded, and tries a new photo', async () => {
  let setUri: (uri: string) => void;
  function Profile() {
    const [uri, update] = useState('https://example.invalid/old.jpg');
    setUri = update;
    return <Avatar uri={uri} name="María Pérez" />;
  }
  const { container } = await renderScreen(Profile);
  expect(container.querySelector('img')).not.toBeNull();
  await act(async () => photo.fail());
  expect(container.querySelector('img')).toBeNull();
  expect(sameColour(getComputedStyle(getByText('MP').parentElement!).backgroundColor, colors.brand.orange)).toBe(true);

  await act(async () => setUri('https://example.invalid/new.jpg'));
  expect(container.querySelector('img')?.getAttribute('src')).toBe('https://example.invalid/new.jpg');
  expect(screenText()).not.toContain('MP');
});
