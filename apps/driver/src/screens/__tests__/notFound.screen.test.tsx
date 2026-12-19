import { cloneElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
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
