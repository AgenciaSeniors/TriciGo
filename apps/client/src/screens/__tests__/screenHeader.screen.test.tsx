// ============================================================
// The back button of ScreenHeader (@tricigo/ui) follows the theme (TG-101).
//
// It was bg-neutral-100 with a neutral-900 arrow in every theme, so on a dark
// sub-screen it was the brightest thing on the screen. In dark it now takes the
// navy surface and cream ink of the passenger's Safety, Devices, Help and About
// screens (cubanDark); light keeps its look; the `light` prop (a header over a
// fixed dark background) keeps its translucent white. Since TG-104 it is a 44 pt
// circle with the title on a 44 pt line in the brand title type.
//
// The screen tests' nativewind stub is always light, so the scheme is mocked
// here. react-native-web ignores className: the colors and sizes checked are the
// inline styles the component sets.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { colors, cubanDark } from '@tricigo/theme';
import { getButton, getByText, renderScreen } from '@tricigo/screen-test/dom';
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

  // TG-104: one header for both apps. The back button is a 44 pt circle (it was a
  // 40 pt circle in a 44 pt touch target), and the title sits on a 44 pt line
  // beside it, 52 pt in, whatever the screen. jsdom has no layout, so the line is
  // read from the inline styles the component sets.
  it('is a 44 pt circle with the title on a 44 pt line beside it', async () => {
    const { button, circle } = await renderHeader();
    const pt = (v: string) => parseFloat(v) || 0;
    expect([pt(button.style.width), pt(button.style.height)]).toEqual([44, 44]);
    expect([pt(circle.width), pt(circle.height)]).toEqual([44, 44]);
    expect(pt(button.style.marginTop) + pt(button.style.marginBottom)).toBe(0);
    const line = button.parentElement as HTMLElement;
    expect(pt(line.style.minHeight)).toBe(44);
    expect(line.style.alignItems).toBe('center');
    expect(pt(button.style.width) + pt(button.style.marginRight)).toBe(52);
  });

  it('draws the title in the screen title type (Bricolage, 24 pt)', async () => {
    await renderHeader();
    const title = getByText('Seguridad');
    expect(title.style.fontFamily).toContain('BricolageGrotesque_700Bold');
    expect(title.style.fontSize).toBe('24px');
  });

  it('keeps the title on the same line with or without a subtitle', async () => {
    await renderScreen(ScreenHeader, { title: 'Chat', subtitle: 'ABC 123', onBack: () => undefined });
    const line = getButton('Volver').parentElement as HTMLElement;
    expect(line.contains(getByText('Chat'))).toBe(true);
    expect(line.contains(getByText('ABC 123'))).toBe(false);
  });

  it('leaves 24 pt under itself unless the screen asks for another space', async () => {
    const outer = () => getButton('Volver').parentElement!.parentElement as HTMLElement;
    const first = await renderScreen(ScreenHeader, { title: 'Seguridad', onBack: () => undefined });
    expect(outer().style.marginBottom).toBe('24px');
    await first.unmount();
    await renderScreen(ScreenHeader, { title: 'Seguridad', onBack: () => undefined, marginBottom: 0 });
    expect(outer().style.marginBottom).toBe('0px');
  });
});
