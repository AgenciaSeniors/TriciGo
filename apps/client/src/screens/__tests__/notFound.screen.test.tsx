import { act, cloneElement, useState, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { onlyVerticalScrollView, screenSafeAreaPadding } from '@tricigo/screen-test/layout';
import { tr } from '@tricigo/screen-test/i18n';
import { contrast, toHex } from '../../__tests__/contrast';
import NotFoundScreen from '../../../app/+not-found';

const state = vi.hoisted(() => ({ colorScheme: 'light', focused: true }));
vi.mock('react-native', async (original) => ({
  ...await original<typeof import('react-native')>(),
  StatusBar: ({ barStyle }: { barStyle: string }) => <span hidden data-icon-style={barStyle} />,
}));

// The default screen stub drops the Link. Retain the raw route and forward
// the link props to the child as Expo does for asChild.
vi.mock('expo-router', () => ({
  useIsFocused: () => state.focused,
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
  expect(Number.parseFloat(getComputedStyle(link!).minHeight)).toBeGreaterThanOrEqual(48);
});

vi.mock('nativewind', async (original) => ({
  ...await original<typeof import('nativewind')>(),
  useColorScheme: () => state,
}));

it.each(['light', 'dark'] as const)('keeps the %s page readable with space for large text', async (scheme) => {
  state.colorScheme = scheme;
  setSafeAreaInsets({ top: 24, bottom: 34 });
  await i18n.changeLanguage('es');
  const { container } = await renderScreen(NotFoundScreen);
  const paper = scheme === 'dark' ? cubanDark.bg.paper : cubanLight.bg.paper;
  const heading = getByText(tr('not_found.title'));
  expect(heading.getAttribute('role')).toBe('heading');
  const scroll = onlyVerticalScrollView();
  expect(scroll.contains(heading)).toBe(true);
  expect(screenSafeAreaPadding()).toMatchObject({ top: 24, bottom: 34 });
  const page = container.querySelector<HTMLElement>('[data-testid="safe-area-view"]')!;
  expect(toHex(getComputedStyle(page).backgroundColor)).toBe(paper.toLowerCase());
  for (const text of [heading, getByText('404')]) {
    expect(contrast(toHex(getComputedStyle(text).color), paper)).toBeGreaterThanOrEqual(4.5);
  }
  // The only way out is the main button of the page, as in the driver app.
  const exit = getByText(tr('auth.back_to_home'));
  const button = toHex(getComputedStyle(exit.closest('[role="link"]')!).backgroundColor);
  expect(button).toBe(colors.brand.orange.toLowerCase());
  expect(contrast(toHex(getComputedStyle(exit).color), button)).toBeGreaterThanOrEqual(4.5);
});

it('changes icon contrast with the theme and releases the status bar on blur', async () => {
  state.focused = true;
  state.colorScheme = 'light';
  let redraw: () => void;
  function Stack() {
    const [, update] = useState(0);
    redraw = () => update((n) => n + 1);
    return <NotFoundScreen />;
  }
  const { container } = await renderScreen(Stack);
  const style = () => container.querySelector('[data-icon-style]')?.getAttribute('data-icon-style');
  expect(style()).toBe('dark-content');
  state.colorScheme = 'dark';
  await act(async () => redraw());
  expect(style()).toBe('light-content');
  state.focused = false;
  await act(async () => redraw());
  expect(style()).toBeUndefined();
  state.focused = true;
  await act(async () => redraw());
  expect(style()).toBe('light-content');
});
