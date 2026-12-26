// Seen on the emulator (P16): the app asked "¿Qué destacó?" over the tags of a bad ride. The web
// draws the same tags with the same question.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { RateDriverCard } from '@/components/RateDriverCard';

vi.mock('@tricigo/api', async (original) => ({
  ...(await original<typeof import('@tricigo/api')>()),
  useFeatureFlag: (key: string, fallback = false) => key === 'categorized_ratings_enabled' || fallback,
}));

beforeEach(() => { installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req)); });
afterEach(async () => { await i18n.changeLanguage('es'); });

describe.each([
  ['es', '¿Qué salió mal?', '¿Qué destacó?'],
  ['en', 'What went wrong?', 'What stood out?'],
  ['pt', 'O que deu errado?', 'O que se destacou?'],
])('the question over the tags in %s', (language, wrong, right) => {
  it('goes with the tags under it', async () => {
    await i18n.changeLanguage(language);
    await renderScreen(RateDriverCard, { rideId: 'ride-1', reviewerId: 'rider-1', driverUserId: 'driver-1' });
    const star = (count: number) => getButton(i18n.t('ride.rate_stars', { ns: 'rider', count }));
    await waitFor(() => star(1));
    for (const [stars, asked, other] of [[1, wrong, right], [2, wrong, right], [5, right, wrong], [3, wrong, right], [4, right, wrong]] as const) {
      await press(star(stars));
      expect(screenText(), `${stars}`).toContain(asked);
      expect(screenText(), `${stars}`).not.toContain(other);
    }
  });
});
