// ============================================================
// The app: what the payment line says for every way to pay, on the way, at the
// destination and closed (TG-109). The same rides and the same sentences as the
// web (@tricigo/screen-test/payment-table), on the real ride and close screens.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { PAYMENT_CASES, PAYMENT_RIDE, type PaymentCase } from '@tricigo/screen-test/payment-table';
import { RideActiveView } from '@/components/RideActiveView';
import { RideCompleteView } from '@/components/RideCompleteView';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => createElement('div', { 'data-testid': 'ride-map' }) }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: null, isCached: false, cachedAt: null }), useDriverPosition: () => null,
}));
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => null }));
vi.mock('@/hooks/useETA', () => ({ useETA: () => ({ etaMinutes: null, etaPhase: null, isCalculating: false }) }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE_ID = '44444444-4444-4444-8444-444444444444';

let backend: FakeSupabase;
const line = () => document.querySelector<HTMLElement>('[data-testid="ride-payment-line"]');
const splitReads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_splits')).length;

async function show(c: PaymentCase, over: Record<string, unknown>, closed: boolean) {
  const now = new Date().toISOString();
  const splits = c.splits?.[closed ? 'charged' : 'open'];
  backend.onPath('/rest/v1/ride_splits', (req) =>
    splits === 'unread' ? json({ message: 'timeout' }, { status: 500 }) : restRowsResponse(req, (splits ?? []).map((s) => ({ ...s, ride_id: RIDE_ID }))));
  const ride = {
    id: RIDE_ID, customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555',
    pickup_location: { latitude: 23.1357, longitude: -82.3597 }, pickup_address: 'El Capitolio, Prado',
    dropoff_location: { latitude: 23.1436, longitude: -82.3829 }, dropoff_address: 'Hotel Nacional, Calle O',
    estimated_distance_m: 3200, estimated_duration_s: 720, actual_distance_m: null, actual_duration_s: null,
    scheduled_at: null, is_scheduled: false, accepted_at: now, created_at: now, share_token: null,
    ...PAYMENT_RIDE, ...c.ride, ...(closed ? { ...c.charged, completed_at: now } : {}), ...over,
  };
  useRideStore.setState({
    activeRide: ride as never, flowStep: closed ? 'completed' : over.status === 'searching' ? 'searching' : 'active',
    rideWithDriver: { ...ride, driver_user_id: '66666666-6666-4666-8666-666666666666', driver_name: 'QA Moto', driver_rating: 4 } as never,
  });
  // The rows were read and then an older copy of the ride came in without its mark.
  const staleMark = Array.isArray(splits) && !ride.is_split;
  if (staleMark) useRideStore.setState({ splits: splits.map((s) => ({ ...s, ride_id: RIDE_ID })) as never, splitsRead: { rideId: RIDE_ID, closed } as never });
  await renderScreen(closed ? RideCompleteView : over.status === 'searching' ? HomeScreen : RideActiveView);
  if (splits && !staleMark) await waitFor(() => expect(splitReads()).toBeGreaterThan(0));
}

/** The sentence, or no line at all. */
async function says(sentence: string | null) {
  if (sentence == null) { await flush(); expect(line()).toBeNull(); return; }
  await waitFor(() => expect(line()?.textContent ?? screenText()).toContain(sentence));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe.each(PAYMENT_CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
  it('searching', async () => {
    await show(c, { status: 'searching', driver_id: null, accepted_at: null }, false);
    await says(c.rider.way);
    // The summary card above the line: the fare of the ride, an estimate too.
    const [, fare] = screenText().match(/Tarifa estimada(?:[\d,]+ (?:CUP|TriciCoin))?(~?[\d,]+) (?:CUP|TriciCoin)/) ?? [];
    expect(fare).toMatch(/^~[\d,]+$/);
  });
  it.each(['accepted', 'in_progress'])('%s', async (status) => {
    await show(c, { status }, false);
    await says(c.rider.way);
  });
  it('at the destination', async () => {
    await show(c, { status: 'arrived_at_destination' }, false);
    await says(c.rider.arrived);
  });
  it('closed', async () => {
    await show(c, { status: 'completed' }, true);
    // Whoever asked for the ride reads how they paid, also next to the card of a split fare.
    if (c.rider.appCard) await waitFor(() => expect(screenText()).toContain(c.rider.appCard!));
    await says(c.rider.closed);
    expect(line()?.textContent ?? '').not.toContain('~');
  });
});
