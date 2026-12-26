// ============================================================
// Driver home screen: the TriciCoin balance, today and the last ride on the
// sheet, and the sheet under the header (TG-110 points 1 and 2), through the
// real screen and a fake HTTP backend.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import * as Notifications from 'expo-notifications';
import { Dimensions, Platform } from 'react-native';
import { i18n } from '@tricigo/i18n';
import { formatCUP } from '@tricigo/utils';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })),
    // TG-113: connectivity configures NetInfo's reachability check when it loads.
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
const USER = { id: '11111111-1111-4111-8111-111111111110', full_name: 'QA Triciclo', role: 'driver', email: null };
const PROFILE = '22222222-2222-4222-8222-222222222220';
const summary = () => document.querySelector('[data-testid="home-summary"]') as HTMLElement | null;

describe('home screen: the day\'s numbers on the sheet (TG-110)', { timeout: 30_000 }, () => {
  let backend: FakeSupabase;
  beforeEach(async () => {
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
      { status: 'granted', granted: true, canAskAgain: true } as never,
    );
    backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/wallet_accounts', (req) => {
      const type = new URL('http://x' + req.path).searchParams.get('account_type');
      return restRowsResponse(req, type === 'eq.tricicoin' ? [{ balance: 7350, held_balance: 0 }] : []);
    });
    // m3 B3: the last ride is among today's rides, as the server has it (2,600 − 390).
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, req.path.includes('completed_at=lt.') ? [] : [{
      id: 'r1', status: 'completed', final_fare_cup: 2600, estimated_fare_cup: 2600, tip_amount: 0,
      completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 390 }],
    }]));
    useAuthStore.getState().setUser(USER as never);
    await backend.signIn(USER);
    useDriverStore.setState({
      profile: { id: PROFILE, user_id: USER.id, status: 'approved', is_online: false } as never,
      isOnline: false,
      isProfileLoaded: true,
    } as never);
    useLastRideStore.setState({ last: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the TriciCoin balance read from the wallet, offline', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(summary()?.textContent).toContain('7,350'));
    expect(summary()!.textContent).toContain(tr('wallet.balance_label', D));
  });

  it('"+2.210 CUP" for this driver\'s last ride; another account\'s is not shown', async () => {
    useLastRideStore.getState().setLast({ driverId: PROFILE, rideId: 'r1', netCup: 2210 });
    const view = await renderScreen(HomeScreen);
    const plus = tr('home.last_ride_earning', { ...D, amount: formatCUP(2210) });
    await waitFor(() => expect(screenText()).toContain(plus));
    await view.unmount();
    await act(async () => { useLastRideStore.getState().setLast({ driverId: 'other', rideId: 'r1', netCup: 2210 }); });
    await renderScreen(HomeScreen);
    await waitFor(() => expect(summary()).not.toBeNull());
    expect(screenText()).not.toContain(plus);
  });

  // In one line with the trips, a 320 pt phone cut it in "3 viajes · ↑ 64% vs a…".
  it('online, the comparison with yesterday has a line of its own', async () => {
    const ride = (id: string, fare: number) => ({
      id, status: 'completed', final_fare_cup: fare, estimated_fare_cup: fare, tip_amount: 0,
      completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 0 }],
    });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [req.path.includes('completed_at=lt.') ? ride('y1', 1000) : ride('r1', 1640)]));
    useDriverStore.setState({
      profile: { id: PROFILE, user_id: USER.id, status: 'approved', is_online: true } as never,
      isOnline: true,
    } as never);
    await renderScreen(HomeScreen);
    const lines = () => [...summary()!.querySelectorAll('*')].filter((el) => !el.children.length).map((el) => el.textContent);
    await waitFor(() => expect(lines()).toContain(`↑ 64% ${tr('home.compare_yesterday', D)}`));
    expect(lines()).toContain(tr('home.trips_count_one', { ...D, count: 1 }));
  });

  // What the day's side of the card says, line by line ("Hoy", the amount, the trips, the comparison).
  const lines = () => [...summary()!.querySelectorAll('*')].filter((el) => !el.children.length).map((el) => el.textContent ?? '');
  const goOnline = () => useDriverStore.setState({
    profile: { id: PROFILE, user_id: USER.id, status: 'approved', is_online: true } as never,
    isOnline: true,
  } as never);
  const ZERO = formatCUP(0);
  const noTrips = tr('home.trips_count_other', { ...D, count: 0 });

  it('today\'s read failed: a dash, never "0 CUP · 0 viajes" nor a fall against yesterday', async () => {
    const yesterday = {
      id: 'y1', status: 'completed', final_fare_cup: 1000, estimated_fare_cup: 1000, tip_amount: 0,
      completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 0 }],
    };
    let failed = 0;
    let yesterdayRead = 0;
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('completed_at=lt.')) { yesterdayRead += 1; return restRowsResponse(req, [yesterday]); }
      failed += 1;
      return json({ message: 'upstream' }, { status: 500 });
    });
    goOnline();
    await renderScreen(HomeScreen);
    await waitFor(() => expect(summary()?.textContent).toContain('7,350'));
    await waitFor(() => { expect(failed).toBeGreaterThan(0); expect(yesterdayRead).toBeGreaterThan(0); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(lines()).toContain('—');
    expect(lines()).not.toContain(ZERO);
    expect(lines()).not.toContain(noTrips);
    expect(summary()!.textContent).not.toContain(tr('home.compare_yesterday', D));
  });

  it('a day with no trips that was read says 0 CUP and 0 trips', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    await renderScreen(HomeScreen);
    await waitFor(() => expect(lines()).toContain(ZERO));
    expect(lines()).toContain(noTrips);
  });

  it('after midnight in Havana, with the read failing, the day before is not "Hoy"', async () => {
    // Only the clock is moved. The reads of every minute are kept to be run by hand.
    const everyMinute: Array<() => void> = [];
    const realInterval = globalThis.setInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 60_000) everyMinute.push(fn);
      return realInterval(fn, ms);
    }) as never);
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date('2026-12-24T03:50:00Z')); // 23:50 in Havana (UTC-4 since 2026-11-01)
      await renderScreen(HomeScreen);
      await waitFor(() => expect(lines()).toContain(formatCUP(2210)));
      backend.onPath('/rest/v1/rides', () => json({ message: 'upstream' }, { status: 500 }));
      vi.setSystemTime(new Date('2026-12-24T04:10:00Z')); // 00:10 of the next day
      await act(async () => { everyMinute.forEach((fn) => fn()); await new Promise((r) => setTimeout(r, 50)); });
      await waitFor(() => expect(lines()).toContain('—'));
      expect(lines()).not.toContain(formatCUP(2210));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a balance that could not be read again is named as the last one known', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(lines()).toContain('7,350'));
    expect(lines()).toContain(tr('wallet.balance_label', D));
    backend.onPath('/rest/v1/wallet_accounts', () => json({ message: 'upstream' }, { status: 500 }));
    // Closing a trip takes its commission out of the balance: it is read again, and that read fails.
    await act(async () => { useLastRideStore.getState().setLast({ driverId: PROFILE, rideId: 'r9', netCup: null as never }); });
    await waitFor(() => expect(lines()).toContain(tr('home.balance_last_known', D)));
    expect(lines()).toContain('7,350');
    expect(lines()).not.toContain(tr('wallet.balance_label', D));
  });

  it('the balance says TriciCoin once, in the label, and never CUP, also when it is the last one known', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(lines()).toContain('7,350'));
    const balance = () => (summary()!.firstElementChild as HTMLElement).textContent!;
    expect(balance()).toBe(`${tr('wallet.balance_label', D)}7,350`);
    backend.onPath('/rest/v1/wallet_accounts', () => json({ message: 'upstream' }, { status: 500 }));
    await act(async () => { useLastRideStore.getState().setLast({ driverId: PROFILE, rideId: 'r9', netCup: null as never }); });
    await waitFor(() => expect(balance()).toBe(`${tr('home.balance_last_known', D)}7,350`));
    for (const lng of ['es', 'en', 'pt']) {
      for (const key of ['wallet.balance_label', 'home.balance_last_known']) {
        expect(i18n.getResource(lng, 'driver', key), `${key} in ${lng}`).toContain('TriciCoin');
      }
    }
  });

  it('with 130 % text the balance and today are drawn in the same size', async () => {
    const window = Dimensions.get('window');
    vi.spyOn(Dimensions, 'get').mockReturnValue({ ...window, width: 360, height: 800, fontScale: 1.3 });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, req.path.includes('completed_at=lt.') ? [] : [{
      id: 'r1', status: 'completed', final_fare_cup: 12345, estimated_fare_cup: 12345, tip_amount: 0,
      completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 0 }],
    }]));
    await renderScreen(HomeScreen);
    await waitFor(() => expect(lines()).toContain(formatCUP(12345)));
    // jsdom lays nothing out: the width a 360 dp phone gives the column.
    const column = summary()!.firstElementChild as HTMLElement & { __reactLayoutHandler?: (e: unknown) => void };
    await act(async () => { column.__reactLayoutHandler!({ nativeEvent: { layout: { x: 0, y: 0, width: 137, height: 44 } } }); });
    const size = (text: string) => parseFloat(getComputedStyle(
      [...summary()!.querySelectorAll('*')].find((el) => !el.children.length && el.textContent === text)!).fontSize);
    expect(size('7,350')).toBe(size(formatCUP(12345)));
    expect(size('7,350')).toBeLessThan(20);
  });

  // TG-150: to shrink a text an iPhone also asks for its height, and a fixed line height does not
  // shrink with it: with a box a fraction below the line the text came out at 4 points.
  it.each([[1, '17px', '27px'], [1.3, '22px', '35px']])(
    'on an iPhone the lines that shrink have one point more of box, with the text at %s',
    async (fontScale, label, amount) => {
      const window = Dimensions.get('window');
      vi.spyOn(Dimensions, 'get').mockReturnValue({ ...window, width: 390, height: 844, fontScale });
      const os = Platform.OS;
      (Platform as { OS: string }).OS = 'ios';
      try {
        await renderScreen(HomeScreen);
        await waitFor(() => expect(lines()).toContain('7,350'));
        await waitFor(() => expect(lines()).toContain(formatCUP(2210)));
        const box = (text: string) => {
          const css = getComputedStyle([...summary()!.querySelectorAll('*')]
            .find((el) => !el.children.length && el.textContent === text)!);
          return [css.minHeight, css.marginBottom];
        };
        // The margin gives the point back: the card is as tall as HOME_SUMMARY_LINES says.
        expect(box(tr('wallet.balance_label', D))).toEqual([label, '1px']);
        expect(box('7,350')).toEqual([amount, '-1px']);
        expect(box(formatCUP(2210))).toEqual([amount, '-1px']);
      } finally {
        (Platform as { OS: string }).OS = os;
      }
    },
  );

  it('the sheet stops under the header', async () => {
    await renderScreen(HomeScreen);
    const sheet = document.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;
    // Safe-area top (0 in tests) plus the 60 pt header.
    expect(sheet.dataset.topInset).toBe('60');
  });
});
