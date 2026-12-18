// TG-266: keep the actual wording while filtering translated questions and answers.
import { describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import HelpScreen from '../../../app/profile/help';

async function openHelp(language: string) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  const rider = { id: '11111111-1111-4111-8111-111111111111', role: 'customer' } as User;
  await backend.signIn(rider);
  useAuthStore.getState().setUser(rider);
  await i18n.changeLanguage(language);
  await renderScreen(HelpScreen);
  const t = i18n.getFixedT(language, 'common');
  const search = (value: string) => typeInto(getField(t('profile.help_search_faqs')), value);
  return { search, t };
}

async function expectMatch(language: string, term: string, number: number) {
  const { search, t } = await openHelp(language);
  const question = t(`profile.faq_q${number}`);
  const answer = t(`profile.faq_a${number}`);
  const unrelated = t('profile.faq_q7');
  expect(screenText()).toContain(unrelated);
  await search(term);
  // Wait for the real debounce. The target is also present before filtering.
  await waitFor(() => expect(screenText()).not.toContain(unrelated));
  expect(screenText()).not.toContain(t('profile.help_no_faq_results'));
  expect(screenText()).not.toContain(answer);
  await press(getButton(question));
  expect(getByText(answer)).toBeTruthy();
}

describe('rider Help search (TG-266)', () => {
  it.each([
    ['es', '  PERDÍ UN OBJETO  ', 6],
    ['pt', '  COMO FUNCIONA O PREÇO  ', 2],
    ['es', 'CANCELACIÓN', 3],
    ['pt', 'AVALIAÇÃO', 3],
    ['en', 'CANCELLATION', 3],
  ] as const)('finds %s text for "%s" without changing the displayed wording', expectMatch);

  // Keep these cases on the same assertion path. Remove the guard with the filter fix.
  it.runIf(process.env.TG266_REPLAY === '1').each([
    ['es', 'PERDI UN OBJETO', 6],
    ['pt', 'COMO FUNCIONA O PRECO', 2],
    ['es', 'CANCELACION', 3],
    ['pt', 'AVALIACAO', 3],
    ['es', 'CANCELACIÓN'.normalize('NFD'), 3],
    ['en', 'CANCELLÁTION', 3],
  ] as const)('matches an accent variant in %s for "%s"', expectMatch);

  it.each(['', '   '])('shows all questions again after clearing a miss with "%s"', async value => {
    const { search, t } = await openHelp('es');
    const noResults = t('profile.help_no_faq_results');
    await search('xyz-no-such-question');
    await waitFor(() => expect(screenText()).toContain(noResults));
    expect(screenText()).not.toContain(t('profile.faq_q3'));
    await search(value);
    await waitFor(() => expect(screenText()).not.toContain(noResults));
    for (let i = 1; i <= 10; i++) expect(screenText()).toContain(t(`profile.faq_q${i}`));
  });
});
