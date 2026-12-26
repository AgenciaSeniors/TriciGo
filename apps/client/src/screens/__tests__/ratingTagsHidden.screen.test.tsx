// TG-177: the completion screen must never send a rating tag the rider cannot see.
// Real RideCompleteView and review service against the fake HTTP backend; the
// categories switch and the tag catalogue are controlled per test. Harness
// borrowed from ratingTags.screen.test.tsx (PR #1569, TG-13 item 7).
import { beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { networkAttempts } from '@tricigo/screen-test/network';
import type { RideWithDriver, User } from '@tricigo/types';
import { RideCompleteView } from '@/components/RideCompleteView';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

// The switch is a tiny external store, so a test can flip it while the screen is up.
const flags = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    categories: true,
    listeners,
    set(value: boolean) { this.categories = value; listeners.forEach(fn => fn()); },
  };
});
vi.mock('@tricigo/api', async (importOriginal) => {
  const { useSyncExternalStore } = await import('react');
  return {
    ...await importOriginal<typeof import('@tricigo/api')>(),
    useFeatureFlag: (key: string, fallback = false) => {
      const on = useSyncExternalStore(
        (fn) => { flags.listeners.add(fn); return () => { flags.listeners.delete(fn); }; },
        () => flags.categories,
      );
      return key === 'categorized_ratings_enabled' ? on : fallback;
    },
  };
});
async function setCategories(value: boolean) {
  await act(async () => { flags.set(value); });
}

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
const visibleTags = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="checkbox"][aria-label]'))
    .map(el => el.getAttribute('aria-label'));

let backend: FakeSupabase;
let positive: string[];
let negative: string[];
// When set, catalogue reads (not the key lookups at submit) wait for it.
let catalogueGate: Promise<void> | null;

beforeEach(async () => {
  flags.categories = true;
  positive = ['clean_vehicle', 'great_conversation'];
  negative = ['dirty_vehicle', 'unsafe_driving'];
  catalogueGate = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/reviews', req => req.method === 'POST'
    ? json({ id: 'review-qa', ...(req.body as object) }, { status: 201 })
    : emptyRestResponse(req));
  backend.onPath('/rest/v1/review_tag_definitions', async (req: FakeRequest) => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    const filter = query.get('tag_key');
    if (!filter && catalogueGate) await catalogueGate;
    const all = [...new Set([...positive, ...negative, 'clean_vehicle', 'dirty_vehicle'])];
    const keys = filter
      ? all.filter(key => filter.includes(key))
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

/** Submits and returns the bodies posted to review_tags, after checking the review itself. */
async function submit(stars: number, comment?: string) {
  await press(getButton(label('submit_review')));
  await waitFor(() => expect(screenText()).toContain('✓'));
  const posts = backend.requests.filter(req => req.method === 'POST');
  const reviews = posts.filter(req => req.path.startsWith('/rest/v1/reviews'));
  expect(reviews).toHaveLength(1);
  expect(reviews[0]?.body).toMatchObject({
    ride_id: ride.id, reviewer_id: ride.customer_id, reviewee_id: ride.driver_user_id, rating: stars,
    ...(comment ? { comment } : {}),
  });
  expect(networkAttempts()).toEqual([]);
  return posts.filter(req => req.path.startsWith('/rest/v1/review_tags')).map(req => req.body);
}

it.each([3, 4])('with categories off, %i stars sends no hidden tag', async stars => {
  flags.categories = false;
  await renderScreen(RideCompleteView);
  await rate(stars);
  expect(screenText()).not.toContain(label('rating_tags_title'));
  expect(screenText()).not.toContain(label('rating_tags_title_low'));
  expect(visibleTags()).toEqual([]);
  expect(await submit(stars)).toEqual([]);
});

it('categories switched off after the stars: the chosen tag is not sent', async () => {
  await renderScreen(RideCompleteView);
  await rate(3);
  await press(checkbox('dirty_vehicle')!);
  expect(checkbox('dirty_vehicle')?.getAttribute('aria-checked')).toBe('true');
  await setCategories(false);
  expect(checkbox('dirty_vehicle')).toBeNull();
  expect(await submit(3)).toEqual([]);
});

it('categories switched off and back on: the hidden choice is dropped, nothing is preselected', async () => {
  await renderScreen(RideCompleteView);
  await rate(4);
  await press(checkbox('great_conversation')!);
  await setCategories(false);
  await setCategories(true);
  expect(checkbox('clean_vehicle')?.getAttribute('aria-checked')).toBe('false');
  expect(checkbox('great_conversation')?.getAttribute('aria-checked')).toBe('false');
  expect(await submit(4)).toEqual([]);
});

it('a late catalogue never sends a stale tag the rider no longer sees', async () => {
  let release!: () => void;
  catalogueGate = new Promise(resolve => { release = resolve; });
  // In the live catalogue the first fallback tag exists but falls outside the three shown.
  positive = ['great_conversation', 'expert_navigation', 'smooth_driving', 'clean_vehicle'];
  negative = ['rude_behavior', 'unsafe_driving'];
  await renderScreen(RideCompleteView);
  await rate(4); // Pick from the fallback list before the catalogue arrives.
  await press(checkbox('clean_vehicle')!);
  expect(checkbox('clean_vehicle')?.getAttribute('aria-checked')).toBe('true');
  await typeInto(getField(label('your_comment')), 'Muy bien');
  await act(async () => { release(); });
  await waitFor(() => expect(checkbox('expert_navigation')).not.toBeNull());
  expect(checkbox('clean_vehicle')).toBeNull();
  // The stale choice is dropped, and no new default is slipped in behind the rider's back.
  expect(['great_conversation', 'expert_navigation', 'smooth_driving']
    .map(tag => checkbox(tag)?.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
  expect(await submit(4, 'Muy bien')).toEqual([]);
});

it('with categories on, the visible choices are what is sent (control)', async () => {
  await renderScreen(RideCompleteView);
  await rate(2);
  await press(checkbox('dirty_vehicle')!);
  expect(checkbox('dirty_vehicle')?.getAttribute('aria-checked')).toBe('true');
  await press(checkbox('unsafe_driving')!);
  expect(await submit(2)).toEqual([[
    { review_id: 'review-qa', tag_id: 'dirty_vehicle-id' },
    { review_id: 'review-qa', tag_id: 'unsafe_driving-id' },
  ]]);
});

// TG177-R1: changing the stars within the same category keeps the rider's own choice.
it.each([[2, 3, 'dirty_vehicle'], [4, 5, 'clean_vehicle']])(
  'a deselected option stays deselected from %i to %i stars',
  async (from, to, tag) => {
    await renderScreen(RideCompleteView);
    await rate(from);
    await press(checkbox(tag)!);
    expect(checkbox(tag)?.getAttribute('aria-checked')).toBe('true');
    await press(checkbox(tag)!);
    await rate(to);
    expect(checkbox(tag)?.getAttribute('aria-checked')).toBe('false');
    expect(await submit(to)).toEqual([]);
  },
);

it('retains just the chosen option and comment for an explicit retry after failure', async () => {
  let attempts = 0;
  backend.onPath('/rest/v1/reviews', req => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return ++attempts === 1
      ? json({ message: 'unavailable' }, { status: 503 })
      : json({ id: 'review-qa', ...(req.body as object) }, { status: 201 });
  });
  const tagWrites = () => backend.requests.filter(req => req.method === 'POST' && req.path.startsWith('/rest/v1/review_tags'));
  await renderScreen(RideCompleteView);
  await rate(4);
  await press(checkbox('great_conversation')!);
  await typeInto(getField(label('your_comment')), 'Muy bien');
  await press(getButton(label('submit_review')));
  await waitFor(() => expect(attempts).toBe(1));
  expect(tagWrites()).toHaveLength(0);
  expect(checkbox('great_conversation')?.getAttribute('aria-checked')).toBe('true');
  expect(checkbox('clean_vehicle')?.getAttribute('aria-checked')).toBe('false');
  await press(getButton(label('submit_review')));
  await waitFor(() => expect(tagWrites()).toHaveLength(1));
  expect(attempts).toBe(2);
  expect(tagWrites()[0]?.body).toEqual([{ review_id: 'review-qa', tag_id: 'great_conversation-id' }]);
  const reviews = backend.requests.filter(req => req.method === 'POST' && req.path.startsWith('/rest/v1/reviews'));
  expect(reviews[1]?.body).toMatchObject({ comment: 'Muy bien', rating: 4, ride_id: ride.id });
  expect(networkAttempts()).toEqual([]);
});
