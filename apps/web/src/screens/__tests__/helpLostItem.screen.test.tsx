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

it.each(['es', 'en', 'pt'])('explains both lost-item routes and finds the ticket label in %s', async (lng) => {
  const backend = installFakeSupabase();
  await backend.signIn({ id: 'rider-lost-help' });
  await i18n.changeLanguage(lng);
  await renderScreen(HelpPage);

  const question = String(i18n.t('web:help.q6_question'));
  const report = String(i18n.t('rider:lost_found.report_item'));
  const ticket = String(i18n.t('web:support.new_ticket')).replace(/^\+\s*/, '');
  const path = [i18n.t('web:nav.profile'), i18n.t('web:profile.menu_support'), ticket].join(' → ');
  const open = await waitFor(() => getButton(question));
  await press(open);
  const answer = document.getElementById(open.getAttribute('aria-controls')!)?.textContent;
  expect(answer).toContain(path);
  expect(answer).toContain(report);
  expect(answer).not.toMatch(/te conectaremos|we.ll connect|vamos conectar/i);

  await typeInto(getField(String(i18n.t('common:profile.help_search_faqs'))), ticket.toUpperCase());
  const result = getButton(question);
  expect(result.getAttribute('aria-expanded')).toBe('false');
  await press(result);
  expect(document.getElementById(result.getAttribute('aria-controls')!)?.textContent).toBe(answer);
});
