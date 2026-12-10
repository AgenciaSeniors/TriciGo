// ============================================================
// The driver's trip screen: states, distances and the sheet (TG-108).
//
// The real DriverTripView, with the trip in the store and the driver's fix in the
// location store. Two things are stand-ins: the trip actions (useDriverRideActions,
// so the far-pin prompt can be opened) and the in-app navigation (useInAppNavigation,
// so a test can say what the navigation is guiding to). The sheet is a stand-in that
// keeps its props, to read the heights the screen asked for.
//
// What the screenshots of 8 December showed, and what each test pins down:
//   - "Llegaste al pasajero" on the way to the pickup, above "Llegué al pasajero";
//   - at the destination, three arrival notices and two main buttons, and "Llegué al
//     destino" at full weight 2.5 km away;
//   - the banner of the pickup route during the trip, and "Luego: Llegaste a tu destino"
//     on the way to the pickup;
//   - "El destino marcado estaba mal ubicado" said as a fact;
//   - the wait counted on the phone's clock, and nothing at all until driver_arrived_at;
//   - "Llamar" gone after a request for the phone failed;
//   - the sheet going up behind the header, with the action below the fold.
// ============================================================

import type { Ride } from '@tricigo/types';
import type { NavigationStep } from '@tricigo/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { flush, getButton, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import * as ExpoLocation from 'expo-location';

// The screen-test stand-in for expo-location: where the fake phone is, and whether it answers.
const { setFakeLocation, setLocationPermission } = ExpoLocation as unknown as {
  setFakeLocation: (latitude: number, longitude: number) => void;
  setLocationPermission: (status: 'granted' | 'denied') => void;
};

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));

const rideActions = vi.hoisted(() => ({
  farPinPrompt: null as { distanceM: number | null } | null,
}));
vi.mock('@/hooks/useDriverRide', () => ({
  useDriverRideActions: () => ({
    advanceStatus: vi.fn(),
    cancelTrip: vi.fn(),
    isAdvancing: false,
    farPinPrompt: rideActions.farPinPrompt,
    dismissFarPinPrompt: vi.fn(),
  }),
}));

type FakeNav = {
  isNavigating: boolean;
  isLoading: boolean;
  isRerouting: boolean;
  destination: { latitude: number; longitude: number } | null;
  steps: NavigationStep[];
  currentStepIndex: number;
  currentStep: NavigationStep | null;
  nextStep: NavigationStep | null;
  remainingDistance_m: number;
  remainingDuration_s: number;
  toNextManeuver_m: number;
  routeCoordinates: [number, number][];
  startNavigation: ReturnType<typeof vi.fn>;
  stopNavigation: ReturnType<typeof vi.fn>;
  updateNavWaypoints: ReturnType<typeof vi.fn>;
};
const navState = vi.hoisted(() => ({ current: null as unknown as FakeNav }));
vi.mock('@/hooks/useInAppNavigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useInAppNavigation')>();
  return { ...actual, useInAppNavigation: () => navState.current };
});

const sheetProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));
vi.mock('@tricigo/ui/DraggableSheet', async () => {
  const { View } = await import('react-native');
  return {
    DraggableSheet: (props: Record<string, unknown> & { children?: unknown }) => {
      sheetProps.last = props;
      return <View>{props.children as never}</View>;
    },
  };
});

import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLocationStore } from '@/stores/location.store';
import { useTripSheetStore } from '@/stores/tripSheet.store';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { latitude: 23.1436, longitude: -82.3815 };
// ~80 m north of the pickup; ~60 m north of the destination.
const NEAR_PICKUP = { latitude: 23.13592, longitude: -82.3597 };
const NEAR_DROPOFF = { latitude: 23.14414, longitude: -82.3815 };

function step(type: string, distance: number, name = 'Calle N'): NavigationStep {
  return {
    distance_m: distance, duration_s: distance / 5, name, maneuver_type: type, maneuver_modifier: 'right',
    maneuver_location: [DROPOFF.latitude, DROPOFF.longitude], geometry: [],
  } as NavigationStep;
}

function nav(overrides: Partial<FakeNav> = {}): FakeNav {
  return {
    isNavigating: false, isLoading: false, isRerouting: false, destination: null, steps: [], currentStepIndex: 0,
    currentStep: null, nextStep: null, remainingDistance_m: 0, remainingDuration_s: 0, toNextManeuver_m: 0,
    routeCoordinates: [], startNavigation: vi.fn(), stopNavigation: vi.fn(), updateNavWaypoints: vi.fn(),
    ...overrides,
  };
}

function trip(overrides: Partial<Ride> = {}): Ride {
  return {
    id: RIDE_ID,
    customer_id: '44444444-4444-4444-8444-444444444444',
    driver_id: '22222222-2222-4222-8222-222222222222',
    status: 'driver_en_route',
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: PICKUP,
    dropoff_location: DROPOFF,
    pickup_address: 'El Capitolio',
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 2600,
    driver_arrived_at: null,
    version: 1,
    ...overrides,
  } as unknown as Ride;
}

function at(point: { latitude: number; longitude: number }, fixAt = Date.now()) {
  useLocationStore.setState({ latitude: point.latitude, longitude: point.longitude, heading: null, fixAt });
}

const TripScreen = () => <DriverTripView />;

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  rideActions.farPinPrompt = null;
  navState.current = nav();
  sheetProps.last = null;
  useTripSheetStore.setState({ height: 0 });
  resetServerClock();
});

afterEach(() => {
  resetServerClock();
});

describe('notices that tell the truth', () => {
  it('on the way to the pickup, 80 m away, says "Cerca" and the straight line, never "Llegaste"', async () => {
    useDriverRideStore.setState({ activeTrip: trip({ status: 'driver_en_route' }) });
    at(NEAR_PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Cerca del pasajero'));
    expect(screenText()).toContain('80 m en línea recta');
    expect(screenText()).not.toContain('Llegaste');
    expect(getButton('Llegué al pasajero')).toBeTruthy();
  });

  it('with an old fix the GPS does not renew, says nothing about being near or having arrived', async () => {
    // The phone does not answer a request for a current fix.
    setLocationPermission('denied');
    useDriverRideStore.setState({ activeTrip: trip({ status: 'driver_en_route' }) });
    at(NEAR_PICKUP, Date.now() - 3 * 60_000);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Sin GPS reciente'));
    expect(screenText()).not.toMatch(/Cerca|Llegaste/);
    expect(screenText()).toContain('Rumbo al pasajero');
  });

  it('during the trip, 60 m from the destination, has one notice and one main button', async () => {
    useDriverRideStore.setState({ activeTrip: trip({ status: 'in_progress' }) });
    at(NEAR_DROPOFF);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Cerca del destino'));
    expect(screenText()).not.toContain('Parece que ya llegaste');
    expect(screenText()).not.toContain('Ya terminé el viaje');
    expect(document.querySelector('[data-testid="trip-step-action-primary"]')?.textContent).toContain('Llegué al destino');
    expect(document.querySelectorAll('[data-testid^="trip-step-action"]')).toHaveLength(1);
    // No scale pulse around the button: it made the button wider than its column.
    let el = document.querySelector('[data-testid="trip-step-action-primary"]') as HTMLElement | null;
    while (el) {
      expect(el.style.transform ?? '').not.toContain('scale');
      el = el.parentElement;
    }
  });

  it('during the trip, 2.4 km from the destination, the arrival button steps back and no "~0 min"', async () => {
    useDriverRideStore.setState({ activeTrip: trip({ status: 'in_progress' }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Rumbo al destino'));
    expect(screenText()).toContain('2.4 km en línea recta');
    expect(screenText()).not.toMatch(/~?0 min/);
    expect(document.querySelector('[data-testid="trip-step-action-secondary"]')?.textContent).toContain('Llegué al destino');
  });

  it('an earlier step at the destination: "Ya terminé el viaje" leads and the step button steps back', async () => {
    useDriverRideStore.setState({ activeTrip: trip({ status: 'accepted' }) });
    at(NEAR_DROPOFF);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Parece que ya llegaste al destino'));
    expect(document.querySelector('[data-testid="trip-step-action-secondary"]')?.textContent).toContain('Voy en camino');
  });

  it('a driver standing still with a working GPS gets a new fix, not "Sin GPS reciente"', async () => {
    // The watcher calls back only after 3 m: the last fix of a driver stopped at the destination
    // is more than two minutes old, and the phone still knows where it is.
    setFakeLocation(NEAR_DROPOFF.latitude, NEAR_DROPOFF.longitude);
    useDriverRideStore.setState({ activeTrip: trip({ status: 'accepted' }) });
    at(NEAR_DROPOFF, Date.now() - 130_000);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Parece que ya llegaste al destino'));
    expect(screenText()).not.toContain('Sin GPS reciente');
  });

  it('during the trip with a pending stop, at the destination, "Ya terminé el viaje" stays', async () => {
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', (req) => restRowsResponse(req, [{
      id: '55555555-5555-4555-8555-555555555555', ride_id: RIDE_ID, address: 'Parada 1', sort_order: 1,
      latitude: 23.14, longitude: -82.37, arrived_at: null, departed_at: null,
    }]));
    useDriverRideStore.setState({ activeTrip: trip({ status: 'in_progress' }) });
    at(NEAR_DROPOFF);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Llegué a Parada 1'));
    expect(screenText()).toContain('Parece que ya llegaste al destino');
  });

  it('says the far pin may be wrong, with the distance in the screen\'s format', async () => {
    rideActions.farPinPrompt = { distanceM: 3361 };
    useDriverRideStore.setState({ activeTrip: trip({ status: 'in_progress' }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Estás a 3.4 km del destino marcado'));
    expect(screenText()).not.toContain('estaba mal ubicado');
    expect(screenText()).toContain('puede que el destino esté mal marcado');
  });
});

describe('the navigation banner follows the step', () => {
  const pickupRoute = () => nav({
    isNavigating: true, destination: { ...PICKUP },
    currentStep: step('depart', 471), nextStep: step('arrive', 0),
    remainingDistance_m: 471, remainingDuration_s: 120, toNextManeuver_m: 471,
  });

  it('stops and hides the pickup route once the trip is on', async () => {
    navState.current = pickupRoute();
    useDriverRideStore.setState({ activeTrip: trip({ status: 'in_progress' }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(navState.current.stopNavigation).toHaveBeenCalled());
    expect(screenText()).not.toContain('471 m');
    expect(screenText()).not.toContain('Dirígete por');
  });

  it('stops at the destination', async () => {
    navState.current = nav({ ...pickupRoute(), destination: { ...DROPOFF } });
    useDriverRideStore.setState({ activeTrip: trip({ status: 'arrived_at_destination' }) });
    at(NEAR_DROPOFF);
    await renderScreen(TripScreen);

    await waitFor(() => expect(navState.current.stopNavigation).toHaveBeenCalled());
    expect(screenText()).toContain('Llegaste al destino');
    expect(screenText()).not.toContain('Dirígete por');
  });

  it('on the way to the pickup, names the pickup as the end, not "Llegaste a tu destino"', async () => {
    navState.current = pickupRoute();
    useDriverRideStore.setState({ activeTrip: trip({ status: 'driver_en_route' }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Luego: Llegada al pasajero'));
    expect(screenText()).not.toContain('Llegaste a tu destino');
    expect(navState.current.stopNavigation).not.toHaveBeenCalled();
  });

  it('names a passenger stop on the way as a stop, not as the destination', async () => {
    navState.current = nav({
      isNavigating: true, destination: { ...DROPOFF },
      currentStep: step('turn', 300), nextStep: { ...step('arrive', 0), waypoint_index: 0 } as NavigationStep,
      remainingDistance_m: 3361, remainingDuration_s: 610, toNextManeuver_m: 300,
    });
    useDriverRideStore.setState({ activeTrip: trip({ status: 'in_progress' }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Luego: Llegada a la parada'));
    expect(screenText()).not.toContain('Llegada al destino');
  });

  it('the banner and the title give the same road distance', async () => {
    navState.current = nav({
      isNavigating: true, destination: { ...DROPOFF },
      currentStep: step('turn', 300), nextStep: step('arrive', 0),
      remainingDistance_m: 3361, remainingDuration_s: 610, toNextManeuver_m: 300,
    });
    useDriverRideStore.setState({ activeTrip: trip({ status: 'in_progress' }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('3.4 km por calle · 11 min'));
    expect(screenText()).toContain('3.4 km · 11 min');
    expect(screenText()).not.toContain('3361');
    expect(screenText()).not.toContain('en línea recta');
  });
});

describe('the wait at the pickup', () => {
  it('shows the box as soon as the step is arrived_at_pickup, before driver_arrived_at comes', async () => {
    useDriverRideStore.setState({ activeTrip: trip({ status: 'arrived_at_pickup', driver_arrived_at: null }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toContain('Llegaste al punto de recogida'));
    expect(screenText()).toContain('Confirmando la hora de llegada');
  });

  it("counts on the server's clock and says the free time left", async () => {
    // The phone runs 2 minutes ahead of the server.
    const phoneNow = Date.now();
    noteServerDate(new Date(phoneNow - 120_000).toUTCString(), phoneNow);
    const arrived = new Date(phoneNow - 120_000 - 60_000).toISOString();
    useDriverRideStore.setState({ activeTrip: trip({ status: 'arrived_at_pickup', driver_arrived_at: arrived }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(screenText()).toMatch(/Espera gratis: quedan 0[34]:\d\d/));
    // The server counts 1 minute (the Date header is rounded to the second); the phone's clock, 3.
    expect(screenText()).toMatch(/Esperando(00:5\d|01:0\d)/);
    expect(screenText()).toContain('Después se cobra cada minuto de espera');
  });
});

describe('"Llamar" stays', () => {
  it('when a later request for the phone fails', async () => {
    let contactFails = false;
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [trip()]));
    backend.onPath('/rest/v1/rpc/get_ride_party_profiles', (req) =>
      restRowsResponse(req, [{ rider_name: 'Ana P.', rider_avatar_url: null, rider_rating: 4.8 }]));
    backend.onPath('/rest/v1/rpc/get_ride_contact_info', (req) => {
      if (contactFails) throw new TypeError('Network request failed');
      return restRowsResponse(req, [{ rider_phone: '+5355550100', driver_phone: null }]);
    });
    useDriverRideStore.setState({ activeTrip: trip({ status: 'driver_en_route' }) });
    at(PICKUP);
    await renderScreen(TripScreen);
    await waitFor(() => expect(screenText()).toContain('Llamar'));
    const contactCalls = () => backend.requests.filter((r) => r.path.includes('get_ride_contact_info')).length;
    const before = contactCalls();

    // The next step reloads the passenger, and this time the phone request fails.
    contactFails = true;
    await act(async () => {
      useDriverRideStore.setState({ activeTrip: trip({ status: 'arrived_at_pickup', version: 2 }) });
    });
    await waitFor(() => expect(contactCalls()).toBeGreaterThan(before));
    await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('get_ride_party_profiles')).length).toBeGreaterThan(before));
    await waitFor(() => expect(screenText()).toContain('Llegaste al punto de recogida'));
    await flush();
    expect(screenText()).toContain('Llamar');
  });
});

describe('the sheet', () => {
  it('stops under the header, opens at its first height, and tells the map its height', async () => {
    useDriverRideStore.setState({ activeTrip: trip({ status: 'driver_en_route' }) });
    at(PICKUP);
    await renderScreen(TripScreen);

    await waitFor(() => expect(sheetProps.last).not.toBeNull());
    const props = sheetProps.last!;
    // The stand-in safe area has no insets: the header is 60 px tall.
    expect(props.topInset).toBe(60);
    expect(props.initialIndex).toBe(0);
    const points = props.snapPoints as number[];
    expect(points.every((p) => typeof p === 'number')).toBe(true);
    expect([...points].sort((a, b) => a - b)).toEqual(points);
    expect(useTripSheetStore.getState().height).toBe(points[0]);
    expect(document.querySelector('[data-testid="trip-step-block"]')?.textContent).toContain('Llegué al pasajero');
  });
});
