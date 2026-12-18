// ============================================================
// The driver's in-trip SOS still works after TG-78 rebuilt the trip sheet.
//
// TG-78 pinned the step's action to the bottom of the sheet (an opaque footer over
// the end of the content, where the toolbar with SOS sits) and left no navigation
// target once the arrival at the destination is marked. These tests press SOS in
// the pickup leg, during the ride with the footer and the navigation banner on
// screen, and at the destination: the report, the broadcast to trusted contacts
// and the call to 106 go out, and SOS is never inside the footer. Without a user
// id or with the report rejected, the driver is told and 106 is still dialed.
// Written by the access reviewer of TG-78.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(),
    refresh: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
    addEventListener: () => () => {},
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => {}),
  stopBgLocationTracking: vi.fn(async () => {}),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
// Native sheet measurement is covered by driverTripDistances.screen.test.tsx. SOS exercises
// the real trip view and toolbar without loading Reanimated's native bridge in jsdom.
vi.mock('@/components/trip/TripSheetViewport', () => ({ TripSheetViewport: () => null }));
vi.mock('@/hooks/useDriverRide', async () => {
  const { useDriverRideStore: store } = await import('@/stores/ride.store');
  return {
    useDriverRideActions: () => ({
      advanceStatus: vi.fn(),
      cancelTrip: vi.fn(),
      isAdvancing: false,
      farPinPrompt: store((s: { farPinPrompt: unknown }) => s.farPinPrompt),
      dismissFarPinPrompt: vi.fn(),
    }),
  };
});
// A straight route so the in-app navigation (and its banner) actually runs next to the footer.
vi.mock('@tricigo/utils', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchNavigationRoute: async (from: { lat: number; lng: number }, to: { lat: number; lng: number }) => ({
      coordinates: [[from.lat, from.lng], [to.lat, to.lng]],
      distance_m: 1000,
      duration_s: 240,
      steps: [
        { distance_m: 1000, duration_s: 240, name: 'Calle X', maneuver_type: 'depart', maneuver_modifier: '', maneuver_location: [from.lat, from.lng], geometry: [[from.lat, from.lng], [to.lat, to.lng]] },
        { distance_m: 0, duration_s: 0, name: '', maneuver_type: 'arrive', maneuver_modifier: '', maneuver_location: [to.lat, to.lng], geometry: [[to.lat, to.lng]] },
      ],
    }),
  };
});

import { Alert, Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { incidentService, trustedContactService, rideService } from '@tricigo/api';
import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';

const D = { ns: 'driver' };
const RIDE_ID = '00000000-0000-4000-8000-0000000005a1';
const CUSTOMER_ID = '00000000-0000-4000-8000-0000000005c1';
const PICKUP = { latitude: 23.13, longitude: -82.38 };
const DROPOFF = { latitude: 23.13, longitude: -82.347 };
const HERE = { latitude: 23.13, longitude: -82.36 };

function ride(status: string, fields: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID, customer_id: CUSTOMER_ID, driver_id: 'drv-1', status,
    service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
    estimated_fare_cup: 2500, estimated_distance_m: 3400,
    pickup_location: PICKUP, dropoff_location: DROPOFF,
    pickup_address: 'Calle Recogida 1', dropoff_address: 'Calle Destino 2',
    pickup_notes: null, dropoff_notes: null, driver_gps_status: null, next_ride_id: null,
    scheduled_at: null, tip_amount: 0, ...fields,
  } as never;
}

let createSOS: ReturnType<typeof vi.spyOn>;
let broadcast: ReturnType<typeof vi.spyOn>;
let openURL: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation(
    () => backend.client.channel(`sos-scratch-${Math.random()}`) as never,
  );
  vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([]);
  createSOS = vi.spyOn(incidentService, 'createSOSReport').mockResolvedValue({} as never);
  broadcast = vi.spyOn(trustedContactService, 'broadcastEmergency').mockResolvedValue({} as never);
  openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
  useDriverStore.setState({ profile: { id: 'drv-1', user_id: 'usr-1' } as never });
  useDriverRideStore.setState({ activeTrip: null, isAdvancing: false, farPinPrompt: null });
  useLocationStore.setState({ ...HERE, heading: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Whether an emergency toast with this text was shown. */
function emergencyToastShown(text1: string): boolean {
  const calls = (Toast.show as unknown as { mock: { calls: Array<[{ type?: string; text1?: string }?]> } }).mock.calls;
  return calls.some(([arg]) => arg?.type === 'emergency' && arg?.text1 === text1);
}

async function pressSosAndConfirm() {
  await press(getButton('SOS'));
  const calls = (Alert.alert as unknown as { mock: { calls: unknown[][] } }).mock.calls;
  expect(calls).toHaveLength(1);
  const [title, body, buttons] = calls[0] as [string, string, { style?: string; onPress?: () => void }[]];
  expect(title).toBe(tr('trip.sos_title', D));
  expect(body).toBe(tr('trip.sos_body', D));
  const destructive = buttons.find((b) => b.style === 'destructive');
  expect(destructive?.onPress).toBeTypeOf('function');
  await act(async () => { destructive!.onPress!(); });
  await flush();
}

describe('driver in-trip SOS after TG-78', () => {
  it('in_progress with the pinned footer and the nav banner: report, broadcast and 106', async () => {
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await flush();
    expect(document.querySelector('[data-testid="sheet-footer"]')).not.toBeNull();
    await pressSosAndConfirm();
    expect(createSOS).toHaveBeenCalledTimes(1);
    expect(createSOS).toHaveBeenCalledWith({
      ride_id: RIDE_ID, reported_by: 'usr-1', against_user_id: CUSTOMER_ID,
      description: 'SOS activado por conductor durante viaje',
    });
    expect(broadcast).toHaveBeenCalledWith({ rideId: RIDE_ID, latitude: HERE.latitude, longitude: HERE.longitude, riderName: null });
    expect(openURL).toHaveBeenCalledWith('tel:106');
    // The footer must not swallow the SOS button: it is not inside the footer.
    const footer = document.querySelector('[data-testid="sheet-footer"]')!;
    expect(footer.contains(getButton('SOS'))).toBe(false);
  });

  it('arrived_at_destination (navTarget now null): SOS still there and works, Maps/Guía gone', async () => {
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_destination', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await flush();
    expect(queryAllButtons('SOS')).toHaveLength(1);
    expect(screenText()).not.toContain('Guía');
    await pressSosAndConfirm();
    expect(createSOS).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith('tel:106');
  });

  it('accepted (pickup leg, footer «Voy en camino»): SOS present and works', async () => {
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(DriverTripView);
    await flush();
    await pressSosAndConfirm();
    expect(createSOS).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith('tel:106');
  });

  it('no driver user_id: no report, an emergency toast, and 106 still dialed', async () => {
    useDriverStore.setState({ profile: { id: 'drv-1' } as never });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await flush();
    await pressSosAndConfirm();
    expect(createSOS).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
    expect(emergencyToastShown(tr('trip.sos_report_failed', D))).toBe(true);
    expect(openURL).toHaveBeenCalledWith('tel:106');
  });

  it.each([
    ['no GPS fix', { latitude: null, longitude: null }],
    ['0,0, where a missing position falls', { latitude: 0, longitude: 0 }],
  ])('%s: the broadcast says there is no position, never 0,0', async (_label, position) => {
    useLocationStore.setState({ ...position, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await flush();
    await pressSosAndConfirm();
    expect(createSOS).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledWith({ rideId: RIDE_ID, latitude: null, longitude: null, riderName: null });
    expect(openURL).toHaveBeenCalledWith('tel:106');
  });

  it('report insert rejected (offline): emergency toast and 106 still dialed', async () => {
    createSOS.mockRejectedValue(new Error('Network request failed'));
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await flush();
    await pressSosAndConfirm();
    expect(openURL).toHaveBeenCalledWith('tel:106');
    await flush();
    expect(emergencyToastShown(tr('trip.sos_report_failed', D))).toBe(true);
  });
});
