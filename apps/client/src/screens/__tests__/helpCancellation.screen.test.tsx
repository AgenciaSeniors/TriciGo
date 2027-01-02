// TG-43 / R8-05. Exercise each rider FAQ through its question on the Help screen.
// Grace periods vary by service, and a late driver does not guarantee a free cancellation.
import { describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import HelpScreen from '../../../app/profile/help';

async function openAnswer(language: string, number: 3 | 5) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  const rider = { id: '11111111-1111-4111-8111-111111111111', role: 'customer' } as User;
  await backend.signIn(rider);
  useAuthStore.getState().setUser(rider);
  await i18n.changeLanguage(language);
  await renderScreen(HelpScreen);

  const t = i18n.getFixedT(language, 'common');
  const answer = t(`profile.faq_a${number}`);
  expect(screenText()).not.toContain(answer);
  await press(getButton(t(`profile.faq_q${number}`)));
  return getByText(answer).textContent;
}

describe.each([
  {
    language: 'es',
    grace: /mientras se busca conductor.*primeros minutos.*no baja tu calificación/i,
    later: /primera cancelación.*24 horas tampoco.*siguientes sí/i,
    warning: /antes de confirmar.*cuenta/i,
    rating: /calificación/i,
  },
  {
    language: 'en',
    grace: /look for a driver.*first minutes.*doesn't lower your rating/i,
    later: /first cancellation.*24 hours doesn't either.*later ones do/i,
    warning: /before you confirm.*counts/i,
    rating: /rating/i,
  },
  {
    language: 'pt',
    grace: /procuramos um motorista.*primeiros minutos.*não baixa sua avaliação/i,
    later: /primeiro cancelamento.*24 horas também não.*seguintes sim/i,
    warning: /antes de confirmar.*conta/i,
    rating: /avaliação/i,
  },
])('Help cancellation rules in $language (R8-05)', ({ language, grace, later, rating, warning }) => {
  it('explains the grace period and the rolling 24-hour rule', async () => {
    const answer = await openAnswer(language, 3);
    expect(answer).toMatch(grace);
    expect(answer).toMatch(later);
    expect(answer).toMatch(warning);
    expect(answer).not.toMatch(/del día|of the day|do dia|\d+\s*min/i);
  });

  it('points a rider whose driver is late to the warning before confirmation', async () => {
    const answer = await openAnswer(language, 5);
    expect(answer).toMatch(warning);
    expect(answer).toMatch(rating);
    expect(answer).not.toMatch(/sin penalización|without penalty|sem penalidade|\d+\s*min/i);
  });
});
