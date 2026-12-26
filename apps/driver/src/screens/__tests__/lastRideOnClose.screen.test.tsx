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
  driver_id: PROFILE_ID,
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
    expect(useLastRideStore.getState().last).toMatchObject({ driverId: PROFILE_ID, rideId: TRIP.id, netCup: expected });
  });
});

// ============================================================
// TG-110 B1: the real "Finalizar" → close flow. complete_ride_and_pay answers the commission it
// snapshotted; the ride row read afterwards does not have it. The home must keep the server's
// figure, not lose it on the way (the test above injects the commission directly).
// ============================================================
import { Pressable, Text } from 'react-native';
import { getButton, press, waitFor } from '@tricigo/screen-test/dom';
import { restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { __forgetPendingRideCloses } from '@/services/pendingRideClose';

const FLOW_RIDE = '00000000-0000-4000-8000-00000000b110';
const AT_DESTINATION = {
  id: FLOW_RIDE, customer_id: '00000000-0000-4000-8000-00000000c001', driver_id: PROFILE_ID,
  status: 'arrived_at_destination', service_type: 'moto_standard', estimated_fare_cup: 2600,
  estimated_distance_m: 5000, payment_method: 'cash', tip_amount: 0, wait_time_minutes: 0, wait_time_charge_cup: 0,
  pickup_at: new Date(Date.now() - 15 * 60_000).toISOString(),
};
const ANSWER = {
  final_fare_cup: 2600, final_fare_trc: 2600, final_fare_usd: 0, exchange_rate_usd_cup: 1,
  commission_amount: 390, driver_earnings: 2210, payment_method: 'cash', share_token: '',
  surge_multiplier: 1, driver_custom_rate_cup: null, payment_status: 'not_applicable',
  quota_deduction_amount: 390, quota_balance_after: 0, wait_time_charge_cup: 0, excess_distance_uncharged_m: 0,
};
const ROW = { ...AT_DESTINATION, status: 'completed', final_fare_cup: 2600 };

let flow: { finish: () => void; close: () => void } = { finish: () => {}, close: () => {} };
function Flow() {
  const { advanceStatus, clearCompletedTrip } = useDriverRideActions();
  flow = { finish: () => { void advanceStatus(); }, close: clearCompletedTrip };
  return (
    <Pressable accessibilityRole="button" onPress={() => flow.finish()}>
      <Text>Finalizar viaje</Text>
    </Pressable>
  );
}

describe('the real close keeps the commission the server confirmed (TG-110 B1)', { timeout: 30_000 }, () => {
  let backend: ReturnType<typeof installFakeSupabase>;
  beforeEach(() => {
    __forgetPendingRideCloses();
    backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => json([{ distance_m: 5000, point_count: 60 }]));
    useDriverStore.setState({ profile: { id: PROFILE_ID, user_id: 'u' } as never });
    useDriverRideStore.setState({ activeTrip: { ...AT_DESTINATION } as never, isAdvancing: false });
    useLastRideStore.setState({ last: null });
  });

  it('"Finalizar" then close: +2.210 CUP, also after the completed row (without the commission) is read', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => json(ANSWER));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ROW]));
    await renderScreen(Flow);
    await press(getButton('Finalizar viaje'));
    await waitFor(() => expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed'));
    expect((useDriverRideStore.getState().activeTrip as { commission_amount?: number }).commission_amount).toBe(390);
    await act(async () => flow.close());
    await waitFor(() => expect(useLastRideStore.getState().last).toMatchObject({ driverId: PROFILE_ID, rideId: FLOW_RIDE, netCup: 2210 }));
  });

  it('a close confirmed only by reading the ride (lost answer) takes the commission from the final snapshot', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () =>
      json({ message: 'Ride cannot be completed (current: completed)', code: 'P0001' }, { status: 400 }));
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) =>
      restRowsResponse(req, [{ snapshot_type: 'final', commission_amount: 390 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ROW]));
    await renderScreen(Flow);
    await press(getButton('Finalizar viaje'));
    await waitFor(() => expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed'));
    await act(async () => flow.close());
    await waitFor(() => expect(useLastRideStore.getState().last?.netCup).toBe(2210));
  });

  it('m2 B3: a tip recorded after payment, read back with the row, counts in the last earning', async () => {
    let charges = 0;
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => {
      charges += 1;
      return json({ message: 'Ride cannot be completed (current: completed)', code: 'P0001' }, { status: 400 });
    });
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) =>
      restRowsResponse(req, [{ snapshot_type: 'final', commission_amount: 390 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ROW, tip_amount: 100 }]));
    await renderScreen(Flow);
    await press(getButton('Finalizar viaje'));
    await waitFor(() => expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed'));
    expect(useDriverRideStore.getState().activeTrip?.tip_amount).toBe(100);
    const chargesBeforeClose = charges;
    await act(async () => flow.close());
    await waitFor(() => expect(useLastRideStore.getState().last?.netCup).toBe(2310));
    // Closing the summary charges nothing again.
    expect(charges).toBe(chargesBeforeClose);
  });

  it('no final snapshot either: the home shows nothing rather than an estimate', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () =>
      json({ message: 'Ride cannot be completed (current: completed)', code: 'P0001' }, { status: 400 }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ROW]));
    await renderScreen(Flow);
    await press(getButton('Finalizar viaje'));
    await waitFor(() => expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed'));
    await act(async () => flow.close());
    await new Promise((r) => setTimeout(r, 50));
    expect(useLastRideStore.getState().last).toMatchObject({ driverId: PROFILE_ID, rideId: FLOW_RIDE, netCup: null });
  });
});

// ============================================================
// TG-36: what TriciGo paid for the passenger's promotion is not on the ride nor in the answer of
// complete_ride_and_pay. Closing the summary asks for it once; without it the home shows nothing
// rather than the ride's net without the subsidy.
// ============================================================
describe('a ride with a promotion closes with its subsidy (TG-36)', { timeout: 30_000 }, () => {
  const PROMO = { ...TRIP, final_fare_cup: 1500, estimated_fare_cup: 2000, discount_amount_cup: 500, shared_ride_discount_cup: 0 };

  it.each([
    ['with the commission on the row', 225, true, 1700],
    ['with the commission in the final snapshot', null, true, 1700],
    ['when the subsidy cannot be read, nothing', 225, false, null],
  ] as const)('%s', async (_, commission, ledger, expected) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => restRowsResponse(req, [{ snapshot_type: 'final', commission_amount: 225 }]));
    let asked = 0;
    backend.onPath('/rest/v1/ledger_transactions', () => {
      asked += 1;
      return ledger ? json([{ id: 't1', ledger_entries: [{ amount: 425 }] }]) : json({ code: '57014', message: 'timeout' }, { status: 500 });
    });
    useDriverStore.setState({ profile: { id: PROFILE_ID, user_id: 'u' } as never });
    useLastRideStore.setState({ last: null });
    useDriverRideStore.setState({ activeTrip: { ...PROMO, commission_amount: commission } as never });
    const shown: (number | null | undefined)[] = [];
    const stop = useLastRideStore.subscribe(({ last }) => { shown.push(last?.netCup); });
    await renderScreen(Probe);
    await act(async () => close());
    await waitFor(() => expect(asked).toBeGreaterThan(0));
    await waitFor(() => expect(useLastRideStore.getState().last?.netCup ?? null).toBe(expected));
    await new Promise((r) => setTimeout(r, 50));
    stop();
    // Never 1,275 (the net without the subsidy), not even while it is asked.
    expect(shown).toEqual(expected === null ? [null] : [null, expected]);
    expect(asked).toBe(1);
    vi.restoreAllMocks();
  });
});

// ============================================================
// TG-110 m3 B1: closing a ride of the previous account never credits the account on screen now.
// A's completed ride is still on screen when the session moves to B (profile B in the store);
// closing that summary must not record A's earning as B's, neither with the commission on the row
// nor through the late read of the final snapshot.
// ============================================================
describe('m3 B1: a ride of another profile never feeds the current account', { timeout: 30_000 }, () => {
  const PROFILE_B = '66666666-6666-4666-8666-6666666666bb';
  let snapshots = 0;
  beforeEach(() => {
    snapshots = 0;
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => {
      snapshots += 1;
      return restRowsResponse(req, [{ snapshot_type: 'final', commission_amount: 390 }]);
    });
    useLastRideStore.setState({ last: null });
  });

  it.each([
    ['with the commission on the row', 390],
    ['with the commission read later from the final snapshot', null],
  ] as const)('%s', async (_, commission) => {
    // A's ride, profile B now.
    useDriverRideStore.setState({ activeTrip: { ...TRIP, driver_id: PROFILE_ID, commission_amount: commission } as never });
    useDriverStore.setState({ profile: { id: PROFILE_B, user_id: 'ub' } as never });
    await renderScreen(Probe);
    await act(async () => close());
    await new Promise((r) => setTimeout(r, 50));
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(useLastRideStore.getState().last?.driverId).not.toBe(PROFILE_B);
    expect(useLastRideStore.getState().last).toBeNull();
    expect(snapshots).toBe(0);
  });
});
