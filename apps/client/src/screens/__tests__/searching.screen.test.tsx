// ============================================================
// The rider's "searching for a driver" screen (SearchingView in
// app/(tabs)/index.tsx): TG-70.
//
// 1. A number of drivers shows only when the server holds live offers for the
//    ride (get_ride_offer_stats): the rotating messages used to say
//    "2 conductores evaluando…" at 30 s with no offer at all.
// 2. After 3 minutes the "Pide ayuda" button sits with "Cancelar viaje" in the
//    fixed action area, never under it in the scrolled content, where the long
//    notice pushed it below the fold.
// 3. The time the search has been running is labeled ("Buscando hace 1:02");
//    the cancel button no longer carries a bare clock that read as a countdown,
//    and the offer's own countdown says what it counts. The time counts from the
//    ride's request, not from when the screen mounted: a rider who comes back to
//    the app after 5 minutes reads 5 minutes, and gets "Pide ayuda" right away.
//
// The stores, useRideOfferStats, rideService and the support help button are
// real, against a fake backend that answers over HTTP. Only the Mapbox map is
// left out: it needs a device.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { startRideWatcher } from '@/hooks/rideWatcher';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { advance, flush, getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { noteServerDate, resetServerClock, serverNowMs } from '@tricigo/api/serverClock';
import { presenceService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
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

/** The searching ride, requested `secondsAgo` before the (fake) clock's now. */
const searchingRide = (secondsAgo = 0) => ({
  ...RIDE,
  created_at: new Date(Date.now() - secondsAgo * 1000).toISOString(),
});

const RIDE = {
  id: '33333333-3333-4333-8333-333333333333',
  customer_id: RIDER.id,
  driver_id: null,
  service_type: 'moto_standard',
  status: 'searching',
  payment_method: 'cash',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'Prado e/ Dragones y San José, Centro Habana',
  dropoff_location: { latitude: 23.1436, longitude: -82.3829 },
  dropoff_address: 'Hotel Nacional, Calle O, Vedado',
  estimated_fare_cup: 1766,
  estimated_fare_trc: 1766,
  discount_amount_cup: 0,
  estimated_distance_m: 3200,
  estimated_duration_s: 720,
  final_fare_cup: null,
  scheduled_at: null,
  is_scheduled: false,
  accepted_at: null,
};

/** What get_ride_offer_stats answers; a test changes it to put an offer on a driver's phone. */
let offerStats: Record<string, unknown> | null;

let backend: FakeSupabase;

beforeEach(async () => {
  offerStats = { pending_count: 0, accepted_count: 0, expired_count: 0, earliest_expires_at: null, last_dispatched_at: null, dispatch_round: 1 };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_ride_offer_stats', () => json(offerStats ? [offerStats] : []));

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  // The screen's clocks (the elapsed counter, the message phases, the offer
  // countdown and the 3 s poll) all run on these.
  vi.useFakeTimers();
  useRideStore.setState({ activeRide: searchingRide() as never, flowStep: 'searching' });
});

/** Moves the clock one second at a time, so every tick and poll renders. */
async function waitSeconds(seconds: number, onEachSecond?: (elapsed: number) => void) {
  for (let s = 1; s <= seconds; s++) {
    await advance(1000);
    onEachSecond?.(s);
  }
}

/** The closest ancestor that scrolls (react-native-web's ScrollView), or null. */
function scrollingAncestor(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY, overflow } = window.getComputedStyle(node);
    if (['auto', 'scroll'].includes(overflowY) || ['auto', 'scroll'].includes(overflow)) return node;
  }
  return null;
}

const HELP = '¿No aparece conductor? Pide ayuda';

describe('the rider waits for a driver', () => {
  // TG-102: a driver who cancels sends the ride back to the search, split and all (00753). It said
  // TriciCoin here and CUP on the active ride a moment before.
  it.each([
    ['split', { payment_method: 'tricicoin', is_split: true }, 'CUP'],
    ['paid in full with TriciCoin', { payment_method: 'tricicoin', is_split: false }, 'TriciCoin'],
    ['in cash', { payment_method: 'cash', is_split: false }, 'CUP'],
  ])('a ride %s keeps its unit, also in what support proposes', async (_, pays, unit) => {
    backend.onPath('/rest/v1/rpc/get_my_ride_service_proposal', () => json({
      id: '99999999-9999-4999-8999-999999999999', ride_id: RIDE.id, from_service_type: 'moto_standard', to_service_type: 'triciclo_basico',
      from_fare_cup: 4568, to_fare_cup: 5100, expires_at: new Date(Date.now() + 150_000).toISOString(), expires_in_s: 150,
    }));
    useRideStore.setState({ activeRide: { ...searchingRide(), ...pays, estimated_fare_cup: 4568, estimated_fare_trc: 4568, discount_amount_cup: 300 } as never });
    await renderScreen(HomeScreen);
    await waitSeconds(4);
    const other = unit === 'CUP' ? 'TriciCoin' : 'CUP';
    for (const amount of ['4,268', '4,568', '5,100']) expect.soft(screenText()).toContain(`${amount} ${unit}`);
    expect(screenText()).not.toMatch(new RegExp(`\\d ${other}`));
  }, 30000);

  it('calls the cancel action Cancelar envío when searching for a delivery', async () => {
    useRideStore.setState({ activeRide: { ...searchingRide(), ride_mode: 'cargo' } as never });
    await renderScreen(HomeScreen);
    expect(getButton('Cancelar envío')).toBeTruthy();
    expect(queryAllButtons('Cancelar viaje')).toHaveLength(0);
  }, 30000);

  it('never shows a number of drivers while no driver holds an offer', async () => {
    await renderScreen(HomeScreen);
    expect(screenText()).toContain('Buscando conductor cercano…');

    const seenCounts: string[] = [];
    // Through every rotating message (15, 45 and 90 s) and past the long-wait notice.
    await waitSeconds(200, (elapsed) => {
      const hit = screenText().match(/\d+\s+conductor(es)?\s+evaluando[^.…]*/i);
      if (hit) seenCounts.push(`${elapsed}s: ${hit[0]}`);
    });

    expect(seenCounts).toEqual([]);
    expect(screenText()).toContain('Está tardando más de lo normal');
  }, 120_000);

  it('shows the count, and what the offer countdown counts, only from live offers', async () => {
    await renderScreen(HomeScreen);
    await waitSeconds(5);
    expect(screenText()).not.toMatch(/conductor(es)? evaluando/);

    // A driver gets the offer: the next 3 s poll brings it.
    offerStats = {
      ...offerStats,
      pending_count: 1,
      earliest_expires_at: new Date(Date.now() + 52_000).toISOString(),
      dispatch_round: 1,
    };
    await waitSeconds(3);
    expect(screenText()).toMatch(/1 conductor evaluando · (49|5\d) s para responder/);

    // The offer expires without an answer: the number goes away with it.
    offerStats = { ...offerStats, pending_count: 0, earliest_expires_at: null };
    await waitSeconds(4);
    expect(screenText()).not.toMatch(/conductor(es)? evaluando/);
  }, 60_000);

  // R9-04, decided 2026-12-10: the countdown reads the phone's own clock, as every time the
  // rider sees. The server's, guessed from the Date header of the answers, brought back the
  // seconds of a round that had ended after a late answer. On a phone whose UTC is an hour
  // ahead, the round's seconds do not show (it reads them as gone), as before #1319.
  it("counts the offer down with the phone's clock, even when an answer said the server's is an hour behind (R9-04)", async () => {
    const serverNow = Date.now() - 60 * 60_000;
    noteServerDate(new Date(serverNow).toUTCString(), Date.now());
    try {
      expect(serverNowMs()).toBeLessThan(Date.now() - 59 * 60_000);
      useRideStore.setState({ activeRide: { ...RIDE, created_at: new Date(serverNow).toISOString() } as never });
      offerStats = { ...offerStats, pending_count: 1, earliest_expires_at: new Date(Date.now() + 52_000).toISOString() };
      await renderScreen(HomeScreen);
      await waitSeconds(5);
      expect(screenText()).toMatch(/1 conductor evaluando · 4\d s para responder/);
    } finally {
      resetServerClock();
    }
  }, 60_000);

  it('after 3 minutes "Pide ayuda" sits with "Cancelar viaje", out of the scrolled content', async () => {
    await renderScreen(HomeScreen);
    await waitSeconds(185);

    expect(screenText()).toContain('Está tardando más de lo normal');
    const help = getButton(HELP);
    const cancel = getButton(/^Cancelar viaje/);

    // The cancel button is outside the scroll view so it is always in view; the
    // help button has to be there too, or the long notice pushes it under it.
    expect(scrollingAncestor(cancel)).toBeNull();
    expect(scrollingAncestor(help)).toBeNull();
    // Help first, then cancel, in the same action area.
    expect(help.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }, 120_000);

  it('labels the time the search has been running; the cancel button carries no clock', async () => {
    await renderScreen(HomeScreen);
    await waitSeconds(62);

    expect(queryAllButtons(/^Cancelar viaje$/)).toHaveLength(1);
    expect(queryAllButtons(/Cancelar viaje\s*·/)).toHaveLength(0);
    expect(screenText()).toMatch(/Buscando hace 1:0[23]/);
  }, 60_000);

  it('counts from the request, so a rider back in the app after 5 minutes reads 5 minutes and gets help', async () => {
    // The app was closed (WhatsApp, a call) and SearchingView mounts again on a ride
    // requested 5 minutes ago.
    useRideStore.setState({ activeRide: searchingRide(300) as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitSeconds(3);

    expect(screenText()).toMatch(/Buscando hace 5:0[234]/);
    expect(getButton(HELP)).toBeTruthy();
    expect(screenText()).toContain('Está tardando más de lo normal');
    // The rotating message is the 90 s one, not the opening one again.
    expect(screenText()).not.toContain('Buscando el mejor conductor para ti');
  }, 60_000);
});

// TG-107: what the searching screen still said wrong after TG-70.
describe('the searching screen says what it shows (TG-107)', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  // A driver with the offer card open on screen (the ride-search presence).
  const LOOKING = [{ driverId: 'd1', name: 'QA Moto', avatarUrl: null, vehicleType: 'moto', rating: 4.6, location: null, joinedAt: new Date().toISOString() }];

  it('hides "Pide ayuda" while a driver has the offer open, and brings it back when the driver closes it', async () => {
    // The presence channel is taken over: the fake backend has no Realtime, and in CI its channel
    // reported a failure that emptied the list right after the test set it (since #1505 a
    // failed channel forgets who was looking). The drivers come through its own sync callback.
    let sync: ((drivers: typeof LOOKING) => void) | null = null;
    vi.spyOn(presenceService, 'subscribeToSearchingDrivers').mockImplementation(((_rideId: string, onSync: (d: typeof LOOKING) => void) => {
      sync = onSync;
      return { unsubscribe: () => {} };
    }) as never);
    vi.spyOn(presenceService, 'unsubscribeSearch').mockImplementation(() => {});
    useRideStore.setState({ activeRide: searchingRide(300) as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitSeconds(3);
    expect(sync).not.toBeNull();
    expect(getButton(HELP)).toBeTruthy();

    await act(async () => { sync!(LOOKING); });
    await waitSeconds(1);
    expect(screenText()).toMatch(/1 conductor revisando tu solicitud/);
    expect(queryAllButtons(HELP)).toHaveLength(0);

    await act(async () => { sync!([]); });
    await waitSeconds(1);
    expect(getButton(HELP)).toBeTruthy();
  }, 60_000);

  // Cross-review of #1505: with only the offer count, the app could not know when the last offer
  // ends (the stats give the earliest expiry, and a failed poll keeps its last answer). An offer
  // nobody has opened yet, or a poll that stopped answering, leaves the button in view.
  it('keeps "Pide ayuda" while an offer is pending but no driver has it open, also if the stats stop answering', async () => {
    useRideStore.setState({ activeRide: searchingRide(300) as never, flowStep: 'searching' });
    offerStats = { ...offerStats, pending_count: 2, earliest_expires_at: new Date(Date.now() + 40_000).toISOString() };
    await renderScreen(HomeScreen);
    await waitSeconds(3);
    expect(screenText()).toMatch(/2 conductores evaluando/);
    expect(getButton(HELP)).toBeTruthy();

    backend.onPath('/rest/v1/rpc/get_ride_offer_stats', () => json({ message: 'unavailable' }, { status: 503 }));
    await waitSeconds(10);
    expect(getButton(HELP)).toBeTruthy();
  }, 60_000);

  it('labels the trip duration as a duration and names the vehicle asked for', async () => {
    await renderScreen(HomeScreen);
    await waitSeconds(1);
    const text = screenText();
    expect(text).toContain('Duración del viaje');
    expect(text).not.toContain('Tiempo estimado');
    expect(text).toContain('Vehículo: Moto');
  }, 30_000);

  it('reassures through the long tail without pushing the rider to cancel', async () => {
    await renderScreen(HomeScreen);
    await waitSeconds(60);
    expect(screenText()).toContain('Seguimos buscando. Te avisamos en cuanto un conductor acepte.');
    expect(screenText()).not.toMatch(/puedes cancelar si lo necesitas/i);
  }, 60_000);
});

describe('TG-65 returned search', () => {
  let stop: (() => void) | undefined;
  afterEach(() => { stop?.(); stop = undefined; });
  it('the real watcher returns an assigned ride to search with its price and notice', async () => {
    const oldAt = '2026-12-12T18:00:00.000Z'; const newAt = '2026-12-12T18:01:00.000Z';
    let row: Record<string, unknown> = { ...RIDE, status: 'accepted', driver_id: 'driver-a',
      estimated_fare_cup: 1500, estimated_fare_trc: 1500, updated_at: oldAt };
    backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [row]));
    useRideStore.setState({ activeRide: row as never, flowStep: 'active' });
    stop = startRideWatcher(RIDER.id);
    await renderScreen(HomeScreen);
    row = { ...row, status: 'searching', driver_id: null, driver_redispatch_at: newAt, updated_at: newAt };
    await advance(3100);
    expect(useRideStore.getState()).toMatchObject({ flowStep: 'searching', rideWithDriver: null });
    expect(screenText()).toContain('El conductor canceló. Buscamos otro.');
    expect(screenText()).toContain('1,500');
    expect(getButton('Cancelar viaje')).toBeTruthy();
    expect(screenText()).not.toContain('Viaje cancelado');
    expect(backend.requests.filter(r => r.path.includes('/rpc/create_ride'))).toHaveLength(0);
  });
  it('recovers the notice after reopening but an ordinary search has none', async () => {
    useRideStore.setState({ activeRide: { ...RIDE, driver_redispatch_at: '2026-12-12T18:01:00Z' } as never });
    await renderScreen(HomeScreen);
    expect(screenText()).toContain('El conductor canceló. Buscamos otro.');
    await act(async () => { useRideStore.setState({ activeRide: { ...RIDE } as never }); });
    expect(screenText()).not.toContain('El conductor canceló. Buscamos otro.');
  });
});


describe('TG-65 frozen search confirmations', () => {
  // TG-114 asks with its own sheet. It keeps the search it was opened on (TG-65): the server refuses a
  // confirmation for an older search, and the sheet closes when the search changes, so the rider taps again.
  it('refuses a confirmation the server no longer matches, closes the sheet and needs a new tap', async () => {
    const oldAt = '2026-12-12T18:00:00Z'; const newAt = '2026-12-12T18:01:00Z';
    let row = { ...RIDE, updated_at: oldAt, driver_redispatch_at: null as string | null };
    backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [row]));
    backend.onPath('/rest/v1/rpc/cancel_ride', req => {
      if ((req.body as { p_expected_driver_redispatch_at?: string }).p_expected_driver_redispatch_at !== row.driver_redispatch_at) {
        return json({ error: 'ride_cancel_version_changed', status: 'searching', driver_id: null, driver_redispatch_at: newAt });
      }
      return json({ success: true, rating_penalized: false });
    });
    useRideStore.setState({ activeRide: row as never, flowStep: 'searching' });
    await renderScreen(HomeScreen); await press(getButton('Cancelar viaje'));
    // The server already moved to a new search; this phone has not heard yet.
    row = { ...row, updated_at: newAt, driver_redispatch_at: newAt };
    await press(getButton('Cancelar búsqueda')); await flush();
    let calls = backend.requests.filter(r => r.path.endsWith('/rpc/cancel_ride'));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({ p_expected_status: 'searching', p_expected_driver_id: null, p_expected_driver_redispatch_at: null });
    expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);
    expect(screenText()).toContain('El conductor canceló. Buscamos otro.');
    // The sheet is closing (react-native-web keeps it while it slides out): a second tap on it sends nothing.
    await press(getButton('Cancelar búsqueda')); await flush();
    expect(backend.requests.filter(r => r.path.endsWith('/rpc/cancel_ride'))).toHaveLength(1);
    await press(getButton('Cancelar viaje'));
    await press(getButton('Cancelar búsqueda')); await flush();
    calls = backend.requests.filter(r => r.path.endsWith('/rpc/cancel_ride'));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toMatchObject({ p_expected_driver_redispatch_at: newAt });
    expect(useRideStore.getState().activeRide).toBeNull();
  });
  it('closes the open sheet without cancelling when a new search arrives, and a new tap cancels it', async () => {
    const oldAt = '2026-12-12T18:00:00Z'; const newAt = '2026-12-12T18:01:00Z';
    let row = { ...RIDE, updated_at: oldAt, driver_redispatch_at: null as string | null };
    backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [row]));
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true, rating_penalized: false }));
    useRideStore.setState({ activeRide: row as never, flowStep: 'searching' });
    await renderScreen(HomeScreen); await press(getButton('Cancelar viaje'));
    expect(queryAllButtons('Cancelar búsqueda')).toHaveLength(1);
    row = { ...row, updated_at: newAt, driver_redispatch_at: newAt };
    await act(async () => { useRideStore.getState().updateRideFromRealtime(row as never); }); await flush();
    expect(screenText()).toContain('El conductor canceló. Buscamos otro.');
    // The sheet is closing (react-native-web keeps it while it slides out): a tap on it sends nothing.
    await press(getButton('Cancelar búsqueda')); await flush();
    expect(backend.requests.filter(r => r.path.endsWith('/rpc/cancel_ride'))).toHaveLength(0);
    await press(getButton('Cancelar viaje'));
    await press(getButton('Cancelar búsqueda')); await flush();
    const calls = backend.requests.filter(r => r.path.endsWith('/rpc/cancel_ride'));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({ p_expected_driver_redispatch_at: newAt });
    expect(useRideStore.getState().activeRide).toBeNull();
  });
  it('changes the position polling driver when the same accepted ride gets a replacement', async () => {
    let row = { ...RIDE, status: 'accepted', driver_id: 'driver-a', updated_at: '2026-12-12T18:00:00Z' };
    backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [row]));
    backend.onPath('/rest/v1/rpc/get_driver_position', () => json([{ latitude: 23.13, longitude: -82.36 }]));
    backend.onPath('/rest/v1/rpc/get_driver_position_v2', () => json([{ latitude: 23.13, longitude: -82.36, age_s: 0 }]));
    useRideStore.setState({ activeRide: row as never, flowStep: 'active' });
    await renderScreen(HomeScreen); await advance(1100);
    row = { ...row, driver_id: 'driver-b', updated_at: '2026-12-12T18:01:00Z' };
    await act(async () => { useRideStore.getState().updateRideFromRealtime(row as never); });
    await advance(2100);
    const positions = backend.requests.filter(r => /\/rpc\/get_driver_position(_v2)?$/.test(r.path));
    expect(positions.at(-1)?.body).toMatchObject({ p_driver_id: 'driver-b' });
  });
});


it('TG-65 an open search sheet cannot cancel another ride that takes the screen', async () => {
  await renderScreen(HomeScreen); await press(getButton('Cancelar viaje'));
  backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true }));
  expect(queryAllButtons('Cancelar búsqueda')).toHaveLength(1);
  const replacement = { ...RIDE, id: '44444444-4444-4444-8444-444444444444' };
  await act(async () => { useRideStore.setState({ activeRide: replacement as never }); }); await flush();
  // The sheet is closing (react-native-web keeps it while it slides out): a tap on it sends nothing.
  await press(getButton('Cancelar búsqueda')); await flush();
  expect(backend.requests.filter(r => r.path.endsWith('/rpc/cancel_ride'))).toHaveLength(0);
  expect(useRideStore.getState().activeRide?.id).toBe(replacement.id);
});

it('TG-65 a late successful cancel does not clear a different active ride', async () => {
  let give!: (response: Response) => void;
  backend.onPath('/rest/v1/rpc/cancel_ride', () => new Promise<Response>(resolve => { give = resolve; }));
  await renderScreen(HomeScreen); await press(getButton('Cancelar viaje'));
  await press(getButton('Cancelar búsqueda')); await flush();
  expect(backend.requests.filter(r => r.path.endsWith('/rpc/cancel_ride'))).toHaveLength(1);
  const replacement = { ...RIDE, id: '44444444-4444-4444-8444-444444444444' };
  await act(async () => { useRideStore.setState({ activeRide: replacement as never }); });
  await act(async () => { give(json({ success: true })); }); await flush();
  expect(useRideStore.getState().activeRide?.id).toBe(replacement.id);
});
