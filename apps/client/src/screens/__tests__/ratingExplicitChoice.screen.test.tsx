// TG-330. Inspect the displayed choices and the real review service's HTTP
// writes separately. Everything, including the catalogue, stays local.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { networkAttempts } from '@tricigo/screen-test/network';
import type { RideWithDriver, User } from '@tricigo/types';
import { RideCompleteView } from '@/components/RideCompleteView';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

vi.mock('@tricigo/api', async original => ({
  ...await original<typeof import('@tricigo/api')>(),
  useFeatureFlag: (key: string, fallback = false) => key === 'categorized_ratings_enabled' || fallback,
}));

const ride = {
  id: '11111111-1111-4111-8111-111111111111',
  customer_id: '22222222-2222-4222-8222-222222222222',
  driver_id: '33333333-3333-4333-8333-333333333333',
  driver_user_id: '44444444-4444-4444-8444-444444444444',
  driver_name: 'QA', status: 'completed', ride_mode: 'passenger',
  service_type: 'moto_standard', payment_method: 'cash', final_fare_cup: 1500,
  pickup_address: 'Origin', dropoff_address: 'Destination', completed_at: '2026-12-19T11:00:00Z',
} as RideWithDriver;
const positive = ['clean_vehicle', 'great_conversation'];
const negative = ['dirty_vehicle', 'unsafe_driving'];
const label = (key: string) => tr('ride.' + key, { ns: 'rider' });
const choices = () => Array.from(document.querySelectorAll<HTMLElement>('[role="checkbox"]'));
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/reviews', req => req.method === 'POST'
    ? json({ id: 'test-review', ...(req.body as object) }, { status: 201 })
    : emptyRestResponse(req));
  backend.onPath('/rest/v1/review_tag_definitions', req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    const lookup = query.get('tag_key');
    const keys = lookup
      ? [...positive, ...negative].filter(key => lookup.includes(key))
      : query.get('is_positive') === 'eq.true' ? positive : negative;
    return restRowsResponse(req, keys.map((key, i) => ({ id: key + '-id', tag_key: key, sort_order: i })));
  });
  useAuthStore.getState().setUser({ id: ride.customer_id, role: 'customer' } as User);
  useRideStore.getState().resetAll();
  useRideStore.getState().setActiveRide(ride);
  useRideStore.getState().setRideWithDriver(ride);
  useRideStore.getState().setFlowStep('completed');
  await renderScreen(RideCompleteView);
  expect(choices()).toHaveLength(0);
});

async function rate(count: number) {
  const name = tr(count === 1 ? 'ride.rate_stars_one' : 'ride.rate_stars_other', { ns: 'rider', count });
  const button = document.querySelector<HTMLElement>(`[role="radio"][aria-label="${name}"]`);
  expect(button).not.toBeNull();
  await press(button!);
  const expected = count >= 4 ? positive : negative;
  await waitFor(() => expect(choices().map(el => el.getAttribute('aria-label')))
    .toEqual(expected.map(key => label('tag_' + key))));
}

async function submit(stars: number) {
  const checked = choices().map(el => el.getAttribute('aria-checked'));
  await press(getButton(label('submit_review')));
  await waitFor(() => expect(screenText()).toContain('✓'));
  const posts = backend.requests.filter(req => req.method === 'POST');
  const reviews = posts.filter(req => req.path.startsWith('/rest/v1/reviews'));
  expect(reviews).toHaveLength(1);
  expect(reviews[0]?.body).toMatchObject({
    ride_id: ride.id, reviewer_id: ride.customer_id, reviewee_id: ride.driver_user_id, rating: stars,
  });
  expect(networkAttempts()).toEqual([]);
  const writes = posts.filter(req => req.path.startsWith('/rest/v1/review_tags')).map(req => req.body);
  return { checked, writes };
}

it.each([[2, 3, 'unsafe_driving'], [4, 5, 'great_conversation']] as const)(
  'retains only the manual choice when changing %i to %i stars',
  async (from, to, key) => {
    await rate(from);
    // Establish the same starting point before and after the default is removed.
    if (choices()[0]!.getAttribute('aria-checked') === 'true') await press(choices()[0]!);
    await press(choices()[1]!);
    await rate(to);
    expect(await submit(to)).toEqual({
      checked: ['false', 'true'],
      writes: [[{ review_id: 'test-review', tag_id: key + '-id' }]],
    });
  },
);

// These reproduce the open defect. Remove the gate with the reviewed fix.
describe.runIf(process.env.TG330_EXPLICIT === '1')('explicit choices only', () => {
  it.each([1, 2, 3, 4, 5])('rating %i alone leaves every option unchecked and sends no tag', async stars => {
    await rate(stars);
    expect(await submit(stars)).toEqual({ checked: ['false', 'false'], writes: [] });
  });

  it.each([[3, 'unsafe_driving'], [4, 'great_conversation']] as const)(
    'one tap at %i stars sends just the chosen option',
    async (stars, key) => {
      await rate(stars);
      await press(choices()[1]!);
      expect(await submit(stars)).toEqual({
        checked: ['false', 'true'],
        writes: [[{ review_id: 'test-review', tag_id: key + '-id' }]],
      });
    },
  );

  it.each([[3, 4], [4, 3]])('switching from %i to %i stars starts with no selection', async (from, to) => {
    await rate(from);
    await press(choices()[1]!);
    await rate(to);
    expect(await submit(to)).toEqual({ checked: ['false', 'false'], writes: [] });
  });
});
