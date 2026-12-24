import { act, cloneElement, useReducer, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { StatusBar } from 'react-native';
import { i18n } from '@tricigo/i18n';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { holdStatusBarIcons } from '@tricigo/ui/statusBarIcons';
import NotFoundScreen from '../../../app/+not-found';
import { borderRadius, cubanDark, cubanLight } from '@tricigo/theme';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';

const appearance = vi.hoisted(() => ({ focused: true, scheme: 'light' as 'light' | 'dark' }));

vi.mock('nativewind', async (orig) => ({
  ...await orig<Record<string, unknown>>(),
  useColorScheme: () => ({ colorScheme: appearance.scheme }),
}));

vi.mock('react-native', async (orig) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await orig<Record<string, unknown>>()),
  StatusBar: ({ barStyle }: { barStyle: string }) => <span hidden data-bar-style={barStyle} />,
  useColorScheme: () => appearance.scheme === 'light' ? 'dark' : 'light',
}));

// The default screen stub drops the Link. Retain the raw route and forward
// the link props to the child as Expo does for asChild.
vi.mock('expo-router', () => ({
  useIsFocused: () => appearance.focused,
  Link: ({ href, children, asChild }: {
    href: string;
    children: ReactElement<{ href: string; role: string }>;
    asChild?: boolean;
  }) => asChild ? cloneElement(children, { href, role: 'link' }) : <a href={href}>{children}</a>,
}));

it.each([
  ['es', 'Volver al inicio'],
  ['en', 'Back to home'],
  ['pt', 'Voltar ao início'],
] as const)('keeps a full-size home link in %s', async (locale, name) => {
  await i18n.changeLanguage(locale);
  await renderScreen(NotFoundScreen);
  const label = getByText(name);
  const link = label.closest('a');
  expect(link?.getAttribute('href')).toBe('/(tabs)');
  expect(Number.parseFloat(getComputedStyle(link!).minHeight)).toBeGreaterThanOrEqual(44);
  // The corners of the app's other 48 dp buttons (Button md, Retry): `rounded-xl`.
  expect(getComputedStyle(link!).borderTopLeftRadius).toBe(`${borderRadius.xl}px`);
});

it.each(['light', 'dark'] as const)('follows the %s page scheme even when the phone disagrees', async (scheme) => {
  appearance.scheme = scheme;
  setSafeAreaInsets({ top: 24, bottom: 34 });
  const { container } = await renderScreen(NotFoundScreen);
  const nw = await compileNativewind(allClasses(container));
  const title = getByText(tr('not_found.title'));
  // The same paper as the tabs and the profile pages, in the page's scheme and not the phone's.
  const page = scheme === 'dark' ? cubanDark : cubanLight;
  const base = parseColor((scheme === 'dark' ? cubanLight : cubanDark).bg.paper)!;
  expect(hex(backgroundBehind(title, nw, scheme, base))).toBe(hex(parseColor(page.bg.paper)!));
  for (const el of [getByText('404'), title, getByText(tr('auth.back_to_home'))]) {
    const ink = textColor(el, nw, scheme);
    if (!ink) throw new Error(`No color for ${el.textContent}`);
    const bg = backgroundBehind(el, nw, scheme, base);
    expect(contrast(over(ink.color, bg), bg), el.textContent ?? '').toBeGreaterThanOrEqual(4.5);
  }
  expect(title.getAttribute('role')).toBe('heading');
  expect(container.querySelectorAll('a')).toHaveLength(1);
  const safeArea = container.querySelector('[data-testid="safe-area-view"]')!;
  expect(getComputedStyle(safeArea).paddingTop).toBe('24px');
  expect(getComputedStyle(safeArea).paddingBottom).toBe('34px');
});

it.each(['light', 'dark'] as const)('owns the %s page status icons only while focused', async (scheme) => {
  appearance.scheme = scheme;
  appearance.focused = true;
  const prior = scheme === 'light' ? 'light-content' : 'dark-content';
  const expected = scheme === 'light' ? 'dark-content' : 'light-content';
  let redraw: () => void;
  function StackFixture() {
    const [, update] = useReducer((n: number) => n + 1, 0);
    redraw = update;
    return <><StatusBar barStyle={prior} /><NotFoundScreen /></>;
  }
  const { container } = await renderScreen(StackFixture);
  // React Native uses the last mounted entry that specifies a bar style.
  const styles = () => Array.from(container.querySelectorAll('[data-bar-style]'), (el) => el.getAttribute('data-bar-style'));
  expect(styles()).toEqual([prior, expected]);
  appearance.focused = false;
  await act(async () => redraw());
  expect(styles()).toEqual([prior]);
  appearance.focused = true;
  await act(async () => redraw());
  expect(styles()).toEqual([prior, expected]);
});

// This page has no Screen: it sets its own icons. The offline notice paints its navy behind the clock (TG-103).
it('leaves the icons to a notice that holds them, and takes its own back', async () => {
  appearance.scheme = 'light';
  appearance.focused = true;
  const { container } = await renderScreen(NotFoundScreen);
  const icons = () => container.querySelector('[data-bar-style]')?.getAttribute('data-bar-style');
  let release!: () => void;
  await act(async () => { release = holdStatusBarIcons('light-content'); });
  expect.soft(icons()).toBe('light-content');
  await act(async () => release());
  expect(icons()).toBe('dark-content');
  // Two notices up: each release ends its own, in any order, and only once.
  let second!: () => void;
  await act(async () => { release = holdStatusBarIcons('light-content'); second = holdStatusBarIcons('light-content'); });
  await act(async () => { release(); release(); });
  expect(icons()).toBe('light-content');
  await act(async () => second());
  expect(icons()).toBe('dark-content');
});
