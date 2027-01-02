import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { screenSafeAreaPadding, scrollViewHolding } from '@tricigo/screen-test/layout';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverRideStore } from '@/stores/ride.store';
import TripsScreen from '../../../app/(tabs)/trips';
import ProfileScreen from '../../../app/(tabs)/profile';

const TRIPS = Array.from({ length: 8 }, (_, i) => ({
  id: `trip-${i}`, status: 'completed', created_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:00:00Z',
  pickup_address: `Recogida ${i}`, dropoff_address: `Destino ${i}`, payment_method: 'cash',
  final_fare_cup: 1500, estimated_fare_cup: 1500, ride_pricing_snapshots: [],
}));

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, TRIPS));
  useDriverStore.getState().setProfile({ id: 'driver-test', user_id: 'driver-user-test' } as never);
  useAuthStore.getState().setUser({ id: 'driver-user-test', role: 'driver', full_name: 'Conductor Prueba' } as never);
  useDriverRideStore.setState({ activeTrip: null });
});

describe.each([34, 48])('driver tabs with bottom inset %i', { timeout: 30_000 }, (bottom) => {
  beforeEach(() => setSafeAreaInsets({ top: 59, bottom }));

  // These tabs keep their bar during a trip too (TG-90): it is the one over the home indicator, and a
  // second gap under the list would leave a stripe above the bar.
  it.each([null, 'accepted', 'in_progress', 'completed', 'canceled'] as const)('trips: %s leaves the bottom edge to its bar', async (status) => {
    useDriverRideStore.setState({ activeTrip: status ? { status } as never : null });
    await renderScreen(TripsScreen);
    await waitFor(() => getByText('Recogida 7'));
    expect(document.querySelector('[data-testid="safe-area-view"]')!.contains(scrollViewHolding('Recogida 7'))).toBe(true);
    expect(screenSafeAreaPadding().bottom).toBe(0);
    // Tabs stay mounted when a trip starts and ends.
    for (const activeTrip of [{ status: 'in_progress' }, null]) {
      await act(async () => useDriverRideStore.setState({ activeTrip: activeTrip as never }));
      expect(screenSafeAreaPadding().bottom).toBe(0);
    }
  });

  it.each([false, true])('profile (loading: %s) leaves the bottom edge to its bar, trip or not', async (isLoading) => {
    useAuthStore.setState({ isLoading });
    await renderScreen(ProfileScreen);
    for (const activeTrip of [null, { status: 'in_progress' }, null]) {
      await act(async () => useDriverRideStore.setState({ activeTrip: activeTrip as never }));
      expect(screenSafeAreaPadding().bottom).toBe(0);
    }
  });
});
