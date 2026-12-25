// The tip of a finished ride when its answer gets lost or comes late (TG-18). The screen and the service are
// the real ones, against a backend that charges as add_tip does since 00818: one tip per ride.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { getPendingMutations, initOfflineQueue, registerAllOfflineMutations, setOfflineQueueAccount, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideCompleteView } from '@/components/RideCompleteView';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as const;
const now = new Date().toISOString();
const RIDE = {
  customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555', service_type: 'moto_standard',
  status: 'completed', payment_method: 'tricicoin', ride_mode: 'passenger',
  pickup_location: { latitude: 23.1357, longitude: -82.3597 }, pickup_address: 'El Capitolio, Prado',
  dropoff_location: { latitude: 23.1434, longitude: -82.3808 }, dropoff_address: 'Hotel Nacional, Calle O',
  estimated_fare_cup: 1000, estimated_fare_trc: 1000, final_fare_cup: 1000, final_fare_trc: 1000, tip_amount: 0,
  estimated_distance_m: 4700, estimated_duration_s: 780, actual_distance_m: 4700, actual_duration_s: 780,
  scheduled_at: null, is_scheduled: false, share_token: null, completed_at: now, created_at: now,
};
const DRIVER = {
  driver_user_id: '66666666-6666-4666-8666-666666666666', driver_name: 'Ana Pérez', driver_avatar_url: null, driver_rating: 4.9,
  driver_phone: null, driver_masked_phone: null, driver_total_rides: 120, vehicle_make: 'Suzuki', vehicle_model: 'GN125',
  vehicle_color: 'Negro', vehicle_plate: 'QA-0141', vehicle_photo_url: null, vehicle_year: 2022, vehicle_type: 'moto',
};

const t = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'rider', ...options });
const tip = (amount: string) => getButton(new RegExp(`^${t('ride.tip_confirm')} · ${amount}`));
const lastToast = () => vi.mocked(Toast.show).mock.calls.at(-1)?.[0];
const onRide = () => useRideStore.getState().activeRide?.tip_amount;
let backend: FakeSupabase;
/** What the wallet has paid, by ride. */
let charged: Record<string, number>;
let calls: number;
/** What happens to the next call once the server has done it: what it does here, and then its answer gets lost if it throws. */
let onTheWayBack: (() => void) | undefined;
const lost = (): never => { throw new TypeError('Network request failed'); };

/** The finished ride, open with its tip form and the 10% (100) picked. */
async function open(rideId: string, tipAmount = 0) {
  const ride = { ...RIDE, id: rideId, tip_amount: tipAmount };
  useRideStore.getState().setActiveRide(ride as never);
  useRideStore.getState().setRideWithDriver({ ...ride, ...DRIVER } as never);
  useRideStore.getState().setFlowStep('completed');
  await renderScreen(RideCompleteView);
  if (!tipAmount) await press(await waitFor(() => getButton(/^10% ·/)));
}
/** The first tip, of 100, charged and with its answer lost. */
async function loseTheFirst(rideId: string) {
  await open(rideId);
  onTheWayBack = lost;
  await press(tip('100'));
  await waitFor(() => expect(lastToast()).toMatchObject({ type: 'error' }));
  expect(charged).toEqual({ [rideId]: 100 });
  expect(screenText()).not.toContain(t('ride.thanks_tip'));
}
const ride = (n: number) => `44444444-4444-4444-8444-00000000000${n}`;

beforeEach(async () => {
  vi.mocked(Toast.show).mockClear();
  charged = {};
  calls = 0;
  onTheWayBack = undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/add_tip', (req) => {
    const { p_ride_id: id, p_amount: amount } = req.body as { p_ride_id: string; p_amount: number };
    calls += 1;
    charged[id] ??= amount;
    const back = onTheWayBack;
    onTheWayBack = undefined;
    back?.();
    return charged[id] === amount ? json(`tip-${id}`) : json({
      code: 'P0001', message: `Este viaje ya tiene tu propina de ${charged[id]} TriciCoin. No te cobramos otra.`, details: 'tip_already_sent', hint: String(charged[id]),
    }, { status: 400 });
  });
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('a tip whose answer was lost', () => {
  it('is sent again and charged once', async () => {
    await loseTheFirst(ride(1));
    await press(tip('100'));
    await waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));
    expect(calls).toBe(2);
    expect(charged).toEqual({ [ride(1)]: 100 });
    expect(onRide()).toBe(100);
  });

  it('with another amount, the app says which one was charged', async () => {
    await loseTheFirst(ride(2));
    await press(getButton(/^20% ·/));
    await press(tip('200'));
    await waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));
    expect(onRide()).toBe(100);
    expect(lastToast()).toMatchObject({ type: 'info', text1: t('ride.tip_already_sent'), text2: t('ride.tip_already_sent_detail', { amount: '100 TriciCoin' }) });
  });

  // Review of #2090: a read of the ride brought the tip while the second try was on its way.
  it('counts once, on the ride and in its pending rating, when a read brings it first', async () => {
    const id = ride(3);
    await loseTheFirst(id);
    onTheWayBack = () => useRideStore.getState().queueRideReview({ ...RIDE, id, version: 2, tip_amount: 100 } as never);
    await press(getButton(/^20% ·/));
    await press(tip('200'));
    await waitFor(() => expect(lastToast()).toMatchObject({ type: 'info' }));
    expect(onRide()).toBe(100);
    expect(useRideStore.getState().pendingReviewsById[id]?.tip_amount).toBe(100);
  });

  it('and that a read of the ride brought meanwhile is not said to have failed', async () => {
    const id = ride(4);
    await open(id);
    onTheWayBack = () => {
      useRideStore.getState().queueRideReview({ ...RIDE, id, version: 2, tip_amount: 100 } as never);
      lost();
    };
    await press(tip('100'));
    await waitFor(() => expect(lastToast()).toMatchObject({ type: 'success', text1: t('ride.tip_sent_confirmation') }));
    expect(screenText()).toContain(t('ride.thanks_tip'));
    expect(onRide()).toBe(100);
  });

  it('is not offered again once the ride comes back with it, as after closing the app', async () => {
    await open(ride(5), 100);
    await waitFor(() => expect(screenText()).toContain('100 TriciCoin'));
    expect(queryAllButtons(/^\d+% ·/)).toHaveLength(0);
    expect(screenText()).not.toContain(t('ride.tip_title'));
  });
});

// Review of #2090, tip-once-v3 R1: one charge of 100 and a tip of 200 on the screen.
it('two taps in the same frame are one tip, on the ride and in its pending rating', async () => {
  const id = ride(6);
  await open(id);
  useRideStore.getState().queueRideReview({ ...RIDE, id } as never);
  const confirm = tip('100');
  await act(async () => {
    confirm.click();
    confirm.click();
  });
  await waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));
  expect(charged).toEqual({ [id]: 100 });
  expect(onRide()).toBe(100);
  expect(useRideStore.getState().pendingReviewsById[id]?.tip_amount).toBe(100);
});

it('without balance, the app says so in its language', async () => {
  backend.onPath('/rest/v1/rpc/add_tip', () => json({ code: 'P0001', message: 'Insufficient balance for tip', details: null, hint: null }, { status: 400 }));
  await open(ride(7));
  await press(tip('100'));
  await waitFor(() => expect(lastToast()).toMatchObject({ type: 'error', text1: t('ride.tip_no_balance') }));
  expect(onRide()).toBe(0);
});

it.each([['went out', () => undefined], ['got lost', lost]])('a tip that %s after another person signed in on the phone is not theirs to read about', async (_what, back) => {
  await open(ride(8));
  onTheWayBack = () => {
    useAuthStore.getState().setUser({ ...RIDER, id: '22222222-2222-4222-8222-222222222222' } as never);
    back();
  };
  await press(tip('100'));
  await waitFor(() => expect(calls).toBe(1));
  await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
  expect(Toast.show).not.toHaveBeenCalled();
});

// TG-334 keeps a rating written without a connection and sends it later. A tip is money: it goes out only
// when the rider presses it, and what the phone keeps for later has nothing of it.
describe('next to a rating written without a connection', () => {
  const waiting = () => getPendingMutations().map(({ action }) => action);
  let ratings: unknown[];
  let connected: boolean;

  beforeEach(async () => {
    ratings = [];
    connected = false;
    backend.onPath('/rest/v1/reviews', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      if (!connected) lost();
      ratings.push(req.body);
      return json([{ ...(req.body as object), id: 'review-1' }], { status: 201 });
    });
    registerAllOfflineMutations();
    setOfflineQueueAccount(RIDER.id);
    setOnlineStatus(false);
    await initOfflineQueue(AsyncStorage);
  });
  afterEach(() => {
    setOfflineQueueAccount(null);
    setOnlineStatus(true);
  });

  it('the tip is offered and charged once, and never waits on the phone', async () => {
    const id = ride(9);
    await AsyncStorage.setItem('@tricigo/offline-queue', JSON.stringify([{
      id: 'kept-1', action: 'review.submit', timestamp: Date.now(), retries: 0,
      params: [{ ride_id: id, reviewer_id: RIDER.id, reviewee_id: DRIVER.driver_user_id, rating: 5 }],
    }]));
    await initOfflineQueue(AsyncStorage);
    await loseTheFirst(id);
    expect(screenText()).toContain(tr('offline_banner.review_already'));
    expect(document.querySelectorAll('[role="radio"]')).toHaveLength(0);
    expect(waiting()).toEqual(['review.submit']);

    // The connection is back: the rating goes out by itself, and the tip does not.
    connected = true;
    await act(async () => { setOnlineStatus(true); });
    await waitFor(() => expect(waiting()).toEqual([]));
    expect(ratings).toHaveLength(1);
    expect(calls).toBe(1);

    await press(tip('100'));
    await waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));
    expect(calls).toBe(2);
    expect(charged).toEqual({ [id]: 100 });
    expect(onRide()).toBe(100);
  });

  it('the rating is kept and goes out once, and the tip already given is not sent again', async () => {
    const id = ride(9);
    await loseTheFirst(id);
    await press(tip('100'));
    await waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));

    await press(document.querySelectorAll<HTMLElement>('[role="radio"]')[4]!);
    await press(getButton(t('ride.submit_review')));
    await waitFor(() => expect(lastToast()).toMatchObject({ type: 'info', text1: tr('offline_banner.review_queued') }));
    expect(waiting()).toEqual(['review.submit']);

    connected = true;
    await act(async () => { setOnlineStatus(true); });
    await waitFor(() => expect(waiting()).toEqual([]));
    expect(ratings).toEqual([expect.objectContaining({ ride_id: id, rating: 5 })]);
    expect(calls).toBe(2);
    expect(charged).toEqual({ [id]: 100 });
  });
});
