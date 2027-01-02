import { describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
  type Scheme,
} from './support/nativewindColors';

const theme = vi.hoisted(() => ({ colorScheme: 'light' as Scheme }));
vi.mock('nativewind', () => ({ useColorScheme: () => theme }));
vi.mock('react-native', async (importOriginal) =>
  (await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
);

// Keep the icon color that the standard screen stub drops.
vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return {
    Ionicons: ({ name, color }: { name: string; color: string }) =>
      createElement('span', { 'data-icon': name, style: { color } }),
  };
});

describe.each(['light', 'dark'] as const)('TG-333 status badges in %s mode', (scheme) => {
  it.each(['success', 'error', 'warning', 'info'] as const)('keeps the %s label and icon readable', async (variant) => {
    theme.colorScheme = scheme;
    const label = variant === 'warning' ? 'Programado' : variant;
    const icon = variant === 'info' ? 'time-outline' : undefined;
    await renderScreen(() => <StatusBadge variant={variant} label={label} icon={icon} />);
    const text = getByText(label);
    const badge = text.closest('[aria-label]')!;
    expect(badge.getAttribute('aria-label')).toBe(label);
    const glyph = badge.querySelector('[data-icon]')!;
    if (icon) expect(glyph.getAttribute('data-icon')).toBe(icon);

    const nw = await compileNativewind(allClasses(badge));
    const card = parseColor(scheme === 'light' ? '#ffffff' : '#11172a')!;
    for (const element of [text, glyph]) {
      const bg = backgroundBehind(element, nw, scheme, card);
      const fg = over(textColor(element, nw, scheme)!.color, bg);
      const detail = `${element === text ? 'label' : 'icon'} ${hex(fg)} on ${hex(bg)}`;
      expect.soft(contrast(fg, bg), detail).toBeGreaterThanOrEqual(4.5);
      // Light cards get dark ink. A saved dark scheme must reverse that polarity.
      const white = parseColor('#fff')!;
      expect.soft(contrast(fg, white) > contrast(bg, white), detail).toBe(scheme === 'light');
    }
  });
});
