// ============================================================
// The driver's app: the cash to collect, the commission and what stays for every
// way to pay, in the offer, on the trip, in "¿Terminaste el viaje?" and at the
// close (TG-109). The same rides as the rider's table
// (@tricigo/screen-test/payment-table), on the real screens.
//
// The fake server answers what the server recorded: the final snapshot, the promo
// subsidy and, for a shipment of the business pilot, the driver's share.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { PAYMENT_CASES, PAYMENT_RIDE, type DriverReads, type PaymentCase } from '@tricigo/screen-test/payment-table';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined), getAvailableVoicesAsync: vi.fn(async () => []) }));
vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => () => {}), fetch: vi.fn(async () => ({ isConnected: true })),
} }));
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));
vi.mock('@/components/trip/TripSheetViewport', () => ({ TripSheetViewport: () => null }));
vi.mock('@tricigo/ui/DraggableSheet', async () => {
  const { View } = await import('react-native');
  return { DraggableSheet: (props: { children?: unknown; footer?: unknown }) => <View>{props.children as never}{props.footer as never}</View> };
});

import { DriverTripView } from '@/components/DriverTripView';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { FinishRideSheet } from '@/components/trip/FinishRideSheet';
import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
let backend: FakeSupabase;

const rideOf = (c: PaymentCase, over: Record<string, unknown> = {}) => ({
  id: RIDE_ID, customer_id: '44444444-4444-4444-8444-444444444444', driver_id: 'driver-1',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3815 }, dropoff_address: 'Hotel Nacional',
  estimated_distance_m: 3000, estimated_duration_s: 600, scheduled_at: null, is_scheduled: false, driver_arrived_at: null, version: 1,
  ...PAYMENT_RIDE, ...c.ride, ...over,
}) as unknown as Ride;

/** The amount of a figure, or null when that figure is not on the screen. */
const amount = (figure: 'cash' | 'commission' | 'net') => {
  const text = document.querySelector<HTMLElement>(`[data-testid="driver-payment-${figure}"]`)?.textContent;
  return text == null ? null : text.match(/~?\d[\d,]* (CUP|TriciCoin)$/)?.[0] ?? text;
};
const reads = (): DriverReads => ({ cash: amount('cash'), commission: amount('commission'), net: amount('net') });
const figures = ({ cash, commission, net }: DriverReads): DriverReads => ({ cash, commission, net });

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useDriverStore.setState({ profile: { id: 'driver-1', user_id: 'user-1' } as never });
  useDriverRideStore.getState().reset();
});

const serve = (c: PaymentCase) => {
  backend.onPath('/rest/v1/rpc/get_driver_parcel', () => json(c.driverShare == null ? null : {
    ride_id: RIDE_ID, kind: 'delivery', state: 'on_board', wait_left_s: null, failed_contacts: 0, contacts_needed: 2,
    instructions: null, driver_share_cup: c.driverShare,
  }));
  backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => restRowsResponse(req, c.recorded.commission == null ? [] : [{
    snapshot_type: 'final', total: c.charged.final_fare_cup, surge_multiplier: 1, commission_rate: null,
    commission_amount: c.recorded.commission, pre_waypoints_total: null,
  }]));
  backend.onPath('/rest/v1/ledger_transactions', () => json(c.recorded.subsidy === 0 ? [] : [
    { idempotency_key: `promo_subsidy:${RIDE_ID}`, ledger_entries: [{ amount: c.recorded.subsidy }] },
  ]));
};

describe.each(PAYMENT_CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
  it('the offer', async () => {
    serve(c);
    await renderScreen(() => (
      <IncomingRideCard
        ride={rideOf(c, { status: 'searching', driver_id: null, offer_expires_at: new Date(Date.now() + 60_000).toISOString() })}
        onAccept={() => {}} onReject={() => {}} driverCustomRateCup={null} serviceConfig={null}
      />
    ), {});
    await flush();
    const want = c.driver.offer;
    if ('fare' in want) {
      expect(reads()).toEqual({ cash: null, commission: null, net: null });
      expect(document.querySelector('[data-testid="offer-fare"]')?.textContent).toContain(want.fare);
      return;
    }
    expect(reads()).toEqual(figures(want));
    if (want.promo) expect(screenText()).toContain(want.promo);
    else expect(screenText()).not.toContain('los paga TriciGo');
  });

  it.each(['accepted', 'in_progress', 'arrived_at_destination'])('the trip, %s', async (status) => {
    serve(c);
    useDriverRideStore.setState({ activeTrip: rideOf(c, { status }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(reads()).toEqual(c.driver.trip));
  });

  it.runIf(c.ride.ride_mode !== 'cargo')('"¿Terminaste el viaje?"', async () => {
    serve(c);
    await renderScreen(() => (
      <FinishRideSheet
        visible phase="confirm" busy={false} cashAvailable cashAllowed fromCancel={false}
        pickupAddress="El Capitolio" dropoffAddress="Hotel Nacional" ride={rideOf(c, { status: 'in_progress' })}
        commissionRate={0.15} rideShortCode="33333333"
        onConfirm={() => {}} onCollectCash={() => {}} onClose={() => {}} onCancelAnyway={() => {}}
      />
    ));
    expect(reads()).toEqual(c.driver.trip);
  });

  it('the close', async () => {
    serve(c);
    useDriverRideStore.setState({ activeTrip: rideOf(c, { status: 'completed', completed_at: new Date().toISOString(), ...c.charged }) });
    await renderScreen(TripCompleteView);
    await waitFor(() => expect(reads()).toEqual(c.driver.closed));
    expect(screenText()).not.toContain('~');
  });
});
