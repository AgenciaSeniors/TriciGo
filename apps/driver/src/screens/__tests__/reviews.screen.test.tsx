// ============================================================
// Reseñas: a tag shows its translation, never its database key (TG-73).
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import DriverReviewsScreen from '../../../app/profile/reviews';
import { useAuthStore } from '@/stores/auth.store';

const USER = '00000000-0000-4000-8000-00000000d001';
// The tags a passenger gives a driver (migration 00397) and their label_es.
const POSITIVE: Record<string, string> = {
  clean_vehicle: 'Vehículo limpio',
  great_conversation: 'Gran conversación',
  expert_navigation: 'Navegación experta',
  smooth_driving: 'Manejo suave',
  went_above_and_beyond: 'Fue más allá',
};
const NEGATIVE: Record<string, string> = {
  dirty_vehicle: 'Vehículo sucio',
  unsafe_driving: 'Manejo inseguro',
  rude_behavior: 'Comportamiento grosero',
  wrong_route: 'Ruta incorrecta',
  long_wait: 'Espera larga',
};
let backend: FakeSupabase;

function answerTags(positive: string[], negative: string[]) {
  backend.onPath('/rest/v1/rpc/get_review_tag_summary', () =>
    json([...positive, ...negative].map((tag_key) => ({ tag_key, count: 2 }))));
  backend.onPath('/rest/v1/review_tag_definitions', (req) => {
    const keys = req.path.includes('is_positive=eq.true') ? positive : negative;
    return json(keys.map((tag_key, sort_order) => ({ tag_key, sort_order })));
  });
}

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_review_summary', () =>
    json({ average_rating: 5, total_reviews: 1, rating_distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 } }));
  useAuthStore.setState({ user: { id: USER } as never });
});

describe('driver Reseñas: tags', { timeout: 30_000 }, () => {
  it('every tag a passenger can give shows in Spanish', async () => {
    answerTags(Object.keys(POSITIVE), Object.keys(NEGATIVE));
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain('Vehículo limpio'));
    for (const label of [...Object.values(POSITIVE), ...Object.values(NEGATIVE)]) expect(screenText()).toContain(label);
    expect(screenText()).not.toContain('clean vehicle');
  });

  it('a tag without a translation shows a generic text, not its key', async () => {
    answerTags(['brand_new_tag'], []);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain('Otro comentario'));
    expect(screenText()).not.toMatch(/brand[ _]new/);
  });

  it('the tags on a review follow the same rule', async () => {
    backend.onPath('/rest/v1/reviews', () => json([{
      id: 'r1', rating: 5, comment: null, created_at: '2026-12-06T15:00:00Z', tags: ['smooth_driving', 'brand_new_tag'],
    }]));
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain('Manejo suave'));
    expect(screenText()).toContain('Otro comentario');
  });
});
