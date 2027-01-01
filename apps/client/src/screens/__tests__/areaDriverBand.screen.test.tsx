// TG-33: the real rider home and store, with HTTP responses controlled at the transport.
import { act } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
const rider = { id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Test rider', is_active: true };
const chip = (band: number) => `${band} o más conductores cerca`;
let backend: FakeSupabase;
let polls: Array<() => void>;
let releases: Array<(response: Response) => void>;
beforeEach(async () => {
 (Location as unknown as { setLocationPermission(status: 'denied'): void }).setLocationPermission('denied');
 backend = installFakeSupabase();
 backend.onPath('/rest/v1/', req => emptyRestResponse(req));
 backend.onPath('/rest/v1/rpc/', () => json(null));
 backend.onPath('/rest/v1/rpc/get_area_driver_band', () => json(5));
 polls = []; releases = [];
 const original = globalThis.setInterval;
 vi.spyOn(globalThis, 'setInterval').mockImplementation(((callback: () => void, ms?: number) => {
  if (ms === 30000) polls.push(callback);
  return original(callback, ms);
 }) as typeof setInterval);
 await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
 useRideStore.getState().resetAll();
 useRideStore.setState({ guestRidesEnabled: false });
 useRideStore.getState().setPickup('Matanzas', { latitude: 23.07, longitude: -81.40 });
 useAuthStore.getState().setUser(rider as never);
 await backend.signIn(rider);
});
afterEach(async () => {
 for (const release of releases) release(json(null));
 await flush();
 vi.restoreAllMocks();
});
async function open() {
 await renderScreen(HomeScreen);
 await waitFor(() => expect(screenText()).toContain(chip(5)));
}
async function poll() { await act(async () => { polls.forEach(run => run()); }); }
function hold() {
 backend.onPath('/rest/v1/rpc/get_area_driver_band', () => new Promise<Response>(resolve => { releases.push(resolve); }));
}

describe('pickup-area driver chip', () => {
 it('asks with the pickup and only shows the band wording', async () => {
  await open();
  const requests = backend.requests.filter(r => r.path.includes('/rpc/get_area_driver_band'));
  expect(requests.length).toBeGreaterThan(0);
  expect(requests[0]!.body).toEqual({ p_lat: 23.07, p_lng: -81.40 });
  expect(backend.requests.some(r => r.path.includes('/rpc/count_online_drivers'))).toBe(false);
  expect(screenText()).not.toContain('más de 5');
 });
 it('an older answer cannot overwrite a newer one for the same pickup', async () => {
  await open(); hold();
  await poll(); await poll();
  await waitFor(() => expect(releases.length).toBeGreaterThanOrEqual(2));
  const newest = releases.pop()!;
  await act(async () => { newest(json(25)); });
  await waitFor(() => expect(screenText()).toContain(chip(25)));
  await act(async () => { releases.splice(0).forEach(resolve => resolve(json(10))); });
  await flush();
  expect(screenText()).toContain(chip(25));
  expect(screenText()).not.toContain(chip(10));
 });
 it('changing pickup hides the chip before the new read answers, and rejects the previous pickup', async () => {
  await open(); hold(); await poll();
  await waitFor(() => expect(releases.length).toBeGreaterThan(0));
  const previous = releases.splice(0);
  await act(async () => { useRideStore.getState().setPickup('La Habana', { latitude: 23.10, longitude: -82.38 }); });
  expect(screenText()).not.toContain(chip(5));
  await waitFor(() => expect(releases.length).toBeGreaterThan(0));
  await act(async () => { previous.forEach(resolve => resolve(json(25))); });
  await flush(); expect(screenText()).not.toContain(chip(25));
  await act(async () => { releases.splice(0).forEach(resolve => resolve(json(10))); });
  await waitFor(() => expect(screenText()).toContain(chip(10)));
 });
 it('a network error preserves the last successful band of the same pickup', async () => {
  await open();
  backend.onPath('/rest/v1/rpc/get_area_driver_band', () => json({ code: 'PGRST000', message: 'offline' }, { status: 503 }));
  await poll(); await flush();
  expect(screenText()).toContain(chip(5));
 });
 it('a successful null answer removes the chip', async () => {
  await open(); backend.onPath('/rest/v1/rpc/get_area_driver_band', () => json(null));
  await poll(); await waitFor(() => expect(screenText()).not.toContain(chip(5)));
 });
});