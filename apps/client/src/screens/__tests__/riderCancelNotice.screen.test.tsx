// ============================================================
// The notice after the rider cancels (TG-114).
//
// A cancel that went through took the rider back home without a word, while
// searching and with a driver on the way: `cancelRide` (useRide) speaks only
// when the rating drops or the server had already closed the ride. Now a short
// notice says the ride was canceled, or the delivery ("Envío cancelado").
//
// `cancelRide`, the stores and rideService are real, against a fake backend
// that answers `cancel_ride` over HTTP. Only the Mapbox map is left out.
// ============================================================

import { act } from 'react';
import { i18n } from '@tricigo/i18n';
import { Alert } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { advance, flush, getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useRideActions } from '@/hooks/useRide';
import { startGuestRideWatcher, startRideWatcher } from '@/hooks/rideWatcher';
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

const RIDE = {
  id: '33333333-3333-4333-8333-333333333333',
  customer_id: RIDER.id,
  driver_id: null,
  service_type: 'moto_standard',
  ride_mode: 'passenger',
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
  created_at: new Date().toISOString(),
};

const DRIVER_ON_THE_WAY = {
  ...RIDE,
  driver_id: '44444444-4444-4444-8444-444444444444',
  status: 'driver_en_route',
  accepted_at: new Date(Date.now() - 5 * 60_000).toISOString(),
};

const NO_PENALTY = { success: true, rating_penalized: false, is_grace: true, cancel_count_24h: 0, stars_before: 4.8, stars_after: 4.8 };

const RIDE_CANCELED = tr('ride.rider_canceled_title', { ns: 'rider' });
const DELIVERY_CANCELED = tr('delivery_trip.rider_canceled_title', { ns: 'rider' });

let backend: FakeSupabase;
/** What `cancel_ride` answers. */
let cancelAnswer: () => Response;

function cancelRequests() {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/cancel_ride'));
}

/** The text1 of every toast, in order. */
function toastTitles(): string[] {
  return vi.mocked(Toast.show).mock.calls.map(([params]) => (params as { text1?: string }).text1 ?? '');
}

beforeEach(async () => {
  cancelAnswer = () => json(NO_PENALTY);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/cancel_ride', () => cancelAnswer());

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** The same in-app sheet on both mobile platforms. */
async function openSearchSheet(button = tr('ride.cancel_ride', { ns: 'rider' })) {
  // A delivery says so in the header (TG-107).
  const delivery = (useRideStore.getState().activeRide as { ride_mode?: string } | null)?.ride_mode === 'cargo';
  await renderScreen(HomeScreen);
  await waitFor(() => getByText(delivery ? 'Buscando quién lleve tu paquete…' : 'Buscando conductor cercano…'));
  await press(getButton(button));
  expect(screenText()).toContain(tr('ride.cancel_search_title', { ns: 'rider' }));
  expect(screenText()).toContain(tr('ride.cancel_search_msg', { ns: 'rider' }));
  expect(Alert.alert).not.toHaveBeenCalled();
}

async function cancelTheSearch(button?: string) {
  await openSearchSheet(button);
  await press(getButton(tr('ride.cancel_search_confirm', { ns: 'rider' })));
}

describe('the rider cancels while searching', { timeout: 30_000 }, () => {
  it.each([
    ['es', 'No se pudo cancelar la búsqueda. Inténtalo de nuevo.', 'Cancelar búsqueda'],
    ['en', 'The search could not be cancelled. Try again.', 'Cancel search'],
    ['pt', 'Não foi possível cancelar a busca. Tenta novamente.', 'Cancelar busca'],
  ])('shows the cancellation error inside the sheet in %s and allows retry', async (language, message, confirm) => {
    cancelAnswer = () => json({ error: 'unknown' });
    useRideStore.setState({ activeRide: RIDE as never, flowStep: 'searching' });
    await openSearchSheet();
    await act(async () => { await i18n.changeLanguage(language); });
    await press(getButton(confirm));
    await waitFor(() => expect(useRideStore.getState().error).toContain('cancel_ride failed: unknown'));

    const sheet = document.querySelector('[aria-modal="true"]')!;
    expect(sheet.textContent).toContain(message);
    expect(sheet.textContent).not.toContain('unknown');
    expect(cancelRequests()).toHaveLength(1);
    expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);

    await press(getButton(confirm));
    await waitFor(() => expect(cancelRequests()).toHaveLength(2));
    expect(sheet.textContent).toContain(message);
  });

  it('hides an earlier store error until cancellation has been tried and failed', async () => {
    const message = 'No se pudo cancelar la búsqueda. Inténtalo de nuevo.';
    cancelAnswer = () => json({ error: 'unknown' });
    useRideStore.setState({ activeRide: RIDE as never, flowStep: 'searching', error: 'An earlier action failed' });
    await openSearchSheet();

    const sheet = document.querySelector('[aria-modal="true"]')!;
    expect(sheet.textContent).not.toContain(message);
    expect(cancelRequests()).toHaveLength(0);

    await press(getButton('Cancelar búsqueda'));
    await waitFor(() => expect(sheet.textContent).toContain(message));
    expect(cancelRequests()).toHaveLength(1);
    expect(sheet.textContent).not.toContain('unknown');
  });

  it('says cancelling and ignores repeat presses while the cancellation is pending', async () => {
    let answer!: (response: Response) => void;
    backend.onPath('/rest/v1/rpc/cancel_ride', () => new Promise<Response>((resolve) => { answer = resolve; }));
    useRideStore.setState({ activeRide: RIDE as never, flowStep: 'searching' });
    await openSearchSheet();
    await press(getButton('Cancelar búsqueda'));
    await waitFor(() => expect(cancelRequests()).toHaveLength(1));
    const pending = getButton('Cancelando…');
    expect(pending.getAttribute('aria-disabled')).toBe('true');
    expect(pending.textContent).toContain('Cancelando…');
    await press(pending);
    expect(cancelRequests()).toHaveLength(1);
    await act(async () => { answer(json({ error: 'unknown' })); });
    await waitFor(() => getButton('Cancelar búsqueda'));
  });

  it('keeps searching when the rider goes back', async () => {
    useRideStore.setState({ activeRide: RIDE as never, flowStep: 'searching' });
    await openSearchSheet();
    await press(getButton(tr('ride.keep_searching', { ns: 'rider' })));
    expect(cancelRequests()).toHaveLength(0);
    expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);
    expect(toastTitles()).not.toContain(RIDE_CANCELED);
  });

  it('does not cancel from the search confirmation after a driver accepts', async () => {
    useRideStore.setState({ activeRide: RIDE as never, flowStep: 'searching' });
    await openSearchSheet();
    const confirm = getButton(tr('ride.cancel_search_confirm', { ns: 'rider' }));
    await act(async () => {
      useRideStore.setState({ activeRide: DRIVER_ON_THE_WAY as never });
      confirm.click();
    });
    expect(cancelRequests()).toHaveLength(0);
    expect(useRideStore.getState().activeRide?.status).toBe('driver_en_route');
  });

  it('says the ride was canceled', async () => {
    useRideStore.setState({ activeRide: RIDE as never, flowStep: 'searching' });
    await cancelTheSearch();

    await waitFor(() => expect(toastTitles()).toContain(RIDE_CANCELED));
    expect(RIDE_CANCELED).toBe('Viaje cancelado');
    expect(Toast.show).toHaveBeenLastCalledWith(expect.objectContaining({
      text1: 'Viaje cancelado',
      text2: tr('ride.rider_canceled_msg', { ns: 'rider' }),
    }));
    expect(cancelRequests()).toHaveLength(1);
    expect(useRideStore.getState().activeRide).toBeNull();
  }, 30000);

  it('says "envío" for a delivery', async () => {
    useRideStore.setState({ activeRide: { ...RIDE, ride_mode: 'cargo' } as never, flowStep: 'searching' });
    // A delivery's button says "Cancelar envío" (TG-88).
    await cancelTheSearch(tr('delivery_trip.cancel', { ns: 'rider' }));

    await waitFor(() => expect(toastTitles()).toContain(DELIVERY_CANCELED));
    expect(DELIVERY_CANCELED).toBe('Envío cancelado');
    expect(toastTitles()).not.toContain(RIDE_CANCELED);
  }, 30000);
});

describe('the rider cancels with a driver on the way', () => {
  let actions: ReturnType<typeof useRideActions>;
  function RideActions() {
    actions = useRideActions();
    return null;
  }

  async function cancelFromTheSheet(reason: string) {
    await renderScreen(RideActions);
    await act(async () => {
      await actions.cancelRide(reason);
    });
  }

  it('says the ride was canceled when the rating does not change', async () => {
    useRideStore.setState({ activeRide: DRIVER_ON_THE_WAY as never, flowStep: 'active' });
    await cancelFromTheSheet('changed_plans');

    expect(toastTitles()).toEqual([RIDE_CANCELED]);
    expect(cancelRequests()[0]?.body).toMatchObject({ p_ride_id: RIDE.id, p_reason: 'changed_plans' });
  });

  it('leaves the last word to the rating drop when there is one', async () => {
    cancelAnswer = () => json({ ...NO_PENALTY, rating_penalized: true, is_grace: false, cancel_count_24h: 1, rating_value: 3, stars_after: 4.6 });
    useRideStore.setState({ activeRide: DRIVER_ON_THE_WAY as never, flowStep: 'active' });
    await cancelFromTheSheet('changed_plans');

    // The toast shows only the last call: the drop, from cancelRide.
    expect(Toast.show).toHaveBeenLastCalledWith(expect.objectContaining({
      text2: tr('ride.cancel_rating_dropped_to', { ns: 'rider', stars: '4.6' }),
    }));
  });

  it('does not call a store reset a successful cancellation while the RPC is pending', async () => {
    let answer!: (response: Response) => void;
    backend.onPath('/rest/v1/rpc/cancel_ride', () => new Promise<Response>((resolve) => { answer = resolve; }));
    useRideStore.setState({ activeRide: DRIVER_ON_THE_WAY as never, flowStep: 'active' });
    await renderScreen(RideActions);
    // cancelRide says whether the cancel went through (master: displayed + id guard).
    let pending!: Promise<boolean>;
    await act(async () => { pending = actions.cancelRide('changed_plans'); });
    await waitFor(() => expect(cancelRequests()).toHaveLength(1));
    await act(async () => { useRideStore.getState().resetAll(); });
    expect(toastTitles()).not.toContain(RIDE_CANCELED);
    await act(async () => { answer(json({ error: 'unknown' })); await pending; });
    expect(toastTitles()).not.toContain(RIDE_CANCELED);
  });

  it('says nothing about a cancel that did not go through', async () => {
    cancelAnswer = () => json({ error: 'unknown' });
    useRideStore.setState({ activeRide: DRIVER_ON_THE_WAY as never, flowStep: 'active' });
    await cancelFromTheSheet('changed_plans');

    expect(toastTitles()).not.toContain(RIDE_CANCELED);
    expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);
  });

  // TG-114 review v4, UX-04: the 3 s watcher can see the cancellation before cancel_ride answers. It
  // clears the screen and keeps quiet (the rider's own cancel is in flight); the cancel then has to
  // say it, once, when the server confirms. The watcher and the stores are real, on fake timers.
  describe('when the watcher sees the cancellation first', { timeout: 30_000 }, () => {
    let stop: (() => void) | undefined;
    let row: Record<string, unknown>;
    let answer: (response: Response) => void;
    afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); });

    /** The pending cancel goes in an object: an async function returning it would wait for it. */
    async function cancelWhileTheWatcherClears(extra: { promo_code_id?: string } = {}): Promise<{ pending: Promise<boolean> }> {
      row = { ...DRIVER_ON_THE_WAY, ...extra };
      backend.onPath('/rest/v1/rides', (req) => {
        // getActiveRide asks only for active statuses; the watcher then reads the ride by id.
        const status = new URL(req.path, 'https://screen.test').searchParams.get('status') ?? '';
        return restRowsResponse(req, status.startsWith('in.') && !status.includes(String(row.status)) ? [] : [row]);
      });
      backend.onPath('/rest/v1/rpc/cancel_ride', () => new Promise<Response>((resolve) => { answer = resolve; }));
      vi.useFakeTimers();
      useRideStore.setState({ activeRide: { ...DRIVER_ON_THE_WAY, ...extra } as never, flowStep: 'active' });
      await renderScreen(RideActions);
      stop = startRideWatcher(RIDER.id);
      let pending!: Promise<boolean>;
      await act(async () => { pending = actions.cancelRide('changed_plans'); });
      await flush();
      expect(cancelRequests()).toHaveLength(1);
      // The server already canceled it; the answer is still on its way.
      row = { ...row, status: 'canceled', canceled_at: new Date().toISOString(), cancellation_reason: 'changed_plans' };
      await advance(3100);
      expect(useRideStore.getState().activeRide).toBeNull();
      return { pending };
    }

    it('says it once, after the server confirms', async () => {
      const { pending } = await cancelWhileTheWatcherClears();
      expect(toastTitles()).not.toContain(RIDE_CANCELED);

      // The answer goes through the app's fetch, whose timers are fake here.
      await act(async () => { answer(json(NO_PENALTY)); });
      await advance(1000);
      expect(await pending).toBe(true);
      expect(toastTitles().filter((title) => title === RIDE_CANCELED)).toHaveLength(1);
      expect(useRideStore.getState().activeRide).toBeNull();
    });

    it('stays quiet when the cancel did not go through', async () => {
      const { pending } = await cancelWhileTheWatcherClears();
      await act(async () => { answer(json({ error: 'unknown' })); });
      await advance(1000);
      expect(await pending).toBe(false);
      expect(toastTitles()).not.toContain(RIDE_CANCELED);
    });

    // Review v5, R1-01: the late answer gives OLD10 back only to an untouched home. A booking
    // started since keeps what the rider has there, and the notice still shows once.
    const OLD10 = { valid: true, discountAmount: 200, promotionId: 'old10' };
    const NEW20 = { valid: true, discountAmount: 300, promotionId: 'new20' };

    it.each([
      ['with NEW20 applied', 'selecting', 'NEW20', NEW20],
      ['without a code yet', 'selecting', '', null],
    ] as const)('keeps a booking started since %s, and says it once', async (_case, step, code, result) => {
      useRideStore.setState({ promoCode: 'OLD10', promoResult: OLD10 });
      const { pending } = await cancelWhileTheWatcherClears();
      // The watcher's clear emptied the code; the rider books again before the answer.
      expect(useRideStore.getState().promoCode).toBe('');
      await act(async () => {
        const store = useRideStore.getState();
        store.setFlowStep(step);
        if (code) store.setPromoCode(code);
        if (result) store.setPromoResult(result);
      });

      await act(async () => { answer(json(NO_PENALTY)); });
      await advance(1000);
      expect(await pending).toBe(true);
      const after = useRideStore.getState();
      expect(after.flowStep).toBe(step);
      expect(after.promoCode).toBe(code);
      expect(after.promoResult).toEqual(result);
      expect(after.promoEntry.origin).not.toBe('carried');
      expect(toastTitles().filter((title) => title === RIDE_CANCELED)).toHaveLength(1);
    });

    it('gives the code back when no booking started since', async () => {
      useRideStore.setState({ promoCode: 'OLD10', promoResult: OLD10 });
      // The ride took that code (TG-84: only the code of the canceled ride goes back).
      const { pending } = await cancelWhileTheWatcherClears({ promo_code_id: OLD10.promotionId });
      await act(async () => { answer(json(NO_PENALTY)); });
      await advance(1000);
      expect(await pending).toBe(true);
      const after = useRideStore.getState();
      expect(after.flowStep).toBe('idle');
      expect(after.promoCode).toBe('OLD10');
      expect(after.promoEntry.origin).toBe('carried');
      // The next booking validates it again.
      expect(after.promoResult).toBeNull();
      expect(toastTitles().filter((title) => title === RIDE_CANCELED)).toHaveLength(1);
    });

    it('a code that did not go with the ride stays out of the next booking', async () => {
      useRideStore.setState({ promoCode: 'OLD10', promoResult: OLD10 });
      const { pending } = await cancelWhileTheWatcherClears({ promo_code_id: 'another' });
      await act(async () => { answer(json(NO_PENALTY)); });
      await advance(1000);
      expect(await pending).toBe(true);
      expect(useRideStore.getState().promoEntry.origin).not.toBe('carried');
    });

    it('stays quiet for an account that signed in since', async () => {
      const { pending } = await cancelWhileTheWatcherClears();
      await act(async () => { useAuthStore.getState().setUser({ ...RIDER, id: '22222222-2222-4222-8222-222222222222' } as never); });
      await act(async () => { answer(json(NO_PENALTY)); });
      await advance(1000);
      expect(await pending).toBe(true);
      expect(toastTitles()).not.toContain(RIDE_CANCELED);
    });

    // TG-10 review v5, R1: with two rides the watcher drops the canceled one and puts the other on
    // screen before cancel_ride answers. The rider still hears the real rating drop, once, and the
    // other ride stays on screen.
    it('says the rating drop once when the watcher moved to the other ride first', async () => {
      const other = { ...DRIVER_ON_THE_WAY, id: '55555555-5555-4555-8555-555555555555',
        requester_rides_along: false, passenger_name: 'Mara Prueba', dropoff_address: 'Destino invitado' };
      let rows: Array<Record<string, unknown>> = [{ ...DRIVER_ON_THE_WAY }, other];
      backend.onPath('/rest/v1/rides', (req) => {
        const params = new URL(req.path, 'https://screen.test').searchParams;
        const id = params.get('id');
        if (id) return restRowsResponse(req, rows.filter((ride) => 'eq.' + String(ride.id) === id));
        const status = params.get('status') ?? '';
        return restRowsResponse(req, rows.filter((ride) => status.includes(String(ride.status))));
      });
      backend.onPath('/rest/v1/rpc/cancel_ride', () => new Promise<Response>((resolve) => { answer = resolve; }));
      vi.useFakeTimers();
      useRideStore.setState({ guestRidesEnabled: true });
      useRideStore.getState().replaceActiveRides({ [RIDE.id]: DRIVER_ON_THE_WAY as never, [other.id]: other as never });
      useRideStore.getState().selectRide(RIDE.id);
      await renderScreen(RideActions);
      stop = startGuestRideWatcher(RIDER.id);
      await advance(100);
      let pending!: Promise<boolean>;
      await act(async () => { pending = actions.cancelRide('changed_plans'); });
      await flush();
      expect(cancelRequests()).toHaveLength(1);
      rows = rows.map((ride) => ride.id === RIDE.id
        ? { ...ride, status: 'canceled', canceled_at: new Date().toISOString(), cancellation_reason: 'changed_plans' }
        : ride);
      await advance(3100);
      expect(useRideStore.getState().selectedRideId).toBe(other.id);
      expect(toastTitles()).not.toContain(RIDE_CANCELED);

      await act(async () => {
        answer(json({ ...NO_PENALTY, rating_penalized: true, is_grace: false, cancel_count_24h: 1, rating_value: 3, stars_after: 4.6 }));
      });
      await advance(1000);
      expect(await pending).toBe(true);
      const dropped = vi.mocked(Toast.show).mock.calls.filter(([params]) =>
        (params as { text2?: string }).text2 === tr('ride.cancel_rating_dropped_to', { ns: 'rider', stars: '4.6' }));
      expect(dropped).toHaveLength(1);
      expect(toastTitles()).not.toContain(RIDE_CANCELED);
      expect(useRideStore.getState().selectedRideId).toBe(other.id);
      expect(useRideStore.getState().activeRidesById[RIDE.id]).toBeUndefined();

      await advance(6100);
      expect(vi.mocked(Toast.show).mock.calls.filter(([params]) =>
        (params as { text2?: string }).text2 === tr('ride.cancel_rating_dropped_to', { ns: 'rider', stars: '4.6' }))).toHaveLength(1);
    });
  });
});
