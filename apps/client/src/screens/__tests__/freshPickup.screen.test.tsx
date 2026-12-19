// ============================================================
// TG-355: the automatic pickup is where the rider is now, on the real home
// screen (app/(tabs)/index.tsx).
//
// 1. Fresh open with an old last known fix (Havana) and the phone elsewhere
//    (Santiago): the pickup is the new fix, not the old one.
// 2. The app stays open, the phone moves (Miramar), the rider comes back: the
//    automatic pickup follows. A pickup the rider chose stays.
// 3. An automatic pickup far from the rider asks before requesting.
// 4. A failing GPS keeps today's behavior: the old fix, and booking goes on.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { Alert, AppState } from 'react-native';
import * as Location from 'expo-location';
import { getButton, getByText, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { acceptFix, beginPositionRead, getLatestFix, resetLatestFixForTests } from '@/lib/freshPickup';
import { writeAutoPickup } from '@/lib/autoPickup';
import { readFreshPosition } from '@/lib/userLocation';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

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

const TRICICLO_CONFIG = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'triciclo_basico',
  name_es: 'Triciclo',
  is_active: true,
  base_fare_cup: 300,
  per_km_rate_cup: 120,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const MIRAMAR = { latitude: 23.1203, longitude: -82.4253 };
const SANTIAGO = { latitude: 20.0247, longitude: -75.8219 };

const HAVANA = CAPITOLIO;
const NEAR_CAPITOLIO = { latitude: 23.124, longitude: -82.3597 }; // ~1.25 km south

const fix = (p: { latitude: number; longitude: number }, accuracy = 10) => ({
  coords: { ...p, altitude: null, accuracy, altitudeAccuracy: null, heading: null, speed: null },
  // TG-355 R1: the phone's own time for the fix; an old last known fix is
  // never accepted, so a new one carries the time it was taken.
  timestamp: Date.now(),
});

type LocMock = { setFakeLocation: (a: number, b: number) => void; setLocationPermission: (s: string) => void };
const fakeLoc = Location as unknown as LocMock;

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

let backend: FakeSupabase;
let appStateListeners: Array<(state: string) => void> = [];

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  // The corner the server knows for each place.
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', (req) => {
    const lat = Number((req.body as { p_lat?: number }).p_lat);
    if (lat < 21) return json([{ main_street: 'Enramadas', cross_streets: ['Calvario', 'Carnicería'], municipality: 'Santiago de Cuba' }]);
    if (lat < 23.13) return json([{ main_street: 'Quinta Avenida', cross_streets: ['60', '62'], municipality: 'Playa' }]);
    return json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]);
  });
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: '33333333-3333-4333-8333-333333333333', created_at: new Date().toISOString() }, { status: 201 });
  });

  appStateListeners = [];
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    appStateListeners.push(listener);
    return { remove: () => {} };
  }) as never);

  resetLatestFixForTests();
  // Back to the stub's phone (each test sets its own answers).
  vi.mocked(Location.getLastKnownPositionAsync).mockReset();
  vi.mocked(Location.getCurrentPositionAsync).mockReset();
  vi.mocked(Location.watchPositionAsync).mockReset();
  await AsyncStorage.removeItem('last_known_location');
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: false });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

const pickupLat = () => useRideStore.getState().draft.pickup?.location.latitude;

async function backToTheApp() {
  await act(async () => { for (const l of appStateListeners) l('active'); });
}

async function openBookingToHotelNacional() {
  await waitFor(() => getByText('¿A dónde vamos hoy?'), 15_000);
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
}

const REQUEST = 'Solicitar viaje Triciclo · 1,250 CUP';
const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
const alertButton = (call: number, text: string) =>
  ((vi.mocked(Alert.alert).mock.calls[call]?.[2] ?? []) as Array<{ text: string; onPress?: () => void }>)
    .find((b) => b.text === text);
const cachedLat = async () => JSON.parse((await AsyncStorage.getItem('last_known_location')) ?? 'null')?.latitude;

describe('TG-355: the automatic pickup is where the rider is now', { timeout: 30_000 }, () => {
  it('a fresh open ignores a last known fix 1 h 17 min old and uses a new one', async () => {
    // The phone remembers El Capitolio (old); a max-age request gets nothing.
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (opts?: { maxAge?: number }) =>
      opts?.maxAge ? null : fix(CAPITOLIO)) as never);
    (Location as unknown as { setFakeLocation: (a: number, b: number) => void }).setFakeLocation(SANTIAGO.latitude, SANTIAGO.longitude);

    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Enramadas'), 15_000);
    expect(pickupLat()).toBeCloseTo(SANTIAGO.latitude, 3);
    expect(useRideStore.getState().prefetchedPickup?.location.latitude).toBeCloseTo(SANTIAGO.latitude, 3);
  });

  it('coming back to the app after moving moves the automatic pickup', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);

    (Location as unknown as { setFakeLocation: (a: number, b: number) => void }).setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await backToTheApp();
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);
    expect(pickupLat()).toBeCloseTo(MIRAMAR.latitude, 3);
  });

  it('a pickup the rider chose stays when they come back elsewhere', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await act(async () => {
      useRideStore.getState().setPickup('Hotel Nacional', { latitude: 23.1436, longitude: -82.3815 });
    });

    (Location as unknown as { setFakeLocation: (a: number, b: number) => void }).setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await backToTheApp();
    await new Promise((r) => setTimeout(r, 300));
    expect(useRideStore.getState().draft.pickup?.address).toBe('Hotel Nacional');
  });

  it('a failing GPS keeps the old fix, as before, and does not block', async () => {
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (opts?: { maxAge?: number }) =>
      opts?.maxAge ? null : fix(CAPITOLIO)) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockRejectedValue(new Error('Location request timed out'));

    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    expect(pickupLat()).toBeCloseTo(CAPITOLIO.latitude, 3);
  });

  // B2: the phone moves while the booking is open; no focus, no app return.
  it('requesting reads where the rider is now and asks when the automatic pickup is far', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);

    fakeLoc.setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(REQUEST));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    const [title, body] = vi.mocked(Alert.alert).mock.calls[0]!;
    expect(title).toBe(tr('home.pickup_far_title', { ns: 'rider' }));
    // The warning names exactly the pickup that would be sent.
    expect(String(body)).toContain('Prado');
    expect(inserts()).toHaveLength(0);

    await act(async () => { alertButton(0, tr('home.pickup_far_confirm', { ns: 'rider' }))?.onPress?.(); });
    await waitFor(() => expect(inserts()).toHaveLength(1), 15_000);
    expect((inserts()[0]!.body as { pickup_address: string }).pickup_address).toContain('Prado');
  });

  it('with the GPS unavailable at request time the booking still goes on', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);

    fakeLoc.setLocationPermission('denied');
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(REQUEST));
    await waitFor(() => expect(inserts()).toHaveLength(1), 15_000);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  // B3: the pickup moves while the question is open.
  it('"Pedir igual" sends nothing when the pickup changed while the question was open', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);

    fakeLoc.setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(REQUEST));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    expect(String(vi.mocked(Alert.alert).mock.calls[0]![1])).toContain('Prado');

    // The automatic refresh lands while the alert is open.
    await backToTheApp();
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);

    await act(async () => { alertButton(0, tr('home.pickup_far_confirm', { ns: 'rider' }))?.onPress?.(); });
    await new Promise((r) => setTimeout(r, 500));
    expect(inserts()).toHaveLength(0);
    expect(vi.mocked(Alert.alert).mock.calls[1]?.[0]).toBe(tr('home.pickup_changed_title', { ns: 'rider' }));
  });

  // B3 (round 2): the search changes while the request's own GPS read runs.
  it('a pickup that changes while the request reads the GPS needs a new confirmation', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);

    // The request's read hangs; the next read (return to the app) is Miramar.
    const requestRead = deferred<ReturnType<typeof fix>>();
    let calls = 0;
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() => {
      calls += 1;
      return calls === 1 ? requestRead.promise : Promise.resolve(fix(MIRAMAR));
    }) as never);
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(REQUEST));
    await waitFor(() => expect(calls).toBe(1));

    await backToTheApp();
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);
    await waitFor(() => getButton(REQUEST), 15_000);

    await act(async () => { requestRead.resolve(fix(MIRAMAR)); });
    await new Promise((r) => setTimeout(r, 800));
    expect(inserts()).toHaveLength(0);
    expect(vi.mocked(Alert.alert).mock.calls[0]?.[0]).toBe(tr('home.pickup_changed_title', { ns: 'rider' }));

    // A new explicit tap sends the pickup the rider now sees.
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((async () => fix(MIRAMAR)) as never);
    await new Promise((r) => setTimeout(r, 1100)); // the button's 1 s double-tap guard
    await press(getButton(REQUEST));
    await waitFor(() => expect(inserts()).toHaveLength(1), 15_000);
    expect((inserts()[0]!.body as { pickup_address: string }).pickup_address).toContain('Quinta Avenida');
  });

  // B5 (round 2): an older geocode released after a newer same-spot read.
  it('an older address lookup released after a newer read on the current spot writes nothing', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);

    // A Miramar point no earlier test looked up (the address cache is per module).
    const PLAYA = { latitude: 23.1110, longitude: -82.4400 };
    let releaseMiramar!: () => void;
    const gate = new Promise<void>((r) => { releaseMiramar = r; });
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', async (req) => {
      const lat = Number((req.body as { p_lat?: number }).p_lat);
      if (lat < 23.13) {
        await gate;
        return json([{ main_street: 'Quinta Avenida', cross_streets: ['60', '62'], municipality: 'Playa' }]);
      }
      return json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]);
    });
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    let calls = 0;
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((async () => {
      calls += 1;
      return calls === 1 ? fix(PLAYA) : fix(HAVANA);
    }) as never);

    await backToTheApp(); // Miramar: its address lookup hangs
    await waitFor(() => expect(getLatestFix()?.latitude).toBeCloseTo(PLAYA.latitude, 3));
    await new Promise((r) => setTimeout(r, 300));
    expect(useRideStore.getState().draft.pickup?.address).toContain('Prado');
    await backToTheApp(); // back at the pickup's spot: same_spot
    await waitFor(() => expect(getLatestFix()?.latitude).toBeCloseTo(HAVANA.latitude, 3));
    await act(async () => { releaseMiramar(); });
    await new Promise((r) => setTimeout(r, 800));

    expect(pickupLat()).toBeCloseTo(HAVANA.latitude, 3);
    expect(getLatestFix()?.latitude).toBeCloseTo(HAVANA.latitude, 3);
    expect(await cachedLat()).toBeCloseTo(HAVANA.latitude, 3);
  });

  // B4: confirmed on the automatic point without moving the pin, then a note.
  it('a pickup confirmed on the same point keeps its address, point and note', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    const auto = useRideStore.getState().draft.pickup!;
    // What ConfirmLocationScreen's onConfirm does without moving the pin.
    await act(async () => { useRideStore.getState().setPickup(auto.address, auto.location, undefined); });
    await act(async () => { useRideStore.getState().setPickupNotes('Puerta azul'); });

    fakeLoc.setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await backToTheApp();
    await new Promise((r) => setTimeout(r, 500));
    const now = useRideStore.getState().draft.pickup!;
    expect(now.address).toBe(auto.address);
    expect(now.location).toEqual(auto.location);
    expect(now.notes).toBe('Puerta azul');
  });

  it('only writing a note makes the pickup the rider\'s', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await act(async () => { useRideStore.getState().setPickupNotes('Timbre 2'); });

    fakeLoc.setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await backToTheApp();
    await new Promise((r) => setTimeout(r, 500));
    expect(useRideStore.getState().draft.pickup?.address).toContain('Prado');
    expect(useRideStore.getState().draft.pickup?.notes).toBe('Timbre 2');
  });

  // B5: two reads at once, answered in reverse order.
  it('a late answer of an older read never overwrites the newer position', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);

    const answers: Array<ReturnType<typeof deferred<ReturnType<typeof fix>>>> = [];
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() => {
      const d = deferred<ReturnType<typeof fix>>();
      answers.push(d);
      return d.promise;
    }) as never);
    await backToTheApp(); // read 1: Miramar
    await backToTheApp(); // read 2: Santiago
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => { answers[1]!.resolve(fix(SANTIAGO)); });
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Enramadas'), 15_000);
    await act(async () => { answers[0]!.resolve(fix(MIRAMAR)); });
    await new Promise((r) => setTimeout(r, 500));

    expect(pickupLat()).toBeCloseTo(SANTIAGO.latitude, 3);
    expect(getLatestFix()?.latitude).toBeCloseTo(SANTIAGO.latitude, 3);
    expect(await cachedLat()).toBeCloseTo(SANTIAGO.latitude, 3);
  });

  // B6: a return to the app while another read runs is not dropped.
  it('the second return to the app wins even when the first answers first', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);

    const answers: Array<ReturnType<typeof deferred<ReturnType<typeof fix>>>> = [];
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() => {
      const d = deferred<ReturnType<typeof fix>>();
      answers.push(d);
      return d.promise;
    }) as never);
    await backToTheApp(); // read 1, still at Prado
    await backToTheApp(); // read 2, after moving to Miramar
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => { answers[0]!.resolve(fix({ latitude: 23.1365, longitude: -82.3597 })); });
    await act(async () => { answers[1]!.resolve(fix(MIRAMAR)); });
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);
    expect(pickupLat()).toBeCloseTo(MIRAMAR.latitude, 3);
  });

  // B7: a recent fix 2 km off and a precise GPS: the precise one wins.
  it('an imprecise recent fix gives way to a precise one', async () => {
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? { ...fix(CAPITOLIO, 2000), timestamp: Date.now() } : fix(CAPITOLIO, 2000))) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((async (o?: { accuracy?: number }) =>
      (o?.accuracy === Location.Accuracy.High ? fix(NEAR_CAPITOLIO, 10) : fix(CAPITOLIO, 2000))) as never);

    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);
    expect(pickupLat()).toBeCloseTo(NEAR_CAPITOLIO.latitude, 3);
  });

  // B1: the booking opens before the home screen has a fix.
  it('an old cached fix is not used while a recent one is on its way', async () => {
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() =>
      new Promise((r) => setTimeout(() => r(fix(SANTIAGO)), 6000))) as never);
    vi.mocked(Location.watchPositionAsync).mockImplementation((async () => ({ remove: () => {} })) as never);

    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'), 15_000);
    // What tapping a destination does, before the home screen has any fix.
    await act(async () => {
      useRideStore.getState().setDropoff('Hotel Nacional', { latitude: 23.1436, longitude: -82.3815 });
      useRideStore.getState().setFlowStep('selecting');
    });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const lat = pickupLat();
      if (lat != null && useRideStore.getState().draft.pickup?.address !== 'Detectando dirección...') {
        expect(lat).not.toBeCloseTo(HAVANA.latitude, 2);
      }
      const request = queryAllButtons(/^Solicitar viaje/);
      if (request.length === 1) await press(request[0]!);
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(inserts().filter((r) => String((r.body as { pickup_address?: string }).pickup_address).includes('Prado'))).toHaveLength(0);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Enramadas'), 15_000);
    expect(pickupLat()).toBeCloseTo(SANTIAGO.latitude, 3);
  });

  // Emulator regression (fe26d57): slow GPS, destination tapped before the
  // first fix. The map centre read starts last and writes no pickup; it must
  // not leave the pickup empty for the reads that do write it.
  it('a destination tapped before a slow first fix still gets a pickup', async () => {
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : null)) as never); // a first fix: nothing known yet
    const answers: Array<ReturnType<typeof deferred<ReturnType<typeof fix>>>> = [];
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() => {
      const d = deferred<ReturnType<typeof fix>>();
      answers.push(d);
      return d.promise;
    }) as never);
    const watchers: Array<(pos: ReturnType<typeof fix>) => void> = [];
    vi.mocked(Location.watchPositionAsync).mockImplementation((async (_o: unknown, cb: (pos: ReturnType<typeof fix>) => void) => {
      watchers.push(cb);
      return { remove: () => {} };
    }) as never);

    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'), 15_000);
    // What tapping a destination does (the selecting view mounts the map centre read).
    await act(async () => {
      useRideStore.getState().setDropoff('Hotel Nacional', { latitude: 23.1436, longitude: -82.3815 });
      useRideStore.getState().setFlowStep('selecting');
    });
    // Every read the booking started (home, focus, map centre) waits on the GPS.
    await new Promise((r) => setTimeout(r, 500));
    expect(answers.length).toBeGreaterThanOrEqual(2);
    // The GPS answers: last read first (the map centre), as on the emulator.
    for (const a of [...answers].reverse()) await act(async () => { a.resolve(fix(MIRAMAR)); });
    await act(async () => { for (const w of watchers) w(fix(MIRAMAR)); });
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);
    expect(pickupLat()).toBeCloseTo(MIRAMAR.latitude, 3);
    await waitFor(() => getButton(/^Solicitar viaje/), 15_000);
  });

  // R1: opening the destination search keeps the recent position in the cache.
  it('the destination search does not put an old fix back in the cache', async () => {
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    fakeLoc.setFakeLocation(SANTIAGO.latitude, SANTIAGO.longitude);

    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Enramadas'), 15_000);
    expect(await cachedLat()).toBeCloseTo(SANTIAGO.latitude, 3);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => getByText('Lugares populares'));
    await new Promise((r) => setTimeout(r, 800));
    expect(await cachedLat()).toBeCloseTo(SANTIAGO.latitude, 3);
    expect(pickupLat()).toBeCloseTo(SANTIAGO.latitude, 3);
  });
});

// Round 5: one owner for the pickup. Every fix carries the number of its read;
// an automatic write, the distance check and the request use only the latest.
describe('TG-355 round 5: the latest accepted position owns the pickup', { timeout: 30_000 }, () => {
  // R5-B1: an older automatic lookup released after a newer map read elsewhere.
  it('an older address lookup never moves the pickup after a newer map read elsewhere', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);

    const PLAYA = { latitude: 23.1095, longitude: -82.4412 };
    let releasePlaya!: () => void;
    const gate = new Promise<void>((r) => { releasePlaya = r; });
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', async (req) => {
      const lat = Number((req.body as { p_lat?: number }).p_lat);
      if (lat < 23.13) {
        await gate;
        return json([{ main_street: 'Quinta Avenida', cross_streets: ['60', '62'], municipality: 'Playa' }]);
      }
      return json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]);
    });
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    let here = PLAYA;
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((async () => fix(here)) as never);

    await backToTheApp(); // automatic reads at Playa: their address lookup hangs
    await waitFor(() => expect(getLatestFix()?.latitude).toBeCloseTo(PLAYA.latitude, 3));
    await new Promise((r) => setTimeout(r, 300));
    // A newer map read (the destination search) is at Prado again.
    here = HAVANA;
    await act(async () => { await readFreshPosition(); });
    expect(getLatestFix()?.latitude).toBeCloseTo(HAVANA.latitude, 3);
    await act(async () => { releasePlaya(); });
    await new Promise((r) => setTimeout(r, 800));

    expect(useRideStore.getState().draft.pickup?.address).toContain('Prado');
    expect(pickupLat()).toBeCloseTo(HAVANA.latitude, 3);
    expect(await cachedLat()).toBeCloseTo(HAVANA.latitude, 3);
  });

  // R5-B3: the request's own read answers near the pickup after a newer read
  // accepted a position far from it.
  it('a request read that lost to a newer far position still asks before requesting', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);

    const requestRead = deferred<ReturnType<typeof fix>>();
    let calls = 0;
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() => {
      calls += 1;
      return calls === 1 ? requestRead.promise : Promise.resolve(fix(MIRAMAR));
    }) as never);
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(REQUEST));
    await waitFor(() => expect(calls).toBe(1));

    await act(async () => { await readFreshPosition(); }); // newer: Miramar
    expect(getLatestFix()?.latitude).toBeCloseTo(MIRAMAR.latitude, 3);
    await act(async () => { requestRead.resolve(fix(HAVANA)); }); // older: at the pickup
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    expect(vi.mocked(Alert.alert).mock.calls[0]![0]).toBe(tr('home.pickup_far_title', { ns: 'rider' }));
    expect(inserts()).toHaveLength(0);
  });

  // R5-B2: the pickup moves while the request waits for the wallet balance.
  it('a pickup that moves while the request checks the balance sends nothing', async () => {
    let holdBalance = false;
    let releaseBalance!: () => void;
    const balanceGate = new Promise<void>((r) => { releaseBalance = r; });
    backend.onPath('/rest/v1/wallet_accounts', async (req) => {
      if (holdBalance) await balanceGate;
      return restRowsResponse(req, [{ balance: 1_000_000, held_balance: 0 }]);
    });

    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);
    await act(async () => { useRideStore.getState().setPaymentMethod('tricicoin'); });
    await waitFor(() => getButton(/^Solicitar viaje/), 15_000);

    holdBalance = true;
    vi.mocked(Alert.alert).mockClear();
    const balanceReads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/wallet_accounts')).length;
    const before = balanceReads();
    await press(getButton(/^Solicitar viaje/));
    await waitFor(() => expect(balanceReads()).toBeGreaterThan(before), 15_000);

    // The rider comes back elsewhere while the balance is checked.
    fakeLoc.setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await backToTheApp();
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);
    await act(async () => { releaseBalance(); });
    await new Promise((r) => setTimeout(r, 800));

    expect(inserts()).toHaveLength(0);
    expect(vi.mocked(Alert.alert).mock.calls.map((c) => c[0])).toContain(tr('home.pickup_changed_title', { ns: 'rider' }));

    // A new explicit tap sends the pickup the rider now sees.
    holdBalance = false;
    await new Promise((r) => setTimeout(r, 1100)); // the button's 1 s double-tap guard
    await press(getButton(/^Solicitar viaje/));
    await waitFor(() => expect(inserts()).toHaveLength(1), 15_000);
    expect((inserts()[0]!.body as { pickup_address: string }).pickup_address).toContain('Quinta Avenida');
  });

  // R5-B1 (empty pickup): a superseded point is not written, but the pickup
  // still fills, with the latest accepted position.
  it('an empty pickup whose read was superseded fills with the latest position', async () => {
    await act(async () => { useRideStore.getState().resetAll(); });
    const pickupRead = beginPositionRead();
    acceptFix(pickupRead, { location: SANTIAGO, fresh: true });
    const mapRead = beginPositionRead();
    acceptFix(mapRead, { location: MIRAMAR, fresh: true }, Date.now(), { writesPickup: false });
    await act(async () => { expect(writeAutoPickup(pickupRead, 'Enramadas e/ Calvario y Carnicería', SANTIAGO)).toBe(false); });
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'));
    expect(pickupLat()).toBeCloseTo(MIRAMAR.latitude, 3);
    expect(useRideStore.getState().draft.pickup?.auto).toBe(true);
  });
});

describe('TG-355 round 6: the confirmed price and the map position', { timeout: 30_000 }, () => {
  // R6-B1: the discount goes away while the request reads the GPS.
  it('a discount removed while the request reads the GPS sends nothing until a new tap', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);
    await act(async () => {
      useRideStore.getState().setPromoResult({ valid: true, discountAmount: 200, promotionId: '44444444-4444-4444-8444-444444444444' });
    });
    await waitFor(() => getButton(/1,050 CUP/), 15_000);

    const requestRead = deferred<ReturnType<typeof fix>>();
    let calls = 0;
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() => {
      calls += 1;
      return calls === 1 ? requestRead.promise : Promise.resolve(fix(HAVANA));
    }) as never);
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(/1,050 CUP/));
    await waitFor(() => expect(calls).toBe(1));

    await act(async () => { useRideStore.getState().setPromoResult(null); });
    await act(async () => { requestRead.resolve(fix(HAVANA)); });
    await new Promise((r) => setTimeout(r, 800));
    expect(inserts()).toHaveLength(0);
    expect(vi.mocked(Alert.alert).mock.calls[0]?.[0]).toBe(tr('home.pickup_changed_title', { ns: 'rider' }));

    // A new tap sends the price the rider now sees.
    await new Promise((r) => setTimeout(r, 1100)); // the button's 1 s double-tap guard
    await waitFor(() => getButton(REQUEST), 15_000);
    await press(getButton(REQUEST));
    await waitFor(() => expect(inserts()).toHaveLength(1), 15_000);
    const body = inserts()[0]!.body as { estimated_fare_cup: number; discount_amount_cup?: number };
    expect(body.estimated_fare_cup).toBe(1250);
    expect(body.discount_amount_cup ?? 0).toBe(0);
  });

  // R6-B2: the refresh ended on the same spot, then a later map read elsewhere.
  it('a later map position moves the automatic pickup after a refresh on the same spot', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);
    await backToTheApp(); // the refresh answers Prado again: same spot
    await new Promise((r) => setTimeout(r, 300));
    expect(useRideStore.getState().draft.pickup?.address).toContain('Prado');

    fakeLoc.setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await act(async () => { await readFreshPosition(); });
    expect(getLatestFix()?.latitude).toBeCloseTo(MIRAMAR.latitude, 3);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);
    expect(pickupLat()).toBeCloseTo(MIRAMAR.latitude, 3);
    expect(useRideStore.getState().draft.pickup?.auto).toBe(true);
  });

  it('a later map position never moves a pickup the rider chose', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await act(async () => { useRideStore.getState().setPickup('Calle 23 e/ L y M', NEAR_CAPITOLIO); });
    fakeLoc.setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await act(async () => { await readFreshPosition(); });
    await new Promise((r) => setTimeout(r, 500));
    expect(useRideStore.getState().draft.pickup?.address).toBe('Calle 23 e/ L y M');
  });
});

describe('TG-355 round 7: the request sent is the request confirmed', { timeout: 30_000 }, () => {
  const AUTO_CONFIG = { ...TRICICLO_CONFIG, id: '55555555-5555-4555-8555-555555555555', slug: 'auto_standard', name_es: 'Auto' };

  /** The request's GPS read waits until the test releases it. */
  function holdRequestGps() {
    const requestRead = deferred<ReturnType<typeof fix>>();
    let calls = 0;
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (o?: { maxAge?: number }) =>
      (o?.maxAge ? null : fix(HAVANA))) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() => {
      calls += 1;
      return calls === 1 ? requestRead.promise : Promise.resolve(fix(HAVANA));
    }) as never);
    return { release: () => requestRead.resolve(fix(HAVANA)), calls: () => calls };
  }

  // R7-B1: the shared-ride terms change while the request reads the GPS.
  it('shared-ride terms that change during the GPS read send nothing until a new tap', async () => {
    let pct: number = 7;
    backend.onPath('/rest/v1/platform_config', (req) =>
      restRowsResponse(req, req.path.includes('shared_ride_discount_per_seat_pct') ? [{ value: pct }] : []),
    );
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);
    await act(async () => { useRideStore.getState().setShareRide(true); useRideStore.getState().setPassengerCount(1); });
    await waitFor(() => getButton(/988 CUP/), 15_000);

    const gps = holdRequestGps();
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(/988 CUP/));
    await waitFor(() => expect(gps.calls()).toBe(1));

    pct = 0; // the setting changes; the foreground refetch reads it
    await backToTheApp();
    await waitFor(() => getButton(REQUEST), 15_000);
    await act(async () => { gps.release(); });
    await new Promise((r) => setTimeout(r, 800));
    expect(inserts()).toHaveLength(0);
    expect(vi.mocked(Alert.alert).mock.calls.map((c) => c[0])).toContain(tr('home.pickup_changed_title', { ns: 'rider' }));

    // A new tap sends the updated request.
    await new Promise((r) => setTimeout(r, 1100));
    await press(getButton(REQUEST));
    await waitFor(() => expect(inserts()).toHaveLength(1), 15_000);
    expect((inserts()[0]!.body as { estimated_fare_cup: number }).estimated_fare_cup).toBe(1250);
  });

  // R7-B2: another vehicle with the same price is chosen during the GPS read.
  it('a vehicle with the same price chosen during the GPS read sends nothing until a new tap', async () => {
    backend.onPath('/rest/v1/service_type_configs', (req) =>
      restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG]
        : req.path.includes('slug=eq.auto_standard') ? [AUTO_CONFIG] : []),
    );
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await openBookingToHotelNacional();
    await waitFor(() => getButton(REQUEST), 15_000);
    await waitFor(() => expect(useRideStore.getState().allFareEstimates?.auto_standard?.estimated_fare_cup).toBe(1250), 15_000);

    const gps = holdRequestGps();
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(REQUEST));
    await waitFor(() => expect(gps.calls()).toBe(1));

    await act(async () => { useRideStore.getState().setServiceType('auto_standard'); });
    await waitFor(() => getButton(/Auto · 1,250 CUP/), 15_000);
    await act(async () => { gps.release(); });
    await new Promise((r) => setTimeout(r, 800));
    expect(inserts()).toHaveLength(0);
    expect(vi.mocked(Alert.alert).mock.calls.map((c) => c[0])).toContain(tr('home.pickup_changed_title', { ns: 'rider' }));

    await new Promise((r) => setTimeout(r, 1100));
    await press(getButton(/Auto · 1,250 CUP/));
    await waitFor(() => expect(inserts()).toHaveLength(1), 15_000);
    expect((inserts()[0]!.body as { service_type: string }).service_type).toBe('auto_standard');
  });
});
