// ============================================================
// TG-109: the trip screen says the money in every step, above the step's action:
// the cash to collect, the commission and what stays. At the destination the
// cash leads. "Vas a ganar" (only while accepted, only with the sheet up) is gone.
//
// The real DriverTripView with the trip in the store. Stand-ins: the trip actions,
// the in-app navigation and the sheet (its content, then its footer, as they are).
// ============================================================

import type { Ride } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Dimensions } from 'react-native';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
// Master's close path (TG-113) loads connectivity, the close queue and the sheet measurer: the
// same stand-ins as the other trip screen tests.
vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => () => {}), fetch: vi.fn(async () => ({ isConnected: true })),
} }));
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));

vi.mock('@/hooks/useDriverRide', () => ({
  useDriverRideActions: () => ({
    advanceStatus: vi.fn(),
    cancelTrip: vi.fn(),
    isAdvancing: false,
    farPinPrompt: null,
    dismissFarPinPrompt: vi.fn(),
  }),
}));
vi.mock('@/hooks/useInAppNavigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useInAppNavigation')>();
  return {
    ...actual,
    useInAppNavigation: () => ({
      // leg and requested: master's TG-78 navigation state (no leg, nothing being fetched).
      isNavigating: false, isLoading: false, isRerouting: false, destination: null, leg: null, requested: null, steps: [],
      currentStepIndex: 0, currentStep: null, nextStep: null, remainingDistance_m: 0,
      remainingDuration_s: 0, toNextManeuver_m: 0, routeCoordinates: [],
      startNavigation: vi.fn(), stopNavigation: vi.fn(), updateNavWaypoints: vi.fn(),
    }),
  };
});
vi.mock('@tricigo/ui/DraggableSheet', async () => {
  const { View } = await import('react-native');
  return {
    DraggableSheet: (props: { children?: unknown; footer?: unknown }) => (
      <View>
        {props.children as never}
        {props.footer as never}
      </View>
    ),
  };
});

import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';

const D = { ns: 'driver' };

function trip(overrides: Partial<Ride> = {}): Ride {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    customer_id: '44444444-4444-4444-8444-444444444444',
    driver_id: '22222222-2222-4222-8222-222222222222',
    status: 'driver_en_route',
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: { latitude: 23.1352, longitude: -82.3597 },
    dropoff_location: { latitude: 23.1436, longitude: -82.3815 },
    pickup_address: 'El Capitolio',
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 2600,
    estimated_fare_trc: 2600,
    discount_amount_cup: 0,
    driver_arrived_at: null,
    version: 1,
    ...overrides,
  } as unknown as Ride;
}

const cell = (figure: 'cash' | 'commission' | 'net') =>
  document.querySelector<HTMLElement>(`[data-testid="driver-payment-${figure}"]`)?.textContent ?? '';

async function showTrip(overrides: Partial<Ride>) {
  useDriverRideStore.setState({ activeTrip: trip(overrides) });
  await renderScreen(() => <DriverTripView />);
  await waitFor(() => expect(document.querySelector('[data-testid="driver-payment-line"]')).toBeTruthy());
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

it('at 320 dp and 200 percent text moves the whole commission cell to the next row', async () => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 800, scale: 2, fontScale: 2 });
  try {
    await showTrip({ status: 'in_progress' });
    const commission = document.querySelector<HTMLElement>('[data-testid="driver-payment-commission"]')!;
    expect(commission.textContent).toBe('Comisión~390 CUP');
    expect(cell('cash')).toContain('~2,600 CUP');
    expect(cell('net')).toContain('~2,210 CUP');
    expect(commission.parentElement!.style.flexWrap).toBe('wrap');
    for (const figure of ['cash', 'commission', 'net']) {
      const box = document.querySelector<HTMLElement>(`[data-testid="driver-payment-${figure}"]`)!;
      expect(box.style.flexShrink).toBe('0');
      expect(parseFloat(box.style.minWidth)).toBeGreaterThanOrEqual(156);
    }
  } finally { dimensions.mockRestore(); }
});

describe('the money on the trip screen', () => {
  for (const status of ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'] as const) {
    it(`a cash ride, ${status}: the three figures, estimated`, async () => {
      await showTrip({ status });
      expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}~${formatCUP(2600)}`);
      expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}~${formatCUP(390)}`);
      expect(cell('net')).toBe(`${tr('trip_payment.net', D)}~${formatCUP(2210)}`);
      // On the way, the figures alone: the notes come at the destination.
      expect(screenText()).not.toContain(tr('trip_payment.note_cash', D));
      expect(screenText()).not.toContain(tr('trip.earned', D));
    });
  }

  it('a cash ride at the destination: the cash leads, and it says the final amount comes at the end', async () => {
    await showTrip({ status: 'arrived_at_destination' });
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D).toUpperCase()}~${formatCUP(2600)}`);
    expect(cell('net')).toContain(`~${formatCUP(2210)}`);
    expect(screenText()).toContain(tr('trip_payment.note_cash', D));
    expect(screenText()).toContain(tr('trip_payment.note_estimate', D));
    // The notes are not a card: they stand off the edge of the sheet as the text of the cards does.
    const notes = Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="driver-payment-"]')).find((el) => (el.textContent ?? '').includes(tr('trip_payment.note_cash', D)))!;
    expect(getComputedStyle(notes.parentElement!).paddingLeft).toBe('14px');
  });

  it('a TriciCoin ride: nothing to collect, and at the destination why', async () => {
    await showTrip({ status: 'in_progress', payment_method: 'tricicoin' });
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}~${formatCUP(0)}`);
    expect(screenText()).not.toContain(tr('trip_payment.note_tricicoin', D));
    await act(async () => {
      useDriverRideStore.setState({ activeTrip: trip({ status: 'arrived_at_destination', payment_method: 'tricicoin' }) });
    });
    await waitFor(() => expect(screenText()).toContain(tr('trip_payment.note_tricicoin', D)));
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}~${formatCUP(0)}`);
    expect(cell('net')).toContain(`~${formatTRC(2210)}`);
  });

  it('a TriciCoin ride at the destination: what stays leads, not a cash amount of 0', async () => {
    await showTrip({ status: 'arrived_at_destination', payment_method: 'tricicoin' });
    expect(cell('net')).toBe(`${tr('trip_payment.net', D).toUpperCase()}~${formatTRC(2210)}`);
  });

  it('a mixed ride: the cash part, and the rest from the balance', async () => {
    await showTrip({ status: 'arrived_at_destination', payment_method: 'mixed', wallet_ratio: 0.5 } as Partial<Ride>);
    expect(cell('cash')).toContain(`~${formatCUP(1300)}`);
    expect(screenText()).toContain(tr('trip_payment.note_mixed', { ...D, amount: `~${formatTRC(1300)}` }));
  });

  it('a company ride: nothing to collect', async () => {
    await showTrip({ status: 'arrived_at_destination', payment_method: 'corporate', corporate_account_id: 'c0000000-0000-0000-0000-000000000001' } as Partial<Ride>);
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}${formatCUP(0)}`);
    expect(screenText()).toContain(tr('trip_payment.note_corporate', D));
  });

  // Codex, third round on #1474 (R1-03): the rate of the company applies whatever the method (00537), so
  // before the charge its commission is not known; what stays is the same with either rate.
  it.each(['cash', 'tricicoin', 'mixed'])('a company ride paid with %s: no commission until it is charged', async (payment_method) => {
    await showTrip({ status: 'in_progress', payment_method, wallet_ratio: 0.5, corporate_account_id: 'c0000000-0000-0000-0000-000000000001' } as Partial<Ride>);
    expect(document.querySelector('[data-testid="driver-payment-commission"]')).toBeNull();
    expect(cell('net')).toContain('~2,210');
    expect(cell('cash')).toContain({ cash: '~2,600', tricicoin: '~0', mixed: '~1,300' }[payment_method]!);
  });

  it('a promo code: less cash, the same that stays, and on the way already what TriciGo adds', async () => {
    await showTrip({ status: 'in_progress', discount_amount_cup: 650, promo_code_id: 'a1000000-0000-0000-0000-000000000001' });
    expect(cell('cash')).toContain(`~${formatCUP(1950)}`);
    expect(cell('net')).toContain(`~${formatCUP(2210)}`);
    expect(screenText()).toContain(tr('trip_payment.note_promo', { ...D, amount: `~${formatTRC(553)}` }));
  });
});
