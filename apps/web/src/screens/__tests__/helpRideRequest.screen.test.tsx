// TG-434. Profile Help, public Support and rider Help agree on requesting a ride.
import { act, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n/web';
import { getButton, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import HelpPage from '@/app/profile/help/page';

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('es'); });
});

it.each([
  ['es', 'CONDUCTOR CERCANO'],
  ['en', 'NEARBY DRIVER'],
  ['pt', 'MOTORISTA PROXIMO'],
])('shows and finds the rider answer without promising an assignment time in %s', async (lng, query) => {
  const backend = installFakeSupabase();
  await backend.signIn({ id: 'rider-help' });
  await i18n.changeLanguage(lng);
  await renderScreen(HelpPage);

  const question = String(i18n.t('web:help.q1_question'));
  const answer = String(i18n.t('common:profile.faq_a1'));
  const first = await waitFor(() => getButton(question));
  await press(first);
  const panel = document.getElementById(first.getAttribute('aria-controls')!);
  expect(panel?.textContent).toBe(answer);
  expect(answer).toBe(i18n.t('web:support.faq_a1'));
  expect(answer).not.toMatch(/en minutos|in minutes|em minutos/i);

  await typeInto(getField(String(i18n.t('common:profile.help_search_faqs'))), query);
  const match = getButton(question);
  expect(match.getAttribute('aria-expanded')).toBe('false');
  await press(match);
  expect(document.getElementById(match.getAttribute('aria-controls')!)?.textContent).toBe(answer);
});
