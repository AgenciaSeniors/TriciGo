// TG-13. Start with no active ride in memory. The home screen, the hook mounted by
// the root layout and the ride and driver services run against synthetic HTTP data.
import { act } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, flush, renderScreen, screenText } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useRideInit } from '@/hooks/useRide';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/hooks/useRoutePolyline', () => ({
  useRoutePolyline: () => ({ coordinates: null, distanceM: null, durationS: null, stops: [] }),
}));

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera Prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const ride = {
  id: '22222222-2222-4222-8222-222222222222', customer_id: rider.id,
  driver_id: '33333333-3333-4333-8333-333333333333', vehicle_id: 'test-vehicle',
  service_type: 'moto_standard', payment_method: 'cash', ride_mode: 'passenger',
  pickup_address: 'El Capitolio, Prado', pickup_lat: 23.1352, pickup_lng: -82.3597,
  dropoff_address: 'Hotel Nacional, Calle O', dropoff_lat: 23.1436, dropoff_lng: -82.3829,
  estimated_fare_cup: 1500, estimated_distance_m: 3200, estimated_duration_s: 720,
  is_scheduled: false, scheduled_at: null,
};

function HomeWithWatcher() {
  useRideInit();
  return <HomeScreen />;
}

let backend: FakeSupabase;
let status: string;
let lookupOffline: boolean;
let detailOffline: boolean;
const failedRead = () => json({ message: 'timeout' }, { status: 500 });

beforeEach(async () => {
  backend = installFakeSupabase();
  status = 'in_progress';
  lookupOffline = false;
  detailOffline = false;
  const created = new Date().toISOString();
  let updated = created;
  let previous = status;
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    if (previous !== status) {
      updated = new Date().toISOString();
      previous = status;
    }
    const row = { ...ride, status, created_at: created, updated_at: updated };
    if (query.get('id') === 'eq.' + ride.id) {
      return detailOffline ? failedRead() : restRowsResponse(req, [row]);
    }
    // Home also asks for the last completed ride. Only active reads get this one.
    if (query.get('customer_id') !== 'eq.' + rider.id || !query.get('status')?.includes(status)) {
      return emptyRestResponse(req);
    }
    return lookupOffline ? failedRead() : restRowsResponse(req, [row]);
  });
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([{
    user_id: 'test-driver', rating_avg: 4.8, total_rides_completed: 35,
  }]));
  // As a rider the direct users read is empty. The public name comes from the ride.
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', req =>
    restRowsResponse(req, [{ driver_name: 'Conductor Prueba', driver_avatar_url: null }]));
  backend.onPath('/rest/v1/vehicles', req => restRowsResponse(req, req.path.includes('id=eq.' + ride.vehicle_id)
    ? [{ make: 'Moto', model: 'Prueba', plate_number: 'TEST001', color: 'Negro' }] : []));
  await backend.signIn(rider);
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(rider);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const title = () => document.querySelector('[data-testid="ride-status-title"]')?.textContent;
// useRideInit also discovers guest rides. Count just the signed-in rider's single lookup.
const activeReads = () => backend.requests.filter(req => {
  if (!req.path.startsWith('/rest/v1/rides?')) return false;
  const query = new URLSearchParams(req.path.split('?')[1]);
  return query.get('status')?.includes('searching') && query.get('limit') === '1';
});

function expectTrip(key: string) {
  expect(title()).toBe(tr('ride.' + key, { ns: 'rider' }));
  expect(screenText()).toContain('Conductor Prueba');
  expect(screenText()).toContain('TEST001');
  expect(backend.requests.some(req => req.method === 'POST' && req.path.startsWith('/rest/v1/rides'))).toBe(false);
}

describe('the rider returns to an active trip (TG-13)', () => {
  it.each([
    ['accepted', 'driver_assigned'],
    ['driver_en_route', 'driver_arriving'],
    ['in_progress', 'in_progress'],
  ])('recovers the %s ride and its driver card after the first lookup fails', async (state, key) => {
    status = state;
    lookupOffline = true;
    await renderScreen(HomeWithWatcher);
    await flush();
    expect(activeReads()).toHaveLength(1);
    expect(title()).toBeUndefined();
    lookupOffline = false;
    // The watcher checks every three seconds. The first eligible retry is at six.
    await advance(3000);
    expect(activeReads()).toHaveLength(1);
    await advance(3000);
    expect(activeReads()).toHaveLength(2);
    expectTrip(key);
  });

  it('recovers immediately on foreground before a timer has fired', async () => {
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    }) as never);
    lookupOffline = true;
    await renderScreen(HomeWithWatcher);
    await flush();
    expect(title()).toBeUndefined();
    lookupOffline = false;
    await act(async () => { listeners.forEach(listener => listener('active')); });
    await flush();
    expectTrip('in_progress');
  });

  it('keeps the trip visible and restores the driver on the next poll after a failed detail read', async () => {
    detailOffline = true;
    await renderScreen(HomeWithWatcher);
    await flush();
    expect(title()).toBe(tr('ride.in_progress', { ns: 'rider' }));
    expect(screenText()).not.toContain('Conductor Prueba');
    detailOffline = false;
    await advance(3000);
    expectTrip('in_progress');
  });

  it('keeps the last confirmed trip through an outage and shows the new status on reconnect', async () => {
    status = 'driver_en_route';
    await renderScreen(HomeWithWatcher);
    await flush();
    expectTrip('driver_arriving');
    lookupOffline = true;
    status = 'in_progress';
    await advance(6000);
    expect(activeReads().length).toBeGreaterThan(1);
    expectTrip('driver_arriving');
    lookupOffline = false;
    await advance(3000);
    expectTrip('in_progress');
  });
});
