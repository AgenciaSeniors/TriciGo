import { __forgetPendingRideCloses } from '@/services/pendingRideClose';
// ============================================================
// "Finalizar" carries the waiting into the trip summary (TG-36).
//
// complete_ride_and_pay answers with the waiting charge (wait_time_charge_cup)
// but not its minutes, which calculate_wait_charge leaves on the ride row. The
// summary used to keep the values from before the completion (0 and 0), so
// "Incluye espera" never showed after a normal "Finalizar". These tests run the
// real advanceStatus of useDriverRideActions against the fake backend, starting
// from a ride at the destination, and look at the summary that comes after.
// ============================================================

import { Pressable, Text } from 'react-native';
import type { Ride } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(), refresh: vi.fn(async () => ({})),
    addEventListener: () => () => {},
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));
// The background location service and the offer launcher are native; the flow only unbinds it.
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => {}),
  stopBgLocationTracking: vi.fn(async () => {}),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
// The rating and excess-distance sheets are other screens; this test is about the fare card.
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useDriverRideActions } from '@/hooks/useDriverRide';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';

const RIDE_ID = '00000000-0000-4000-8000-00000000a002';
const D = { ns: 'driver' };
let backend: FakeSupabase;

function Trip() {
  const { advanceStatus } = useDriverRideActions();
  const trip = useDriverRideStore((s) => s.activeTrip);
  if (trip?.status === 'completed') return <TripCompleteView />;
  return (
    <Pressable accessibilityRole="button" onPress={() => { void advanceStatus(); }}>
      <Text>Finalizar viaje</Text>
    </Pressable>
  );
}

function atDestination(): Ride {
  return {
    id: RIDE_ID,
    customer_id: '00000000-0000-4000-8000-00000000c001',
    driver_id: 'drv-1',
    status: 'arrived_at_destination',
    service_type: 'moto_standard',
    estimated_fare_cup: 4071,
    estimated_distance_m: 16000,
    payment_method: 'cash',
    pickup_at: new Date(Date.now() - 25 * 60_000).toISOString(),
    tip_amount: 0,
    wait_time_minutes: 0,
    wait_time_charge_cup: 0,
  } as Ride;
}

/** What complete_ride_and_pay answers: the charge, never the minutes. */
const COMPLETED = {
  final_fare_cup: 6271,
  final_fare_trc: 6271,
  final_fare_usd: 0,
  exchange_rate_usd_cup: 1,
  commission_amount: 941,
  driver_earnings: 5330,
  payment_method: 'cash',
  share_token: '',
  surge_multiplier: 1,
  driver_custom_rate_cup: null,
  payment_status: 'not_applicable',
  quota_deduction_amount: 941,
  quota_balance_after: 0,
  wait_time_charge_cup: 2200,
  excess_distance_uncharged_m: 0,
  actual_distance_m: 16400,
};

const ROW = { ...atDestination(), status: 'completed', final_fare_cup: 6271, wait_time_minutes: 45, wait_time_charge_cup: 2200 };

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => json([{ distance_m: 16400, point_count: 60 }]));
  useDriverStore.setState({ profile: { id: 'drv-1', user_id: 'usr-1' } as never });
  useDriverRideStore.setState({ activeTrip: atDestination(), isAdvancing: false });
});

describe('driver "Finalizar": the waiting reaches the summary', () => {
  it('shows the minutes and the amount of waiting the server charged', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => json(COMPLETED));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ROW]));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));

    await waitFor(() => expect(screenText()).toContain(tr('trip.wait_included', { ...D, minutes: 45 })));
    expect(screenText()).toMatch(/2[.,\s]?200/);
    const trip = useDriverRideStore.getState().activeTrip;
    expect(trip?.wait_time_charge_cup).toBe(2200);
    expect(trip?.wait_time_minutes).toBe(45);
  });

  it('says it includes waiting, without minutes, when the ride cannot be read after completing', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => json(COMPLETED));
    backend.onPath('/rest/v1/rides', () => json({ message: 'boom' }, { status: 500 }));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));

    await waitFor(() => expect(screenText()).toContain(tr('trip.wait_included_no_minutes', D)));
    expect(screenText()).toMatch(/2[.,\s]?200/);
  });

  it('after a lost answer, takes the waiting from the completed ride', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () =>
      json({ message: 'Ride cannot be completed (current: completed)', code: 'P0001' }, { status: 400 }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ROW]));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));

    await waitFor(() => expect(screenText()).toContain(tr('trip.wait_included', { ...D, minutes: 45 })));
    expect(useDriverRideStore.getState().activeTrip?.wait_time_charge_cup).toBe(2200);
  });

  it('no waiting, no line', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => json({ ...COMPLETED, wait_time_charge_cup: 0 }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ROW, wait_time_minutes: 3, wait_time_charge_cup: 0 }]));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));

    await waitFor(() => expect(screenText()).toContain(tr('trip_payment.cash', D).toUpperCase()));
    expect(screenText()).not.toContain(tr('trip.wait_included_no_minutes', D));
  });
});

// TG-82: the summary shows the duration the server measured (00744), not the phone's. The ride was
// picked up 25 minutes ago on this phone's clock; the server says it took 13.
describe('driver "Finalizar": the duration on the summary is the server\'s (TG-82)', () => {
  it('takes the duration complete_ride_and_pay answers', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => json({ ...COMPLETED, actual_duration_s: 780 }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ROW, actual_duration_s: 780 }]));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));

    await waitFor(() => expect(screenText()).toMatch(/·\s*13 min/));
    expect(screenText()).not.toMatch(/·\s*25 min/);
    expect(useDriverRideStore.getState().activeTrip?.actual_duration_s).toBe(780);
  });

  it('after a lost answer, takes the duration from the completed ride', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () =>
      json({ message: 'Ride cannot be completed (current: completed)', code: 'P0001' }, { status: 400 }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ROW, actual_duration_s: 780 }]));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));

    await waitFor(() => expect(screenText()).toMatch(/·\s*13 min/));
    expect(useDriverRideStore.getState().activeTrip?.actual_duration_s).toBe(780);
  });

  it('a server without 00744 does not answer it: the phone\'s measure stays', async () => {
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => json(COMPLETED));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ROW]));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));

    await waitFor(() => expect(screenText()).toMatch(/·\s*25 min/));
  });
});

describe("the rider's receipt (TG-3)", () => {
  it('"Finalizar" asks for no receipt: the server mails the rider when the ride completes', async () => {
    // With the rider's e-mail readable, the old code went on to call send-email (with a
    // session, so send-email answered 401). Now nothing is asked for at all.
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ email: 'rider@example.com' }]));
    backend.onFunction('send-email', () => json({ success: true }));
    backend.onFunction('send-ride-receipt', () => json({ sent: true }));
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => json(COMPLETED));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ROW]));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));

    await waitFor(() => expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed'));
    await new Promise((r) => setTimeout(r, 50));
    expect(backend.calls('send-email')).toHaveLength(0);
    expect(backend.calls('send-ride-receipt')).toHaveLength(0);
  });
});
