// TG-13 item 7. Exercise the real completion view and review service.
// A synthetic ride, a controlled category flag and fake HTTP keep the flow local.
import { i18n } from '@tricigo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { networkAttempts } from '@tricigo/screen-test/network';
import type { RideWithDriver, User } from '@tricigo/types';
import { RideCompleteView } from '@/components/RideCompleteView';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

const flags = vi.hoisted(() => ({ categories: true }));
vi.mock('@tricigo/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tricigo/api')>(),
  useFeatureFlag: (key: string, fallback = false) =>
    key === 'categorized_ratings_enabled' ? flags.categories : fallback,
}));

const ride = {
  id: '11111111-1111-4111-8111-111111111111',
  customer_id: '22222222-2222-4222-8222-222222222222',
  driver_id: '33333333-3333-4333-8333-333333333333',
  driver_user_id: '44444444-4444-4444-8444-444444444444',
  driver_name: 'QA', status: 'completed', ride_mode: 'passenger',
  service_type: 'moto_standard', payment_method: 'cash', final_fare_cup: 1500,
  pickup_address: 'Origen', dropoff_address: 'Destino', completed_at: '2026-12-18T11:00:00Z',
} as RideWithDriver;
const label = (key: string) => tr(`ride.${key}`, { ns: 'rider' });
const checkbox = (tag: string) =>
  document.querySelector<HTMLElement>(`[role="checkbox"][aria-label="${label('tag_' + tag)}"]`);
let backend: FakeSupabase;

beforeEach(async () => {
  flags.categories = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/reviews', req => req.method === 'POST'
    ? json({ id: 'review-qa', ...(req.body as object) }, { status: 201 })
    : emptyRestResponse(req));
  // Supply a catalogue at mount and resolve only the requested keys on submit.
  backend.onPath('/rest/v1/review_tag_definitions', req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    const filter = query.get('tag_key');
    const positive = ['clean_vehicle', 'great_conversation'];
    const negative = ['dirty_vehicle', 'unsafe_driving'];
    const keys = filter
      ? [...positive, ...negative].filter(key => filter.includes(key))
      : query.get('is_positive') === 'eq.true' ? positive : negative;
    return restRowsResponse(req, keys.map((key, i) => ({ id: key + '-id', tag_key: key, sort_order: i })));
  });
  useAuthStore.getState().setUser({ id: ride.customer_id, role: 'customer' } as User);
  await backend.signIn({ id: ride.customer_id });
  useRideStore.getState().resetAll();
  useRideStore.getState().setActiveRide(ride);
  useRideStore.getState().setRideWithDriver(ride);
  useRideStore.getState().setFlowStep('completed');
});

async function rate(stars: number) {
  const star = document.querySelector<HTMLElement>(`[aria-label="${stars} estrellas"]`);
  expect(star).not.toBeNull();
  await press(star!);
}

async function submit(stars: number) {
  await press(getButton(label('submit_review')));
  await waitFor(() => expect(screenText()).toContain('✓'));
  const posts = backend.requests.filter(req => req.method === 'POST');
  const reviews = posts.filter(req => req.path.startsWith('/rest/v1/reviews'));
  expect(reviews).toHaveLength(1);
  expect(reviews[0]?.body).toMatchObject({
    ride_id: ride.id, reviewer_id: ride.customer_id, reviewee_id: ride.driver_user_id, rating: stars,
  });
  expect(networkAttempts()).toEqual([]);
  return posts.filter(req => req.path.startsWith('/rest/v1/review_tags')).map(req => req.body);
}

it.each([[3, 'dirty_vehicle'], [4, 'clean_vehicle']] as const)('removing a manually chosen tag keeps %i stars', async (stars, tag) => {
  await renderScreen(RideCompleteView);
  await rate(stars);
  expect(checkbox(tag)?.getAttribute('aria-checked')).toBe('false');
  await press(checkbox(tag)!);
  expect(checkbox(tag)?.getAttribute('aria-checked')).toBe('true');
  await press(checkbox(tag)!);
  expect(await submit(stars)).toEqual([]);
});

it('switching from three to four stars only submits the visible positive selection', async () => {
  await renderScreen(RideCompleteView);
  await rate(3);
  await press(checkbox('dirty_vehicle')!);
  await rate(4);
  expect(checkbox('dirty_vehicle')).toBeNull();
  await press(checkbox('great_conversation')!);
  expect(checkbox('great_conversation')).not.toBeNull();
  expect(await submit(4)).toEqual([[{ review_id: 'review-qa', tag_id: 'great_conversation-id' }]]);
});

// Seen on the emulator (P16): one star, and "¿Qué destacó?" over "Vehículo sucio".
describe.each([
  ['es', '¿Qué salió mal?', '¿Qué destacó?'],
  ['en', 'What went wrong?', 'What stood out?'],
  ['pt', 'O que deu errado?', 'O que se destacou?'],
])('the question over the tags in %s', (language, wrong, right) => {
  afterEach(async () => { await i18n.changeLanguage('es'); });

  it('asks what went wrong with the tags of a low rating, and what stood out with a high one', async () => {
    await i18n.changeLanguage(language);
    await renderScreen(RideCompleteView);
    for (const [stars, asked, other] of [[1, wrong, right], [2, wrong, right], [5, right, wrong], [3, wrong, right], [4, right, wrong]] as const) {
      await press(document.querySelectorAll<HTMLElement>('[role="radio"]')[stars - 1]!);
      expect(screenText(), `${stars}`).toContain(asked);
      expect(screenText(), `${stars}`).not.toContain(other);
    }
  });
});
