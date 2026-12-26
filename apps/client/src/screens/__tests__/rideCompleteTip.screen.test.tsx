// The tip of a finished ride when its answer gets lost, comes late or crosses with another one (TG-18). The
// screen, the service and the rule (giveTip.ts) are the real ones, in the app of the phone and in its web
// version, against a server before 00818, which charges every call, and one with it.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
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
const tipButton = () => queryAllButtons(new RegExp(`^${t('ride.tip_confirm')} · `));
const offered = () => queryAllButtons(/^\d+% ·/).length > 0;
const lastToast = () => vi.mocked(Toast.show).mock.calls.at(-1)?.[0];
const total = () => useRideStore.getState().activeRide?.tip_amount;
const lost = (): never => { throw new TypeError('Network request failed'); };

let backend: FakeSupabase;
/** What the server charged for the ride, from this screen and from anywhere else. */
let charged: number[];
/** The calls that this screen sent. */
let calls: number;
/** 00818 is applied. */
let oneEach: boolean;
/** The connection of the phone. */
let online: boolean;
/** The reads of the ride wait for it. */
let hold: Promise<void> | undefined;
/** What happens to the next call: by default the server does it and answers. */
let next: ((charge: () => Response) => Response | Promise<Response>) | undefined;
let id: string;
let rides = 0;
const onServer = () => charged.reduce((sum, amount) => sum + amount, 0);

function add(amount: number): Response {
  if (oneEach && charged.length) {
    return charged[0] === amount ? json(`tip-${id}`) : json({
      code: 'P0001', message: `Este viaje ya tiene tu propina de ${charged[0]} TriciCoin. No te cobramos otra.`, details: 'tip_already_sent', hint: String(charged[0]),
    }, { status: 400 });
  }
  charged.push(amount);
  return json(`tip-${id}`);
}
/** The next call does not get an answer, and reaches the server only when the test says so. */
function late(): () => void {
  let land = () => {};
  next = (charge) => { land = charge; return lost(); };
  return () => land();
}

/** The lock that the tabs of a browser share, where the web keeps it (webLockManager.ts). */
function browserLocks() {
  const last = new Map<string, Promise<unknown>>();
  return {
    request: <T,>(name: string, _options: { mode: 'exclusive' }, fn: () => Promise<T>): Promise<T> => {
      const run = (last.get(name) ?? Promise.resolve()).then(fn);
      last.set(name, run.catch(() => undefined));
      return run;
    },
  };
}

/** The finished ride, as the server has it now, with the 10% (100) picked when the tip is offered. */
async function open() {
  const ride = { ...RIDE, id, tip_amount: onServer() };
  useRideStore.getState().setActiveRide(ride as never);
  useRideStore.getState().setRideWithDriver({ ...ride, ...DRIVER } as never);
  useRideStore.getState().setFlowStep('completed');
  const screen = await renderScreen(RideCompleteView);
  await flush();
  if (offered()) await press(getButton(/^10% ·/));
  return screen;
}
/** The app is closed and opened again: what it had in memory is gone, and what the phone kept is not. */
async function closeAndOpen(screen: { unmount: () => Promise<void> }) {
  await screen.unmount();
  useRideStore.getState().resetAll();
  await open();
}
const thanks = () => waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));
const unknown = () => waitFor(() => {
  expect(screenText()).toContain(t('ride.tip_unknown_title'));
  expect(offered()).toBe(false);
  expect(tipButton()).toHaveLength(0);
});
const again = () => waitFor(() => {
  expect(screenText()).toContain(t('ride.tip_again'));
  expect(offered()).toBe(true);
});
/** «Comprobar», until it answers. */
const check = async () => { await press(getButton(t('ride.tip_check'))); await flush(); };

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(Toast.show).mockClear();
  localStorage.clear();
  (globalThis as Record<symbol, unknown>)[Symbol.for('tricigo.originalWebLocks')] = browserLocks();
  id = `44444444-4444-4444-8444-${String(++rides).padStart(12, '0')}`;
  charged = [];
  calls = 0;
  oneEach = true;
  online = true;
  hold = undefined;
  next = undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', async (req) => {
    if (!online) return lost();
    if (!(req.headers['accept'] ?? '').includes('object')) return json([]);
    const then = { ...RIDE, id, tip_amount: onServer() };
    await hold;
    return restRowsResponse(req, [then]);
  });
  backend.onPath('/rest/v1/rpc/one_tip_per_ride', () => {
    if (!online) return lost();
    return oneEach ? json(true) : json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
  });
  backend.onPath('/rest/v1/rpc/add_tip', (req) => {
    calls += 1;
    const charge = () => add((req.body as { p_amount: number }).p_amount);
    const how = next;
    next = undefined;
    return how ? how(charge) : charge();
  });
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); Object.assign(Platform, { OS: 'android' }); });

describe.each([
  ['the app', 'android', 'before 00818', false],
  ['the app', 'android', 'with 00818', true],
  ['the web version of the app', 'web', 'before 00818', false],
  ['the web version of the app', 'web', 'with 00818', true],
])('%s (%s), %s', (_what, os, _when, applied) => {
  beforeEach(() => { oneEach = applied; Object.assign(Platform, { OS: os }); });
  /** In the end the wallet paid one tip, and the screen says how much. */
  const once = async (amount = 100) => {
    expect(charged).toEqual([amount]);
    await waitFor(() => expect(total()).toBe(amount));
  };

  // Review of #2090, tip-once-v3 R1 and tip-once-v4 B1: two calls, 200 charged and 100 on the screen.
  it('two taps in the same frame are one call and one tip, on the ride and in its pending rating', async () => {
    await open();
    useRideStore.getState().queueRideReview({ ...RIDE, id } as never);
    const [button] = tipButton();
    await act(async () => { button!.click(); button!.click(); });
    await thanks();
    await flush();
    expect(calls).toBe(1);
    // The second one is not a tip that the ride already had.
    expect(Toast.show).toHaveBeenCalledTimes(1);
    await once();
    expect(useRideStore.getState().pendingReviewsById[id]?.tip_amount).toBe(100);
  });

  it('charged and with its answer lost, the ride says that it went out: no other one does', async () => {
    await open();
    next = (charge) => { charge(); return lost(); };
    await press(tipButton()[0]!);
    await thanks();
    expect(lastToast()).toMatchObject({ type: 'success', text1: t('ride.tip_sent_confirmation') });
    expect(calls).toBe(1);
    await once();
  });

  it('lost while it is still on its way, it is charged once whatever the rider does', async () => {
    const land = late();
    await open();
    await press(tipButton()[0]!);
    if (applied) {
      // The server takes one tip per ride, so it can go out again, and the first one charges nothing when it lands.
      await again();
      await press(tipButton()[0]!);
      await thanks();
      land();
      expect(calls).toBe(2);
    } else {
      await unknown();
      expect(screenText()).toContain(t('ride.tip_unknown'));
      await check();
      await unknown();
      expect(screenText()).toContain(t('ride.tip_not_yet'));
      land();
      await check();
      await thanks();
      expect(calls).toBe(1);
    }
    await once();
  });

  it.each([
    ['it was charged and its answer lost', true],
    ['it was still on its way', false],
  ])('the app is closed without connection when %s: it is charged once', async (_how, arrived) => {
    let land: () => unknown = () => undefined;
    next = (charge) => {
      if (arrived) charge();
      else land = charge;
      online = false;
      return lost();
    };
    const screen = await open();
    await press(tipButton()[0]!);
    await (applied ? again() : unknown());
    online = true;
    await closeAndOpen(screen);
    if (charged.length) {
      // The ride came back with it.
      expect(offered()).toBe(false);
      expect(calls).toBe(1);
    } else if (applied) {
      await waitFor(() => expect(offered()).toBe(true));
      await press(getButton(/^10% ·/));
      await press(tipButton()[0]!);
      await thanks();
      land();
    } else {
      await unknown();
      land();
      await check();
      await thanks();
      expect(calls).toBe(1);
    }
    await once();
  });

  // Review of #2090 by the money reviewer: it said that the tip was not on the ride, and nobody had read the ride.
  it('charged and lost with the connection down: it does not say more than it knows, and says it when it is back', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await open();
    next = (charge) => { charge(); online = false; return lost(); };
    await press(tipButton()[0]!);
    await (applied ? again() : unknown());
    if (!applied) {
      await check();
      expect(screenText()).toContain(t('ride.tip_unknown'));
      expect(lastToast()).toMatchObject({ type: 'error', text2: tr('errors.network') });
    }
    expect(queryAllButtons(t('ride.tip_see_wallet'))).toHaveLength(1);
    online = true;
    await act(async () => { vi.advanceTimersByTime(15_000); });
    await thanks();
    expect(calls).toBe(1);
    await once();
  });

  it.each([
    ['rated the ride', async () => { await press(document.querySelectorAll<HTMLElement>('[role="radio"]')[4]!); await press(getButton(t('ride.submit_review'))); }],
    ['left the screen', async (screen: { unmount: () => Promise<void> }) => { await screen.unmount(); }],
  ])('its answer is lost once the rider %s: a toast says it', async (_what, leave) => {
    backend.onPath('/rest/v1/reviews', (req) => (req.method === 'POST' ? json([{ ...(req.body as object), id: 'review-1' }], { status: 201 }) : emptyRestResponse(req)));
    let lose: () => void = () => undefined;
    next = () => new Promise((_resolve, reject) => { lose = () => reject(new TypeError('Network request failed')); });
    const screen = await open();
    await press(tipButton()[0]!);
    await waitFor(() => expect(calls).toBe(1));
    await leave(screen);
    await waitFor(() => expect(screenText()).not.toContain(t('ride.tip_title')));
    await act(async () => { lose(); });
    await waitFor(() => expect(lastToast()).toMatchObject({ text1: t('ride.tip_unknown_title'), text2: t('ride.tip_check_wallet') }));
  });

  it('refused by the server for something else: it never shows its English, and can be sent again', async () => {
    await open();
    next = () => json({ code: 'P0001', message: 'Ride not found or not completed', details: null, hint: null }, { status: 400 });
    await press(tipButton()[0]!);
    await waitFor(() => expect(lastToast()).toEqual({ type: 'error', text1: t('ride.tip_failed') }));
    expect(offered()).toBe(true);
  });

  it('the screen is closed and opened with the tip on its way: a tap there does not charge another', async () => {
    let answer: () => void = () => undefined;
    next = (charge) => new Promise((resolve) => { answer = () => resolve(charge()); });
    const first = await open();
    await press(tipButton()[0]!);
    await waitFor(() => expect(calls).toBe(1));
    await first.unmount();
    await renderScreen(RideCompleteView);
    await flush();
    if (offered()) {
      await press(getButton(/^10% ·/));
      await press(tipButton()[0]!);
    }
    await act(async () => { answer(); });
    await waitFor(() => expect(total()).toBe(100));
    await flush();
    expect(offered()).toBe(false);
    await once();
  });

  it('the screen is closed and opened while the ride is read, before the tip goes out: two taps are one tip', async () => {
    const first = await open();
    let release: () => void = () => undefined;
    hold = new Promise((resolve) => { release = resolve; });
    await press(tipButton()[0]!);
    await first.unmount();
    await renderScreen(RideCompleteView);
    await flush();
    await press(getButton(/^10% ·/));
    await press(tipButton()[0]!);
    expect(calls).toBe(0);
    hold = undefined;
    await act(async () => { release(); });
    await waitFor(() => expect(total()).toBe(100));
    await flush();
    expect(calls).toBe(1);
    await once();
  });

  it('the ride already has one, given from somewhere else: it says how much and charges nothing', async () => {
    await open();
    charged = [250];
    await press(tipButton()[0]!);
    await thanks();
    expect(calls).toBe(0);
    expect(lastToast()).toMatchObject({ type: 'info', text1: t('ride.tip_already_sent'), text2: t('ride.tip_already_sent_detail', { amount: '250 TriciCoin' }) });
    await once(250);
  });

  it('another device tips at the same time: the total is what the server charged', async () => {
    await open();
    next = (charge) => { add(250); return charge(); };
    await press(tipButton()[0]!);
    await thanks();
    expect(charged).toEqual(applied ? [250] : [250, 100]);
    await waitFor(() => expect(total()).toBe(onServer()));
    if (applied) expect(lastToast()).toMatchObject({ type: 'info', text2: t('ride.tip_already_sent_detail', { amount: '250 TriciCoin' }) });
  });

  it('without connection nothing goes out, and it can be sent when it is back', async () => {
    await open();
    online = false;
    await press(tipButton()[0]!);
    await waitFor(() => expect(lastToast()).toMatchObject({ type: 'error', text2: tr('errors.network') }));
    expect(calls).toBe(0);
    online = true;
    await press(tipButton()[0]!);
    await thanks();
    await once();
  });

  it('without balance, it says so in its language, and another amount can go out', async () => {
    await open();
    next = () => json({ code: 'P0001', message: 'Insufficient balance for tip', details: null, hint: null }, { status: 400 });
    await press(tipButton()[0]!);
    await waitFor(() => expect(lastToast()).toMatchObject({ type: 'error', text1: t('ride.tip_no_balance') }));
    expect(total()).toBe(0);
    await press(tipButton()[0]!);
    await thanks();
    await once();
  });

  it('a device that cannot keep anything sends one only where the server takes one per ride', async () => {
    await open();
    const full = () => { throw new DOMException('full', 'QuotaExceededError'); };
    vi.spyOn(AsyncStorage, 'setItem').mockImplementation(async () => full());
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(full);
    await press(tipButton()[0]!);
    if (applied) {
      await thanks();
      await once();
    } else {
      await waitFor(() => expect(screenText()).toContain(t('ride.tip_no_storage')));
      expect(calls).toBe(0);
      expect(offered()).toBe(true);
    }
  });

  it('is not offered on a ride that has one', async () => {
    charged = [100];
    await open();
    await waitFor(() => expect(screenText()).toContain('100 TriciCoin'));
    expect(offered()).toBe(false);
    expect(screenText()).not.toContain(t('ride.tip_title'));
  });
});

// Seen on Android on 2026-12-25: the notice came out under the tip's button, whole behind "Listo". jsdom has
// no layout, so the test says where the list, its content and the notice are.
describe.each([
  ['with 00818', true, 'ride.tip_again'],
  ['before 00818', false, 'ride.tip_unknown'],
])('the notice of a lost answer comes into view, %s', (_when, applied, notice) => {
  const LIST = { top: 60, height: 560 };
  const SCROLLED = 90;
  /** The block that carries the notice, the only one with a place besides the list and its content. */
  let block = { top: 0, height: 0 };
  const list = () => {
    const el = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="ride-complete-content"] *')).find((e) => 'getScrollResponder' in e);
    if (!el) throw new Error('The finished ride has no list');
    return el as HTMLElement & { scrollTo: unknown };
  };
  const noticeText = () => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="ride-complete-content"] *'))
    .find((e) => e.childElementCount === 0 && e.textContent === t(notice));
  const boxOf = (el: HTMLElement) => {
    if (!document.querySelector('[data-testid="ride-complete-content"]')) return { top: 0, height: 0 };
    if (el === list()) return LIST;
    if (el === list().firstElementChild) return { top: LIST.top - SCROLLED, height: 1400 };
    return el === noticeText()?.parentElement ? block : { top: 0, height: 0 };
  };
  const scrollTo = vi.fn();
  beforeEach(() => {
    oneEach = applied;
    scrollTo.mockClear();
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).top; });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).height; });
  });
  /** One try whose answer gets lost, and nothing reached the server. */
  const loseOne = async () => {
    late();
    await press(tipButton()[0]!);
    await (applied ? again() : unknown());
    // react-native-web answers each measure in a timer of its own.
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  };

  it('when it is under what the list shows', async () => {
    block = { top: 610, height: 72 };
    await open();
    list().scrollTo = scrollTo;
    await loseOne();
    // All of it, and 16 points more, over the end of the list.
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: SCROLLED + 610 + 72 + 16 - (LIST.top + LIST.height), animated: true });
  });

  it('and the list stays where it is when it already shows', async () => {
    block = { top: 300, height: 72 };
    await open();
    list().scrollTo = scrollTo;
    await loseOne();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

// The marks of tricigo.com and of the web version of the app are the same: one browser, one tip.
it('the web version of the app: a tip that another tab sent, and nobody knows how it ended, is not sent again', async () => {
  oneEach = false;
  Object.assign(Platform, { OS: 'web' });
  await open();
  localStorage.setItem(`tricigo_tip:${id}`, 'sent');
  await press(tipButton()[0]!);
  await unknown();
  expect(calls).toBe(0);
  // The server refused it there.
  localStorage.clear();
  await check();
  await waitFor(() => expect(offered()).toBe(true));
});

// Review of #2090: a read of the ride brought the tip while nobody could ask for it.
it('a tip that a read of the ride brought meanwhile is not said to have failed, and counts once', async () => {
  oneEach = false;
  await open();
  next = (charge) => {
    charge();
    online = false;
    useRideStore.getState().queueRideReview({ ...RIDE, id, version: 2, tip_amount: 100 } as never);
    return lost();
  };
  await press(tipButton()[0]!);
  await thanks();
  expect(lastToast()).toMatchObject({ type: 'success', text1: t('ride.tip_sent_confirmation') });
  expect(total()).toBe(100);
  expect(useRideStore.getState().pendingReviewsById[id]?.tip_amount).toBe(100);
});

it.each([['went out', (charge: () => Response) => charge()], ['got lost', () => lost()]])('a tip that %s after another person signed in on the phone is not theirs to read about', async (_what, back) => {
  await open();
  next = (charge) => {
    useAuthStore.getState().setUser({ ...RIDER, id: '22222222-2222-4222-8222-222222222222' } as never);
    return back(charge);
  };
  await press(tipButton()[0]!);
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
    await AsyncStorage.setItem('@tricigo/offline-queue', JSON.stringify([{
      id: 'kept-1', action: 'review.submit', timestamp: Date.now(), retries: 0,
      params: [{ ride_id: id, reviewer_id: RIDER.id, reviewee_id: DRIVER.driver_user_id, rating: 5 }],
    }]));
    await initOfflineQueue(AsyncStorage);
    late();
    await open();
    await press(tipButton()[0]!);
    await again();
    expect(screenText()).toContain(tr('offline_banner.review_already'));
    expect(document.querySelectorAll('[role="radio"]')).toHaveLength(0);
    expect(waiting()).toEqual(['review.submit']);

    // The connection is back: the rating goes out by itself, and the tip does not.
    connected = true;
    await act(async () => { setOnlineStatus(true); });
    await waitFor(() => expect(waiting()).toEqual([]));
    expect(ratings).toHaveLength(1);
    expect(calls).toBe(1);

    await press(tipButton()[0]!);
    await thanks();
    expect(calls).toBe(2);
    expect(charged).toEqual([100]);
    expect(total()).toBe(100);
  });

  it('the rating is kept and goes out once, and the tip already given is not sent again', async () => {
    await open();
    await press(tipButton()[0]!);
    await thanks();

    await press(document.querySelectorAll<HTMLElement>('[role="radio"]')[4]!);
    await press(getButton(t('ride.submit_review')));
    await waitFor(() => expect(lastToast()).toMatchObject({ type: 'info', text1: tr('offline_banner.review_queued') }));
    expect(waiting()).toEqual(['review.submit']);

    connected = true;
    await act(async () => { setOnlineStatus(true); });
    await waitFor(() => expect(waiting()).toEqual([]));
    expect(ratings).toEqual([expect.objectContaining({ ride_id: id, rating: 5 })]);
    expect(calls).toBe(1);
    expect(charged).toEqual([100]);
  });
});
