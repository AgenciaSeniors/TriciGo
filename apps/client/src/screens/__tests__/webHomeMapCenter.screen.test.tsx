// TG-33: the web home opened its map on La Habana, and the middle of that map could be confirmed as the
// pickup of a rider of any province. Without a position it opens on all of Cuba, and nothing is confirmed
// until the map comes closer.
import type * as RN from 'react-native';
import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

const shown = vi.hoisted(() => ({ props: {} as { center?: number[]; onCenterChanged?: (c: { lng: number; lat: number }, tooFar: boolean) => void } }));
vi.mock('react-native', async (importOriginal) => {
  const real = await importOriginal<typeof RN>();
  return { ...real, Platform: { ...real.Platform, OS: 'web' } };
});
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: (props: typeof shown.props) => { shown.props = props; return null; } }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  reverseGeocode: async () => 'Milanés e/ Ayuntamiento y Santa Teresa',
}));

import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer', is_active: true };
const comeCloser = tr('ride.map_come_closer', { ns: 'rider' });
const confirm = () => queryAllButtons(tr('confirm', { ns: 'common' }));
const mapAt = (lng: number, lat: number, tooFar: boolean) => act(async () => shown.props.onCenterChanged!({ lng, lat }, tooFar));

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

it('asks to come closer instead of confirming the middle of Cuba', async () => {
  await renderScreen(HomeScreen);
  await waitFor(() => expect(shown.props.onCenterChanged).toBeDefined(), 5000);
  expect(shown.props.center).toBeUndefined();
  expect(screenText()).toContain(comeCloser);

  await mapAt(-79.5, 21.5, true);
  await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
  expect(confirm()).toEqual([]);

  await mapAt(-81.5783, 23.0467, false);
  await waitFor(() => expect(confirm()).toHaveLength(1), 5000);
  expect(screenText()).not.toContain(comeCloser);

  // Taken far again, the address of before is not confirmed.
  await mapAt(-81.5783, 23.0467, true);
  expect(confirm()).toEqual([]);
  expect(screenText()).toContain(comeCloser);
}, 30_000);
