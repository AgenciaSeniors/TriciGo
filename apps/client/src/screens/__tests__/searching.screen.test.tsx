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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { advance, getButton, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { noteServerDate, resetServerClock, serverNowMs } from '@tricigo/api/serverClock';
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
  it('hides "Pide ayuda" while a driver holds a live offer, and brings it back when the offer ends', async () => {
    useRideStore.setState({ activeRide: searchingRide(300) as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitSeconds(3);
    expect(getButton(HELP)).toBeTruthy();

    offerStats = { ...offerStats, pending_count: 1, earliest_expires_at: new Date(Date.now() + 52_000).toISOString() };
    await waitSeconds(3);
    expect(screenText()).toMatch(/1 conductor revisando tu solicitud/);
    expect(queryAllButtons(HELP)).toHaveLength(0);

    offerStats = { ...offerStats, pending_count: 0, earliest_expires_at: null };
    await waitSeconds(4);
    expect(getButton(HELP)).toBeTruthy();
  }, 60_000);

  // Cross-review of #1505 (R1): get_ride_offer_stats gives only the earliest expiry of the live
  // offers. With two, the end of the first must not bring the button back while the second is live.
  it('keeps "Pide ayuda" hidden when the first of two offers ends and the second is still live', async () => {
    useRideStore.setState({ activeRide: searchingRide(300) as never, flowStep: 'searching' });
    offerStats = { ...offerStats, pending_count: 2, earliest_expires_at: new Date(Date.now() + 10_000).toISOString() };
    await renderScreen(HomeScreen);
    await waitSeconds(3);
    expect(queryAllButtons(HELP)).toHaveLength(0);

    // The first offer ends: the next answers say one is left, ending later.
    await waitSeconds(8);
    offerStats = { ...offerStats, pending_count: 1, earliest_expires_at: new Date(Date.now() + 40_000).toISOString() };
    await waitSeconds(10);
    expect(queryAllButtons(HELP)).toHaveLength(0);
  }, 60_000);

  // Review of #1505 (dispatch) and cross-review (R1): when get_ride_offer_stats stops answering,
  // useRideOfferStats keeps its last answer. Its offers all end within the offer window of it
  // (offerWindowSeconds; here the settings are unread, so the longest default, 120 s): the button
  // stays hidden that long, not for the whole outage, when WhatsApp is the help that still works.
  it('brings "Pide ayuda" back once every offer of the last answer must have ended, if the stats stop answering', async () => {
    useRideStore.setState({ activeRide: searchingRide(300) as never, flowStep: 'searching' });
    offerStats = { ...offerStats, pending_count: 2, earliest_expires_at: new Date(Date.now() + 10_000).toISOString() };
    await renderScreen(HomeScreen);
    await waitSeconds(3);
    expect(queryAllButtons(HELP)).toHaveLength(0);

    backend.onPath('/rest/v1/rpc/get_ride_offer_stats', () => json({ message: 'unavailable' }, { status: 503 }));
    // Past the first offer's end, the second may still be live: hidden.
    await waitSeconds(20);
    expect(queryAllButtons(HELP)).toHaveLength(0);
    await waitSeconds(80);
    expect(queryAllButtons(HELP)).toHaveLength(0);
    // Past the offer window since the last answer: every offer in it has ended.
    await waitSeconds(25);
    expect(getButton(HELP)).toBeTruthy();
  }, 180_000);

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
