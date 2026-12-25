// ============================================================
// The rider's active ride, what TG-71 left (TG-107).
//
// 1. "Llega en ~7 min" next to "Posición desactualizada": no arrival figure
//    while the driver's position is stale.
// 2. The driver card had no ★ during the ride: the rating only came after "Ver más".
// 3. "Llegaste a tu destino" more than 2 km from the pin: the driver marked the
//    arrival away from it (rides.completed_far_from_pin, 00537).
// 4. A delivery showed neither the package nor the recipient (only inside the
//    code card), and offered "Compartir viaje" and "Cancelar viaje".
// 5. The minutes during the trip read as the trip's length: "Quedan ~9 min".
//
// RideActiveView renders for real against a fake backend. The map, the driver's
// position, the OSRM routes and the Mapbox ETA are replaced by stubs the test drives,
// as in rideActive.screen.test.tsx.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { getButton, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';
import type { GeoPoint } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

// A straight trip east along one latitude in Havana: ~4.6 km, 11 points.
const LAT = 23.1357;
const START_LNG = -82.3597;
const STEP = 0.0045;
const point = (i: number): GeoPoint => ({ latitude: LAT, longitude: START_LNG + STEP * i });
const PLANNED: GeoPoint[] = Array.from({ length: 11 }, (_, i) => point(i));
const PICKUP = PLANNED[0]!;
const DROPOFF = PLANNED[10]!;

const driver = vi.hoisted(() => ({
  current: null as { latitude: number; longitude: number } | null,
  stale: false,
}));

vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: { driverEtaMinutes?: number | null }) =>
    createElement('div', { 'data-testid': 'ride-map', 'data-driver-eta': String(props.driverEtaMinutes ?? 'none') }),
}));

vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: driver.current, isCached: false, cachedAt: null, isStale: driver.stale }),
  useDriverPosition: () => driver.current,
}));

vi.mock('@/hooks/useRoutePolyline', () => ({
  useRoutePolyline: () => ({ coordinates: PLANNED, distanceM: 4_606, durationS: 12 * 60, stops: [] }),
}));

vi.mock('@/hooks/useDriverToPickupRoute', () => ({
  useLiveDriverRoute: () => null,
  useDriverToPickupRoute: () => null,
}));

vi.mock('@/services/mapbox.service', () => ({
  getRouteETA: async (_origin: unknown, target: { lat: number; lng: number }) =>
    Math.abs(target.lng - PICKUP.longitude) < 1e-9
      ? { durationMinutes: 7, distanceKm: 1.2 }
      : { durationMinutes: 9, distanceKm: 4.6 },
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const RIDE_ID = '44444444-4444-4444-8444-444444444444';

function ride(status: string, overrides: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: RIDER.id,
    driver_id: '55555555-5555-4555-8555-555555555555',
    service_type: 'moto_standard',
    status,
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: PICKUP,
    pickup_address: 'El Capitolio, Prado',
    dropoff_location: DROPOFF,
    dropoff_address: 'Hotel Nacional, Calle O',
    estimated_fare_cup: 1544,
    estimated_distance_m: 4_606,
    estimated_duration_s: 12 * 60,
    final_fare_cup: null,
    scheduled_at: null,
    is_scheduled: false,
    accepted_at: new Date().toISOString(),
    driver_arrived_at: null,
    pickup_at: null,
    completed_at: null,
    canceled_at: null,
    share_token: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function withDriver(status: string, overrides: Record<string, unknown> = {}) {
  return {
    ...ride(status, overrides),
    driver_user_id: '66666666-6666-4666-8666-666666666666',
    driver_name: 'QA Moto',
    driver_avatar_url: null,
    driver_rating: 4.6,
    driver_phone: '+5350000002',
    driver_masked_phone: null,
    driver_total_rides: 9,
    vehicle_make: 'Suzuki',
    vehicle_model: 'GN125',
    vehicle_color: 'Negro',
    vehicle_plate: 'QA-0141',
    vehicle_photo_url: null,
    vehicle_year: 2022,
    vehicle_type: 'moto',
  };
}

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  driver.current = null;
  driver.stale = false;
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function startAt(status: string, position: GeoPoint | null, overrides: Record<string, unknown> = {}) {
  driver.current = position;
  useRideStore.getState().setActiveRide(ride(status, overrides) as never);
  useRideStore.getState().setRideWithDriver(withDriver(status, overrides) as never);
  useRideStore.getState().setFlowStep('active');
  return renderScreen(RideActiveView);
}

const mapEta = () => document.querySelector('[data-testid="ride-map"]')?.getAttribute('data-driver-eta') ?? null;

describe('the active ride with reduce motion (TG-457)', () => {
  it('goes from the way to the arrival and the trip without moving anything', async () => {
    resetMotionForTests();
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null }, slowOpenings: 0 });
    await act(async () => { startMotion(); });
    const moves = (['timing', 'spring', 'loop'] as const).map((name) => vi.spyOn(Animated, name));

    await startAt('driver_en_route', point(-2));
    await waitFor(() => expect(screenText()).toContain('QA Moto'), 3000);
    const change = (status: string) => act(async () => {
      useRideStore.getState().setRideWithDriver(withDriver(status) as never);
      useRideStore.getState().updateRideFromRealtime(ride(status) as never);
    });
    await change('arrived_at_pickup');
    await waitFor(() => expect(screenText()).toContain('¡Tu conductor ha llegado!'), 3000);
    await change('in_progress');
    await waitFor(() => expect(screenText()).toContain('Quedan ~9 min'), 3000);

    for (const move of moves) expect(move).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    resetMotionForTests();
  }, 15_000);
});

describe('the active ride says what it knows (TG-107)', () => {
  it('shows no arrival figure next to "Posición desactualizada"', async () => {
    await startAt('driver_en_route', point(-2));
    await waitFor(() => expect(screenText()).toMatch(/7 min/), 3000);
    expect(mapEta()).toBe('7');

    await act(async () => { driver.stale = true; useRideStore.getState().setRideWithDriver(withDriver('driver_en_route') as never); });
    await waitFor(() => expect(screenText()).toContain('Posición desactualizada'), 3000);
    expect(screenText()).not.toMatch(/\b7 min\b/);
    expect(mapEta()).toBe('none');
  }, 15_000);

  it('keeps the driver rating and rides count in view during the ride', async () => {
    await startAt('driver_en_route', point(-2));
    await waitFor(() => expect(screenText()).toContain('QA Moto'), 3000);
    expect(screenText()).toContain('4.6');
    expect(screenText()).toMatch(/9 viajes/);
  }, 15_000);

  it('labels the minutes during the trip as the time left', async () => {
    await startAt('in_progress', point(0));
    await waitFor(() => expect(screenText()).toContain('Quedan ~9 min'), 3000);
  }, 15_000);

  it('says "Llegaste" at the pin', async () => {
    await startAt('arrived_at_destination', point(10));
    await waitFor(() => expect(screenText()).toContain('Llegaste a tu destino'), 3000);
    expect(screenText()).not.toContain('El conductor marcó la llegada');
  }, 15_000);

  it('does not say "Llegaste" when the driver marked the arrival away from the pin', async () => {
    await startAt('arrived_at_destination', point(4), { completed_far_from_pin: true });
    await waitFor(() => expect(screenText()).toContain('El conductor marcó la llegada'), 3000);
    const text = screenText();
    expect(text).toContain('La marcó lejos del destino que elegiste');
    expect(text).not.toContain('Llegaste a tu destino');
    expect(text).not.toContain('0.0 km restantes');
    expect(text).not.toContain('100%');
  }, 15_000);
});

describe('a delivery during the ride (TG-107)', () => {
  it('shows what goes and to whom, and shares and cancels an envío', async () => {
    backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () =>
      json([{ ride_id: RIDE_ID, package_description: 'Un sobre con papeles', recipient_name: 'Ana Pérez', delivery_otp: null }]));
    await startAt('driver_en_route', point(-2), { ride_mode: 'cargo' });
    await waitFor(() => expect(screenText()).toContain('Tu envío'), 3000);
    const text = screenText();
    expect(text).toContain('Un sobre con papeles');
    expect(text).toContain('Ana Pérez');
    expect(text).toContain('Compartir envío');
    expect(text).not.toContain('Compartir viaje');
    expect(getButton('Cancelar envío')).toBeTruthy();
  }, 15_000);
});

// TG-160: the driver's arrival request, answered with its UUID (00783).
describe('the arrival request (TG-160)', () => {
  const Q = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
  const R = 'c0ffee00-1234-4abc-9def-0123456789ab';
  const REQUESTED = '2026-12-18T05:43:00.000000+00:00';
  const pickupAsk = { gps_override_requested_at: REQUESTED, gps_override_confirmed_at: null, gps_check_distance_m: 260,
    gps_override_request_id: Q, gps_override_target: 'pickup', gps_override_rejection_id: null, gps_override_rejected_at: null, version: 10 };
  const destinationAsk = { ...pickupAsk, gps_override_target: 'destination', version: 20 };
  const answers = () => backend.requests.filter((r) => r.path === '/rest/v1/rpc/rider_respond_driver_arrival');
  const legacyAnswers = () => backend.requests.filter((r) => r.path === '/rest/v1/rpc/rider_confirm_driver_arrival');
  const press = async (label: string) => { await act(async () => { getButton(label).click(); }); };

  it('pickup at 260 m: answers request Q by its UUID, closes the card, and asks nothing after arrival', async () => {
    backend.onPath('/rest/v1/rpc/rider_respond_driver_arrival', (req) => json({ request_id: (req.body as { p_request_id: string }).p_request_id,
      target: 'pickup', answer: 'confirmed', rejection_id: null, confirmed_at: '2026-12-18T05:43:25Z', rejected_at: null, ride_version: 11 }));
    await startAt('driver_en_route', point(-2), pickupAsk);
    await waitFor(() => expect(screenText()).toContain('¿Tu conductor está aquí?'), 3000);
    // The driver retried at 10 and 20 s: the same request comes back and the card stays.
    await act(async () => { useRideStore.getState().updateRideFromRealtime(ride('driver_en_route', pickupAsk) as never); });
    await press('Sí, lo veo');
    await waitFor(() => expect(document.querySelector('[data-testid="arrival-request-card"]')).toBeNull(), 3000);
    expect(answers()).toHaveLength(1);
    expect(answers()[0]?.body).toEqual({ p_ride_id: RIDE_ID, p_request_id: Q, p_confirm: true, p_reverses_rejection_id: null });
    expect(legacyAnswers()).toHaveLength(0);
    await act(async () => { useRideStore.getState().updateRideFromRealtime(ride('arrived_at_pickup', { ...pickupAsk,
      gps_override_request_id: null, gps_override_target: null, gps_override_requested_at: null, version: 12 }) as never); });
    expect(document.querySelector('[data-testid="arrival-request-card"]')).toBeNull();
  }, 15_000);

  it('destination: a saved no stays on screen, an older poll cannot erase it, and the reversal names the refusal', async () => {
    backend.onPath('/rest/v1/rpc/rider_respond_driver_arrival', (req) => {
      const body = req.body as { p_confirm: boolean };
      return json(body.p_confirm
        ? { request_id: Q, target: 'destination', answer: 'confirmed', rejection_id: R, confirmed_at: '2026-12-18T05:44:10Z', rejected_at: '2026-12-18T05:43:25Z', ride_version: 22 }
        : { request_id: Q, target: 'destination', answer: 'rejected', rejection_id: R, confirmed_at: null, rejected_at: '2026-12-18T05:43:25Z', ride_version: 21 });
    });
    // An earlier pickup yes does not hide the new destination question.
    await startAt('in_progress', point(4), destinationAsk);
    await waitFor(() => expect(screenText()).toContain('¿Ya llegaste a tu destino?'), 3000);
    // The destination no is its own text, never the pickup's "No lo veo".
    expect(screenText()).not.toContain('No lo veo');
    await press('Todavía no');
    await waitFor(() => expect(screenText()).toContain('Le avisamos a tu conductor que todavía no llegaste.'), 3000);
    expect(answers()[0]?.body).toMatchObject({ p_request_id: Q, p_confirm: false, p_reverses_rejection_id: null });
    // A delayed poll from before the answer (version 20) does not reopen the question.
    await act(async () => { useRideStore.getState().updateRideFromRealtime(ride('in_progress', destinationAsk) as never); });
    expect(screenText()).toContain('Le avisamos a tu conductor que todavía no llegaste.');
    await press('Sí, ya llegué');
    await waitFor(() => expect(document.querySelector('[data-testid="arrival-request-card"]')).toBeNull(), 3000);
    expect(answers()[1]?.body).toEqual({ p_ride_id: RIDE_ID, p_request_id: Q, p_confirm: true, p_reverses_rejection_id: R });
  }, 15_000);

  it('a failed no is never shown as saved and can be retried', async () => {
    backend.onPath('/rest/v1/rpc/rider_respond_driver_arrival', () => json({ message: 'boom' }, { status: 500 }));
    await startAt('in_progress', point(4), destinationAsk);
    await waitFor(() => expect(screenText()).toContain('¿Ya llegaste a tu destino?'), 3000);
    await press('Todavía no');
    await waitFor(() => expect(screenText()).toContain('No pudimos guardar tu respuesta. Inténtalo de nuevo.'), 3000);
    expect(screenText()).not.toContain('Le avisamos a tu conductor');
    expect(getButton('Todavía no')).toBeTruthy();
  }, 15_000);

  it('a stale request asks to look again, without saving anything', async () => {
    backend.onPath('/rest/v1/rpc/rider_respond_driver_arrival', () => json({ error: 'refusal_changed' }));
    await startAt('in_progress', point(4), destinationAsk);
    await waitFor(() => expect(screenText()).toContain('¿Ya llegaste a tu destino?'), 3000);
    await press('Sí, ya llegué');
    await waitFor(() => expect(screenText()).toContain('La solicitud cambió.'), 3000);
  }, 15_000);

  it('without 00783 the old yes still works and a no is not reported as sent', async () => {
    const legacy = { gps_override_requested_at: REQUESTED, gps_override_confirmed_at: null, gps_check_distance_m: 260 };
    await startAt('driver_en_route', point(-2), legacy);
    await waitFor(() => expect(screenText()).toContain('¿Tu conductor está aquí?'), 3000);
    await press('No lo veo');
    await waitFor(() => expect(screenText()).toContain('No pudimos avisarle a tu conductor.'), 3000);
    expect(answers()).toHaveLength(0);
    await press('Sí, lo veo');
    await waitFor(() => expect(legacyAnswers()).toHaveLength(1), 3000);
    expect(answers()).toHaveLength(0);
  }, 15_000);

  it('a guest booking asks the booker to check with the passenger', async () => {
    await startAt('in_progress', point(4), { ...destinationAsk, requester_rides_along: false });
    await waitFor(() => expect(screenText()).toContain('Confirma con quien viaja si ya llegó a su destino.'), 3000);
    expect(getButton('Sí, ya llegó')).toBeTruthy();
  }, 15_000);
});
