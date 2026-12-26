// ============================================================
// How many routes the driver's map asks for while the guide is entered and left (TG-89, review of
// #2076, R4): going in and out asked for the same route again every time, also with the switch off.
// ============================================================
import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';

const asked = vi.hoisted(() => ({ live: 0 }));
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: () => {} }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(), stopBgLocationTracking: vi.fn() }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/lib/nativeMapbox', () => ({ loadNativeMapbox: () => null }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
vi.mock('@/hooks/useRoutePolyline', () => ({ useRoutePolyline: () => null }));
vi.mock('@tricigo/api', async (original) => ({
  ...(await original<object>()),
  fetchVehicleRoute: async (points: { lat: number; lng: number }[]) => {
    asked.live += 1;
    const [a, b] = [points[0]!, points.at(-1)!];
    return { coordinates: [0, 1, 2, 3, 4].map((i) => [a.lat + ((b.lat - a.lat) * i) / 4, a.lng + ((b.lng - a.lng) * i) / 4]), distance_m: 2000, duration_s: 300 };
  },
}));

import { rideService } from '@tricigo/api';
import { useActiveTripMapData } from '@/components/DriverTripView';
import { useLocationStore } from '@/stores/location.store';
import { useNavRouteStore } from '@/stores/navRoute.store';
import { useDriverRideStore } from '@/stores/ride.store';

const RIDE = {
  id: '44444444-4444-4444-8444-444444444444', status: 'in_progress', service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, dropoff_location: { latitude: 23.1352, longitude: -82.38 },
};
const guide = [{ latitude: 23.1352, longitude: -82.36 }, { latitude: 23.12, longitude: -82.37 }, { latitude: 23.1352, longitude: -82.38 }];
let line: { latitude: number }[] | null = null;
const Map = () => { line = useActiveTripMapData().routeCoordinates; return null; };

beforeEach(async () => {
  asked.live = 0;
  useNavRouteStore.getState().setRoute(null);
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue({ unsubscribe: () => {} } as never);
  useDriverRideStore.setState({ activeTrip: RIDE as never });
  useLocationStore.setState({ latitude: 23.1352, longitude: -82.36 } as never);
  await renderScreen(Map);
});

it('asks once, whatever the times the guide is entered and left, and has its line at once', async () => {
  await waitFor(() => expect(line).toHaveLength(5));
  const counts = [asked.live];
  for (let i = 1; i <= 4; i++) {
    const entering = i % 2 === 1;
    await act(async () => useNavRouteStore.getState().setRoute(entering ? { rideId: RIDE.id, leg: 'dropoff', coordinates: guide } : null));
    await act(async () => useLocationStore.setState({ longitude: -82.36 - i / 10_000 } as never)); // on both lines' way
    expect(line).toHaveLength(entering ? 3 : 5);
    counts.push(asked.live);
  }
  expect(counts).toEqual([1, 1, 1, 1, 1]);
});
