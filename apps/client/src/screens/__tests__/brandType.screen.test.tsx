// ============================================================
// TG-104: one screen title and one section label, taken from the rider's home
// (`app/(tabs)/index.tsx`): Bricolage Grotesque for the title and the home's
// JetBrains Mono caps («RECIENTES») for section labels. react-native-web ignores
// className, so the styles checked are the inline ones the components set.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cubanDark, cubanLight, layout, SCREEN_GUTTER } from '@tricigo/theme';
import { renderScreen, getByText } from '@tricigo/screen-test/dom';
import { ScreenTitle } from '@tricigo/ui/ScreenTitle';
import { SectionLabel } from '@tricigo/ui/SectionLabel';

const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark' }));

vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: theme.scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
}));

function hexOf(color: string): string {
  const m = color.match(/\d+/g);
  if (!m) return color.toLowerCase();
  return '#' + m.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
}

beforeEach(() => {
  theme.scheme = 'light';
});

describe('screen gutter token', () => {
  it('is the home\'s 20 pt', () => {
    expect(SCREEN_GUTTER).toBe(20);
    expect(layout.screenGutter).toBe(20);
  });
});

describe('ScreenTitle', () => {
  it.each([
    ['light', cubanLight],
    ['dark', cubanDark],
  ] as const)('is Bricolage Grotesque bold 24 pt in the %s theme', async (scheme, tokens) => {
    theme.scheme = scheme;
    await renderScreen(() => <ScreenTitle>Seguridad</ScreenTitle>, {});
    const s = getByText('Seguridad').style;
    expect(s.fontFamily).toContain('BricolageGrotesque_700Bold');
    expect(s.fontSize).toBe('24px');
    expect(s.lineHeight).toBe('30px');
    expect(hexOf(s.color)).toBe(tokens.ink.primary.toLowerCase());
  });
});

describe('SectionLabel', () => {
  it.each([
    ['light', cubanLight],
    ['dark', cubanDark],
  ] as const)('is the home\'s mono caps label in the %s theme', async (scheme, tokens) => {
    theme.scheme = scheme;
    await renderScreen(() => <SectionLabel>Método de pago</SectionLabel>, {});
    const s = getByText('Método de pago').style;
    expect(s.fontFamily).toContain('JetBrainsMono_600SemiBold');
    expect(s.fontSize).toBe('10px');
    expect(s.letterSpacing).toBe('2px');
    expect(s.textTransform).toBe('uppercase');
    expect(s.marginBottom).toBe('8px');
    expect(hexOf(s.color)).toBe(tokens.ink.subtle.toLowerCase());
  });
});

describe('Screen gutter', () => {
  it('pads a padded screen by the home\'s 20 pt, scrolling or not', async () => {
    const { Screen } = await import('@tricigo/ui/Screen');
    for (const scroll of [false, true]) {
      const r = await renderScreen(() => (
        <Screen scroll={scroll}><span>contenido</span></Screen>
      ), {});
      const box = getByText('contenido').parentElement as HTMLElement;
      expect(box.style.paddingLeft).toBe('20px');
      expect(box.style.paddingRight).toBe('20px');
      await r.unmount();
    }
  });

  it('leaves an unpadded screen alone', async () => {
    const { Screen } = await import('@tricigo/ui/Screen');
    await renderScreen(() => (
      <Screen padded={false}><span>contenido</span></Screen>
    ), {});
    const box = getByText('contenido').parentElement as HTMLElement;
    expect(box.style.paddingLeft).toBe('');
  });
});
