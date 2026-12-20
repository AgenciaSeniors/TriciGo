import { cloneElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { colors } from '@tricigo/theme';
import { contrast, toHex } from '../../__tests__/contrast';
import NotFoundScreen from '../../../app/+not-found';

// The default screen stub drops the Link. Retain the raw route and forward
// the link props to the child as Expo does for asChild.
vi.mock('expo-router', () => ({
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
});

const theme = vi.hoisted(() => ({ colorScheme: 'light' }));
vi.mock('nativewind', async (original) => ({
  ...await original<typeof import('nativewind')>(),
  useColorScheme: () => theme,
}));

it.each([
  ['light', '#ffffff'],
  ['dark', colors.neutral[900]],
] as const)('keeps normal text readable on the %s background', async (scheme, background) => {
  theme.colorScheme = scheme;
  await i18n.changeLanguage('es');
  await renderScreen(NotFoundScreen);
  const label = getByText('Volver al inicio');
  // The screen stub omits NativeWind classes. Text's accent defaults to primary-500.
  const ink = label.style.color ? toHex(label.style.color) : colors.primary[500];
  expect(contrast(ink, background)).toBeGreaterThanOrEqual(4.5);
});
