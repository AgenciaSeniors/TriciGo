// TG-12 item 8. Start at the trip itself so that a working standalone
// cancellation sheet cannot hide a missing button or a dropped verdict.
import { act } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rideService } from '@tricigo/api';
import { noteServerDate, resetServerClock, serverNowMs } from '@tricigo/api/serverClock';
import { advance, flush, getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { networkAttempts } from '@tricigo/screen-test/network';
import type { DriverProfile, Ride } from '@tricigo/types';
import { formatTime } from '@tricigo/utils';
import { DriverTripView } from '@/components/DriverTripView';
import Toast from 'react-native-toast-message';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';
import { useOfferPauseStore } from '@/stores/offerPause.store';

vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@/components/trip/TripSheetViewport', () => ({ TripSheetViewport: () => null }));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));

const rideId = '11111111-1111-4111-8111-111111111111';
const preview = '/rest/v1/rpc/preview_driver_cancellation';
const cancel = '/rest/v1/rpc/driver_cancel_ride';
const pauseUntil = '2026-12-18T12:15:00Z';
const counted = { kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: pauseUntil };
const verified = { kind: 'no_show_verified', counted: false, strike: null, pause_minutes: 0, pause_until: null };
const trip = (key: string) => tr(`trip.${key}`, { ns: 'driver' });
const pauseText = () => tr('trip.cancel_effect_pause_until', {
  ns: 'driver', duration: tr('trip.pause_minutes', { ns: 'driver', count: 15 }), time: formatTime(pauseUntil),
});
const noShow = () => `${trip('passenger_no_show')} — ${trip('cancel_no_show')}`;
let backend: FakeSupabase;
const bodies = (path: string) => backend.requests.filter((r) => r.path === path).map((r) => r.body);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T13:00:00.500Z'));
  // The phone runs one hour ahead. Only the corrected time should open no-show.
  noteServerDate('Fri, 18 Dec 2026 12:00:00 GMT');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue(backend.client.channel('test-stops'));
  useDriverStore.setState({ profile: { id: 'driver-1', user_id: 'user-1' } as DriverProfile, isOnline: true });
  useDriverRideStore.getState().reset();
  useLocationStore.setState({ latitude: null, longitude: null, heading: null });
  useOfferPauseStore.getState().setPausedUntil(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetServerClock();
  vi.useRealTimers();
  expect(networkAttempts()).toEqual([]);
});

async function atPickup(seconds: number) {
  const ride = {
    id: rideId, version: 2, driver_id: 'driver-1', customer_id: 'customer-1',
    status: 'arrived_at_pickup',
    accepted_at: new Date(serverNowMs() - (seconds + 30) * 1000).toISOString(),
    driver_arrived_at: new Date(serverNowMs() - seconds * 1000).toISOString(),
    service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
    pickup_address: 'Recogida', pickup_location: { latitude: 23.13, longitude: -82.38 },
    dropoff_address: 'Destino', dropoff_location: { latitude: 23.13, longitude: -82.35 },
    estimated_fare_cup: 2500, estimated_distance_m: 3000,
  } as Ride;
  useDriverRideStore.setState({ activeTrip: ride });
  await renderScreen(DriverTripView);
  await flush();
}

async function confirm() {
  // The underlying trip and the confirmation both say "Cancelar viaje".
  const buttons = queryAllButtons(trip('cancel_submit')).filter((b) => b.closest('[aria-modal="true"]'));
  expect(buttons).toHaveLength(1);
  await press(buttons[0]!);
}

describe('driver cancellation from the active trip (TG-12)', () => {
  it('keeps no-show out of both the trip and the regular reasons one second before the wait ends', async () => {
    await atPickup(299);
    expect(queryAllButtons(noShow())).toHaveLength(0);
    await press(getButton(trip('cancel_trip')));
    expect(getButton(trip('cancel_reason_too_far'))).toBeTruthy();
    expect(queryAllButtons(trip('cancel_reason_no_show'))).toHaveLength(0);
    expect(bodies(preview)).toEqual([]);
    expect(bodies(cancel)).toEqual([]);
  });

  it('shows no-show on a fresh trip snapshot at the five-minute boundary', async () => {
    await atPickup(299);
    expect(queryAllButtons(noShow())).toHaveLength(0);
    await advance(1000);
    expect(document.querySelector('[data-testid="wait-row-time"]')?.textContent).toBe('05:00');
    await act(async () => {
      const store = useDriverRideStore.getState();
      expect(store.applyServerTrip({ ...store.activeTrip!, version: 3 }, store.tripTicket())).toBe('applied');
    });
    expect(queryAllButtons(noShow())).toHaveLength(1);
  });

  it.each([verified, counted])('sends the $kind preview after the driver confirms a no-show', async (verdict) => {
    backend.onPath(preview, () => json(verdict));
    backend.onPath(cancel, () => json({ success: true, driver_cancellation: verdict }));
    await atPickup(300);
    await press(getButton(noShow()));
    expect(bodies(preview)).toEqual([{ p_ride_id: rideId, p_reason: 'no_show' }]);
    expect(screenText()).toContain(trip('cancel_reason_no_show'));
    expect(screenText()).toContain(verdict.counted ? pauseText() : trip('cancel_effect_no_show'));
    expect(bodies(cancel)).toEqual([]);
    await confirm();
    expect(bodies(cancel)).toEqual([{
      p_ride_id: rideId, p_reason: 'no_show', p_note: null,
      p_expected_kind: verdict.kind, p_expected_pause_minutes: verdict.pause_minutes,
    }]);
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(useOfferPauseStore.getState().pausedUntil).toBe(verdict.pause_until);
  });

  // The state of the parcel may not have arrived yet, so the button is there and the server says no.
  it('a parcel of a business already on board is not canceled, and the driver reads what to use (TG-447)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    backend.onPath(cancel, () => json({ error: 'parcel_on_board', status: 'in_progress' }));
    await atPickup(30);
    await press(getButton(trip('cancel_trip')));
    await press(getButton(trip('cancel_reason_breakdown')));
    await confirm();
    expect(bodies(cancel)).toHaveLength(1);
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error', text1: trip('cancel_failed'), text2: tr('parcel.cancel_refused', { ns: 'driver' }),
    }));
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(rideId);
  });

  it('keeps the trip open when grace expires and only accepts the new pause on a second tap', async () => {
    let expired = false;
    backend.onPath(preview, () => json(expired ? counted : { kind: 'grace', counted: false, pause_minutes: 0 }));
    backend.onPath(cancel, () => {
      if (expired) return json({ success: true, driver_cancellation: counted });
      expired = true;
      return json({ error: 'verdict_changed', kind: 'counted', pause_minutes: 15 });
    });
    await atPickup(30);
    await press(getButton(trip('cancel_trip')));
    await press(getButton(trip('cancel_reason_too_far')));
    const note = 'Prueba de distancia';
    await typeInto(getField(trip('cancel_note_label')), note);
    expect(screenText()).toContain(trip('cancel_effect_grace'));
    expect(bodies(cancel)).toEqual([]);
    await confirm();
    const reason = { p_ride_id: rideId, p_reason: 'too_far' };
    expect(bodies(preview)).toEqual([reason, reason]);
    expect(bodies(cancel)).toEqual([{ ...reason, p_note: note, p_expected_kind: 'grace', p_expected_pause_minutes: 0 }]);
    expect(screenText()).toContain(trip('cancel_verdict_changed'));
    expect(getField(trip('cancel_note_label')).value).toBe(note);
    expect(screenText()).toContain(pauseText());
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(rideId);
    expect(useOfferPauseStore.getState().pausedUntil).toBeNull();
    await confirm();
    expect(bodies(cancel)).toHaveLength(2);
    expect(bodies(cancel)[1]).toEqual({ ...reason, p_note: note, p_expected_kind: 'counted', p_expected_pause_minutes: 15 });
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(useOfferPauseStore.getState().pausedUntil).toBe(pauseUntil);
  });
});

it.each([0, 6])('offers no-show after the wait and %i unchanged reads', async (reads) => {
  await atPickup(299);
  expect(queryAllButtons(noShow())).toHaveLength(0);
  await advance(1000);
  for (let tick = 0; tick < reads; tick++) {
    await advance(5000);
    await act(async () => {
      const store = useDriverRideStore.getState();
      expect(store.applyServerTrip({ ...store.activeTrip! }, store.tripTicket())).toBe('current');
    });
  }
  const timer = document.querySelector('[data-testid="wait-row-time"]');
  expect(timer?.textContent).toBe(reads === 0 ? '05:00' : '05:30');
  expect(queryAllButtons(noShow())).toHaveLength(1);
});

it('waits until the exact deadline even when the arrival timestamp changes', async () => {
  await atPickup(299);
  await advance(999);
  expect(queryAllButtons(noShow())).toHaveLength(0);
  await act(async () => {
    const current = useDriverRideStore.getState().activeTrip!;
    useDriverRideStore.setState({ activeTrip: { ...current, driver_arrived_at: new Date(serverNowMs() - 298000).toISOString() } });
  });
  await advance(1999);
  expect(queryAllButtons(noShow())).toHaveLength(0);
  await advance(1);
  expect(queryAllButtons(noShow())).toHaveLength(1);
});

it('rechecks on foreground return even without firing the suspended timer', async () => {
  const listeners = new Set<(state: AppStateStatus) => void>();
  vi.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  await atPickup(280);
  vi.setSystemTime(Date.now() + 25000);
  await act(async () => { for (const listener of listeners) listener('active'); });
  expect(queryAllButtons(noShow())).toHaveLength(1);
  expect(bodies(cancel)).toEqual([]);
});

it('does not offer no-show after the ride starts just before the deadline', async () => {
  await atPickup(299);
  await advance(999);
  await act(async () => {
    const current = useDriverRideStore.getState().activeTrip!;
    useDriverRideStore.setState({ activeTrip: { ...current, status: 'in_progress' } });
  });
  await advance(1);
  expect(queryAllButtons(noShow())).toHaveLength(0);
});
