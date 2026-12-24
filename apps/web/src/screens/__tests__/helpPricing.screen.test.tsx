import { act, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n/web';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import HelpPage from '@/app/profile/help/page';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('es'); });
});

async function openHelp(language: string) {
  await installFakeSupabase().signIn({ id: 'rider-pricing-help' });
  await i18n.changeLanguage(language);
  await renderScreen(HelpPage);
  return waitFor(() => getField(String(i18n.t('common:profile.help_search_faqs'))));
}

async function openAnswer(key: string) {
  const button = getButton(String(i18n.t(key)));
  await press(button);
  const answer = document.getElementById(button.getAttribute('aria-controls')!);
  expect(answer?.hidden).toBe(false);
  return answer?.textContent;
}

for (const [language, price, promo, estimate, signup] of [
  ['es', 'precio', 'CODIGO PROMOCIONAL', 'estimación', 'registro'],
  ['en', 'price', 'PROMO CODE', 'estimate', 'sign-up'],
  ['pt', 'preco', 'CODIGO PROMOCIONAL', 'estimativa', 'cadastro'],
] as const) {
  it('finds the shared fare explanation in ' + language, async () => {
    const search = await openHelp(language);
    await typeInto(search, price);
    // The same answer as /support: it names the cars as /book does.
    expect(await openAnswer('common:profile.faq_q2')).toBe(i18n.t('web:support.faq_a2'));
  });

  it('distinguishes a typed code from an eligible sign-up code in ' + language, async () => {
    const search = await openHelp(language);
    await typeInto(search, promo);
    const answer = await openAnswer('common:profile.faq_q9');
    expect(answer).toContain(estimate);
    expect(answer).toContain(i18n.t('rider:ride.apply_promo'));
    expect(answer).toContain(signup);
    expect(answer).not.toBe(i18n.t('common:profile.faq_a9'));
    await typeInto(search, 'zzzzzz');
    expect(screenText()).toContain(i18n.t('common:profile.help_no_faq_results'));
    await typeInto(search, '');
    await act(async () => { await i18n.changeLanguage(language === 'pt' ? 'en' : 'pt'); });
    expect(getButton(String(i18n.t('common:profile.faq_q9'))).getAttribute('aria-expanded')).toBe('false');
  });
}

it('keeps the price question focused when toggling a single search result', async () => {
  const search = await openHelp('es');
  await typeInto(search, 'precio');
  const button = getButton(String(i18n.t('common:profile.faq_q2')));
  button.focus();
  expect(document.activeElement).toBe(button);
  for (const state of ['true', 'false']) {
    await press(button);
    expect(button.getAttribute('aria-expanded')).toBe(state);
    expect(document.activeElement).toBe(button);
  }
});
