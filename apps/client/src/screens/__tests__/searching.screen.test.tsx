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

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Dimensions, Platform } from 'react-native';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { startRideWatcher } from '@/hooks/rideWatcher';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { advance, flush, getButton, getByText, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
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

type Observed = (entries: { target: Element }[]) => void;
/** react-native-web makes one observer for every onLayout of the file. It says nothing by itself: a test does. */
const observers: Observed[] = [];
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: Observed) { observers.push(callback); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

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


// Both HomeScreen render paths must show the server quote before a driver accepts it.
describe.each(['android', 'web'] as const)('scheduled price in the %s search (TG-90)', (os) => {
  const originalOS = Platform.OS;
  const originalTheme = themeStore.getState().mode;
  let sized: { mockRestore: () => void } | undefined;
  beforeEach(() => {
    (Platform as { OS: string }).OS = os;
    // Expo web's search reads the selected ride, independently of a booking form.
    useRideStore.setState({ guestRidesEnabled: true });
  });
  afterEach(() => {
    (Platform as { OS: string }).OS = originalOS;
    setThemeMode(originalTheme);
    sized?.mockRestore(); // only this one: the cases below keep the mocks of the file
    useRideStore.setState({ guestRidesEnabled: false, activeRide: null });
  });

  it.each([
    [3400, 'El precio subió. Puedes cancelar gratis hasta que empiece el viaje.'],
    // Support can lower it after a rise: its server-stamped free cancellation remains.
    [1500, 'Puedes cancelar gratis hasta que empiece el viaje.'],
  ] as const)('shows the updated payable fare %s and the right to cancel', async (fare, notice) => {
    useRideStore.setState({ activeRide: { ...searchingRide(), is_scheduled: true,
      scheduled_at: new Date(Date.now() + 20 * 60_000).toISOString(), scheduled_notified: true,
      estimated_fare_cup: fare + 200, discount_amount_cup: 200,
      scheduled_quoted_fare_cup: 2000, scheduled_repriced_fare_cup: 3400, scheduled_price_rose: true,
    } as never });
    await renderScreen(HomeScreen);
    expect(screenText().match(/Precio actualizado:/g)).toHaveLength(1);
    const message = getByText('Precio actualizado: ' + (fare === 3400 ? '3,400' : '1,500') + ' CUP (antes 2,000 CUP)');
    expect(screenText()).toContain(notice);
    expect(screenText().includes('El precio subió')).toBe(fare > 2000);
    expect(scrollingAncestor(message)).not.toBeNull();
    expect(scrollingAncestor(getButton(os === 'web' ? 'Cancelar búsqueda' : 'Cancelar viaje'))).toBeNull();
  }, 30000);

  it.each([true, false])('adds no notice without a reprice (scheduled: %s)', async (scheduled) => {
    useRideStore.setState({ activeRide: { ...searchingRide(), is_scheduled: scheduled,
      scheduled_at: scheduled ? new Date(Date.now() + 20 * 60_000).toISOString() : null,
      scheduled_notified: scheduled, scheduled_quoted_fare_cup: scheduled ? 2000 : null,
      scheduled_repriced_fare_cup: null, scheduled_price_rose: false,
    } as never });
    await renderScreen(HomeScreen);
    expect(screenText()).not.toMatch(/Precio actualizado:|Precio estimado:|Puedes cancelar gratis hasta/);
    expect(getButton(os === 'web' ? 'Cancelar búsqueda' : 'Cancelar viaje')).toBeTruthy();
  }, 30000);

  it.each(['light', 'dark'] as const)('keeps the quote scrollable and Cancel fixed at 320 with 200% text in %s', async (theme) => {
    sized = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
    setThemeMode(theme);
    useRideStore.setState({ activeRide: { ...searchingRide(), is_scheduled: true, scheduled_notified: true,
      estimated_fare_cup: 3400, scheduled_quoted_fare_cup: 2000,
      scheduled_repriced_fare_cup: 3400, scheduled_price_rose: true,
    } as never });
    const { container } = await renderScreen(HomeScreen);
    container.style.width = '320px';
    container.style.fontSize = '200%';
    const quote = getByText('Precio actualizado: 3,400 CUP (antes 2,000 CUP)');
    const freeCancel = getByText('El precio subió. Puedes cancelar gratis hasta que empiece el viaje.');
    expect(quote.parentElement).toBe(freeCancel.parentElement);
    expect(getComputedStyle(quote.parentElement!).width).toBe('100%');
    for (const line of [quote, freeCancel]) {
      const style = getComputedStyle(line);
      expect(style.textOverflow).not.toBe('ellipsis');
      expect(style.whiteSpace).not.toBe('nowrap');
      expect(style.maxHeight).not.toMatch(/^\d/);
    }
    expect(scrollingAncestor(quote)).not.toBeNull();
    expect(scrollingAncestor(getButton(os === 'web' ? 'Cancelar búsqueda' : 'Cancelar viaje'))).toBeNull();
    // jsdom checks the wrapping/scroll contract. Android must still measure the real font at 200%.
  }, 30000);
});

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
    // How it is paid (TG-109): what leaves the balance is said in TriciCoin, also on a split ride.
    const paymentLine = document.querySelector('[data-testid="ride-payment-line"]')?.textContent ?? '';
    expect(paymentLine).toContain(pays.payment_method === 'cash' ? 'Pago en efectivo: ~4,268 CUP' : 'Pago con tu saldo: ~4,268 TriciCoin');
    expect(screenText().replace(paymentLine, '')).not.toMatch(new RegExp(`\\d ${other}`));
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

// Seen on an iPhone 17 on 2026-12-24: at 45 s "Sube tu oferta" came in under the end of the list, behind
// "Pide ayuda" and "Cancelar viaje", and the rider had to scroll to find it. The vehicle change that
// support proposes arrives in the same place.
//
// jsdom has no layout: the test says where each view is. The fixed buttons are under the list, so a
// taller button area is a list that ends higher.
describe('a card that arrives while the rider waits comes into view', { timeout: 60_000 }, () => {
  const LIST_TOP = 110;
  /** Where the list ends with "Cancelar viaje" alone, and with "Pide ayuda" over it. */
  const LIST_BOTTOM = { cancelOnly: 720, withHelp: 632 };
  const ROOM_BELOW = 12;
  const text = (key: string) => tr(key, { ns: 'rider' });
  const RAISE = text('home.fare_raise_title');
  const PROPOSAL = text('home.support_proposal_title');

  interface Box { top: number; height: number }

  /** Where each card is with the list not scrolled. */
  let raiseCard: Box;
  let proposalCard: Box;
  /** How far the list is scrolled. */
  let scrolled: number;
  /** What the screen still lacks of its safe margins, over and under the list. */
  let missing: { top: number; bottom: number };
  let scrollTo: ReturnType<typeof vi.fn>;
  let ride: Record<string, unknown>;
  /** What get_my_ride_service_proposal answers. */
  let proposal: Record<string, unknown> | null;

  function searchList(): HTMLElement {
    const list = Array.from(document.querySelectorAll<HTMLElement>('*'))
      .find((el) => 'getScrollResponder' in el && el.textContent?.includes('Buscando hace'));
    if (!list) throw new Error('The searching view has no list');
    return list;
  }

  const listBottom = () => (queryAllButtons(HELP).length > 0 ? LIST_BOTTOM.withHelp : LIST_BOTTOM.cancelOnly);

  /** Only the list, its content and the two cards have a place, and a card only as a child of the content. */
  function boxOf(el: HTMLElement): Box {
    if (!screenText().includes('Buscando hace')) return { top: 0, height: 0 };
    const list = searchList();
    const content = list.firstElementChild;
    if (el === list) return { top: LIST_TOP - missing.top, height: listBottom() + missing.bottom - (LIST_TOP - missing.top) };
    const up = scrolled + missing.top;
    if (el === content) return { top: LIST_TOP - up, height: 1100 };
    if (el.parentElement !== content) return { top: 0, height: 0 };
    // The place of the raise is there before its card, with no height.
    if (holdsRaise(el)) return { top: raiseCard.top - up, height: el.textContent?.includes(RAISE) ? raiseCard.height : 0 };
    return el.textContent?.includes(PROPOSAL) ? { top: proposalCard.top - up, height: proposalCard.height } : { top: 0, height: 0 };
  }

  const asksItsPlace = (el: Element) => typeof (el as Element & { __reactLayoutHandler?: unknown }).__reactLayoutHandler === 'function';

  /** The place of the raise, the one child of the list that asks where it is. */
  const holdsRaise = (el: Element) => el.parentElement === searchList().firstElementChild
    && (el.textContent?.includes(RAISE) || asksItsPlace(el));

  /** What the phone does when that place is another, as when a card comes or goes over it. */
  const laidOut = () => tellPlace(Array.from(searchList().firstElementChild!.children).filter(asksItsPlace));
  /** The same for the list, as when the screen gets its safe margins. */
  const listLaidOut = () => tellPlace([searchList()].filter(asksItsPlace));

  async function tellPlace(targets: Element[]) {
    await act(async () => { for (const target of targets) for (const observed of observers) observed([{ target }]); });
    // react-native-web answers each measure in a timer.
    await advance(5);
  }

  /** The scroll that leaves the whole card, and the room under it, over the end of the list. */
  const scrollThatShows = (card: Box, bottom: number) => card.top + card.height + ROOM_BELOW - bottom;

  async function openSearch(fareRaise = true) {
    if (fareRaise) {
      backend.onPath('/rest/v1/platform_config', () => json([
        { key: 'fare_raise_enabled', value: true },
        { key: 'fare_raise_steps_pct', value: [10, 20, 30] },
      ]));
    }
    backend.onPath('/rest/v1/rpc/get_my_ride_service_proposal', () => json(proposal && {
      ...proposal,
      expires_in_s: Math.max(0, Math.floor((Date.parse(String(proposal.expires_at)) - Date.now()) / 1000)),
    }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
    useRideStore.setState({ activeRide: ride as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitSeconds(1);
    (searchList() as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
  }

  const supportProposal = (id: string, seconds = 180) => ({
    id,
    ride_id: RIDE.id,
    from_service_type: 'moto_standard',
    to_service_type: 'triciclo_basico',
    from_fare_cup: 1766,
    to_fare_cup: 2400,
    expires_at: new Date(Date.now() + seconds * 1000).toISOString(),
  });

  beforeEach(() => {
    raiseCard = { top: 610, height: 270 };
    proposalCard = { top: 610, height: 230 };
    scrolled = 0;
    missing = { top: 0, bottom: 0 };
    scrollTo = vi.fn((to: { y: number }) => { scrolled = to.y; });
    ride = searchingRide();
    proposal = null;
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).top; });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).height; });
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('"Sube tu oferta" is brought over the buttons once, and nothing after that moves the list', async () => {
    backend.onPath('/rest/v1/rpc/raise_ride_fare', () => {
      ride = { ...ride, estimated_fare_cup: 1943, estimated_fare_trc: 1943, fare_raise_pct: 10, fare_raise_cup: 177, fare_raised_at: new Date().toISOString() };
      return json({ fare_cup: 1943, raise_pct: 10, raise_cup: 177, offers_notified: 1 });
    });
    await openSearch();
    await waitSeconds(43);
    expect(screenText()).not.toContain(RAISE);
    expect(scrollTo).not.toHaveBeenCalled();

    await waitSeconds(3);
    expect(screenText()).toContain(RAISE);
    expect(getButton(HELP)).toBeTruthy();
    expect(scrollTo.mock.calls).toEqual([[{ y: scrollThatShows(raiseCard, LIST_BOTTOM.withHelp), animated: true }]]);

    // The rider goes back up to read the trip: the clock, a raised price, the wait between two raises
    // and the options that come back do not take the list away.
    scrolled = 0;
    await waitSeconds(5);
    await press(getButton(/^\+10 %/));
    await waitSeconds(3);
    expect(screenText()).toMatch(/Subiste tu oferta a/);
    expect(queryAllButtons(/^\+20 %/)).toHaveLength(0);
    await waitSeconds(35);
    expect(getButton(/^\+20 %/)).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  // The card and "Pide ayuda" are both due at 45 s and each has its own one-second clock. With the
  // card's a moment ahead, the button came in after the list had moved and covered the card again.
  it('counts "Pide ayuda" even when the card\'s clock ticks before the button\'s', async () => {
    await openSearch();
    await advance(400);
    // The same start, written another way: the counter of the search begins its second here.
    await act(async () => { useRideStore.setState({ activeRide: { ...ride, search_started_at: ride.created_at } as never }); });
    await waitSeconds(43);
    expect(screenText()).not.toContain(RAISE);
    // In steps short enough for each clock to tick, and the screen to draw, on its own.
    for (let step = 0; step < 20; step++) await advance(100);
    expect(screenText()).toContain(RAISE);
    expect(getButton(HELP)).toBeTruthy();
    expect(scrollTo.mock.calls).toEqual([[{ y: scrollThatShows(raiseCard, LIST_BOTTOM.withHelp), animated: true }]]);
  });

  // With both cards up, the last option of the raise came to rest where "Aceptar" had been, and raising
  // the offer asks for no confirmation.
  it('"Sube tu oferta" does not take the list from a proposal of support that is waiting for an answer', async () => {
    backend.onPath('/rest/v1/rpc/respond_ride_service_proposal', () => json({ status: 'rejected' }));
    raiseCard = { top: 856, height: 270 };
    await openSearch();
    proposal = supportProposal('p1');
    await waitSeconds(6);
    const shown = [[{ y: scrollThatShows(proposalCard, LIST_BOTTOM.cancelOnly), animated: true }]];
    expect(scrollTo.mock.calls).toEqual(shown);

    await waitSeconds(42);
    expect(screenText()).toContain(PROPOSAL);
    expect(screenText()).toContain(RAISE);
    expect(scrollTo.mock.calls).toEqual(shown);

    // Nor when the proposal is answered: the raise arrived a while ago.
    proposal = null;
    await press(getButton(text('home.support_proposal_reject')));
    await waitSeconds(6);
    expect(screenText()).not.toContain(PROPOSAL);
    expect(screenText()).toContain(RAISE);
    expect(scrollTo.mock.calls).toEqual(shown);
  });

  // What the app takes as the server's clock can jump with a late answer, and the card goes and comes back.
  it('a card that goes and comes back in the same search does not move the list again', async () => {
    await openSearch();
    await waitSeconds(48);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    scrolled = 0;
    try {
      noteServerDate(new Date(Date.now() - 60_000).toUTCString(), Date.now());
      await waitSeconds(2);
      expect(screenText()).not.toContain(RAISE);
      resetServerClock();
      await waitSeconds(2);
      expect(screenText()).toContain(RAISE);
      expect(scrollTo).toHaveBeenCalledTimes(1);
    } finally {
      resetServerClock();
    }
  });

  // Seen on an iPhone 17, 5 of 5: the app is on the home and finds a search that has been running for a
  // while. The searching view is drawn first without its safe margins (62 points over and 34 under), so
  // the list was measured 96 points taller than it was going to be, and the card stayed 96 points short.
  describe('also when the screen gets its safe margins after the card', () => {
    const SAFE = { top: 62, bottom: 34 };
    const drag = () => act(async () => {
      (searchList() as unknown as { getScrollResponder: () => { scrollResponderHandleScrollBeginDrag: (e: unknown) => void } })
        .getScrollResponder().scrollResponderHandleScrollBeginDrag({});
    });
    /** The card arrives with the list measured too tall. */
    async function arrive(card: 'the raise' | 'the proposal') {
      ride = searchingRide(120);
      missing = SAFE;
      // The view is on the screen before the card: the server answers once the test watches the list.
      let answer!: () => void;
      const asked = new Promise<void>((resolve) => { answer = resolve; });
      if (card === 'the raise') {
        backend.onPath('/rest/v1/platform_config', async () => {
          await asked;
          return json([{ key: 'fare_raise_enabled', value: true }, { key: 'fare_raise_steps_pct', value: [10, 20, 30] }]);
        });
      }
      await openSearch(false);
      if (card === 'the raise') await act(async () => { answer(); });
      else proposal = supportProposal('p1');
      const title = card === 'the raise' ? RAISE : PROPOSAL;
      for (let ms = 0; ms < 6000 && !screenText().includes(title); ms += 50) await advance(50);
      await advance(5);
      expect(screenText()).toContain(title);
      const short = scrollThatShows(card === 'the raise' ? raiseCard : proposalCard, LIST_BOTTOM.withHelp) - SAFE.top - SAFE.bottom;
      expect(scrollTo.mock.calls).toEqual([[{ y: short, animated: true }]]);
      return { short, whole: short + SAFE.top + SAFE.bottom };
    }
    async function getMargins() {
      missing = { top: 0, bottom: 0 };
      await listLaidOut();
    }

    it.each(['the raise', 'the proposal'] as const)('%s is brought up again, whole', async (card) => {
      const { short, whole } = await arrive(card);
      await advance(50);
      await getMargins();
      expect(scrollTo.mock.calls).toEqual([[{ y: short, animated: true }], [{ y: whole, animated: true }]]);

      // The same place told again, and a list that gets shorter much later, move nothing.
      await listLaidOut();
      await advance(10_500);
      missing = { top: 0, bottom: -40 };
      await listLaidOut();
      expect(scrollTo).toHaveBeenCalledTimes(2);
    });

    // Measured on an iPhone 17: the final height came between 0.7 and 2.6 s after the card, later with the
    // Mac busy, and after 2 s it did not count: the raise stayed covered 5 times out of 9.
    it.each(['the raise', 'the proposal'] as const)('%s too when the margins take 3 s', async (card) => {
      const { short, whole } = await arrive(card);
      await advance(3000);
      await getMargins();
      expect(scrollTo.mock.calls).toEqual([[{ y: short, animated: true }], [{ y: whole, animated: true }]]);
    });

    it.each([
      ['gets taller, as when a notice goes', -60],
      ['gets shorter and the card still shows whole', 40],
    ])('a list that %s leaves a card in view where it is', async (_what, shorter) => {
      await arrive('the raise');
      await getMargins();
      expect(scrollTo).toHaveBeenCalledTimes(2);
      // The card has 60 points free under it.
      scrolled += 60;
      await advance(3000);
      missing = { top: 0, bottom: -shorter };
      await listLaidOut();
      expect(scrollTo).toHaveBeenCalledTimes(2);
    });

    // That second move takes the buttons from under a finger on its way, like a card that comes over another.
    it.each([
      { card: 'the raise', button: /^\+10 %/, rpc: 'raise_ride_fare' },
      { card: 'the proposal', button: text('home.support_proposal_accept'), rpc: 'respond_ride_service_proposal' },
    ] as const)('and $card lets a tap on its way go by, counted from then', async ({ card, button, rpc }) => {
      backend.onPath('/rest/v1/rpc/raise_ride_fare', () => json({ fare_cup: 1943, raise_pct: 10, raise_cup: 177, offers_notified: 1 }));
      backend.onPath('/rest/v1/rpc/respond_ride_service_proposal', () => json({ status: 'accepted' }));
      const asked = () => backend.requests.filter((req) => req.path.startsWith(`/rest/v1/rpc/${rpc}`)).length;
      await arrive(card);
      await advance(900);
      await getMargins();
      await advance(500);
      await press(getButton(button));
      expect(asked()).toBe(0);
      await advance(200);
      await press(getButton(button));
      expect(asked()).toBe(1);
    });

    // At 45 s "Pide ayuda" comes with the raise: the list tells its new height while it is still on its way.
    it('a list that tells the height the card was measured with is left alone, and the card answers', async () => {
      backend.onPath('/rest/v1/rpc/raise_ride_fare', () => json({ fare_cup: 1943, raise_pct: 10, raise_cup: 177, offers_notified: 1 }));
      await openSearch();
      for (let s = 0; s < 50 && !screenText().includes(RAISE); s++) await advance(1000);
      await advance(5);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      scrolled /= 2;
      await listLaidOut();
      expect(scrollTo).toHaveBeenCalledTimes(1);
      await press(getButton(/^\+10 %/));
      expect(backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/raise_ride_fare'))).toHaveLength(1);
    });

    it('a list that changes without moving the card does not hold a tap', async () => {
      backend.onPath('/rest/v1/rpc/respond_ride_service_proposal', () => json({ status: 'accepted' }));
      await arrive('the proposal');
      await getMargins();
      await advance(700);
      await listLaidOut();
      expect(scrollTo).toHaveBeenCalledTimes(2);
      await press(getButton(text('home.support_proposal_accept')));
      expect(backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/respond_ride_service_proposal'))).toHaveLength(1);
    });

    it('but not from under the finger of a rider who has moved the list', async () => {
      await arrive('the raise');
      await drag();
      scrolled = 0;
      await getMargins();
      expect(scrollTo).toHaveBeenCalledTimes(1);
    });
  });

  // Seen in the review of #2103. The two cards share a place, neither asks for a confirmation, and a
  // finger on its way does not stop: "+10 %" came to rest where "Rechazar" and "Aceptar" had been.
  describe('and a tap on its way when the cards change places does nothing', () => {
    const PLACE = 610;
    const PROPOSAL_SPACE = 246;
    const OPTION = /^\+10 %/;
    const accept = () => getButton(text('home.support_proposal_accept'));
    const asked = (name: string) => backend.requests.filter((req) => req.path.startsWith(`/rest/v1/rpc/${name}`)).length;

    beforeEach(() => {
      backend.onPath('/rest/v1/rpc/raise_ride_fare', () => json({ fare_cup: 1943, raise_pct: 10, raise_cup: 177, offers_notified: 1 }));
      backend.onPath('/rest/v1/rpc/respond_ride_service_proposal', () => json({ status: 'accepted' }));
      raiseCard = { top: PLACE, height: 270 };
    });

    it('when the proposal of support expires and the raise takes its place', async () => {
      await openSearch();
      await laidOut();
      proposal = supportProposal('p1', 55);
      raiseCard = { top: PLACE + PROPOSAL_SPACE, height: 270 };
      await waitSeconds(6);
      await laidOut();
      await waitSeconds(43);
      await laidOut();
      expect(screenText()).toContain(RAISE);
      expect(screenText()).toContain(PROPOSAL);

      for (let s = 0; s < 12 && screenText().includes(PROPOSAL); s++) await advance(1000);
      expect(screenText()).not.toContain(PROPOSAL);
      raiseCard = { top: PLACE, height: 270 };
      await laidOut();
      await press(getButton(OPTION));
      expect(asked('raise_ride_fare')).toBe(0);
      // And it does not look off.
      expect(getButton(OPTION).getAttribute('aria-disabled')).not.toBe('true');

      await advance(700);
      await press(getButton(OPTION));
      expect(asked('raise_ride_fare')).toBe(1);
    });

    it('when a proposal arrives and "Aceptar" takes the place of the raise', async () => {
      await openSearch();
      await laidOut();
      await waitSeconds(46);
      await laidOut();
      expect(screenText()).toContain(RAISE);

      proposal = supportProposal('p1');
      for (let s = 0; s < 6 && !screenText().includes(PROPOSAL); s++) await advance(1000);
      raiseCard = { top: PLACE + PROPOSAL_SPACE, height: 270 };
      await laidOut();
      await press(accept());
      expect(asked('respond_ride_service_proposal')).toBe(0);

      await advance(700);
      await press(accept());
      expect(asked('respond_ride_service_proposal')).toBe(1);
    });

    it('when support proposes again and the second proposal takes the place of the first', async () => {
      await openSearch(false);
      await laidOut();
      proposal = supportProposal('p1');
      for (let s = 0; s < 6 && !screenText().includes(PROPOSAL); s++) await advance(1000);
      await advance(1000);
      proposal = { ...supportProposal('p2'), to_service_type: 'auto_standard', to_fare_cup: 6400 };
      for (let ms = 0; ms < 6000 && !screenText().includes('6,400'); ms += 100) await advance(100);
      expect(screenText()).toContain('6,400');
      await press(accept());
      expect(asked('respond_ride_service_proposal')).toBe(0);

      await advance(700);
      await press(accept());
      expect(backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/respond_ride_service_proposal')).map((req) => req.body))
        .toEqual([{ p_proposal_id: 'p2', p_accept: true }]);
    });

    it('when the raise comes up where a proposal was a moment before', async () => {
      raiseCard = { top: PLACE + PROPOSAL_SPACE, height: 270 };
      await openSearch();
      proposal = supportProposal('p1');
      await waitSeconds(40);
      await laidOut();
      expect(screenText()).toContain(PROPOSAL);
      expect(screenText()).not.toContain(RAISE);

      await advance(3600);
      await press(accept());
      proposal = null;
      raiseCard = { top: PLACE, height: 270 };
      await laidOut();
      expect(screenText()).not.toContain(PROPOSAL);
      for (let ms = 0; ms < 550 && !screenText().includes(RAISE); ms += 10) await advance(10);
      expect(screenText()).toContain(RAISE);
      await press(getButton(OPTION));
      expect(asked('raise_ride_fare')).toBe(0);
      await advance(700);
      await press(getButton(OPTION));
      expect(asked('raise_ride_fare')).toBe(1);
    });

    // An expired proposal leaves its margin until the next poll, up to 5 s later: 14 points that take
    // no button from under the finger.
    it('but not when the raise moves less than a button', async () => {
      await openSearch();
      await laidOut();
      await waitSeconds(46);
      await laidOut();
      raiseCard = { top: PLACE - 14, height: 270 };
      await laidOut();
      await press(getButton(OPTION));
      expect(asked('raise_ride_fare')).toBe(1);
    });

    it('and two small moves count as the one they add up to', async () => {
      await openSearch();
      await laidOut();
      await waitSeconds(46);
      await laidOut();
      for (const top of [PLACE - 14, PLACE - 28]) {
        raiseCard = { top, height: 270 };
        await laidOut();
      }
      await press(getButton(OPTION));
      expect(asked('raise_ride_fare')).toBe(0);
    });

    it('but a card that comes up alone answers the first tap', async () => {
      await openSearch();
      await laidOut();
      for (let s = 0; s < 50 && !screenText().includes(RAISE); s++) await advance(1000);
      await laidOut();
      await press(getButton(OPTION));
      expect(asked('raise_ride_fare')).toBe(1);
    });

    it('and so does a proposal that comes up alone', async () => {
      await openSearch(false);
      await laidOut();
      proposal = supportProposal('p1');
      for (let s = 0; s < 6 && !screenText().includes(PROPOSAL); s++) await advance(1000);
      raiseCard = { top: PLACE + PROPOSAL_SPACE, height: 270 };
      await laidOut();
      await press(accept());
      expect(asked('respond_ride_service_proposal')).toBe(1);
    });
  });

  it('a card that is already in view does not move the list', async () => {
    raiseCard = { top: 300, height: 270 };
    await openSearch();
    await waitSeconds(50);
    expect(screenText()).toContain(RAISE);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('with large text, a card taller than the list keeps its start in view', async () => {
    raiseCard = { top: 610, height: 640 };
    await openSearch();
    await waitSeconds(46);
    expect(scrollTo.mock.calls).toEqual([[{ y: raiseCard.top - LIST_TOP, animated: true }]]);
  });

  it('the vehicle change support proposes is brought into view once, and so is the next one', async () => {
    await openSearch(false);
    await waitSeconds(60);
    expect(scrollTo).not.toHaveBeenCalled();

    proposal = supportProposal('p1');
    await waitSeconds(6);
    expect(screenText()).toContain(PROPOSAL);
    const y = scrollThatShows(proposalCard, LIST_BOTTOM.withHelp);
    expect(scrollTo.mock.calls).toEqual([[{ y, animated: true }]]);

    // Its countdown and the poll that brings the same proposal every 5 s leave the list alone.
    scrolled = 0;
    await waitSeconds(20);
    expect(scrollTo).toHaveBeenCalledTimes(1);

    proposal = supportProposal('p2');
    await waitSeconds(6);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ y, animated: true });
  });
});
