// ============================================================
// Driver home: a day whose amount could not be read says so and can be asked again, and a ride with
// a promotion has one net (TG-110 with TG-36), through the real screen and a fake HTTP backend.
//
// The day's figure belongs to a driver and a Havana day (TG-110); what TriciGo pays for a promotion
// counts in it, and a read that failed is neither 0 CUP nor a smaller amount (TG-36). The last
// ride's "+1.700 CUP" follows the same rule: it never says the ride left less than «Hoy» counts.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import * as Notifications from 'expo-notifications';
import { formatCUP } from '@tricigo/utils';
import { getButton, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })),
    configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  },
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/DriverTripView', () => ({ DriverTripView: () => null, useActiveTripMapData: () => null }));
vi.mock('../../../modules/driver-overlay', () => ({ isDriverOverlayAvailable: false, DriverOverlay: {} }));
vi.mock('@/hooks/useOverlayBubble', () => ({ useOverlayBubble: () => undefined }));
vi.mock('@/lib/overlayPrompt', () => ({ maybePromptOverlay: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => undefined),
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));

import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLastRideStore } from '@/stores/lastRide.store';
import HomeScreen from '../../../app/(tabs)/index';

const D = { ns: 'driver' };
const A = { id: '11111111-1111-4111-8111-1111111111d1', full_name: 'Ana Uno', role: 'driver', email: null };
const B = { id: '11111111-1111-4111-8111-1111111111d2', full_name: 'Beto Dos', role: 'driver', email: null };
const PROFILE_A = '22222222-2222-4222-8222-2222222222d1';
const PROFILE_B = '22222222-2222-4222-8222-2222222222d2';
const RIDE = '33333333-3333-4333-8333-3333333333d1';

const summary = () => document.querySelector('[data-testid="home-summary"]') as HTMLElement;
/** What the card says, line by line. */
const lines = () => [...summary().querySelectorAll('*')].filter((el) => !el.children.length).map((el) => el.textContent ?? '');
const UNREAD = () => tr('earnings.amount_unread', D);
const RETRY = () => tr('common.retry', D);
const plus = (n: number) => tr('home.last_ride_earning', { ...D, amount: formatCUP(n) });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
const ride = (extra: object = {}) => ({
  id: RIDE, status: 'completed', final_fare_cup: 2600, estimated_fare_cup: 2600, tip_amount: 0,
  discount_amount_cup: 0, shared_ride_discount_cup: 0,
  completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 390 }],
  ...extra,
});
const driverOf = (req: FakeRequest) => (new URL('http://x' + req.path).searchParams.get('driver_id') ?? '').replace('eq.', '');
const isYesterday = (req: FakeRequest) => req.path.includes('completed_at=lt.');
const isDay = (req: FakeRequest) => req.path.includes('completed_at=gte');

describe('home: the day that could not be read (TG-110 with TG-36)', { timeout: 60_000 }, () => {
  let backend: FakeSupabase;
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true } as never);
    backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 7350, held_balance: 0 }]));
    useAuthStore.setState({ sessionUserId: undefined, sessionGeneration: 0 });
    useAuthStore.getState().setUser(A as never);
    await backend.signIn(A);
    useDriverStore.setState({
      profile: { id: PROFILE_A, user_id: A.id, status: 'approved', is_online: false } as never,
      isOnline: false, isProfileLoaded: true,
    } as never);
    useLastRideStore.setState({ last: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([['off shift', false], ['online', true]] as const)('%s: says it could not be read, and «Reintentar» reads it again', async (_, online) => {
    let fails = true;
    backend.onPath('/rest/v1/rides', (req) => {
      if (!isDay(req)) return emptyRestResponse(req);
      if (isYesterday(req)) return restRowsResponse(req, []);
      return fails ? json({ message: 'upstream' }, { status: 500 }) : restRowsResponse(req, [ride()]);
    });
    if (online) {
      useDriverStore.setState({ profile: { id: PROFILE_A, user_id: A.id, status: 'approved', is_online: true } as never, isOnline: true } as never);
    }
    await renderScreen(HomeScreen);
    await waitFor(() => expect(lines()).toContain(UNREAD()));
    expect(lines()).toContain('—');
    expect(lines()).not.toContain(formatCUP(0));
    fails = false;
    await press([...queryAllButtons(RETRY())].find((b) => summary().contains(b))!);
    await waitFor(() => expect(lines()).toContain(formatCUP(2210)));
    expect(lines()).not.toContain(UNREAD());
    expect(lines()).not.toContain(RETRY());
  });

  it('a read that fails after a good one keeps the day\'s figure, without the notice', async () => {
    const everyMinute: Array<() => void> = [];
    const realInterval = globalThis.setInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 60_000) everyMinute.push(fn);
      return realInterval(fn, ms);
    }) as never);
    let reads = 0;
    let fails = false;
    backend.onPath('/rest/v1/rides', (req) => {
      if (!isDay(req) || isYesterday(req)) return emptyRestResponse(req);
      reads += 1;
      return fails ? json({ message: 'upstream' }, { status: 500 }) : restRowsResponse(req, [ride()]);
    });
    await renderScreen(HomeScreen);
    await waitFor(() => expect(lines()).toContain(formatCUP(2210)));
    fails = true;
    const before = reads;
    await act(async () => { everyMinute.forEach((fn) => fn()); });
    await waitFor(() => expect(reads).toBeGreaterThan(before));
    await settle();
    expect(lines()).toContain(formatCUP(2210));
    expect(lines()).not.toContain(UNREAD());
  });

  it('the previous account\'s read that fails late never marks the new one\'s day as unread', async () => {
    let failA: () => void = () => {};
    backend.onPath('/rest/v1/rides', async (req) => {
      if (!isDay(req) || isYesterday(req)) return emptyRestResponse(req);
      if (driverOf(req) !== PROFILE_A) return restRowsResponse(req, [ride()]);
      await new Promise<void>((r) => { failA = r; });
      return json({ message: 'upstream' }, { status: 500 });
    });
    await renderScreen(HomeScreen);
    await settle();
    await act(async () => { useAuthStore.setState({ sessionUserId: B.id, sessionGeneration: 1 }); });
    await act(async () => {
      useAuthStore.getState().setUser(B as never);
      useDriverStore.setState({ profile: { id: PROFILE_B, user_id: B.id, status: 'approved', is_online: false } as never } as never);
    });
    await waitFor(() => expect(lines()).toContain(formatCUP(2210)));
    await act(async () => { failA(); });
    await settle();
    expect(lines()).toContain(formatCUP(2210));
    expect(lines()).not.toContain(UNREAD());
  });

  describe('a ride with a promotion: 1,500 charged, 225 of commission and 425 that TriciGo pays', () => {
    const promo = () => ride({
      final_fare_cup: 1500, estimated_fare_cup: 2000, discount_amount_cup: 500,
      ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 225 }],
    });
    let ledgerFails = false;
    beforeEach(() => {
      ledgerFails = false;
      backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, isDay(req) && !isYesterday(req) ? [promo()] : []));
      backend.onPath('/rest/v1/ledger_transactions', () => (ledgerFails
        ? json({ code: '57014', message: 'timeout' }, { status: 500 })
        : json([{ idempotency_key: `promo_subsidy:${RIDE}`, ledger_entries: [{ amount: 425 }] }])));
      useLastRideStore.getState().setLast({ driverId: PROFILE_A, rideId: RIDE, netCup: null });
    });

    it('«Hoy» and the last ride say the same 1,700 CUP', async () => {
      await renderScreen(HomeScreen);
      await waitFor(() => expect(lines()).toContain(formatCUP(1700)));
      expect(lines()).toContain(plus(1700));
      expect(summary().textContent).not.toContain('1,275');
    });

    it('while the subsidy cannot be read, neither figure says 1,275 CUP; the trips do show, and it can be asked again', async () => {
      ledgerFails = true;
      await renderScreen(HomeScreen);
      await waitFor(() => expect(lines()).toContain(UNREAD()));
      expect(lines()).toContain(tr('home.trips_count_one', { ...D, count: 1 }));
      expect(summary().textContent).not.toContain('1,275');
      expect(lines()).not.toContain(formatCUP(0));
      ledgerFails = false;
      await press(getButton(RETRY()));
      await waitFor(() => expect(lines()).toContain(plus(1700)));
      expect(lines()).toContain(formatCUP(1700));
    });
  });
});
