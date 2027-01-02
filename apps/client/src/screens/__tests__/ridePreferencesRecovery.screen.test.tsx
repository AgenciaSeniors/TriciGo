import { beforeEach, expect, it } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import RidePreferencesScreen from '../../../app/profile/ride-preferences';

const rider = '11111111-1111-4111-8111-111111111111';
const profile = { id: 'profile-13', user_id: rider };
const draft = { luggage_trunk: true };
const path = '/rest/v1/customer_profiles';
let backend: ReturnType<typeof installFakeSupabase>;

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: rider });
  useAuthStore.setState({ user: { id: rider } as User });
  useRideStore.getState().setRidePreferences(draft);
});

function expectProfileCalls(methods: string[]) {
  const calls = backend.requests.filter(req => req.path.startsWith(path));
  expect(calls.map(req => req.method)).toEqual(methods);
  for (const req of calls) {
    const filters = new URLSearchParams(req.path.split('?')[1]);
    if (req.method === 'GET') expect(filters.get('user_id')).toBe('eq.' + rider);
    else expect(filters.get('id')).toBe('eq.' + profile.id);
  }
}

const rejected = () => json({ message: 'synthetic failure' }, { status: 400 });

async function retryFromError() {
  await waitFor(() => expect(screenText()).toContain(tr('errors.preferences_load_failed')));
  expect(queryAllButtons(tr('preferences.temp_warm'))).toHaveLength(0);
  expect(document.querySelector('[role="switch"]')).toBeNull();
  expect(useRideStore.getState().draft.ridePreferences).toEqual(draft);
  await press(getButton(tr('retry')));
}

async function expectWarmForm() {
  const warm = await waitFor(() => getButton(tr('preferences.temp_warm')));
  expect(warm.getAttribute('aria-selected')).toBe('true');
  expect(screenText()).not.toContain(tr('errors.preferences_load_failed'));
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
}

it('keeps the form locked across failed reads and retries without creating a profile', async () => {
  const stored = { temperature: 'warm', quiet_mode: false };
  let reads = 0;
  backend.onPath(path, req => ++reads <= 2
    ? rejected()
    : restRowsResponse(req, [{ ...profile, ride_preferences: stored }]));

  await renderScreen(RidePreferencesScreen);
  await retryFromError();
  await retryFromError();
  await expectWarmForm();
  expectProfileCalls(['GET', 'GET', 'GET']);
  expect(useRideStore.getState().draft.ridePreferences).toEqual(stored);
});

it('reads preferences again after a rejected repair and preserves the new temperature', async () => {
  const legacy = { quiet_mode: true, conversation_ok: true, luggage_trunk: false };
  const repairs: FakeRequest[] = [];
  backend.onPath(path, req => {
    if (req.method === 'PATCH') {
      repairs.push(req);
      if (repairs.length === 1) return rejected();
      return restRowsResponse(req, [{ ...profile, ...(req.body as object) }]);
    }
    const temperature = repairs.length === 0 ? 'cool' : 'warm';
    return restRowsResponse(req, [{ ...profile, ride_preferences: { ...legacy, temperature } }]);
  });

  await renderScreen(RidePreferencesScreen);
  await retryFromError();
  await expectWarmForm();
  expectProfileCalls(['GET', 'PATCH', 'GET', 'PATCH']);
  const repaired = { ...legacy, conversation_ok: false };
  for (const [index, temperature] of ['cool', 'warm'].entries()) {
    expect(repairs[index]?.body).toEqual({ ride_preferences: { ...repaired, temperature } });
  }
  expect(useRideStore.getState().draft.ridePreferences).toEqual({ ...repaired, temperature: 'warm' });
});
