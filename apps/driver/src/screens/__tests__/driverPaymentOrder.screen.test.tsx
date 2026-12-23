// ============================================================
// TG-109: on the trip sheet the payment line sits in the fixed footer, right
// above the step's action (the main button, or a stop's "Llegué a Parada N"),
// and never after it. A delivery's photo keeps its own place in the content.
// Its heights are in driverPaymentPanel.screen.test.tsx.
//
// The real DriverTripView against the fake backend; the order is the DOM order.
// ============================================================

import type { Ride } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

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
  requestTripSync: vi.fn(),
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
// The sheet as it is laid out: the content, then the fixed footer (TG-108), marked as the real one.
vi.mock('@tricigo/ui/DraggableSheet', async () => {
  const { View } = await import('react-native');
  return {
    DraggableSheet: (props: { children?: unknown; footer?: unknown }) => (
      <View>
        {props.children as never}
        <View testID="sheet-footer">{props.footer as never}</View>
      </View>
    ),
  };
});

import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';

const RIDE = '33333333-3333-4333-8333-333333333333';
const D = { ns: 'driver' };

function trip(over: Partial<Ride> = {}): Ride {
  return {
    id: RIDE,
    customer_id: '44444444-4444-4444-8444-444444444444',
    driver_id: '22222222-2222-4222-8222-222222222222',
    status: 'in_progress',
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
    promo_code_id: null,
    driver_arrived_at: null,
    version: 1,
    ...over,
  } as unknown as Ride;
}

let stops: unknown[] = [];

beforeEach(() => {
  stops = [];
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json(stops));
  backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => json([]));
});

/** In the sheet's fixed footer, which the content never pushes. */
const inFooter = (el: Element) => !!el.closest('[data-testid="sheet-footer"]');

/** True when `a` comes before `b` in the document. */
const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

/** The innermost element whose text is exactly `text`. */
function byText(text: string): Element | null {
  return [...document.querySelectorAll('*')]
    .reverse()
    .find((el) => el.textContent?.trim() === text) ?? null;
}

async function showTrip(over: Partial<Ride>): Promise<Element> {
  useDriverRideStore.setState({ activeTrip: trip(over) });
  await renderScreen(() => <DriverTripView />);
  return waitFor(() => {
    const line = document.querySelector('[data-testid="driver-payment-line"]');
    expect(line).toBeTruthy();
    return line!;
  });
}

describe('the payment line goes right above the action of the step (TG-109)', () => {
  it('the main step button', async () => {
    const line = await showTrip({ status: 'driver_en_route' });
    const action = await waitFor(() => {
      const el = byText(tr('trip.action_arrived', D));
      expect(el).toBeTruthy();
      return el!;
    });
    expect(inFooter(action)).toBe(true);
    expect(inFooter(line)).toBe(true);
    expect(before(line, action)).toBe(true);
  }, 30000);

  it("a stop's \"Llegué a Parada 1\"", async () => {
    stops = [{
      id: '99999999-9999-4999-8999-999999999999', ride_id: RIDE, sort_order: 1, address: 'Parada',
      latitude: 23.14, longitude: -82.37, arrived_at: null, departed_at: null,
    }];
    const line = await showTrip({ status: 'in_progress' });
    const action = await waitFor(() => {
      const el = byText(tr('trip.arrive_at_stop', { ...D, n: 1 }));
      expect(el).toBeTruthy();
      return el!;
    });
    expect(inFooter(action)).toBe(true);
    expect(inFooter(line)).toBe(true);
    expect(before(line, action)).toBe(true);
  }, 30000);

  it("a delivery's pickup photo", async () => {
    const line = await showTrip({ status: 'arrived_at_pickup', ride_mode: 'cargo', service_type: 'mensajeria' });
    const photo = await waitFor(() => {
      const el = byText(tr('trip.pickup_photo_title', D));
      expect(el).toBeTruthy();
      return el!;
    });
    expect(inFooter(photo)).toBe(false);
    expect(inFooter(line)).toBe(true);
  }, 30000);
});
