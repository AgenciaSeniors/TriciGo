// ============================================================
// The back button of ScreenHeader (@tricigo/ui) follows the theme (TG-101).
//
// It was bg-neutral-100 with a neutral-900 arrow in every theme, so on a dark
// sub-screen it was the brightest thing on the screen. In dark it now takes the
// navy surface and cream ink of the passenger's Safety, Devices, Help and About
// screens (cubanDark); light keeps its look; the `light` prop (a header over a
// fixed dark background) keeps its translucent white. It is also a 44 pt touch
// target now, without moving the title on either axis.
//
// The screen tests' nativewind stub is always light, so the scheme is mocked
// here. react-native-web ignores className: the colors and sizes checked are the
// inline styles the component sets.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { colors, cubanDark } from '@tricigo/theme';
import { getButton, renderScreen } from '@tricigo/screen-test/dom';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';

const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark' }));

vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: theme.scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
}));

// The screen-test stub of the icons drops `color`; this one keeps it.
vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return {
    Ionicons: ({ name, color }: { name?: string; color?: string }) =>
      createElement('span', { 'data-icon': `Ionicons:${name ?? ''}`, 'data-color': color, 'aria-hidden': true }),
  };
});

/** [r, g, b, a] from '#rrggbb', 'rgb(…)' or 'rgba(…)' (what jsdom gives back). */
function rgba(color: string): [number, number, number, number] {
  const hex = color.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (hex) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 1];
  const [r, g, b, a] = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (r === undefined || g === undefined || b === undefined) throw new Error(`Not a color: «${color}»`);
  return [r, g, b, a ?? 1];
}

function luminance(color: string): number {
  const [r, g, b] = rgba(color);
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

async function renderHeader(props: { light?: boolean } = {}) {
  await renderScreen(ScreenHeader, { title: 'Seguridad', onBack: () => undefined, ...props });
  const button = getButton('Volver');
  const face = button.firstElementChild as HTMLElement;
  const arrow = button.querySelector<HTMLElement>('[data-icon="Ionicons:arrow-back"]')!;
  return { button, circle: face.style, face: face.style.backgroundColor, arrow: arrow.getAttribute('data-color') ?? '' };
}

beforeEach(() => {
  theme.scheme = 'light';
});

describe('ScreenHeader back button', () => {
  it('keeps its light look in the light theme', async () => {
    const { face, arrow } = await renderHeader();
    expect(rgba(face)).toEqual(rgba(colors.neutral[100]));
    expect(rgba(arrow)).toEqual(rgba(colors.neutral[900]));
  });

  it('uses the navy surface and cream ink of the dark sub-screens in the dark theme', async () => {
    theme.scheme = 'dark';
    const { face, arrow } = await renderHeader();
    expect(rgba(face)).toEqual(rgba(cubanDark.bg.elev1));
    expect(rgba(arrow)).toEqual(rgba(cubanDark.ink.primary));
    expect(contrast(arrow, face)).toBeGreaterThanOrEqual(4.5);
    // No longer a light disc on the dark page: barely apart from the page itself.
    expect(contrast(face, cubanDark.bg.paper)).toBeLessThan(1.5);
  });

  it.each(['light', 'dark'] as const)('keeps the translucent white of the `light` prop in the %s theme', async (scheme) => {
    theme.scheme = scheme;
    const { face, arrow } = await renderHeader({ light: true });
    expect(rgba(face)).toEqual([255, 255, 255, 0.2]);
    expect(rgba(arrow)).toEqual([255, 255, 255, 1]);
  });

  // jsdom has no layout, so the row is worked out from the button's styles: it is
  // as tall as its tallest child, margins included, and centers each one
  // (items-center). The old button was 40 by 40 with a 12 pt gap: a one-line title
  // (h3, 32 pt) started 52 pt in and 4 pt down, in a 40 pt row.
  // `touchTop` is where the touch target starts in the row: never above it, where
  // a ScrollView cuts it off when the header is the first thing in it.
  it.each([
    ['a one-line title', 32, { x: 52, y: 4, rowHeight: 40, touchTop: 0 }],
    ['a title with a subtitle (caption, 16 pt)', 32 + 16, { x: 52, y: 0, rowHeight: 48, touchTop: 4 }],
  ])('is a 44 pt touch target and leaves %s where it was', async (_what, textHeight, before) => {
    const { button, circle } = await renderHeader();
    const pt = (v: string) => parseFloat(v) || 0;
    const { width, height, marginTop, marginRight, marginBottom, marginLeft } = button.style;
    expect(pt(width)).toBeGreaterThanOrEqual(44);
    expect(pt(height)).toBeGreaterThanOrEqual(44);
    expect([pt(circle.width), pt(circle.height)]).toEqual([40, 40]);

    const buttonRoom = pt(marginTop) + pt(height) + pt(marginBottom);
    const rowHeight = Math.max(buttonRoom, textHeight);
    expect({
      x: pt(marginLeft) + pt(width) + pt(marginRight),
      y: (rowHeight - textHeight) / 2,
      rowHeight,
      touchTop: (rowHeight - buttonRoom) / 2 + pt(marginTop),
    }).toEqual(before);
  });
});
