// ============================================================
// Closing the trip summary leaves the ride's figure for the home's
// "+2.210 CUP" (TG-110 point 2): the real clearCompletedTrip.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })),
    // TG-113: connectivity configures NetInfo's reachability check when it loads.
    configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  },
}));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => undefined),
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));

import { useDriverRideActions } from '@/hooks/useDriverRide';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLastRideStore } from '@/stores/lastRide.store';

const PROFILE_ID = '66666666-6666-4666-8666-6666666666aa';
const TRIP = {
  id: '00000000-0000-4000-8000-00000000a110',
  status: 'completed',
  final_fare_cup: 2600,
  estimated_fare_cup: 2600,
  tip_amount: 0,
};

let close: () => void = () => {};
function Probe() {
  close = useDriverRideActions().clearCompletedTrip;
  return null;
}

describe('closing the summary leaves the figure for the home', { timeout: 30_000 }, () => {
  beforeEach(() => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    useDriverStore.setState({ profile: { id: PROFILE_ID, user_id: 'u' } as never });
    useLastRideStore.setState({ last: null });
  });

  it.each([
    ['with the commission snapshot', 390, 2210],
    ['without it, nothing (no reliable figure)', null, null],
  ] as const)('%s', async (_, commission, expected) => {
    useDriverRideStore.setState({ activeTrip: { ...TRIP, commission_amount: commission } as never });
    await renderScreen(Probe);
    await act(async () => close());
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(useLastRideStore.getState().last).toEqual({ driverId: PROFILE_ID, rideId: TRIP.id, netCup: expected });
  });
});
