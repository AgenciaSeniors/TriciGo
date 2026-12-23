// ============================================================
// Driver home screen: the TriciCoin balance, today and the last ride on the
// sheet, and the sheet under the header (TG-110 points 1 and 2), through the
// real screen and a fake HTTP backend.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import * as Notifications from 'expo-notifications';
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
    await waitFor(() => expect(summary()?.textContent).toContain(formatCUP(7350)));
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

  it('the sheet stops under the header', async () => {
    await renderScreen(HomeScreen);
    const sheet = document.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;
    // Safe-area top (0 in tests) plus the 60 pt header.
    expect(sheet.dataset.topInset).toBe('60');
  });
});
